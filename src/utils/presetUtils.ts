import type { EngineSettings, PresetSamplingOverrides, RisuPreset } from '../types/studio';
import { evaluateRisuCbs } from './risuRenderer';
import { parseMultiSelectIndices } from './risupCodec';

function toFiniteSamplingNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function roundSampling(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function clampSampling(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function normalizeTemperature(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined) return undefined;
  let v = num;
  if (v > 2 && v <= 200) v = v / 100;
  else if (v > 200) v = v / 1000;
  return roundSampling(clampSampling(v, 0.0, 2.0));
}

export function normalizeRepetitionPenalty(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined || num <= 0) return undefined;
  const v = num > 10 ? num / 100 : num;
  return roundSampling(clampSampling(v, 0.01, 2.0));
}

export function normalizeTopP(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined || num <= 0) return undefined;
  let v = num;
  if (v > 1 && v <= 100) v = v / 100;
  else if (v > 100) v = v / 1000;
  return roundSampling(clampSampling(v, 0.01, 1.0));
}

export function normalizeMinP(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined || num <= 0) return undefined;
  const v = num > 1 ? num / 100 : num;
  return roundSampling(clampSampling(v, 0.01, 1.0));
}

export function normalizePenalty(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined) return undefined;
  const v = Math.abs(num) > 2 ? num / 100 : num;
  return roundSampling(clampSampling(v, -2.0, 2.0));
}

export function normalizeTopK(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined || num <= 0) return undefined;
  const n = Math.round(num);
  return n >= 1 ? n : undefined;
}

export function normalizeMaxTokens(raw: unknown): number | undefined {
  const num = toFiniteSamplingNumber(raw);
  if (num === undefined || num <= 0) return undefined;
  return Math.min(200000, Math.max(1, Math.round(num)));
}

export function normalizePresetSamplingOverrides(
  raw?: PresetSamplingOverrides | Record<string, unknown> | null
): PresetSamplingOverrides | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const out: PresetSamplingOverrides = {};

  const temperature = normalizeTemperature(src.temperature);
  if (temperature !== undefined) out.temperature = temperature;

  const topP = normalizeTopP(src.topP ?? src.top_p);
  if (topP !== undefined) out.topP = topP;

  const topKNum = toFiniteSamplingNumber(src.topK ?? src.top_k);
  if (topKNum !== undefined) {
    out.topK = topKNum <= 0 ? 0 : normalizeTopK(topKNum);
  }

  const minPNum = toFiniteSamplingNumber(src.minP ?? src.min_p);
  if (minPNum !== undefined) {
    out.minP = minPNum <= 0 ? 0 : normalizeMinP(minPNum);
  }

  const repNum = toFiniteSamplingNumber(
    src.repeatPenalty ?? src.repetition_penalty ?? src.rep_pen
  );
  if (repNum !== undefined) {
    out.repeatPenalty = repNum <= 0 ? 0 : normalizeRepetitionPenalty(repNum);
  }

  const frequencyPenalty = normalizePenalty(src.frequencyPenalty ?? src.frequency_penalty);
  if (frequencyPenalty !== undefined) out.frequencyPenalty = frequencyPenalty;

  const presencePenalty = normalizePenalty(src.presencePenalty ?? src.presence_penalty);
  if (presencePenalty !== undefined) out.presencePenalty = presencePenalty;

  const maxTokens = normalizeMaxTokens(src.maxTokens ?? src.max_tokens ?? src.maxResponse);
  if (maxTokens !== undefined) out.maxTokens = maxTokens;

  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizePreset(
  preset: RisuPreset,
  options?: { captureOriginalIfMissing?: boolean }
): RisuPreset {
  const samplingOverrides = normalizePresetSamplingOverrides(preset.samplingOverrides);
  const originalSamplingOverrides =
    preset.originalSamplingOverrides !== undefined
      ? normalizePresetSamplingOverrides(preset.originalSamplingOverrides)
      : options?.captureOriginalIfMissing && samplingOverrides
        ? { ...samplingOverrides }
        : undefined;

  return {
    ...preset,
    samplingOverrides,
    originalSamplingOverrides,
  };
}

export function normalizePresetList(
  presets: RisuPreset[],
  options?: { captureOriginalIfMissing?: boolean }
): RisuPreset[] {
  return presets.map((p) => normalizePreset(p, options));
}

export interface NormalizedRemoteSamplingPayload {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  min_p?: number;
  repetition_penalty?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  max_tokens?: number;
}

export function buildNormalizedRemoteSamplingPayload(
  settings: Pick<
    EngineSettings,
    | 'temperature'
    | 'topP'
    | 'topK'
    | 'minP'
    | 'repeatPenalty'
    | 'frequencyPenalty'
    | 'presencePenalty'
    | 'maxTokens'
  >,
  options?: { includeExtended?: boolean }
): NormalizedRemoteSamplingPayload {
  const payload: NormalizedRemoteSamplingPayload = {};

  const temperature = normalizeTemperature(settings.temperature);
  if (temperature !== undefined) payload.temperature = temperature;

  const topP = normalizeTopP(settings.topP);
  if (topP !== undefined) payload.top_p = topP;

  const frequencyPenalty = normalizePenalty(settings.frequencyPenalty);
  if (frequencyPenalty !== undefined && frequencyPenalty !== 0) {
    payload.frequency_penalty = frequencyPenalty;
  }

  const presencePenalty = normalizePenalty(settings.presencePenalty);
  if (presencePenalty !== undefined && presencePenalty !== 0) {
    payload.presence_penalty = presencePenalty;
  }

  if (options?.includeExtended) {
    const topK = normalizeTopK(settings.topK);
    if (topK !== undefined) payload.top_k = topK;

    const minP = normalizeMinP(settings.minP);
    if (minP !== undefined) payload.min_p = minP;

    const repeatPenalty = normalizeRepetitionPenalty(settings.repeatPenalty);
    if (repeatPenalty !== undefined && repeatPenalty !== 1) {
      payload.repetition_penalty = repeatPenalty;
    }
  }

  const maxTokens = normalizeMaxTokens(settings.maxTokens);
  if (maxTokens !== undefined) payload.max_tokens = maxTokens;

  return payload;
}

/**
 * Resolves the active RisuP preset across all Kora views.
 * Returns null when activePresetId is empty ('') so presets can be cleanly turned off.
 */
export function resolveActivePreset(
  presets: RisuPreset[],
  activePresetId: string
): RisuPreset | null {
  if (!activePresetId) return null;
  return presets.find((p) => p.id === activePresetId) || null;
}

/**
 * Merges a RisuP preset's normalized samplingOverrides onto global EngineSettings when present.
 * Used uniformly across ChatWorkspace, GroupChatView, and CharacterWorkshopView.
 */
export function applyPresetSampling(
  settings: EngineSettings,
  preset?: RisuPreset | null
): EngineSettings {
  const ov = normalizePresetSamplingOverrides(preset?.samplingOverrides);
  if (!ov) return settings;
  const next: EngineSettings = { ...settings };
  if (ov.temperature !== undefined) next.temperature = ov.temperature;
  if (ov.topP !== undefined) next.topP = ov.topP;
  if (ov.topK !== undefined) next.topK = ov.topK;
  if (ov.minP !== undefined) next.minP = ov.minP;
  if (ov.repeatPenalty !== undefined) next.repeatPenalty = ov.repeatPenalty;
  if (ov.frequencyPenalty !== undefined) next.frequencyPenalty = ov.frequencyPenalty;
  if (ov.presencePenalty !== undefined) next.presencePenalty = ov.presencePenalty;
  if (ov.maxTokens !== undefined) next.maxTokens = ov.maxTokens;
  return next;
}

/**
 * Compiles a RisuPreset's active system template, prompt blocks, toggles, and postHistory
 * into a clean reusable instruction block for AI features (e.g. Character/Lorebook Workshop).
 */
export function buildPresetGuidanceText(
  preset?: RisuPreset | null,
  ctx?: {
    charName?: string;
    userName?: string;
    modelName?: string;
    maxContext?: number;
  }
): string {
  if (!preset) return '';

  const vars: Record<string, string> = { ...(preset.toggleValues || {}) };
  for (const t of preset.toggles || []) {
    if (!t.key) continue;
    if (t.kind === 'select' || t.kind === 'text' || t.kind === 'number') {
      if (vars[t.key] === undefined) vars[t.key] = t.value ?? '0';
    } else if (t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption') {
      if (vars[t.key] === undefined) vars[t.key] = t.enabled ? '1' : '0';
    }
  }

  const evalCbs = (raw: string) =>
    evaluateRisuCbs(raw, {
      charName: ctx?.charName || '캐릭터',
      userName: ctx?.userName || '사용자',
      assets: [],
      vars,
      role: 'system',
      globalNote: preset.postHistory || '',
      modelName: ctx?.modelName || '',
      maxContext: ctx?.maxContext || 8192,
    }).trim();

  const evaluatedBlocks = (preset.promptBlocks || [])
    .filter((b) => b.enabled && b.content.trim())
    .map((b) => evalCbs(b.content))
    .filter(Boolean);

  const extraToggles = (preset.toggles || [])
    .filter(
      (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
    )
    .filter((t) => !(evaluatedBlocks.length > 0 && t.promptBlockId))
    .filter((t) => {
      if (t.kind === 'select') return Boolean(t.value && t.value !== '0');
      if (t.kind === 'text' || t.kind === 'number') {
        return Boolean((t.value || '').trim());
      }
      return t.enabled;
    })
    .map((t) => {
      if (t.kind === 'select' && t.options) {
        const picked = parseMultiSelectIndices(t.value || '0', t.options.length)
          .map((idxStr) => t.options?.[Number(idxStr)] || idxStr)
          .join(', ');
        return `- [${t.label}] ${picked}`;
      }
      if (t.kind === 'text' || t.kind === 'number') {
        return `- [${t.label}] ${t.value || ''}`;
      }
      return `- [${t.label}] ${t.promptSnippet}`;
    })
    .join('\n');

  const sysTplEvaluated = evalCbs(preset.systemTemplate || '');
  const primaryBlockBody = evaluatedBlocks.join('\n\n');
  const mainSection =
    evaluatedBlocks.length > 0
      ? sysTplEvaluated &&
        !primaryBlockBody.includes(sysTplEvaluated) &&
        !(preset.promptBlocks || []).some((b) => b.content.trim() === (preset.systemTemplate || '').trim())
        ? `${sysTplEvaluated}\n\n${primaryBlockBody}`
        : primaryBlockBody
      : sysTplEvaluated;

  const parts = [
    mainSection,
    extraToggles ? `[활성화된 프리셋 설정]\n${extraToggles}` : '',
    evalCbs(preset.postHistory || ''),
  ].filter(Boolean);

  return parts.join('\n\n').slice(0, 6000);
}

export interface ExtractJsonOptions {
  expectArray?: boolean;
  debugLabel?: string;
}

function stripLlmNoise(rawText: string): { primary: string; fencedCandidates: string[] } {
  let text = (rawText || '').replace(/^\uFEFF/, '').trim();
  // Remove closed <think>...</think> and <thought>...</thought> blocks
  text = text.replace(/<(think|thought)>[\s\S]*?<\/\1>/gi, '').trim();
  // If an unclosed <think>/<thought> tag remains, drop only the opening tag so embedded JSON is still scannable
  text = text.replace(/^<(think|thought)>\s*/i, '').trim();

  const fencedCandidates: string[] = [];
  const fenceRegex = /```(?:json|jsonc|javascript|js)?\s*\r?\n?([\s\S]*?)(?:\r?\n?```|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    const inner = (match[1] || '').trim();
    if (inner) fencedCandidates.push(inner);
    if (fencedCandidates.length >= 4) break;
  }

  let primary = text;
  if (/^```(?:json|jsonc|javascript|js)?\b/i.test(primary)) {
    primary = primary
      .replace(/^```(?:json|jsonc|javascript|js)?[ \t]*\r?\n?/i, '')
      .replace(/\r?\n?```\s*$/, '')
      .trim();
  }

  return { primary, fencedCandidates };
}

function collectJsonSpans(
  text: string,
  expectArray: boolean
): Array<{ slice: string; complete: boolean }> {
  const objStarts: number[] = [];
  const arrStarts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' && objStarts.length < 12) objStarts.push(i);
    else if (ch === '[' && arrStarts.length < 12) arrStarts.push(i);
    if (objStarts.length >= 12 && arrStarts.length >= 12) break;
  }

  const orderedStarts = expectArray
    ? [...arrStarts, ...objStarts]
    : [...objStarts, ...arrStarts];

  const spans: Array<{ slice: string; complete: boolean }> = [];
  const seen = new Set<string>();

  for (const start of orderedStarts) {
    const stack: Array<'{' | '['> = [];
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    let invalid = false;

    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        stack.push(ch);
      } else if (ch === '}' || ch === ']') {
        const expected = ch === '}' ? '{' : '[';
        if (stack.length === 0 || stack[stack.length - 1] !== expected) {
          invalid = true;
          break;
        }
        stack.pop();
        if (stack.length === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (invalid) continue;
    const slice = endIdx >= start ? text.slice(start, endIdx + 1) : text.slice(start);
    if (!slice || seen.has(slice)) continue;
    seen.add(slice);
    spans.push({ slice, complete: endIdx >= start });
  }

  return spans;
}

function sanitizeJsonCandidate(input: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;
  const len = input.length;

  const peekNextMeaningfulChar = (fromIdx: number): string => {
    let idx = fromIdx;
    while (idx < len) {
      const c = input[idx];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        idx += 1;
        continue;
      }
      if (c === '/' && input[idx + 1] === '/') {
        idx += 2;
        while (idx < len && input[idx] !== '\n') idx += 1;
        continue;
      }
      if (c === '/' && input[idx + 1] === '*') {
        const close = input.indexOf('*/', idx + 2);
        idx = close >= 0 ? close + 2 : len;
        continue;
      }
      return c;
    }
    return '';
  };

  for (let i = 0; i < len; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        if (ch === '\r') {
          if (input[i + 1] === '\n') i += 1;
          out.push('\\n');
        } else if (ch === '\n') {
          out.push('\\n');
        } else if (ch === "'") {
          out.push("'");
        } else if ('"\\/bfnrt'.includes(ch)) {
          out.push('\\' + ch);
        } else if (ch === 'u') {
          const hex = input.slice(i + 1, i + 5);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out.push('\\u');
          } else {
            out.push('\\\\u');
          }
        } else {
          out.push('\\\\' + ch);
        }
        continue;
      }
      if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        out.push('"');
      } else if (ch === '\r') {
        if (input[i + 1] === '\n') i += 1;
        out.push('\\n');
      } else if (ch === '\n') {
        out.push('\\n');
      } else if (ch === '\t') {
        out.push('\\t');
      } else if (ch.charCodeAt(0) < 0x20) {
        out.push(' ');
      } else {
        out.push(ch);
      }
      continue;
    }

    // Outside string
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < len && input[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      const close = input.indexOf('*/', i + 2);
      if (close >= 0) {
        i = close + 1;
        continue;
      }
      break;
    }
    if (ch === '"') {
      inString = true;
      out.push('"');
      continue;
    }
    if (ch === ',') {
      const next = peekNextMeaningfulChar(i + 1);
      if (next === '}' || next === ']' || next === '') {
        continue;
      }
    }
    out.push(ch);
  }

  if (inString && escaped) {
    out.push('\\\\');
  }
  return out.join('');
}

function scanBracketState(text: string): {
  inString: boolean;
  escaped: boolean;
  stack: Array<'{' | '['>;
  checkpoints: number[];
} {
  const stack: Array<'{' | '['> = [];
  const checkpoints: number[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.length > 0 && stack[stack.length - 1] === expected) {
        stack.pop();
        checkpoints.push(i + 1);
      }
    } else if (ch === ',') {
      checkpoints.push(i);
    }
  }

  return { inString, escaped, stack, checkpoints };
}

function buildClosedJson(prefix: string): string {
  let work = prefix.replace(/[\s,]+$/, '');
  for (let pass = 0; pass < 8; pass++) {
    const prev = work;
    work = work.replace(/[\s,]+$/, '');
    work = work.replace(
      /([:\[,]\s*)(?:t(?:r(?:u)?)?|f(?:a(?:l(?:s)?)?)?|n(?:u(?:l)?)?|-)$/,
      '$1'
    );
    work = work.replace(/(^|[{,])\s*"(?:\\.|[^"\\])*"\s*:\s*$/, '$1');
    const st = scanBracketState(work);
    if (st.stack[st.stack.length - 1] === '{') {
      work = work.replace(/(^|[{,])\s*"(?:\\.|[^"\\])*"\s*$/, '$1');
    }
    work = work.replace(/[\s,]+$/, '');
    if (work === prev) break;
  }
  const finalState = scanBracketState(work);
  const closers = finalState.stack
    .slice()
    .reverse()
    .map((b) => (b === '{' ? '}' : ']'))
    .join('');
  return work + closers;
}

function closeTruncatedJson(sanitized: string): unknown | null {
  const state = scanBracketState(sanitized);
  if (!state.inString && state.stack.length === 0) {
    try {
      const parsed = JSON.parse(sanitized);
      return typeof parsed === 'object' && parsed !== null ? parsed : null;
    } catch {
      return null;
    }
  }

  let base = sanitized;
  if (state.inString) {
    if (state.escaped && base.endsWith('\\')) {
      base = base.slice(0, -1);
    }
    base += '"';
  }

  const directClosed = buildClosedJson(base);
  try {
    const parsed = JSON.parse(directClosed);
    if (typeof parsed === 'object' && parsed !== null) return parsed;
  } catch {
    // Fall back to bounded rewind to the last clean comma or closed nested structure
  }

  const { checkpoints } = scanBracketState(base);
  for (let i = checkpoints.length - 1, tried = 0; i >= 0 && tried < 16; i--, tried++) {
    const cut = base.slice(0, checkpoints[i]);
    const repaired = buildClosedJson(cut);
    try {
      const parsed = JSON.parse(repaired);
      if (typeof parsed === 'object' && parsed !== null) return parsed;
    } catch {
      // Keep rewinding
    }
  }

  return null;
}

function escapeLikelyInnerQuotes(input: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;
  const len = input.length;

  for (let i = 0; i < len; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        out.push(ch);
      } else if (ch === '\\') {
        escaped = true;
        out.push(ch);
      } else if (ch === '"') {
        let j = i + 1;
        while (j < len && (input[j] === ' ' || input[j] === '\t' || input[j] === '\r' || input[j] === '\n')) {
          j += 1;
        }
        const next = j < len ? input[j] : '';
        if (next === ':' || next === ',' || next === '}' || next === ']' || next === '') {
          inString = false;
          out.push('"');
        } else {
          out.push('\\"');
        }
      } else {
        out.push(ch);
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    }
    out.push(ch);
  }
  return out.join('');
}

function tryParseWithRepairs(candidate: string): { value: unknown | null; lastError: string } {
  let lastError = '유효한 JSON 객체/배열을 찾지 못했습니다.';

  const tryDirect = (src: string): unknown | null => {
    try {
      const parsed = JSON.parse(src);
      return typeof parsed === 'object' && parsed !== null ? parsed : null;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return null;
    }
  };

  const direct = tryDirect(candidate);
  if (direct !== null) return { value: direct, lastError };

  const sanitized = sanitizeJsonCandidate(candidate);
  const afterSanitize = tryDirect(sanitized);
  if (afterSanitize !== null) return { value: afterSanitize, lastError };

  const afterTruncRepair = closeTruncatedJson(sanitized);
  if (afterTruncRepair !== null) return { value: afterTruncRepair, lastError };

  const innerQuoteFixed = sanitizeJsonCandidate(escapeLikelyInnerQuotes(candidate));
  const afterQuoteFix = tryDirect(innerQuoteFixed) ?? closeTruncatedJson(innerQuoteFixed);
  if (afterQuoteFix !== null) return { value: afterQuoteFix, lastError };

  return { value: null, lastError };
}

/**
 * Extracts and repairs a JSON object or array from an LLM response that may include
 * think tags, markdown code fences, surrounding prose, trailing commas, unescaped newlines/quotes,
 * or token-limit truncation.
 */
export function extractJsonFromLlm<T>(
  rawText: string,
  options?: ExtractJsonOptions
): T {
  const raw = typeof rawText === 'string' ? rawText : '';
  if (!raw.trim()) {
    console.error('[KORA SafeJson] JSON 파싱 실패', {
      label: options?.debugLabel || 'unknown',
      reason: '빈 응답',
      rawLength: raw.length,
    });
    throw new Error('AI 응답에서 JSON 구조를 해석하지 못했습니다. 다시 시도해 주세요. (빈 응답)');
  }

  const expectArray = Boolean(options?.expectArray);
  const { primary, fencedCandidates } = stripLlmNoise(raw);
  const sources = Array.from(new Set([...fencedCandidates, primary].filter(Boolean)));
  let lastReason = 'JSON 시작 기호({ 또는 [)를 찾지 못했습니다.';

  for (const src of sources) {
    const directRes = tryParseWithRepairs(src);
    if (directRes.value !== null) {
      if (!expectArray || Array.isArray(directRes.value) || typeof directRes.value === 'object') {
        return directRes.value as T;
      }
    }
    if (directRes.lastError) lastReason = directRes.lastError;

    const spans = collectJsonSpans(src, expectArray);
    for (const span of spans) {
      const spanRes = tryParseWithRepairs(span.slice);
      if (spanRes.value !== null) {
        return spanRes.value as T;
      }
      if (spanRes.lastError) lastReason = spanRes.lastError;
    }
  }

  const conciseReason = lastReason.slice(0, 120);
  console.error('[KORA SafeJson] JSON 파싱 실패', {
    label: options?.debugLabel || 'unknown',
    reason: conciseReason,
    rawLength: raw.length,
    rawHead: raw.slice(0, 600),
    rawTail: raw.slice(-300),
  });
  throw new Error(
    `AI 응답에서 JSON 구조를 해석하지 못했습니다. 다시 시도해 주세요. (${conciseReason})`
  );
}

export const CHAT_OUTPUT_STYLE_PROMPT_BLOCK = `[출력 형식 및 문체 규칙]
모든 응답은 아래 5가지 서술 요소를 상황에 맞게 조합하여 작성하십시오.

1. 일반 서술 (기호 없음): 배경 묘사, 상황 설명, 객관적 서술 (3인칭 관찰자 시점 문어체 평서형: ~했다, ~한다)
2. 행동 및 지문 (*별표 한 쌍*): 인물의 표정, 시선, 몸짓, 행동 묘사 (예: *그녀는 천천히 고개를 들어 미소 지었다.*)
3. 대사 ("큰따옴표"): 인물이 소리 내어 하는 말 (예: "오래 기다렸지? 이제 바로 시작하자.")
4. 속마음 ('작은따옴표'): 인물의 내면 독백, 드러내지 않는 생각 (예: '오늘 대화는 꼭 기억해 두어야겠어.')
5. 핵심 강조 (**굵은 별표 두 쌍**): 장면의 결정적 단어, 사물, 감정의 핵심 포인트에만 절제하여 사용 (예: **중요한 약속**이었다.)

[배치 및 중첩 금지 원칙]
- 중첩 금지: 각 기호(*...*, "...", '...', **...**)는 서로 겹치거나 감싸지 않도록 완전히 분리하여 닫으십시오. (예: *"대사"* 또는 "대사 *행동*" 형태로 한 기호 안에 다른 기호를 넣지 말 것)
- 유연한 교차와 반복: 매 턴마다 [서술 → 행동 → 대사 → 속마음] 순서를 기계적으로 반복하지 마십시오. 장면의 호흡에 따라 대사와 행동을 여러 번 주고받거나, 대사 사이에 짧은 행동과 속마음을 끼워 넣는 등 형식을 자유롭게 섞고 반복하여 입체적으로 연출하십시오. (단, 동일한 내용이나 문장을 반복하지는 마십시오.)`;

export const PREVENT_USER_IMPERSONATION_PROMPT_BLOCK = `[사용자(USER) 사칭 및 대리 서술 절대 금지 원칙]
- 오직 당신이 연기하는 캐릭터의 시점, 대사, 행동, 표정, 내면 심리만 서술하십시오.
- 사용자(User / 플레이어)의 대사, 행동, 표정, 시선, 감정, 속마음, 향후 선택이나 반응을 절대 대신 작성하거나 추측하여 묘사하지 마십시오.
- 직전 턴에 사용자가 입력한 대사나 행동을 그대로 되풀이하거나 요약·앵무새처럼 반복하지 말고, 사용자의 행동에 대한 캐릭터 자신의 반응과 다음 전개만 이어가십시오.
- 장면의 주도권과 다음 행동의 결정권은 항상 사용자에게 넘긴 채 응답을 마무리하십시오.`;

export const CHAT_OUTPUT_STYLE_PROMPT_BLOCK_COMPACT = `[출력 형식 및 문체 규칙]
- 일반 서술(3인칭 평서형), *행동/지문*, "대사", '속마음', **강조** 기호를 서로 겹치지 않게 분리해 교차 작성하십시오.
- 동일 문장이나 전개 패턴을 기계적으로 반복하지 마십시오.`;

export const PREVENT_USER_IMPERSONATION_PROMPT_BLOCK_COMPACT = `[USER 사칭 방지]
- 오직 담당 캐릭터의 시점·대사·행동·내면만 작성하십시오.
- 사용자(User)의 대사·행동·감정·생각·선택을 대신 서술하거나 직전 사용자 입력을 그대로 되풀이하지 마십시오.`;

export function buildChatStyleRuleBlocks(
  settings: Pick<EngineSettings, 'chatTextColors' | 'preventUserImpersonation'>,
  options?: { compact?: boolean }
): string[] {
  const blocks: string[] = [];
  const compact = Boolean(options?.compact);
  if (settings.chatTextColors?.enabled !== false) {
    blocks.push(
      compact ? CHAT_OUTPUT_STYLE_PROMPT_BLOCK_COMPACT : CHAT_OUTPUT_STYLE_PROMPT_BLOCK
    );
  }
  if (settings.preventUserImpersonation !== false) {
    blocks.push(
      compact
        ? PREVENT_USER_IMPERSONATION_PROMPT_BLOCK_COMPACT
        : PREVENT_USER_IMPERSONATION_PROMPT_BLOCK
    );
  }
  return blocks;
}
