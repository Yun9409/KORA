import type {
  CharacterCard,
  GroupWorldview,
  LorebookCategory,
  LorebookEntry,
} from '../types/studio';
import { extractJsonFromLlm } from './presetUtils';
import type { UnifiedRagResult } from './unifiedRagEngine';
import { sanitizeBaseVisualTags } from './workshopRag';

export interface CopilotCharacterPatch {
  mode: 'update' | 'create';
  name?: string;
  subtitle?: string;
  tags?: string[];
  personality?: string;
  description?: string;
  scenario?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  mesExample?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creatorNotes?: string;
  visualAppearance?: string;
  visualOutfits?: Array<{ name: string; prompt: string }>;
}

export interface CopilotWorldviewPatch {
  mode: 'update' | 'create';
  name?: string;
  description?: string;
  scenario?: string;
}

export interface CopilotLoreProposal {
  tempId: string;
  target: 'character' | 'worldview';
  action: 'add' | 'update';
  targetEntryId?: string;
  name: string;
  category: LorebookCategory;
  keys: string[];
  aliases: string[];
  content: string;
  alwaysActive: boolean;
}

export interface CopilotConflictWarning {
  id: string;
  severity: 'warn' | 'info';
  target: 'character' | 'worldview' | 'lorebook';
  title: string;
  detail: string;
  sourceTitle?: string;
}

export interface WorkshopCopilotProposal {
  id: string;
  summary: string;
  character?: CopilotCharacterPatch;
  worldview?: CopilotWorldviewPatch;
  lorebooks?: CopilotLoreProposal[];
  conflicts: CopilotConflictWarning[];
}

export type CopilotResponseIssue = 'empty' | 'refusal' | 'parse_error' | 'error';

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  proposal?: WorkshopCopilotProposal;
  ragResult?: UnifiedRagResult | null;
  appliedSections?: Record<string, boolean>;
  issueKind?: CopilotResponseIssue;
  issueDetail?: string;
}

export interface CopilotUndoSnapshot {
  label: string;
  targetCharBefore?: CharacterCard;
  targetWorldviewBefore?: GroupWorldview;
  createdCharId?: string;
  createdWorldviewId?: string;
}

export interface CopilotParsedResponse {
  reply: string;
  proposal?: WorkshopCopilotProposal;
  partialPatch: boolean;
  needsRetry: boolean;
}

const VALID_CATEGORIES = new Set<LorebookCategory>([
  'character',
  'location',
  'faction',
  'event',
  'rule',
  'general',
]);

function coerceStr(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

function coerceStrAllowEmpty(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim();
  return undefined;
}

function coerceStrList(v: unknown): string[] | undefined {
  if (Array.isArray(v)) {
    const arr = v.map((x) => String(x ?? '').trim()).filter(Boolean);
    return arr.length > 0 ? arr : undefined;
  }
  if (typeof v === 'string') {
    const arr = v
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return arr.length > 0 ? arr : undefined;
  }
  return undefined;
}

function normalizeLoreCategory(v: unknown): LorebookCategory {
  if (typeof v === 'string') {
    const low = v.trim().toLowerCase() as LorebookCategory;
    if (VALID_CATEGORIES.has(low)) return low;
    if (/인물|character|npc|person/i.test(low)) return 'character';
    if (/장소|지역|location|place/i.test(low)) return 'location';
    if (/세력|집단|조직|faction|group/i.test(low)) return 'faction';
    if (/사건|역사|event|history/i.test(low)) return 'event';
    if (/규칙|설정|rule|system/i.test(low)) return 'rule';
  }
  return 'general';
}

export function buildCopilotSystemPrompt(params: {
  mode: 'update' | 'create';
  outputLanguage: string;
  hasActiveProposal: boolean;
}): string {
  const { mode, outputLanguage, hasActiveProposal } = params;
  return [
    '당신은 캐릭터·세계관·로어북을 함께 설계하고 다듬는 대화형 [AI 공방 상담사]입니다.',
    '먼저 <unified_rag_context>와 <current_state>를 확인해 기존 설정·로어북·장기기억과 모순되지 않도록 파악하세요.',
    '사용자의 의도를 파악해 아래 두 가지 중 적절한 형태로 응답하세요:',
    '1) 기획/질문/상담 단계: reply에 방향성, 선택지, 구체적 제안을 친절히 설명하세요 (초안이 필요하면 proposal 포함).',
    '2) 생성/수정 요청 단계: reply에 간결한 요약 설명을 담고, proposal에 구조화된 변경안을 작성하세요.',
    hasActiveProposal
      ? [
          '[부분 수정 핵심 규칙]',
          '- 직전 <active_proposal>이 존재합니다. 사용자가 특정 항목이나 방향만 수정을 요청했다면 전체를 갈아엎지 말고 지적된 영역/필드/로어북 항목만 수정해 proposal에 담고 partialPatch: true로 반환하세요.',
          '- 수정 요청과 무관한 필드·항목은 proposal에서 생략하거나 기존과 동일하게 유지하세요.',
        ].join('\n')
      : mode === 'create'
        ? '새 캐릭터 기획 모드입니다. character.mode는 "create"로 지정하세요.'
        : '현재 캐릭터 편집 모드입니다. character.mode는 "update"로 지정하고, 사용자가 요청한 부분 위주로 정밀하게 제안하세요.',
    '기존 설정(특히 <unified_rag_context> 내 핵심/로어/장기기억)과 충돌하거나 모순되는 점이 발견되면 conflicts 배열에 명확히 보고하세요.',
    `출력 언어: ${outputLanguage} (단, visualAppearance와 visualOutfits[].prompt는 이미지 모델용 간결한 영문 태그만 사용하세요).`,
    '대사와 지문에는 {{char}}, {{user}} 매크로를 자연스럽게 활용하세요.',
    '[출력 JSON 형식 엄수]',
    '- 마크다운 코드블록(```)이나 바깥 서문 없이 반드시 유효한 단일 JSON 객체({ ... })만 출력하세요.',
    '- 문자열 내부 큰따옴표(")는 \\", 줄바꿈은 \\n으로 이스케이프하고 후행 쉼표를 넣지 마세요.',
    '스키마: {"reply":"사용자에게 보낼 한국어 상담/안내 메시지","partialPatch":false,"proposal":{"summary":"이번 제안의 한 줄 요약","character":{"mode":"update|create","name":"이름","subtitle":"한 줄 소개","tags":["태그1"],"personality":"성격·말투 요약","description":"외형·내면·말투·배경·관계 상세","scenario":"초기 상황","firstMessage":"첫 메시지","mesExample":"예시 대화","visualAppearance":"clean English Base tags","visualOutfits":[{"name":"의상명","prompt":"clean English outfit tags"}]},"worldview":{"mode":"update|create","name":"세계관 이름","description":"세계관 개요","scenario":"기본 시나리오"},"lorebooks":[{"target":"character|worldview","action":"add|update","targetEntryId":"수정 시 기존 ID(선택)","name":"로어북 제목","category":"character|location|faction|event|rule|general","keys":["발동 키워드"],"aliases":["별칭/동의어"],"content":"설정 본문","alwaysActive":false}]},"conflicts":[{"severity":"warn|info","target":"character|worldview|lorebook","title":"충돌 요약","detail":"구체적 충돌 사유","sourceTitle":"충돌한 기존 항목명"}]}',
  ].join('\n\n');
}

export function buildCopilotUserPrompt(params: {
  userInput: string;
  mode: 'update' | 'create';
  activeChar: CharacterCard | null;
  activeWorldview: GroupWorldview | null;
  ragBlock: string;
  history: CopilotMessage[];
  activeProposal: WorkshopCopilotProposal | null;
}): string {
  const {
    userInput,
    mode,
    activeChar,
    activeWorldview,
    ragBlock,
    history,
    activeProposal,
  } = params;

  const stateSummary = {
    mode,
    activeCharacter: activeChar
      ? {
          id: activeChar.id,
          name: activeChar.name,
          subtitle: activeChar.subtitle,
          tags: activeChar.tags,
          personality: activeChar.personality.slice(0, 260),
          descriptionPreview: activeChar.description.slice(0, 320),
          scenarioPreview: activeChar.scenario.slice(0, 200),
          lorebookEntries: activeChar.lorebook.map((l) => ({
            id: l.id,
            name: l.name,
            keys: l.keys,
            alwaysActive: Boolean(l.alwaysActive || l.constant),
          })),
        }
      : null,
    linkedWorldview: activeWorldview
      ? {
          id: activeWorldview.id,
          name: activeWorldview.name,
          description: activeWorldview.description.slice(0, 300),
          scenario: activeWorldview.scenario.slice(0, 200),
          sharedLorebookEntries: activeWorldview.lorebook.map((l) => ({
            id: l.id,
            name: l.name,
            keys: l.keys,
          })),
        }
      : null,
  };

  const recentConv = history
    .filter(
      (m) =>
        m.issueKind !== 'refusal' &&
        m.issueKind !== 'error' &&
        m.issueKind !== 'empty'
    )
    .slice(-6)
    .map((m) => `[${m.role === 'user' ? '사용자' : '상담사'}] ${m.text.slice(0, 350)}`)
    .join('\n');

  const compactProposal = activeProposal
    ? {
        summary: activeProposal.summary,
        character: activeProposal.character,
        worldview: activeProposal.worldview,
        lorebooks: (activeProposal.lorebooks || []).map((l) => ({
          tempId: l.tempId,
          target: l.target,
          action: l.action,
          name: l.name,
          category: l.category,
          keys: l.keys,
          aliases: l.aliases,
          contentPreview: l.content.slice(0, 220),
          alwaysActive: l.alwaysActive,
        })),
      }
    : null;

  return [
    `<current_state>\n${JSON.stringify(stateSummary, null, 2)}\n</current_state>`,
    ragBlock ? `<unified_rag_context>\n${ragBlock}\n</unified_rag_context>` : '',
    recentConv ? `<recent_consultation>\n${recentConv}\n</recent_consultation>` : '',
    compactProposal
      ? `<active_proposal>\n${JSON.stringify(compactProposal, null, 2)}\n</active_proposal>`
      : '',
    `<user_message>\n${userInput.trim()}\n</user_message>`,
    '위 맥락을 반영해 유효한 단일 JSON 객체({ ... })만 출력하세요.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function tryRepairTruncatedJson(raw: string): Record<string, unknown> | null {
  let text = (raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/```(?:json|jsonc)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = text.indexOf('{');
  if (firstBrace < 0) return null;
  text = text.slice(firstBrace);

  // Escape raw newlines inside quotes & strip trailing commas
  let repaired = '';
  let inStr = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) {
        repaired += ch;
        escaped = false;
      } else if (ch === '\\') {
        repaired += ch;
        escaped = true;
      } else if (ch === '"') {
        repaired += ch;
        inStr = false;
      } else if (ch === '\n') {
        repaired += '\\n';
      } else if (ch === '\r') {
        // skip
      } else if (ch === '\t') {
        repaired += '\\t';
      } else {
        repaired += ch;
      }
      continue;
    }

    if (ch === '"') {
      inStr = true;
      repaired += ch;
    } else if (ch === '{') {
      stack.push('}');
      repaired += ch;
    } else if (ch === '[') {
      stack.push(']');
      repaired += ch;
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop();
      }
      repaired += ch;
    } else {
      repaired += ch;
    }
  }

  if (inStr) repaired += '"';
  repaired = repaired.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
  while (stack.length > 0) {
    repaired += stack.pop();
  }

  try {
    const parsed = JSON.parse(repaired);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through
  }
  return null;
}

function extractPartialStringField(raw: string, field: string): string | undefined {
  const re = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 's');
  const m = re.exec(raw);
  if (!m?.[1]) return undefined;
  return m[1]
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

function normalizeCharacterPatch(
  raw: unknown,
  defaultMode: 'update' | 'create'
): CopilotCharacterPatch | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === 'create' ? 'create' : obj.mode === 'update' ? 'update' : defaultMode;

  const outfitsRaw = Array.isArray(obj.visualOutfits) ? obj.visualOutfits : undefined;
  const visualOutfits = outfitsRaw
    ? outfitsRaw
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o) => ({
          name: coerceStr(o.name) || '기본 의상',
          prompt:
            sanitizeBaseVisualTags(coerceStr(o.prompt)) ||
            coerceStr(o.prompt) ||
            '',
        }))
        .filter((o) => o.name || o.prompt)
    : undefined;

  const rawVis = coerceStr(obj.visualAppearance);
  const patch: CopilotCharacterPatch = {
    mode,
    ...(coerceStr(obj.name) ? { name: coerceStr(obj.name) } : {}),
    ...(coerceStrAllowEmpty(obj.subtitle) !== undefined
      ? { subtitle: coerceStrAllowEmpty(obj.subtitle) }
      : {}),
    ...(coerceStrList(obj.tags) ? { tags: coerceStrList(obj.tags) } : {}),
    ...(coerceStr(obj.personality) ? { personality: coerceStr(obj.personality) } : {}),
    ...(coerceStr(obj.description) ? { description: coerceStr(obj.description) } : {}),
    ...(coerceStr(obj.scenario) ? { scenario: coerceStr(obj.scenario) } : {}),
    ...(coerceStr(obj.firstMessage) ? { firstMessage: coerceStr(obj.firstMessage) } : {}),
    ...(coerceStrList(obj.alternateGreetings)
      ? { alternateGreetings: coerceStrList(obj.alternateGreetings) }
      : {}),
    ...(coerceStr(obj.mesExample) ? { mesExample: coerceStr(obj.mesExample) } : {}),
    ...(coerceStr(obj.systemPrompt) ? { systemPrompt: coerceStr(obj.systemPrompt) } : {}),
    ...(coerceStr(obj.postHistoryInstructions)
      ? { postHistoryInstructions: coerceStr(obj.postHistoryInstructions) }
      : {}),
    ...(coerceStr(obj.creatorNotes) ? { creatorNotes: coerceStr(obj.creatorNotes) } : {}),
    ...(rawVis ? { visualAppearance: sanitizeBaseVisualTags(rawVis) || rawVis } : {}),
    ...(visualOutfits && visualOutfits.length > 0 ? { visualOutfits } : {}),
  };

  const hasAnyField = Object.keys(patch).some((k) => k !== 'mode');
  return hasAnyField ? patch : undefined;
}

function normalizeWorldviewPatch(
  raw: unknown,
  defaultMode: 'update' | 'create'
): CopilotWorldviewPatch | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === 'create' ? 'create' : obj.mode === 'update' ? 'update' : defaultMode;
  const patch: CopilotWorldviewPatch = {
    mode,
    ...(coerceStr(obj.name) ? { name: coerceStr(obj.name) } : {}),
    ...(coerceStr(obj.description) ? { description: coerceStr(obj.description) } : {}),
    ...(coerceStr(obj.scenario) ? { scenario: coerceStr(obj.scenario) } : {}),
  };
  return Object.keys(patch).some((k) => k !== 'mode') ? patch : undefined;
}

function normalizeLoreProposals(raw: unknown): CopilotLoreProposal[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CopilotLoreProposal[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const name = coerceStr(obj.name);
    const content = coerceStr(obj.content ?? obj.description);
    if (!name && !content) return;
    out.push({
      tempId:
        coerceStr(obj.tempId) ||
        `prop-lore-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      target: obj.target === 'worldview' ? 'worldview' : 'character',
      action: obj.action === 'update' ? 'update' : 'add',
      ...(coerceStr(obj.targetEntryId) ? { targetEntryId: coerceStr(obj.targetEntryId) } : {}),
      name: name || `새 설정 항목 ${idx + 1}`,
      category: normalizeLoreCategory(obj.category ?? obj.folder),
      keys: coerceStrList(obj.keys ?? obj.keywords) || [],
      aliases: coerceStrList(obj.aliases ?? obj.synonyms) || [],
      content: content || '',
      alwaysActive: Boolean(obj.alwaysActive ?? obj.constant),
    });
  });
  return out.length > 0 ? out : undefined;
}

function normalizeConflicts(raw: unknown): CopilotConflictWarning[] {
  if (!Array.isArray(raw)) return [];
  const out: CopilotConflictWarning[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const title = coerceStr(obj.title);
    const detail = coerceStr(obj.detail ?? obj.reason);
    if (!title && !detail) return;
    out.push({
      id: `llm-conf-${idx}-${Date.now()}`,
      severity: obj.severity === 'info' ? 'info' : 'warn',
      target:
        obj.target === 'worldview'
          ? 'worldview'
          : obj.target === 'lorebook'
            ? 'lorebook'
            : 'character',
      title: title || '기존 설정과 확인 필요',
      detail: detail || '',
      ...(coerceStr(obj.sourceTitle) ? { sourceTitle: coerceStr(obj.sourceTitle) } : {}),
    });
  });
  return out;
}

export function parseCopilotResponseSafe(
  rawText: string,
  defaultMode: 'update' | 'create'
): CopilotParsedResponse {
  const cleanRaw = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .trim();

  let parsedObj: Record<string, unknown> | null = null;

  try {
    const res = extractJsonFromLlm<unknown>(cleanRaw, { debugLabel: 'copilot' });
    if (res && typeof res === 'object' && !Array.isArray(res)) {
      parsedObj = res as Record<string, unknown>;
    }
  } catch {
    parsedObj = tryRepairTruncatedJson(cleanRaw);
  }

  if (parsedObj) {
    const rawProp =
      parsedObj.proposal && typeof parsedObj.proposal === 'object' && !Array.isArray(parsedObj.proposal)
        ? (parsedObj.proposal as Record<string, unknown>)
        : null;

    // Some small models emit top-level character/worldview/lorebooks without wrapping in `proposal`
    const effectivePropObj =
      rawProp ||
      (parsedObj.character || parsedObj.worldview || parsedObj.lorebooks
        ? parsedObj
        : parsedObj.name && (parsedObj.description || parsedObj.personality)
          ? { character: parsedObj }
          : null);

    const charPatch = effectivePropObj
      ? normalizeCharacterPatch(effectivePropObj.character, defaultMode)
      : undefined;
    const worldPatch = effectivePropObj
      ? normalizeWorldviewPatch(effectivePropObj.worldview, defaultMode)
      : undefined;
    const loreList = effectivePropObj
      ? normalizeLoreProposals(effectivePropObj.lorebooks ?? effectivePropObj.lorebook)
      : undefined;

    const llmConflicts = [
      ...normalizeConflicts(parsedObj.conflicts),
      ...normalizeConflicts(effectivePropObj?.conflicts),
    ];

    const hasProposal = Boolean(charPatch || worldPatch || (loreList && loreList.length > 0));
    const reply =
      coerceStr(parsedObj.reply) ||
      coerceStr(parsedObj.message) ||
      (hasProposal
        ? '요청하신 내용을 검토 카드로 정리했습니다. 변경안을 확인하고 적용해 주세요.'
        : '설정을 확인했습니다. 원하는 수정 방향을 말씀해 주세요.');

    const proposal: WorkshopCopilotProposal | undefined = hasProposal
      ? {
          id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          summary:
            coerceStr(effectivePropObj?.summary) ||
            (charPatch?.name ? `${charPatch.name} 변경안` : '설정 제안 카드'),
          ...(charPatch ? { character: charPatch } : {}),
          ...(worldPatch ? { worldview: worldPatch } : {}),
          ...(loreList ? { lorebooks: loreList } : {}),
          conflicts: llmConflicts,
        }
      : undefined;

    return {
      reply,
      proposal,
      partialPatch: Boolean(parsedObj.partialPatch),
      needsRetry: false,
    };
  }

  // Fallback Stage 3/4: looks like broken JSON vs plain conversational prose
  const looksLikeBrokenJson =
    cleanRaw.includes('{') &&
    (cleanRaw.includes('"proposal"') ||
      cleanRaw.includes('"character"') ||
      cleanRaw.includes('"lorebooks"') ||
      cleanRaw.includes('"reply"'));

  const partialReply = extractPartialStringField(cleanRaw, 'reply');
  const partialName = extractPartialStringField(cleanRaw, 'name');
  const partialDesc = extractPartialStringField(cleanRaw, 'description');
  const partialPers = extractPartialStringField(cleanRaw, 'personality');

  if (partialName || partialDesc || partialPers) {
    return {
      reply:
        partialReply ||
        '응답 형식 일부가 불완전해 추출 가능한 초안만 복구했습니다.',
      proposal: {
        id: `prop-rec-${Date.now()}`,
        summary: `${partialName || '복구된'} 초안`,
        character: {
          mode: defaultMode,
          ...(partialName ? { name: partialName } : {}),
          ...(partialPers ? { personality: partialPers } : {}),
          ...(partialDesc ? { description: partialDesc } : {}),
        },
        conflicts: [],
      },
      partialPatch: false,
      needsRetry: false,
    };
  }

  const proseReply = partialReply || cleanRaw.replace(/```[\s\S]*?```/g, '').trim();
  return {
    reply: proseReply || '응답을 정리하지 못했습니다. 다시 한 번 요청해 주세요.',
    proposal: undefined,
    partialPatch: false,
    needsRetry: looksLikeBrokenJson,
  };
}

export function detectCopilotResponseIssue(
  rawResponse: string,
  parsed: CopilotParsedResponse
): { issueKind?: CopilotResponseIssue; issueDetail?: string } {
  const cleanRaw = (rawResponse || '').trim();
  const cleanReply = (parsed.reply || '').trim();
  if (!cleanRaw || !cleanReply) {
    return {
      issueKind: 'empty',
      issueDetail: '모델이 빈 응답을 반환했습니다.',
    };
  }

  if (!parsed.proposal) {
    const refusalProbe = `${cleanRaw}\n${cleanReply}`;
    const refusalRe =
      /죄송하지만.{0,40}(도와드릴 수 없|생성할 수 없|작성할 수 없|제공할 수 없|응답할 수 없|정책|안전)|요청하신 내용은.{0,30}(생성|작성|지원).{0,15}어렵|안전\s*정책|I(?:'m| am)?\s+sorry.{0,40}(can(?:'t|not)|unable to)\s+(assist|help|fulfill|generate|create|comply)|I\s+(?:cannot|can't)\s+(?:assist|help|fulfill|generate|create|write|provide).{0,40}(?:request|content|that)|against\s+(?:my|our)\s+(?:safety|content)\s+polic/i;
    if (refusalRe.test(refusalProbe)) {
      return {
        issueKind: 'refusal',
        issueDetail: '안전 필터/정책으로 답변이 거부되었습니다. 삭제하거나 다시 요청해 보세요.',
      };
    }
    if (parsed.needsRetry) {
      return {
        issueKind: 'parse_error',
        issueDetail: 'JSON 형식 파싱에 실패해 검토 카드를 만들지 못했습니다.',
      };
    }
  }

  return {};
}

export function mergeCopilotProposal(
  prev: WorkshopCopilotProposal,
  incoming: WorkshopCopilotProposal
): WorkshopCopilotProposal {
  const mergedChar: CopilotCharacterPatch | undefined =
    prev.character || incoming.character
      ? {
          ...(prev.character || { mode: incoming.character?.mode || 'update' }),
          ...(incoming.character || {}),
        }
      : undefined;

  const mergedWorld: CopilotWorldviewPatch | undefined =
    prev.worldview || incoming.worldview
      ? {
          ...(prev.worldview || { mode: incoming.worldview?.mode || 'update' }),
          ...(incoming.worldview || {}),
        }
      : undefined;

  let mergedLore: CopilotLoreProposal[] | undefined = prev.lorebooks
    ? [...prev.lorebooks]
    : undefined;

  if (incoming.lorebooks && incoming.lorebooks.length > 0) {
    const base = mergedLore ? [...mergedLore] : [];
    for (const item of incoming.lorebooks) {
      const itemNameNorm = item.name.trim().toLowerCase();
      const matchIdx = base.findIndex(
        (existing) =>
          existing.tempId === item.tempId ||
          (item.targetEntryId && existing.targetEntryId === item.targetEntryId) ||
          (itemNameNorm.length > 0 && existing.name.trim().toLowerCase() === itemNameNorm)
      );
      if (matchIdx >= 0) {
        base[matchIdx] = {
          ...base[matchIdx],
          ...item,
          tempId: base[matchIdx].tempId,
        };
      } else {
        base.push(item);
      }
    }
    mergedLore = base;
  }

  return {
    id: incoming.id || prev.id,
    summary: incoming.summary || prev.summary,
    ...(mergedChar ? { character: mergedChar } : {}),
    ...(mergedWorld ? { worldview: mergedWorld } : {}),
    ...(mergedLore ? { lorebooks: mergedLore } : {}),
    conflicts: incoming.conflicts,
  };
}

export function detectProposalConflicts(
  proposal: WorkshopCopilotProposal,
  activeChar: CharacterCard | null,
  activeWorldview: GroupWorldview | null,
  ragResult: UnifiedRagResult | null
): CopilotConflictWarning[] {
  const warnings: CopilotConflictWarning[] = [...(proposal.conflicts || [])];
  const seenKey = new Set(
    warnings.map((w) => `${w.target}:${w.title.toLowerCase()}`)
  );

  const pushUnique = (w: CopilotConflictWarning) => {
    const key = `${w.target}:${w.title.toLowerCase()}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    warnings.push(w);
  };

  const existingCharLore = activeChar?.lorebook || [];
  const existingWorldLore = activeWorldview?.lorebook || [];

  for (const lore of proposal.lorebooks || []) {
    if (lore.action === 'update') continue;
    const pool: LorebookEntry[] =
      lore.target === 'worldview' ? existingWorldLore : existingCharLore;
    const propName = lore.name.trim().toLowerCase();

    const sameTitle = pool.find((e) => e.name.trim().toLowerCase() === propName);
    if (sameTitle) {
      pushUnique({
        id: `dup-title-${lore.tempId}`,
        severity: 'warn',
        target: 'lorebook',
        title: `기존 로어북 "${sameTitle.name}"과 제목 중복`,
        detail: `동일한 이름의 항목이 이미 존재합니다. 적용 시 중복 추가 대신 내용 통합 여부를 확인해 주세요.`,
        sourceTitle: sameTitle.name,
      });
    }

    const propKeys = new Set(
      [...lore.keys, ...lore.aliases].map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2)
    );
    for (const existing of pool) {
      if (existing.id === sameTitle?.id) continue;
      const overlap = [...existing.keys, ...(existing.aliases || [])].filter((k) =>
        propKeys.has(k.trim().toLowerCase())
      );
      if (overlap.length > 0) {
        pushUnique({
          id: `dup-key-${lore.tempId}-${existing.id}`,
          severity: 'info',
          target: 'lorebook',
          title: `키워드 "${overlap[0]}" 겹침 (${existing.name})`,
          detail: `기존 "${existing.name}" 항목과 발동 키워드가 겹쳐 대화 중 동시에 주입될 수 있습니다.`,
          sourceTitle: existing.name,
        });
        break;
      }
    }
  }

  // Check character rename or Tier-1 / LTM contradiction hints
  if (
    proposal.character?.mode === 'update' &&
    proposal.character.name &&
    activeChar &&
    proposal.character.name.trim() !== activeChar.name.trim()
  ) {
    pushUnique({
      id: `char-rename-${activeChar.id}`,
      severity: 'info',
      target: 'character',
      title: `캐릭터 이름 변경 (${activeChar.name} → ${proposal.character.name})`,
      detail: `기존 장기기억 및 로어북에 "${activeChar.name}" 이름이 남아 있을 수 있습니다.`,
      sourceTitle: activeChar.name,
    });
  }

  if (ragResult) {
    const tier1AndLtm = ragResult.hits.filter(
      (h) => h.tier === 1 || h.chunk.sourceType === 'ltm'
    );
    if (proposal.worldview?.mode === 'update' && activeWorldview && proposal.worldview.description) {
      const worldPin = tier1AndLtm.find(
        (h) => h.chunk.sourceType === 'world_overview' || h.chunk.sourceType === 'world_lore'
      );
      if (worldPin && activeWorldview.description.trim().length > 20) {
        pushUnique({
          id: `world-overwrite-${activeWorldview.id}`,
          severity: 'info',
          target: 'worldview',
          title: `기존 세계관 핵심 설정 변경 예정`,
          detail: `"${worldPin.chunk.title}" 등 기존 공유 설정과 이어지는지 적용 전 확인해 주세요.`,
          sourceTitle: worldPin.chunk.title,
        });
      }
    }
  }

  return warnings;
}
