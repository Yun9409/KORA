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
  const tokens = norm
    .split('_')
    .filter((t) => t && t !== 'place' && t !== 'bg' && t !== 'char');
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

/**
 * Detects how many virtual greetings are embedded inside `firstMessage` via `{{firstmsgindex}}`
 * (e.g. `{{#when {{firstmsgindex}}::is::0}}...{{/}}{{#when {{firstmsgindex}}::is::1}}...{{/}}`).
 */
export function detectMaxFirstMsgIndex(firstMessage: string): number {
  if (!firstMessage || !/firstmsgindex/i.test(firstMessage)) return 1;
  let maxIdx = 0;
  const patterns = [
    /firstmsgindex\s*\}\}\s*::\s*(?:is|vis|tis)\s*::\s*(\d+)/gi,
    /firstmsgindex\s*\}\}\s*(?:==|=)\s*(\d+)/gi,
    /(?:equal|greater_equal|less_equal)\s*::\s*\{\{\s*firstmsgindex\s*\}\}\s*::\s*(\d+)/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(firstMessage)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxIdx) maxIdx = n;
    }
  }
  return maxIdx + 1;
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

function isCbsTruthy(valRaw: string): boolean {
  const v = stripOuterParens(valRaw);
  if (!v) return false;
  const lower = v.toLowerCase();
  if (v === '0' || lower === 'false' || lower === 'null' || lower === 'undefined' || lower === 'nan') {
    return false;
  }
  if (v === '1' || lower === 'true') return true;
  const num = Number(v);
  if (!Number.isNaN(num)) return num !== 0;
  return true;
}

function cbsValuesMatch(aRaw: string, bRaw: string): boolean {
  const a = stripOuterParens(aRaw);
  const b = stripOuterParens(bRaw);
  if (a === b) return true;
  if ((a === '' && b === '0') || (a === '0' && b === '')) return false;
  const aNum = Number(a);
  const bNum = Number(b);
  if (a !== '' && b !== '' && !Number.isNaN(aNum) && !Number.isNaN(bNum) && aNum === bNum) {
    return true;
  }
  if ((a.toLowerCase() === 'true' && b === '1') || (a === '1' && b.toLowerCase() === 'true')) {
    return true;
  }
  if ((a.toLowerCase() === 'false' && b === '0') || (a === '0' && b.toLowerCase() === 'false')) {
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
 * Safely evaluates arithmetic expressions inside RisuAI `{{? ...}}` without eval()
 */
function evalSafeArithmetic(expr: string): number | null {
  const clean = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/%.^()]+$/.test(clean) || !clean) return null;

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
    let left = parsePower();
    while (idx < clean.length && (clean[idx] === '*' || clean[idx] === '/' || clean[idx] === '%')) {
      const op = clean[idx++];
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? 0 : left / right;
      else left = right === 0 ? 0 : left % right;
    }
    return left;
  };
  const parsePower = (): number => {
    const base = parseFactor();
    if (idx < clean.length && clean[idx] === '^') {
      idx++;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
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
  let token = stripOuterParens(tokenRaw);
  if (token.startsWith('!')) {
    return !evalSingleComp(token.slice(1));
  }
  const m = token.match(/^(.*?)\s*(>=|<=|!=|===|!==|==|=|>|<)\s*(.*)$/);
  if (m) {
    const lhs = stripOuterParens(m[1]);
    const op = m[2];
    const rhs = stripOuterParens(m[3]);
    if (op === '=' || op === '==' || op === '===') return cbsValuesMatch(lhs, rhs);
    if (op === '!=' || op === '!==') return !cbsValuesMatch(lhs, rhs);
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
      .some((p) => isCbsTruthy(p));
  }
  return isCbsTruthy(token);
}

function hasOwnKey(obj: Record<string, string>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function lookupVar(vars: Record<string, string>, rawKey: string): string {
  const k = rawKey.trim();
  if (!k) return '';
  if (hasOwnKey(vars, k)) return vars[k];
  const bare = k.replace(/^toggle_/i, '');
  if (hasOwnKey(vars, bare)) return vars[bare];
  const prefixed = `toggle_${bare}`;
  if (hasOwnKey(vars, prefixed)) return vars[prefixed];
  return '';
}

function evalRisuCalcOrBool(exprRaw: string, vars: Record<string, string>): string {
  const expr = String(exprRaw || '')
    .trim()
    .replace(/\$([a-zA-Z0-9_.\-\uAC00-\uD7A3]+)/g, (_, key: string) => {
      const val = lookupVar(vars, key);
      return val !== '' ? val : '0';
    });

  if (!/[=<>!&|]/.test(expr)) {
    const num = evalSafeArithmetic(expr);
    if (num !== null) {
      return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(4)));
    }
  }

  const orParts = expr.split(/\|\||\|/);
  for (const orPart of orParts) {
    const andParts = orPart.split(/&&|&/);
    if (andParts.every((p) => evalSingleComp(p))) {
      return '1';
    }
  }
  return '0';
}

/**
 * PocketRisu-authentic `#when` condition evaluator (`src/ts/cbs.ts` semantics).
 * Supports both `#when::...` and `#when ...`, `keep`/`legacy` flags, `var`, `toggle`,
 * `is`, `isnot`, `vis`, `visnot`, `tis`, `tisnot`, `>`, `<`, `>=`, `<=`, `not`, `and`, `or`.
 */
function evalWhenCondition(
  condRaw: string,
  vars: Record<string, string>
): { ok: boolean; keepWhitespace: boolean } {
  const trimmed = condRaw.trim();
  if (!trimmed) return { ok: false, keepWhitespace: false };

  // If no `::` operator tokens exist, evaluate as boolean / comparison expression (e.g. `{{#when 1}}`, `{{#when {{? $a > 0}}}}`)
  if (!trimmed.includes('::')) {
    return {
      ok: evalRisuCalcOrBool(trimmed, vars) === '1',
      keepWhitespace: false,
    };
  }

  const rawParts = trimmed.split('::').map((p) => p.trim());
  let keepWhitespace = false;
  const parts: string[] = [];
  for (const p of rawParts) {
    const low = p.toLowerCase();
    if (low === 'keep') {
      keepWhitespace = true;
      continue;
    }
    if (low === 'legacy') {
      continue;
    }
    parts.push(p);
  }

  if (parts.length === 0) return { ok: false, keepWhitespace };

  const evalAtom = (tokens: string[]): boolean => {
    if (tokens.length === 0) return false;
    const t0 = tokens[0].toLowerCase();

    // Prefix unary `not` (can chain: `not::var::foo`, `not::toggle::bar`, `not::A::is::B`)
    if (t0 === 'not' && tokens.length >= 2) {
      return !evalAtom(tokens.slice(1));
    }
    const t1 = (tokens[1] || '').toLowerCase();
    // Recursive 4-token `#when` comparison / negation (e.g. `not::var::x`, `A::not::is::B`, `var::x::is::1`, `toggle::k::is::1`)
    if (tokens.length >= 4 && (t0 === 'var' || t0 === 'toggle')) {
      const op2 = (tokens[2] || '').toLowerCase();
      if (['is', 'isnot', '>', '<', '>=', '<='].includes(op2)) {
        const lhs = lookupVar(vars, tokens[1]);
        const rhs = tokens.slice(3).join('::');
        if (op2 === 'is') return cbsValuesMatch(lhs, rhs);
        if (op2 === 'isnot') return !cbsValuesMatch(lhs, rhs);
        if (op2 === '>') return Number(lhs) > Number(rhs);
        if (op2 === '<') return Number(lhs) < Number(rhs);
        if (op2 === '>=') return Number(lhs) >= Number(rhs);
        if (op2 === '<=') return Number(lhs) <= Number(rhs);
      }
    }
    // `var::<name>` — true if variable is truthy (non-empty and not '0' / 'false' / 'null')
    if (t0 === 'var' && tokens.length >= 2) {
      const v = lookupVar(vars, tokens.slice(1).join('::'));
      if (v === '' || v === '0' || v.toLowerCase() === 'false' || v === 'null' || v === 'undefined') {
        return false;
      }
      return true;
    }
    // `toggle::<name>` — true if toggle == '1' / 'true'
    if (t0 === 'toggle' && tokens.length >= 2) {
      const v = lookupVar(vars, tokens.slice(1).join('::'));
      return cbsValuesMatch(v || '0', '1') || v.toLowerCase() === 'true';
    }
    if (tokens.length >= 4 && t1 === 'not') {
      const op2 = (tokens[2] || '').toLowerCase();
      if (['is', 'isnot', 'tis', 'tisnot', 'vis', 'visnot', '>', '<', '>=', '<='].includes(op2)) {
        return !evalAtom([tokens[0], tokens[2], ...tokens.slice(3)]);
      }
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
    return evalRisuCalcOrBool(joined, vars) === '1';
  };

  // Split by `::or::` and `::and::`
  const orGroups: string[][] = [[]];
  for (const tok of parts) {
    if (tok.toLowerCase() === 'or') orGroups.push([]);
    else orGroups[orGroups.length - 1].push(tok);
  }

  const ok = orGroups.some((group) => {
    const andClauses: string[][] = [[]];
    for (const tok of group) {
      if (tok.toLowerCase() === 'and') andClauses.push([]);
      else andClauses[andClauses.length - 1].push(tok);
    }
    return andClauses.every((clause) => evalAtom(clause));
  });

  return { ok, keepWhitespace };
}

export interface CbsEvalContext {
  charName: string;
  userName: string;
  assets: CharxAsset[];
  vars: Record<string, string>;
  tempVars?: Record<string, string>;
  messageIndex?: number;
  lastMessageId?: number;
  firstMsgIndex?: number;
  role?: string;
  card?: CharacterCard;
  personaDesc?: string;
  authorNote?: string;
  globalNote?: string;
  modelName?: string;
  maxContext?: number;
  lastMessageText?: string;
  prevCharChat?: string;
  prevUserChat?: string;
  hideAllImages?: boolean;
}

function deterministicHash(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function resolveLeafMacro(innerRaw: string, ctx: Required<Pick<CbsEvalContext, 'charName' | 'userName' | 'assets' | 'vars'>> & CbsEvalContext): string {
  const inner = innerRaw.trim();
  if (!inner) return '';
  const lower = inner.toLowerCase();
  const tempVars = ctx.tempVars || {};

  // Comments
  if (inner.startsWith('//')) return '';

  // Simple 0-arg PocketRisu macros
  switch (lower) {
    case 'user':
      return ctx.userName || '사용자';
    case 'char':
    case 'bot':
      return ctx.charName || '캐릭터';
    case 'chat_index':
    case 'chatindex':
      return String(ctx.messageIndex ?? 0);
    case 'lastmessageid':
    case 'lastmessageindex':
      return String(ctx.lastMessageId ?? 0);
    case 'firstmsgindex':
    case 'first_msg_index':
      return String(ctx.firstMsgIndex ?? 0);
    case 'isfirstmsg':
    case 'is_first_message':
    case 'is_first_msg':
      return (ctx.messageIndex ?? 0) === 0 ? '1' : '0';
    case 'role':
      return ctx.role || 'char';
    case 'newline':
    case 'br':
    case 'cbr':
      return '\n';
    case 'blank':
    case 'none':
    case 'trim':
      return '';
    case 'bo':
      return '{{';
    case 'bc':
      return '}}';
    case 'decbo':
      return '{';
    case 'decbc':
      return '}';
    case 'persona':
    case 'user_persona':
    case 'userpersona':
      return ctx.personaDesc || '';
    case 'description':
    case 'char_desc':
    case 'chardesc':
      return ctx.card?.description || '';
    case 'personality':
    case 'char_personality':
      return ctx.card?.personality || '';
    case 'scenario':
      return ctx.card?.scenario || '';
    case 'example_dialogue':
    case 'mes_example':
      return ctx.card?.mesExample || '';
    case 'authornote':
    case 'authorsnote':
      return ctx.authorNote || '';
    case 'globalnote':
    case 'ujb':
    case 'jb':
    case 'jailbreak':
      return ctx.globalNote || ctx.card?.replaceGlobalNote || ctx.card?.postHistoryInstructions || '';
    case 'model':
      return ctx.modelName || '';
    case 'maxcontext':
      return String(ctx.maxContext ?? 8192);
    case 'lastmessage':
      return ctx.lastMessageText || '';
    case 'previouscharchat':
    case 'lastcharmessage':
      return ctx.prevCharChat || '';
    case 'previoususerchat':
    case 'lastusermessage':
      return ctx.prevUserChat || '';
    case 'screen_width':
      return typeof window !== 'undefined' ? String(window.innerWidth || 390) : '390';
    case 'screen_height':
      return typeof window !== 'undefined' ? String(window.innerHeight || 844) : '844';
    case 'date':
      return new Date().toLocaleDateString('ko-KR');
    case 'time':
      return new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    case 'isodate':
      return new Date().toISOString().slice(0, 10);
    case 'isotime':
      return new Date().toISOString().slice(11, 19);
    case 'unixtime':
      return String(Math.floor(Date.now() / 1000));
    default:
      break;
  }

  // `{{? expr}}` arithmetic or boolean evaluator
  if (inner.startsWith('?')) {
    return evalRisuCalcOrBool(inner.slice(1), { ...ctx.vars, ...tempVars });
  }

  // Support `random:a,b,c` or `pick:a,b,c` single-colon legacy shorthand
  if (/^(random|pick):[^:]/i.test(inner)) {
    const sepIdx = inner.indexOf(':');
    const items = inner
      .slice(sepIdx + 1)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return '';
    const idx = deterministicHash(`${ctx.messageIndex ?? 0}:${inner}`) % items.length;
    return items[idx];
  }

  const colonIdx = inner.indexOf('::');
  if (colonIdx === -1) {
    // Unknown single token: keep quiet if it looks like an uninitialized slot, otherwise preserve literal
    return `{{${innerRaw}}}`;
  }

  const cmd = inner.slice(0, colonIdx).trim().toLowerCase();
  const rest = inner.slice(colonIdx + 2);
  const args = rest.split('::');

  switch (cmd) {
    case 'setvar': {
      const k = (args[0] || '').trim();
      const v = args.slice(1).join('::');
      if (k) {
        ctx.vars[k] = v;
        if (!k.startsWith('toggle_')) ctx.vars[`toggle_${k}`] = v;
      }
      return '';
    }
    case 'setdefaultvar': {
      const k = (args[0] || '').trim();
      const v = args.slice(1).join('::');
      if (k && lookupVar(ctx.vars, k) === '') {
        ctx.vars[k] = v;
        if (!k.startsWith('toggle_')) ctx.vars[`toggle_${k}`] = v;
      }
      return '';
    }
    case 'settempvar': {
      const k = (args[0] || '').trim();
      const v = args.slice(1).join('::');
      if (k && ctx.tempVars) ctx.tempVars[k] = v;
      else if (k) ctx.vars[k] = v;
      return '';
    }
    case 'addvar': {
      const k = (args[0] || '').trim();
      const delta = Number(args[1] || '0');
      const cur = Number(lookupVar(ctx.vars, k) || '0');
      if (k && Number.isFinite(delta)) {
        const nextVal = String((Number.isFinite(cur) ? cur : 0) + delta);
        ctx.vars[k] = nextVal;
        if (!k.startsWith('toggle_')) ctx.vars[`toggle_${k}`] = nextVal;
      }
      return '';
    }
    case 'getvar':
    case 'getglobalvar':
      return lookupVar(ctx.vars, rest);
    case 'tempvar':
    case 'gettempvar': {
      const k = rest.trim();
      if (ctx.tempVars && hasOwnKey(ctx.tempVars, k)) return ctx.tempVars[k];
      return lookupVar(ctx.vars, k);
    }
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
    case 'greaterequal':
      return Number(args[0]) >= Number(args[1]) ? '1' : '0';
    case 'less_equal':
    case 'lessequal':
      return Number(args[0]) <= Number(args[1]) ? '1' : '0';
    case 'and':
      return args.every((a) => evalSingleComp(a)) ? '1' : '0';
    case 'or':
      return args.some((a) => evalSingleComp(a)) ? '1' : '0';
    case 'not':
      return evalSingleComp(args[0] || '') ? '0' : '1';
    case 'all':
      return args.every((a) => isCbsTruthy(a)) ? '1' : '0';
    case 'any':
      return args.some((a) => isCbsTruthy(a)) ? '1' : '0';
    case 'contains':
      return (args[0] || '').includes(args[1] || '') ? '1' : '0';
    case 'startswith':
      return (args[0] || '').startsWith(args[1] || '') ? '1' : '0';
    case 'endswith':
      return (args[0] || '').endsWith(args[1] || '') ? '1' : '0';
    case 'replace':
      return (args[0] || '').split(args[1] ?? '').join(args[2] ?? '');
    case 'length':
      return String((args[0] || '').length);
    case 'lower':
      return rest.toLowerCase();
    case 'upper':
      return rest.toUpperCase();
    case 'capitalize':
      return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : '';
    case 'trim':
      return rest.trim();
    case 'tonumber': {
      const m = rest.match(/-?\d+(\.\d+)?/);
      return m ? m[0] : '0';
    }
    case 'round':
      return String(Math.round(Number(rest) || 0));
    case 'floor':
      return String(Math.floor(Number(rest) || 0));
    case 'ceil':
      return String(Math.ceil(Number(rest) || 0));
    case 'abs':
      return String(Math.abs(Number(rest) || 0));
    case 'remaind': {
      const b = Number(args[1] || '1');
      return b === 0 ? '0' : String((Number(args[0]) || 0) % b);
    }
    case 'pow':
      return String(Math.pow(Number(args[0]) || 0, Number(args[1]) || 0));
    case 'min':
      return String(Math.min(...args.map((x) => Number(x) || 0)));
    case 'max':
      return String(Math.max(...args.map((x) => Number(x) || 0)));
    case 'calc':
      return evalRisuCalcOrBool(rest, { ...ctx.vars, ...tempVars });
    case 'split':
      return JSON.stringify((args[0] || '').split(args[1] ?? ','));
    case 'join': {
      try {
        const parsed = JSON.parse(args[0] || '[]');
        if (Array.isArray(parsed)) return parsed.join(args[1] ?? '');
      } catch {
        // Fallback
      }
      return args[0] || '';
    }
    case 'spread': {
      try {
        const parsed = JSON.parse(rest || '[]');
        if (Array.isArray(parsed)) return parsed.join('::');
      } catch {
        // Fallback
      }
      return rest;
    }
    case 'random':
    case 'pick': {
      const list = args.length > 1 ? args : rest.split(',');
      if (list.length === 0) return '';
      const idx = deterministicHash(`${ctx.messageIndex ?? 0}:${rest}`) % list.length;
      return list[idx] ?? '';
    }
    case 'roll':
    case 'rollp': {
      const sides = Math.max(1, Number(args[0]) || 20);
      const val = (deterministicHash(`${ctx.messageIndex ?? 0}:${rest}`) % sides) + 1;
      return String(val);
    }
    case 'slot':
      return lookupVar({ ...ctx.vars, ...tempVars }, rest);
    case 'comment':
      return '';
    case 'raw':
    case 'path':
    case 'inlay':
    case 'inlayed':
    case 'inlayeddata':
    case 'source': {
      if (ctx.hideAllImages) return '';
      if (rest.toLowerCase() === 'char') return sanitizeSafeMediaUrl(ctx.card?.avatar);
      const found = resolveRisuAsset(rest, ctx.assets);
      return found ? sanitizeSafeMediaUrl(found.dataUrl) : '';
    }
    case 'img':
    case 'image':
    case 'emotion':
    case 'asset':
    case 'video':
    case 'audio':
    case 'bgm': {
      if (ctx.hideAllImages) return '';
      const found = resolveRisuAsset(rest, ctx.assets);
      const safeSrc = found ? sanitizeSafeMediaUrl(found.dataUrl) : '';
      if (!found || !safeSrc) {
        return `<span class="kora-cue">${escapeHtml(rest.trim())}</span>`;
      }
      if (found.type.startsWith('video/')) {
        return `<video class="kora-asset-media" src="${escapeHtml(safeSrc)}" autoplay loop muted playsinline controls></video>`;
      }
      if (found.type.startsWith('audio/')) {
        return `<audio class="kora-asset-audio" src="${escapeHtml(safeSrc)}" controls></audio>`;
      }
      return `<img class="kora-asset-img" src="${escapeHtml(safeSrc)}" alt="${escapeHtml(found.alias || found.name)}" />`;
    }
    case 'button': {
      const label = (args[0] || '').trim() || '버튼';
      const trigger = args.slice(1).join('::').trim();
      return `<button type="button" class="kora-risu-btn" risu-trigger="${escapeHtml(trigger)}">${escapeHtml(label)}</button>`;
    }
    default:
      return `{{${innerRaw}}}`;
  }
}

/**
 * Finds the matching closing `}}` for a `{{` starting at `openPos`, respecting nested `{{ ... }}`.
 */
function findMatchingDoubleClose(text: string, openPos: number): number {
  let depth = 0;
  let i = openPos;
  while (i < text.length - 1) {
    if (text[i] === '{' && text[i + 1] === '{') {
      depth++;
      i += 2;
      continue;
    }
    if (text[i] === '}' && text[i + 1] === '}') {
      depth--;
      if (depth === 0) return i;
      i += 2;
      continue;
    }
    i++;
  }
  return -1;
}

type BlockHeaderInfo =
  | { kind: 'when'; condExpr: string }
  | { kind: 'if'; pure: boolean; condExpr: string }
  | { kind: 'pure' }
  | { kind: 'each'; expr: string }
  | { kind: 'func'; expr: string };

function parseBlockHeader(rawInner: string): BlockHeaderInfo | null {
  const trimmed = rawInner.trim();
  if (!trimmed.startsWith('#')) return null;

  if (/^#when(?:::|\s|$)/i.test(trimmed)) {
    const after = trimmed.replace(/^#when(?:::|\s)?/i, '');
    return { kind: 'when', condExpr: after };
  }
  if (/^#if_pure(?:::|\s|$)/i.test(trimmed)) {
    const after = trimmed.replace(/^#if_pure(?:::|\s)?/i, '');
    return { kind: 'if', pure: true, condExpr: after };
  }
  if (/^#if(?:::|\s|$)/i.test(trimmed)) {
    const after = trimmed.replace(/^#if(?:::|\s)?/i, '');
    return { kind: 'if', pure: false, condExpr: after };
  }
  if (/^#(?:pure|puredisplay)(?:::|\s|$)/i.test(trimmed)) {
    return { kind: 'pure' };
  }
  if (/^#each(?:::|\s|$)/i.test(trimmed)) {
    const after = trimmed.replace(/^#each(?:::|\s)?/i, '');
    return { kind: 'each', expr: after };
  }
  if (/^#func(?:::|\s|$)/i.test(trimmed)) {
    const after = trimmed.replace(/^#func(?:::|\s)?/i, '');
    return { kind: 'func', expr: after };
  }
  return null;
}

function isBlockCloser(rawInner: string): boolean {
  const t = rawInner.trim().toLowerCase();
  return (
    t === '/' ||
    t === '/when' ||
    t === '/if' ||
    t === '/if_pure' ||
    t === '/pure' ||
    t === '/puredisplay' ||
    t === '/each' ||
    t === '/func'
  );
}

function isElseTag(rawInner: string): boolean {
  const t = rawInner.trim().toLowerCase();
  return t === ':else';
}

function trimPureBlockEdges(s: string): string {
  return s.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

/**
 * Balanced recursive RisuAI / PocketRisu CBS parser & evaluator.
 * Evaluates outer block conditions BEFORE touching inner branches so untaken branches
 * (e.g. alternate `firstmsgindex` scenes or English `{{:else}}` translations) are NEVER leaked!
 */
function evalCbsSegment(
  text: string,
  ctx: Required<Pick<CbsEvalContext, 'charName' | 'userName' | 'assets' | 'vars'>> & CbsEvalContext,
  depth = 0
): string {
  if (!text || !text.includes('{{') || depth > 20) return text;

  let out = '';
  let pos = 0;

  while (pos < text.length) {
    const nextOpen = text.indexOf('{{', pos);
    if (nextOpen === -1) {
      out += text.slice(pos);
      break;
    }

    if (nextOpen > pos) {
      out += text.slice(pos, nextOpen);
    }

    // Comment tag `{{// ... }}`
    if (text.slice(nextOpen + 2, nextOpen + 4) === '//') {
      const closeComment = findMatchingDoubleClose(text, nextOpen);
      if (closeComment === -1) break;
      pos = closeComment + 2;
      continue;
    }

    const closeHeader = findMatchingDoubleClose(text, nextOpen);
    if (closeHeader === -1) {
      // Unclosed `{{` — append remaining literal safely
      out += text.slice(nextOpen);
      break;
    }

    const rawHeaderInner = text.slice(nextOpen + 2, closeHeader);
    const blockInfo = parseBlockHeader(rawHeaderInner);

    if (blockInfo) {
      // Scan forward to find matching block closer (`{{/}}`, `{{/when}}`, `{{/if}}`, etc.) at blockDepth === 1
      let blockDepth = 1;
      let cursor = closeHeader + 2;
      let elseSplitAt = -1;
      let blockEndOpen = -1;
      let blockEndClose = -1;

      while (cursor < text.length) {
        const tagOpen = text.indexOf('{{', cursor);
        if (tagOpen === -1) break;
        if (text.slice(tagOpen + 2, tagOpen + 4) === '//') {
          const cEnd = findMatchingDoubleClose(text, tagOpen);
          if (cEnd === -1) break;
          cursor = cEnd + 2;
          continue;
        }
        const tagClose = findMatchingDoubleClose(text, tagOpen);
        if (tagClose === -1) break;

        const tagInner = text.slice(tagOpen + 2, tagClose);
        if (parseBlockHeader(tagInner)) {
          blockDepth++;
        } else if (isBlockCloser(tagInner)) {
          blockDepth--;
          if (blockDepth === 0) {
            blockEndOpen = tagOpen;
            blockEndClose = tagClose;
            break;
          }
        } else if (blockDepth === 1 && elseSplitAt === -1 && isElseTag(tagInner)) {
          elseSplitAt = tagOpen;
        }

        cursor = tagClose + 2;
      }

      if (blockEndOpen !== -1 && blockEndClose !== -1) {
        let trueRaw = '';
        let falseRaw = '';
        if (elseSplitAt !== -1) {
          const elseClose = findMatchingDoubleClose(text, elseSplitAt);
          trueRaw = text.slice(closeHeader + 2, elseSplitAt);
          falseRaw = elseClose !== -1 ? text.slice(elseClose + 2, blockEndOpen) : '';
        } else {
          trueRaw = text.slice(closeHeader + 2, blockEndOpen);
        }

        if (blockInfo.kind === 'pure') {
          out += trueRaw;
        } else if (blockInfo.kind === 'func') {
          // Function definition does not emit text on declaration
        } else if (blockInfo.kind === 'each') {
          const evalExpr = evalCbsSegment(blockInfo.expr, ctx, depth + 1).trim();
          const asMatch = evalExpr.match(/^([\s\S]+?)\s+as\s+([a-zA-Z0-9_.\-\uAC00-\uD7A3]+)$/i);
          const listRaw = asMatch ? asMatch[1].trim() : (evalExpr.split('::')[0] || '').trim();
          const itemVar = asMatch ? asMatch[2].trim() : (evalExpr.split('::')[1] || 'item').trim();
          let arr: string[] = [];
          try {
            const parsed = JSON.parse(listRaw);
            if (Array.isArray(parsed)) arr = parsed.map(String);
          } catch {
            arr = listRaw ? listRaw.split('::').filter(Boolean) : [];
          }
          for (const item of arr) {
            const nextTemp = { ...(ctx.tempVars || {}), [itemVar]: item };
            out += evalCbsSegment(trueRaw, { ...ctx, tempVars: nextTemp }, depth + 1);
          }
        } else if (blockInfo.kind === 'when') {
          const resolvedCond = evalCbsSegment(blockInfo.condExpr, ctx, depth + 1);
          const { ok, keepWhitespace } = evalWhenCondition(resolvedCond, {
            ...ctx.vars,
            ...(ctx.tempVars || {}),
          });
          const chosen = ok ? trueRaw : falseRaw;
          const evaluatedChosen = evalCbsSegment(chosen, ctx, depth + 1);
          out += keepWhitespace ? evaluatedChosen : trimPureBlockEdges(evaluatedChosen);
        } else if (blockInfo.kind === 'if') {
          const resolvedCond = evalCbsSegment(blockInfo.condExpr, ctx, depth + 1);
          const ok =
            evalRisuCalcOrBool(resolvedCond, {
              ...ctx.vars,
              ...(ctx.tempVars || {}),
            }) === '1';
          const chosen = ok ? trueRaw : falseRaw;
          const evaluatedChosen = evalCbsSegment(chosen, ctx, depth + 1);
          out += blockInfo.pure ? trimPureBlockEdges(evaluatedChosen) : evaluatedChosen;
        }

        pos = blockEndClose + 2;
        continue;
      } else {
        // Unclosed `#when`/`#if` block at end of streaming output:
        // Evaluate condition; if FALSE, discard remainder instead of dumping untaken scenes!
        if (blockInfo.kind === 'when') {
          const resolvedCond = evalCbsSegment(blockInfo.condExpr, ctx, depth + 1);
          const { ok } = evalWhenCondition(resolvedCond, {
            ...ctx.vars,
            ...(ctx.tempVars || {}),
          });
          if (!ok) break;
          pos = closeHeader + 2;
          continue;
        }
        if (blockInfo.kind === 'if') {
          const resolvedCond = evalCbsSegment(blockInfo.condExpr, ctx, depth + 1);
          const ok =
            evalRisuCalcOrBool(resolvedCond, {
              ...ctx.vars,
              ...(ctx.tempVars || {}),
            }) === '1';
          if (!ok) break;
          pos = closeHeader + 2;
          continue;
        }
        pos = closeHeader + 2;
        continue;
      }
    }

    // Stray unmatched closer / `:else` outside a block: swallow silently
    if (isBlockCloser(rawHeaderInner) || isElseTag(rawHeaderInner)) {
      pos = closeHeader + 2;
      continue;
    }

    // Normal macro `{{ ... }}` — evaluate any nested `{{ ... }}` inside its arguments first!
    const evaluatedInner = evalCbsSegment(rawHeaderInner, ctx, depth + 1);
    out += resolveLeafMacro(evaluatedInner, ctx);
    pos = closeHeader + 2;
  }

  return out;
}

/**
 * PocketRisu-compatible Curly-Brace Syntax (CBS) evaluator.
 */
export function evaluateRisuCbs(input: string, opts: CbsEvalContext): string {
  if (!input) return '';
  const ctx = {
    ...opts,
    charName: opts.charName || opts.card?.nickname || opts.card?.name || '캐릭터',
    userName: opts.userName || '사용자',
    assets: opts.assets || opts.card?.assets || [],
    vars: opts.vars,
    tempVars: opts.tempVars || {},
    messageIndex: opts.messageIndex ?? 0,
    lastMessageId: opts.lastMessageId ?? 0,
    firstMsgIndex: opts.firstMsgIndex ?? 0,
    role: opts.role || 'char',
  };

  let out = evalCbsSegment(input, ctx, 0);
  // If a macro expanded into another CBS string (e.g. `{{char_desc}}` containing `{{user}}`), run a second pass
  if (out.includes('{{') && out !== input) {
    out = evalCbsSegment(out, ctx, 1);
  }
  return out;
}

function sanitizeCssText(css: string): string {
  let out = css;
  for (let i = 0; i < 6; i++) {
    const next = out
      .replace(/@import[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/javascript\s*:/gi, '')
      .replace(/vbscript\s*:/gi, '')
      .replace(/behavior\s*:[^;]*;?/gi, '')
      .replace(/-moz-binding\s*:[^;]*;?/gi, '')
      .replace(/url\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^)]*\)/gi, 'none');
    if (next === out) break;
    out = next;
  }
  return out.replace(/</g, '\\3c ');
}

function isSafeMediaOrLinkUrl(raw: string, allowNavLinks = false): boolean {
  const trimmed = raw.replace(/[\u0000-\u001f\u007f\s]+/g, '');
  if (!trimmed) return true;
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (/^(?:javascript|vbscript|file):/.test(lower)) {
    return false;
  }
  if (lower.startsWith('data:')) {
    return /^data:(?:image\/(?:png|jpe?g|gif|webp|avif|bmp|ico)|video\/(?:mp4|webm|ogg|quicktime)|audio\/(?:mpeg|mp3|wav|ogg|aac|flac|webm|mp4))[;,]/i.test(
      trimmed
    );
  }
  if (lower.startsWith('blob:') || lower.startsWith('https:') || lower.startsWith('http:')) {
    return true;
  }
  if (allowNavLinks && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return true;
  }
  return !/^[a-z][a-z0-9+.-]*:/i.test(trimmed);
}

function sanitizeSafeMediaUrl(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  return isSafeMediaOrLinkUrl(val, false) ? val : '';
}

/**
 * Strictly sanitizes RisuAI card HTML/CSS before rendering inside a script-disabled sandbox iframe.
 */
export function sanitizeRisuHtml(html: string): string {
  if (!html) return '';

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const blockedTags = new Set([
        'script',
        'noscript',
        'iframe',
        'object',
        'embed',
        'applet',
        'form',
        'base',
        'link',
        'meta',
        'foreignobject',
        'template',
      ]);
      const urlAttrs = new Set(['href', 'src', 'poster', 'action', 'xlink:href', 'formaction']);

      const cleanElementTree = (root: ParentNode | null) => {
        if (!root) return;
        const nodes = Array.from(root.querySelectorAll('*'));
        for (const el of nodes) {
          const tag = el.tagName.toLowerCase();
          if (blockedTags.has(tag)) {
            el.remove();
            continue;
          }
          if (tag === 'style') {
            el.textContent = sanitizeCssText(el.textContent || '');
          }
          for (const attr of Array.from(el.attributes)) {
            const attrName = attr.name.toLowerCase();
            if (attrName.startsWith('on') || attrName === 'srcdoc') {
              el.removeAttribute(attr.name);
              continue;
            }
            if (urlAttrs.has(attrName)) {
              const allowNav = attrName === 'href';
              if (!isSafeMediaOrLinkUrl(attr.value, allowNav)) {
                el.setAttribute(attr.name, '');
              }
              continue;
            }
            if (attrName === 'style') {
              el.setAttribute(attr.name, sanitizeCssText(attr.value));
            }
          }
        }
      };

      cleanElementTree(doc.head);
      cleanElementTree(doc.body);

      const headStyles = Array.from(doc.head?.querySelectorAll('style') || [])
        .map((s) => `<style>${sanitizeCssText(s.textContent || '')}</style>`)
        .join('');
      return headStyles + (doc.body ? doc.body.innerHTML : '');
    } catch {
      // Fall through to strict regex fallback
    }
  }

  let clean = html;
  clean = clean.replace(
    /<\s*(script|noscript|iframe|object|embed|applet|form|base|link|meta|foreignobject|template)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  clean = clean.replace(
    /<\s*(script|iframe|object|embed|applet|base|link|meta|foreignobject|template)\b[^>]*\/?>/gi,
    ''
  );
  clean = clean.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
    return `<style>${sanitizeCssText(css)}</style>`;
  });
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  clean = clean.replace(
    /\b(href|src|poster|action)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*(?:text\/html|image\/svg\+xml))[^"']*\2/gi,
    '$1=""'
  );
  clean = clean.replace(
    /\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi,
    (_, quote: string, val: string) => `style=${quote}${sanitizeCssText(val)}${quote}`
  );
  return clean;
}

/**
 * Formats narrative text (outside of HTML tags) without breaking CSS Grid/Flex layouts!
 */
function formatInlineMarkdownHtml(segment: string, alreadyEscaped: boolean): string {
  const codePlaceholders: string[] = [];
  let s = segment.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(
      `<code class="kora-md-code">${alreadyEscaped ? code : escapeHtml(code)}</code>`
    );
    return `\u0000KORA_CODE_${idx}\u0000`;
  });

  s = s
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');

  return s.replace(/\u0000KORA_CODE_(\d+)\u0000/g, (_, idxStr: string) => codePlaceholders[Number(idxStr)] || '');
}

function formatBlockMarkdownHtml(text: string, alreadyEscaped: boolean): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || '').trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i])) i += 1;
      const langBadge = `<span class="kora-md-pre-lang">${escapeHtml(lang || 'CODE')}</span>`;
      const genBtn = `<button type="button" class="kora-md-gen-btn" data-kora-gen-code="1">생성</button>`;
      const copyBtn = `<button type="button" class="kora-md-copy-btn" data-kora-copy-code="1">복사</button>`;
      const rawCode = codeLines.join('\n');
      const safeCode = alreadyEscaped ? rawCode : escapeHtml(rawCode);
      out.push(
        `<div class="kora-md-pre-wrap"><div class="kora-md-pre-header">${langBadge}<div class="kora-md-pre-actions">${genBtn}${copyBtn}</div></div><pre class="kora-md-pre"><code>${safeCode}</code></pre></div>`
      );
      continue;
    }

    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      out.push('<hr class="kora-md-hr" />');
      i += 1;
      continue;
    }

    const hMatch = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      out.push(`<h${lvl} class="kora-md-h${lvl}">${formatInlineMarkdownHtml(hMatch[2].trim(), alreadyEscaped)}</h${lvl}>`);
      i += 1;
      continue;
    }

    if (/^\s*(?:&gt;|>)\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*(?:&gt;|>)\s?/.test(lines[i])) {
        qLines.push(formatInlineMarkdownHtml(lines[i].replace(/^\s*(?:&gt;|>)\s?/, ''), alreadyEscaped));
        i += 1;
      }
      out.push(`<blockquote class="kora-md-quote">${qLines.join('<br />')}</blockquote>`);
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdownHtml(lines[i].replace(/^\s*[-*+]\s+/, ''), alreadyEscaped)}</li>`);
        i += 1;
      }
      out.push(`<ul class="kora-md-list">${items.join('')}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdownHtml(lines[i].replace(/^\s*\d+\.\s+/, ''), alreadyEscaped)}</li>`);
        i += 1;
      }
      out.push(`<ol class="kora-md-list">${items.join('')}</ol>`);
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
      !/^\s*(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*(?:&gt;|>)\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(formatInlineMarkdownHtml(lines[i], alreadyEscaped));
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join('<br />')}</p>`);
    }
  }

  return out.join('');
}

function formatNarrativeSegments(
  htmlOrText: string,
  hasStructuralHtml: boolean,
  alreadyEscaped = false
): string {
  const parts = htmlOrText.split(/(<[^>]+>)/g);
  let insideStyle = false;
  let insidePre = false;
  let insideCode = false;

  return parts
    .map((part) => {
      if (part.startsWith('<')) {
        if (/^<style\b/i.test(part)) insideStyle = true;
        else if (/^<\/style>/i.test(part)) insideStyle = false;
        else if (/^<pre\b/i.test(part)) insidePre = true;
        else if (/^<\/pre>/i.test(part)) insidePre = false;
        else if (/^<code\b/i.test(part)) insideCode = true;
        else if (/^<\/code>/i.test(part)) insideCode = false;
        return part;
      }
      if (insideStyle || insidePre || insideCode || !part) return part;

      if (hasStructuralHtml && /^\s+$/.test(part)) {
        return part;
      }

      if (!hasStructuralHtml) {
        return formatBlockMarkdownHtml(part, alreadyEscaped);
      }

      const trimmedLead = part.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\n+$/, '');
      if (!trimmedLead) return '';
      return formatInlineMarkdownHtml(trimmedLead, alreadyEscaped).replace(/\n/g, '<br />');
    })
    .join('');
}

export interface ProcessedRisuMessage {
  html: string;
  backgroundHtml: string;
  plainText: string;
  hasRichUiOrAssets: boolean;
  mutatedVars: Record<string, string>;
}

/**
 * Complete RisuAI / PocketRisu display pipeline:
 * 1) Balanced AST CBS evaluation (`#when`, `#if`, `#if_pure`, `{{firstmsgindex}}`, `{{setvar}}`, `{{getglobalvar}}`)
 * 2) Card + Module + Preset `editdisplay` Regex scripts
 * 3) Second-pass CBS evaluation (resolves `{{raw::...}}` / `{{img::...}}` / `{{#when}}` emitted by regex!)
 * 4) Visual fallback for bracket directives (`[[Place:office:day]]`, `[[SFX:...]]`)
 * 5) Optional `removedQuotes` & `hideAllImages` card display filters + strict HTML/CSS sanitization
 */
export function processRisuDisplayContent(
  rawText: string,
  card: CharacterCard | undefined,
  regexScripts: RegexScript[],
  userName: string,
  extraCtx?: {
    messageIndex?: number;
    lastMessageId?: number;
    firstMsgIndex?: number;
    role?: string;
    charxEnabled?: boolean;
    toggleValues?: Record<string, string>;
    scriptState?: Record<string, string>;
    personaDesc?: string;
    authorNote?: string;
    lastMessageText?: string;
    prevCharChat?: string;
    prevUserChat?: string;
  }
): ProcessedRisuMessage {
  const assets = card?.assets || [];
  const hideAllImages = Boolean(card?.hideAllImages);
  const vars: Record<string, string> = {
    ...(card?.risuVars || {}),
    ...(extraCtx?.charxEnabled === false ? {} : card?.moduleToggleValues || {}),
    ...(extraCtx?.scriptState || {}),
    ...(extraCtx?.toggleValues || {}),
  };
  for (const [k, v] of Object.entries({ ...vars })) {
    if (!k.startsWith('toggle_')) {
      vars[`toggle_${k}`] = v;
    }
  }

  const cbsCtx: CbsEvalContext = {
    charName: card?.nickname?.trim() || card?.name || '캐릭터',
    userName: userName || '사용자',
    assets,
    vars,
    tempVars: {},
    messageIndex: extraCtx?.messageIndex ?? 0,
    lastMessageId: extraCtx?.lastMessageId ?? 0,
    firstMsgIndex: extraCtx?.firstMsgIndex ?? 0,
    role: extraCtx?.role || 'char',
    card,
    personaDesc: extraCtx?.personaDesc,
    authorNote: extraCtx?.authorNote,
    lastMessageText: extraCtx?.lastMessageText,
    prevCharChat: extraCtx?.prevCharChat,
    prevUserChat: extraCtx?.prevUserChat,
    hideAllImages,
  };

  // Pass 1: Pre-regex CBS (evaluates {{firstmsgindex}}, {{#when}}, {{user}}, {{char}}, variables)
  let working = evaluateRisuCbs(rawText, cbsCtx);

  // Pass 2: Apply editdisplay regex scripts
  working = applyRegexScripts(working, regexScripts, 'editdisplay');

  // Pass 3: Post-regex CBS (resolves {{raw::...}}, {{img::...}}, or {{#when}} inserted by regex scripts!)
  working = evaluateRisuCbs(working, cbsCtx);

  if (card?.removedQuotes) {
    working = working
      .split(/(<[^>]*>)/g)
      .map((part) => (part.startsWith('<') ? part : part.replace(/[“”"]/g, '')))
      .join('');
  }

  // Pass 4: Handle remaining RisuAI bracket directives such as [[Place:office:day]], [[Yunha:sleepy]], [[SFX:드르륵!]]
  let replacedDirectives = false;
  working = working.replace(/\[\[([^\[\]\n]{1,80})\]\]/g, (_, inner: string) => {
    replacedDirectives = true;
    const trimmed = inner.trim();

    if (/^sfx\s*[:|]/i.test(trimmed)) {
      const sfxText = trimmed.replace(/^sfx\s*[:|]\s*/i, '').trim();
      return `<div class="kora-sfx-wrap"><span class="kora-sfx">${escapeHtml(sfxText)}</span></div>`;
    }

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
    if (!hideAllImages) {
      for (const cand of candidates) {
        matchedAsset = resolveRisuAsset(cand, assets);
        if (matchedAsset) break;
      }
    }

    if (matchedAsset && matchedAsset.type.startsWith('image/')) {
      const safeSrc = sanitizeSafeMediaUrl(matchedAsset.dataUrl);
      if (safeSrc) {
        const isBg = /^place$|^bg$|^scene$|^location$/i.test(segments[0] || '');
        const caption = segments.length > 1 ? segments.slice(isBg ? 1 : 0).join(' · ') : trimmed;
        return `<figure class="kora-asset-card ${isBg ? 'kora-asset-bg' : 'kora-asset-portrait'}"><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(caption)}" /><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
      }
    }

    if (matchedAsset && matchedAsset.type.startsWith('audio/')) {
      const safeSrc = sanitizeSafeMediaUrl(matchedAsset.dataUrl);
      if (safeSrc) {
        return `<div class="kora-cue-wrap"><span class="kora-cue">${escapeHtml(trimmed)}</span><audio class="kora-asset-audio" src="${escapeHtml(safeSrc)}" controls></audio></div>`;
      }
    }

    const cleanLabel = segments
      .filter((s) => !/^place$|^bg$/i.test(s))
      .join(' · ');
    return `<div class="kora-cue-wrap"><span class="kora-cue">${escapeHtml(cleanLabel || trimmed)}</span></div>`;
  });

  if (hideAllImages) {
    working = working.replace(/<img\b[^>]*>/gi, '');
    working = working.replace(/<video\b[^>]*>[\s\S]*?<\/video>/gi, '');
  }

  working = working.trim();

  const hasHtmlMarkup = /<[a-z][\s\S]*>/i.test(working);
  const hasStructuralHtml = /<(?:div|section|article|header|footer|main|nav|aside|table|style|figure|details|ul|ol|dl)\b/i.test(
    working
  );
  const hasCardBgHtml = Boolean(card?.backgroundHTML?.trim());
  const hasRichUiOrAssets = hasHtmlMarkup || replacedDirectives || hasCardBgHtml;

  const formattedHtml = hasHtmlMarkup
    ? formatNarrativeSegments(working, hasStructuralHtml, false)
    : formatNarrativeSegments(escapeHtml(working), false, true);
  const safeHtml = sanitizeRisuHtml(formattedHtml);

  const plainText = (hasHtmlMarkup
    ? working
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|figure|figcaption|li|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    : working
  )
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
    mutatedVars: vars,
  };
}
