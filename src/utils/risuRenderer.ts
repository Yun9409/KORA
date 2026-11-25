import type { CharacterCard, CharxAsset, RegexScript } from '../types/studio';
import { applyRegexScripts } from './fileParsers';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeAssetKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[\s:/\\.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Multi-strategy fuzzy lookup for RisuAI card assets (`data.assets`, `additionalAssets`, `module.risum`, PNG ext-assets)
 */
export function resolveRisuAsset(
  query: string,
  assets: CharxAsset[]
): CharxAsset | null {
  if (!query || assets.length === 0) return null;
  const rawLower = query.trim().toLowerCase();
  const norm = normalizeAssetKey(query);
  if (!norm) return null;

  // 1. Exact alias or exact filename match
  for (const a of assets) {
    const aliasL = (a.alias || '').trim().toLowerCase();
    const nameL = a.name.trim().toLowerCase();
    const baseName = (nameL.split('/').pop() || nameL).replace(/\.[^.]+$/, '');
    if (aliasL === rawLower || nameL === rawLower || baseName === rawLower) {
      return a;
    }
  }

  // 2. Normalized key match (e.g. "office:day" -> "office_day", "Yunha:sleepy" -> "yunha_sleepy")
  for (const a of assets) {
    const aliasN = normalizeAssetKey(a.alias || '');
    const baseN = normalizeAssetKey(a.name.split('/').pop() || a.name);
    if (aliasN === norm || baseN === norm) {
      return a;
    }
  }

  // 3. Contains / suffix match (e.g. "Place:office:day" matching "office_day" or "bg_office_day")
  const tokens = norm.split('_').filter((t) => t && t !== 'place' && t !== 'bg' && t !== 'char');
  const joinedTokens = tokens.join('_');
  if (joinedTokens) {
    for (const a of assets) {
      const aliasN = normalizeAssetKey(a.alias || '');
      const baseN = normalizeAssetKey(a.name.split('/').pop() || a.name);
      if (
        aliasN === joinedTokens ||
        baseN === joinedTokens ||
        aliasN.endsWith(`_${joinedTokens}`) ||
        baseN.endsWith(`_${joinedTokens}`)
      ) {
        return a;
      }
    }
    // 4. All tokens present in asset alias/name
    if (tokens.length >= 2) {
      for (const a of assets) {
        const hay = `${normalizeAssetKey(a.alias || '')}_${normalizeAssetKey(a.name)}`;
        if (tokens.every((t) => hay.includes(t))) {
          return a;
        }
      }
    }
  }

  return null;
}

function stripOuterParens(s: string): string {
  let str = String(s || '').trim();
  while (str.length >= 2 && str.startsWith('(') && str.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < str.length - 1; i++) {
      if (str[i] === '(') depth++;
      else if (str[i] === ')') {
        depth--;
        if (depth === 0) {
          balanced = false;
          break;
        }
      }
    }
    if (balanced && depth === 1) {
      str = str.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return str.trim();
}

function cbsValuesMatch(aRaw: string, bRaw: string): boolean {
  const a = stripOuterParens(aRaw);
  const b = stripOuterParens(bRaw);
  if (a === b) return true;
  const aNum = Number(a);
  const bNum = Number(b);
  if (a !== '' && b !== '' && !Number.isNaN(aNum) && !Number.isNaN(bNum) && aNum === bNum) {
    return true;
  }
  if (a.includes(',')) {
    const parts = a.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.some((p) => cbsValuesMatch(p, b))) return true;
  }
  if (b.includes(',')) {
    const parts = b.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.some((p) => cbsValuesMatch(a, p))) return true;
  }
  return false;
}

/**
 * Safely evaluates simple arithmetic expressions inside RisuAI `{{? ...}}` without eval()
 * (e.g. `1-1`, `0 + 2`, `3 * 4`, `(10 - 2) / 2`)
 */
function evalSafeArithmetic(expr: string): number | null {
  const clean = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/%.()]+$/.test(clean) || !clean) return null;

  let idx = 0;
  const parseExpr = (): number => {
    let left = parseTerm();
    while (idx < clean.length && (clean[idx] === '+' || clean[idx] === '-')) {
      const op = clean[idx++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const parseTerm = (): number => {
    let left = parseFactor();
    while (idx < clean.length && (clean[idx] === '*' || clean[idx] === '/' || clean[idx] === '%')) {
      const op = clean[idx++];
      const right = parseFactor();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? 0 : left / right;
      else left = right === 0 ? 0 : left % right;
    }
    return left;
  };
  const parseFactor = (): number => {
    if (clean[idx] === '+') {
      idx++;
      return parseFactor();
    }
    if (clean[idx] === '-') {
      idx++;
      return -parseFactor();
    }
    if (clean[idx] === '(') {
      idx++;
      const val = parseExpr();
      if (clean[idx] === ')') idx++;
      return val;
    }
    const start = idx;
    while (idx < clean.length && /[0-9.]/.test(clean[idx])) idx++;
    if (start === idx) return Number.NaN;
    return Number(clean.slice(start, idx));
  };

  const result = parseExpr();
  if (idx !== clean.length || !Number.isFinite(result)) return null;
  return result;
}

function evalSingleComp(tokenRaw: string): boolean {
  const token = stripOuterParens(tokenRaw);
  const m = token.match(/^(.*?)\s*(>=|<=|!=|==|=|>|<)\s*(.*)$/);
  if (m) {
    const lhs = stripOuterParens(m[1]);
    const op = m[2];
    const rhs = stripOuterParens(m[3]);
    if (op === '=' || op === '==') return cbsValuesMatch(lhs, rhs);
    if (op === '!=') return !cbsValuesMatch(lhs, rhs);
    const lNum = Number(lhs);
    const rNum = Number(rhs);
    if (op === '>=') return lNum >= rNum;
    if (op === '<=') return lNum <= rNum;
    if (op === '>') return lNum > rNum;
    if (op === '<') return lNum < rNum;
  }
  if (token.includes(',')) {
    return token
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .some((p) => p !== '0' && p.toLowerCase() !== 'false');
  }
  return (
    token === '1' ||
    token.toLowerCase() === 'true' ||
    (token !== '' && !Number.isNaN(Number(token)) && Number(token) > 0)
  );
}

function evalRisuCalcOrBool(exprRaw: string, vars: Record<string, string>): string {
  const expr = String(exprRaw || '')
    .trim()
    .replace(/\$([a-zA-Z0-9_.\-\uAC00-\uD7A3]+)/g, (_, key: string) => {
      const k = key.trim();
      const withoutPrefix = k.replace(/^toggle_/i, '');
      return vars[k] ?? vars[withoutPrefix] ?? vars[`toggle_${withoutPrefix}`] ?? '0';
    });

  // If pure arithmetic expression (e.g. `{{? 0-1}}` or `{{? 3+2}}`), return numeric string
  if (!/[=<>!&|]/.test(expr)) {
    const num = evalSafeArithmetic(expr);
    if (num !== null) {
      return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(4)));
    }
  }

  // Otherwise evaluate boolean comparison (`&&`, `||`, `=`, `!=`, `>=`, etc.)
  const orParts = expr.split(/\|\||\|/);
  for (const orPart of orParts) {
    const andParts = orPart.split(/&&|&/);
    if (andParts.every((p) => evalSingleComp(p))) {
      return '1';
    }
  }
  return '0';
}

function lookupVar(vars: Record<string, string>, rawKey: string): string {
  const k = rawKey.trim();
  if (k in vars) return vars[k];
  const bare = k.replace(/^toggle_/i, '');
  if (bare in vars) return vars[bare];
  if (`toggle_${bare}` in vars) return vars[`toggle_${bare}`];
  return '';
}

function evalWhenCondition(condRaw: string, vars: Record<string, string>): boolean {
  let parts = condRaw.split('::').map((p) => p.trim());
  // Strip optional leading modifiers like `keep`
  while (parts.length > 1 && ['keep', 'legacy'].includes(parts[0].toLowerCase())) {
    parts = parts.slice(1);
  }

  // Split by `::or::`
  const orGroups: string[][] = [[]];
  for (const tok of parts) {
    if (tok.toLowerCase() === 'or') orGroups.push([]);
    else orGroups[orGroups.length - 1].push(tok);
  }

  const evalAtom = (tokens: string[]): boolean => {
    if (tokens.length === 0) return false;
    const t0 = tokens[0].toLowerCase();
    const t1 = (tokens[1] || '').toLowerCase();

    if (t0 === 'not' && tokens.length >= 2) {
      return !evalAtom(tokens.slice(1));
    }
    if (t0 === 'toggle' && tokens.length >= 2) {
      const v = lookupVar(vars, tokens[1]);
      return cbsValuesMatch(v || '0', '1') || v.toLowerCase() === 'true';
    }
    if ((t1 === 'tis' || t1 === 'vis') && tokens.length >= 3) {
      const v = lookupVar(vars, tokens[0]);
      return cbsValuesMatch(v || '0', tokens.slice(2).join('::'));
    }
    if ((t1 === 'tisnot' || t1 === 'visnot') && tokens.length >= 3) {
      const v = lookupVar(vars, tokens[0]);
      return !cbsValuesMatch(v || '0', tokens.slice(2).join('::'));
    }
    if (t1 === 'is' && tokens.length >= 3) {
      return cbsValuesMatch(tokens[0], tokens.slice(2).join('::'));
    }
    if (t1 === 'isnot' && tokens.length >= 3) {
      return !cbsValuesMatch(tokens[0], tokens.slice(2).join('::'));
    }
    if (t1 === '>' && tokens.length >= 3) return Number(tokens[0]) > Number(tokens[2]);
    if (t1 === '<' && tokens.length >= 3) return Number(tokens[0]) < Number(tokens[2]);
    if (t1 === '>=' && tokens.length >= 3) return Number(tokens[0]) >= Number(tokens[2]);
    if (t1 === '<=' && tokens.length >= 3) return Number(tokens[0]) <= Number(tokens[2]);

    const joined = tokens.join('::').trim();
    return joined === '1' || joined.toLowerCase() === 'true';
  };

  return orGroups.some((group) => {
    // Split group by `::and::`
    const andClauses: string[][] = [[]];
    for (const tok of group) {
      if (tok.toLowerCase() === 'and') andClauses.push([]);
      else andClauses[andClauses.length - 1].push(tok);
    }
    return andClauses.every((clause) => evalAtom(clause));
  });
}

function resolveSimpleInnerMacro(
  innerRaw: string,
  opts: {
    charName: string;
    userName: string;
    assets: CharxAsset[];
    vars: Record<string, string>;
    messageIndex: number;
    lastMessageId: number;
    role: string;
  }
): string | null {
  const inner = innerRaw.trim();
  const lower = inner.toLowerCase();

  // Do NOT treat block openers/closers/else as leaf macros
  if (lower.startsWith('#') || lower.startsWith('/') || lower === ':else' || lower.startsWith(':else')) {
    return null;
  }

  if (lower === 'user') return opts.userName || '사용자';
  if (lower === 'char') return opts.charName || '캐릭터';
  if (lower === 'chat_index' || lower === 'chatindex') return String(opts.messageIndex);
  if (lower === 'lastmessageid' || lower === 'lastmessageindex') return String(opts.lastMessageId);
  if (lower === 'isfirstmsg' || lower === 'is_first_message') {
    return opts.messageIndex === 0 ? '1' : '0';
  }
  if (lower === 'role') return opts.role;
  if (lower === 'newline' || lower === 'br') return '\n';
  if (lower === 'trim') return '';

  // {{? expr}} arithmetic or boolean evaluator
  if (inner.startsWith('?')) {
    return evalRisuCalcOrBool(inner.slice(1), opts.vars);
  }

  const colonIdx = inner.indexOf('::');
  if (colonIdx === -1) return null;

  const cmd = inner.slice(0, colonIdx).trim().toLowerCase();
  const rest = inner.slice(colonIdx + 2);
  const args = rest.split('::');

  switch (cmd) {
    case 'setvar':
    case 'settempvar': {
      const k = (args[0] || '').trim();
      const v = args.slice(1).join('::').trim();
      if (k) opts.vars[k] = v;
      return '';
    }
    case 'addvar': {
      const k = (args[0] || '').trim();
      const delta = Number(args[1] || '0');
      const cur = Number(opts.vars[k] || '0');
      if (k && Number.isFinite(delta)) {
        opts.vars[k] = String((Number.isFinite(cur) ? cur : 0) + delta);
      }
      return '';
    }
    case 'getvar':
    case 'getglobalvar':
    case 'gettempvar':
      return lookupVar(opts.vars, rest);
    case 'equal':
      return cbsValuesMatch(args[0] || '', args[1] || '') ? '1' : '0';
    case 'not_equal':
    case 'notequal':
      return cbsValuesMatch(args[0] || '', args[1] || '') ? '0' : '1';
    case 'greater':
      return Number(args[0]) > Number(args[1]) ? '1' : '0';
    case 'less':
      return Number(args[0]) < Number(args[1]) ? '1' : '0';
    case 'greater_equal':
      return Number(args[0]) >= Number(args[1]) ? '1' : '0';
    case 'less_equal':
      return Number(args[0]) <= Number(args[1]) ? '1' : '0';
    case 'and':
      return args.every((a) => evalSingleComp(a)) ? '1' : '0';
    case 'or':
      return args.some((a) => evalSingleComp(a)) ? '1' : '0';
    case 'not':
      return evalSingleComp(args[0] || '') ? '0' : '1';
    case 'length':
      return String((args[0] || '').length);
    case 'trim':
      return rest.trim();
    case 'random':
      return args[0] ?? '';
    case 'raw':
    case 'path':
    case 'inlay': {
      const found = resolveRisuAsset(rest, opts.assets);
      return found ? found.dataUrl : '';
    }
    case 'img':
    case 'image':
    case 'emotion':
    case 'asset':
    case 'video':
    case 'audio':
    case 'bgm': {
      const found = resolveRisuAsset(rest, opts.assets);
      if (!found) {
        return `<span class="kora-cue">${escapeHtml(rest.trim())}</span>`;
      }
      if (found.type.startsWith('video/')) {
        return `<video class="kora-asset-media" src="${found.dataUrl}" autoplay loop muted playsinline controls></video>`;
      }
      if (found.type.startsWith('audio/')) {
        return `<audio class="kora-asset-audio" src="${found.dataUrl}" controls></audio>`;
      }
      return `<img class="kora-asset-img" src="${found.dataUrl}" alt="${escapeHtml(found.alias || found.name)}" />`;
    }
    default:
      return null;
  }
}

/**
 * Iterative innermost-first fixed-point RisuAI Curly-Brace Syntax (CBS) evaluator.
 * Properly resolves arbitrarily nested expressions like:
 *   `{{#when::{{chat_index}}::is::{{? {{lastmessageid}}-1}}}}...{{:else}}...{{/when}}`
 *   `{{#if {{equal::{{getglobalvar::toggle_style}}::1}}}}...{{/if}}`
 */
export function evaluateRisuCbs(
  input: string,
  opts: {
    charName: string;
    userName: string;
    assets: CharxAsset[];
    vars: Record<string, string>;
    messageIndex?: number;
    lastMessageId?: number;
    role?: string;
  }
): string {
  if (!input) return '';
  let out = input;

  // 0. Strip CBS comments {{// ...}} upfront
  out = out.replace(/\{\{\/\/[\s\S]*?\}\}/g, '');

  const ctx = {
    charName: opts.charName || '캐릭터',
    userName: opts.userName || '사용자',
    assets: opts.assets || [],
    vars: opts.vars,
    messageIndex: opts.messageIndex ?? 0,
    lastMessageId: opts.lastMessageId ?? 0,
    role: opts.role || 'char',
  };

  // Fixed-point innermost-first resolution (max 24 iterations to prevent infinite loops)
  for (let iter = 0; iter < 24; iter++) {
    let changed = false;

    // Step A: Resolve innermost leaf macros `{{ ... }}` (containing no nested `{{` or `}}`)
    const afterLeaf = out.replace(/\{\{((?:(?!\{\{|\}\})[\s\S])+?)\}\}/g, (full, inner: string) => {
      const resolved = resolveSimpleInnerMacro(inner, ctx);
      if (resolved !== null) {
        changed = true;
        return resolved;
      }
      return full;
    });
    out = afterLeaf;

    // Step B: Resolve innermost conditional blocks `{{#when::...}}...{{/when|}}` and `{{#if(_pure)? ...}}...{{/if(_pure)?|}}`
    // Supports RisuAI's universal shorthand closing tag `{{/}}` as well as explicit `{{/when}}` / `{{/if}}`!
    const afterWhen = out.replace(
      /\{\{\s*#when::((?:(?!\{\{|\}\})[\s\S])*?)\}\}((?:(?!\{\{\s*#(?:when|if)\b)[\s\S])*?)\{\{\s*\/(?:when)?\s*\}\}/gi,
      (_, cond: string, body: string) => {
        changed = true;
        const elseSplit = body.split(/\{\{\s*:else\s*\}\}/i);
        const trueBranch = elseSplit[0] ?? '';
        const falseBranch = elseSplit[1] ?? '';
        return evalWhenCondition(cond, ctx.vars) ? trueBranch : falseBranch;
      }
    );
    out = afterWhen;

    const afterIf = out.replace(
      /\{\{\s*#(if_pure|if)\s+((?:(?!\{\{|\}\})[\s\S])*?)\}\}((?:(?!\{\{\s*#(?:when|if)\b)[\s\S])*?)\{\{\s*\/(?:if_pure|if)?\s*\}\}/gi,
      (_, _tag: string, cond: string, body: string) => {
        changed = true;
        const elseSplit = body.split(/\{\{\s*:else\s*\}\}/i);
        const trueBranch = elseSplit[0] ?? '';
        const falseBranch = elseSplit[1] ?? '';
        return evalSingleComp(cond) ? trueBranch : falseBranch;
      }
    );
    out = afterIf;

    if (!changed) break;
  }

  // Final cleanup of any unmatched stray CBS control wrappers (never leak raw `{{#when...}}`, `{{/when}}`, or `{{/}}`)
  out = out.replace(/\{\{\s*#(?:if_pure|if|when|each|func)[\s\S]*?\}\}/gi, '');
  out = out.replace(/\{\{\s*\/(?:if_pure|if|when|each|func)?\s*\}\}/gi, '');
  out = out.replace(/\{\{\s*:else\s*\}\}/gi, '');
  out = out.replace(/\{\{\s*trim\s*\}\}/gi, '');
  // Clean up orphaned trailing `}}` left on its own line after stripped malformed nested tags
  out = out.replace(/^\s*\}\}\s*$/gm, '');

  return out;
}

/**
 * Strictly sanitizes RisuAI card HTML/CSS before rendering inside a script-disabled sandbox iframe.
 * Never allows <script>, inline event handlers, javascript: URLs, or external iframes/objects.
 */
export function sanitizeRisuHtml(html: string): string {
  let clean = html;

  // Strip dangerous container elements completely
  clean = clean.replace(
    /<\s*(script|noscript|iframe|object|embed|applet|form|base|link|meta)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  clean = clean.replace(
    /<\s*(script|iframe|object|embed|applet|base|link|meta)\b[^>]*\/?>/gi,
    ''
  );

  // Sanitize <style> blocks against CSS script/exfiltration vectors (@import, expression, javascript:)
  clean = clean.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
    const safeCss = css
      .replace(/@import[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/javascript\s*:/gi, '')
      .replace(/behavior\s*:[^;]*;?/gi, '')
      .replace(/url\(\s*['"]?\s*(?:javascript|vbscript):[^)]*\)/gi, 'none');
    return `<style>${safeCss}</style>`;
  });

  // Remove inline JS event handlers (onclick=, onload=, onerror=, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Neutralize javascript: / vbscript: / data:text/html in href/src/action/style
  clean = clean.replace(
    /\b(href|src|poster|action)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi,
    '$1=""'
  );
  clean = clean.replace(
    /\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi,
    (_, quote: string, val: string) => {
      const safeVal = val
        .replace(/expression\s*\([^)]*\)/gi, '')
        .replace(/javascript\s*:/gi, '');
      return `style=${quote}${safeVal}${quote}`;
    }
  );

  return clean;
}

/**
 * Formats narrative text (outside of HTML tags) without breaking CSS Grid/Flex layouts!
 * Crucial rule: NEVER convert whitespace-only text nodes between HTML tags into `<br />`,
 * because `<br />` becomes an anonymous grid/flex item and pushes multi-column cards to the right!
 */
function formatNarrativeSegments(htmlOrText: string, hasStructuralHtml: boolean): string {
  const parts = htmlOrText.split(/(<[^>]+>)/g);
  let insideStyle = false;
  let insidePre = false;

  return parts
    .map((part) => {
      if (part.startsWith('<')) {
        if (/^<style\b/i.test(part)) insideStyle = true;
        else if (/^<\/style>/i.test(part)) insideStyle = false;
        else if (/^<pre\b/i.test(part)) insidePre = true;
        else if (/^<\/pre>/i.test(part)) insidePre = false;
        return part;
      }
      if (insideStyle || insidePre || !part) return part;

      // If this message contains structured HTML layout tags (<div>, <section>, <table>, <style>, etc.),
      // pure whitespace/newlines between tags MUST remain whitespace — NEVER inject `<br />`!
      if (hasStructuralHtml && /^\s+$/.test(part)) {
        return part;
      }

      // Convert basic Markdown emphasis safely
      let s = part
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');

      s = s.replace(/\r\n/g, '\n');

      if (hasStructuralHtml) {
        // Trim leading/trailing newlines adjacent to HTML tags, only turn internal paragraph breaks into <br />
        const trimmedLead = s.replace(/^\n+/, '').replace(/\n+$/, '');
        if (!trimmedLead) return '';
        return trimmedLead.replace(/\n/g, '<br />');
      }

      return s.replace(/\n/g, '<br />');
    })
    .join('');
}

export interface ProcessedRisuMessage {
  html: string;
  backgroundHtml: string;
  plainText: string;
  hasRichUiOrAssets: boolean;
}

/**
 * Complete RisuAI display pipeline:
 * 1) Nested fixed-point CBS macro evaluation ({{user}}, {{char}}, {{chat_index}}, {{lastmessageid}}, {{? ...}}, {{#when::...}}, {{getglobalvar::toggle_*}})
 * 2) Card + Module + Preset `editdisplay` Regex scripts
 * 3) Second-pass CBS evaluation (resolves {{raw::...}} / {{img::...}} / {{#when}} emitted by regex!)
 * 4) Smart visual fallback for bracket directives like [[Place:office:day]], [[Yunha:sleepy]], [[SFX:드르륵!]]
 * 5) Grid/Flex-safe narrative formatting + strict HTML/CSS sanitization
 */
export function processRisuDisplayContent(
  rawText: string,
  card: CharacterCard | undefined,
  regexScripts: RegexScript[],
  userName: string,
  extraCtx?: {
    messageIndex?: number;
    lastMessageId?: number;
    role?: string;
    toggleValues?: Record<string, string>;
  }
): ProcessedRisuMessage {
  const assets = card?.assets || [];
  const vars: Record<string, string> = {
    ...(card?.risuVars || {}),
    ...(card?.moduleToggleValues || {}),
    ...(extraCtx?.toggleValues || {}),
  };
  // Mirror toggle keys with `toggle_` prefix so both `{{getglobalvar::toggle_foo}}` and `{{getvar::foo}}` resolve
  for (const [k, v] of Object.entries(vars)) {
    if (!k.startsWith('toggle_')) {
      vars[`toggle_${k}`] = v;
    }
  }

  const cbsCtx = {
    charName: card?.name || '캐릭터',
    userName: userName || '사용자',
    assets,
    vars,
    messageIndex: extraCtx?.messageIndex ?? 0,
    lastMessageId: extraCtx?.lastMessageId ?? 0,
    role: extraCtx?.role || 'char',
  };

  // Pass 1: Pre-regex CBS (handles {{user}}, {{char}}, variables, nested {{#when}})
  let working = evaluateRisuCbs(rawText, cbsCtx);

  // Pass 2: Apply editdisplay regex scripts
  working = applyRegexScripts(working, regexScripts, 'editdisplay');

  // Pass 3: Post-regex CBS (handles {{raw::...}}, {{img::...}}, or {{#when}} inserted by regex scripts!)
  working = evaluateRisuCbs(working, cbsCtx);

  // Pass 4: Handle remaining RisuAI bracket directives such as [[Place:office:day]], [[Yunha:sleepy]], [[SFX:드르륵!]]
  let replacedDirectives = false;
  working = working.replace(/\[\[([^\[\]\n]{1,80})\]\]/g, (_, inner: string) => {
    replacedDirectives = true;
    const trimmed = inner.trim();

    // SFX sound effect directive: [[SFX:드르륵!]]
    if (/^sfx\s*[:|]/i.test(trimmed)) {
      const sfxText = trimmed.replace(/^sfx\s*[:|]\s*/i, '').trim();
      return `<div class="kora-sfx-wrap"><span class="kora-sfx">${escapeHtml(sfxText)}</span></div>`;
    }

    // Try matching card assets with full directive or colon-joined segments
    const segments = trimmed
      .split(/[:|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const candidates = [
      trimmed,
      segments.join('_'),
      segments.slice(1).join('_'),
      segments[0] || '',
    ].filter(Boolean);

    let matchedAsset: CharxAsset | null = null;
    for (const cand of candidates) {
      matchedAsset = resolveRisuAsset(cand, assets);
      if (matchedAsset) break;
    }

    if (matchedAsset && matchedAsset.type.startsWith('image/')) {
      const isBg = /^place$|^bg$|^scene$|^location$/i.test(segments[0] || '');
      const caption = segments.length > 1 ? segments.slice(isBg ? 1 : 0).join(' · ') : trimmed;
      return `<figure class="kora-asset-card ${isBg ? 'kora-asset-bg' : 'kora-asset-portrait'}"><img src="${matchedAsset.dataUrl}" alt="${escapeHtml(caption)}" /><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
    }

    if (matchedAsset && matchedAsset.type.startsWith('audio/')) {
      return `<div class="kora-cue-wrap"><span class="kora-cue">${escapeHtml(trimmed)}</span><audio class="kora-asset-audio" src="${matchedAsset.dataUrl}" controls></audio></div>`;
    }

    // Clean, non-code scene/emotion indicator when asset binary isn't bundled in this card
    const cleanLabel = segments
      .filter((s) => !/^place$|^bg$/i.test(s))
      .join(' · ');
    return `<div class="kora-cue-wrap"><span class="kora-cue">${escapeHtml(cleanLabel || trimmed)}</span></div>`;
  });

  const hasHtmlMarkup = /<[a-z][\s\S]*>/i.test(working);
  const hasStructuralHtml = /<(?:div|section|article|header|footer|main|nav|aside|table|style|figure|details|ul|ol|dl)\b/i.test(
    working
  );
  const hasCardBgHtml = Boolean(card?.backgroundHTML?.trim());
  const hasRichUiOrAssets = hasHtmlMarkup || replacedDirectives || hasCardBgHtml;

  const formattedHtml = hasHtmlMarkup
    ? formatNarrativeSegments(working, hasStructuralHtml)
    : formatNarrativeSegments(escapeHtml(working), false);
  const safeHtml = sanitizeRisuHtml(formattedHtml);

  const plainText = working
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|figure|figcaption|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const resolvedBgHtml = card?.backgroundHTML?.trim()
    ? sanitizeRisuHtml(evaluateRisuCbs(card.backgroundHTML, cbsCtx))
    : '';

  return {
    html: safeHtml,
    backgroundHtml: resolvedBgHtml,
    plainText,
    hasRichUiOrAssets,
  };
}
