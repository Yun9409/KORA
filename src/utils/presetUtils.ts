import type { EngineSettings, RisuPreset } from '../types/studio';
import { evaluateRisuCbs } from './risuRenderer';
import { parseMultiSelectIndices } from './risupCodec';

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
 * Merges a RisuP preset's samplingOverrides onto global EngineSettings when present.
 * Used uniformly across ChatWorkspace, GroupChatView, and CharacterWorkshopView.
 */
export function applyPresetSampling(
  settings: EngineSettings,
  preset?: RisuPreset | null
): EngineSettings {
  const ov = preset?.samplingOverrides;
  if (!ov) return settings;
  const next: EngineSettings = { ...settings };
  if (typeof ov.temperature === 'number' && Number.isFinite(ov.temperature)) {
    next.temperature = ov.temperature;
  }
  if (typeof ov.topP === 'number' && Number.isFinite(ov.topP)) {
    next.topP = ov.topP;
  }
  if (typeof ov.repeatPenalty === 'number' && Number.isFinite(ov.repeatPenalty)) {
    next.repeatPenalty = ov.repeatPenalty;
  }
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
      vars: { ...vars },
      role: 'system',
      globalNote: preset.postHistory || '',
      modelName: ctx?.modelName || '',
      maxContext: ctx?.maxContext || 8192,
    }).trim();

  const evaluatedBlocks = (preset.promptBlocks || [])
    .filter((b) => b.enabled && b.content.trim())
    .map((b) => evalCbs(b.content))
    .filter(Boolean);

  const activeToggles = (preset.toggles || [])
    .filter(
      (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
    )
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

  const parts = [
    evaluatedBlocks.length > 0
      ? evaluatedBlocks.join('\n\n')
      : evalCbs(preset.systemTemplate || ''),
    evaluatedBlocks.length === 0 && activeToggles
      ? `[활성화된 프리셋 설정]\n${activeToggles}`
      : '',
    evalCbs(preset.postHistory || ''),
  ].filter(Boolean);

  return parts.join('\n\n').slice(0, 6000);
}

/**
 * Extracts a JSON object or array from an LLM response that may include markdown code fences or prose.
 */
export function extractJsonFromLlm<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Try finding outermost object or array brackets
    const firstObj = candidate.indexOf('{');
    const lastObj = candidate.lastIndexOf('}');
    const firstArr = candidate.indexOf('[');
    const lastArr = candidate.lastIndexOf(']');

    const trySlice = (start: number, end: number) => {
      if (start < 0 || end <= start) return null;
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    };

    if (firstArr >= 0 && (firstObj < 0 || firstArr < firstObj)) {
      const arrResult = trySlice(firstArr, lastArr);
      if (arrResult !== null) return arrResult;
    }
    const objResult = trySlice(firstObj, lastObj);
    if (objResult !== null) return objResult;

    const fallbackArr = trySlice(firstArr, lastArr);
    if (fallbackArr !== null) return fallbackArr;

    throw new Error('AI 응답에서 JSON 구조를 해석하지 못했습니다. 다시 시도해 주세요.');
  }
}
