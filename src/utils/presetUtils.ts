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

export function buildChatStyleRuleBlocks(
  settings: Pick<EngineSettings, 'chatTextColors' | 'preventUserImpersonation'>
): string[] {
  const blocks: string[] = [];
  if (settings.chatTextColors?.enabled !== false) {
    blocks.push(CHAT_OUTPUT_STYLE_PROMPT_BLOCK);
  }
  if (settings.preventUserImpersonation !== false) {
    blocks.push(PREVENT_USER_IMPERSONATION_PROMPT_BLOCK);
  }
  return blocks;
}
