import type {
  CharacterCard,
  EngineSettings,
  GroupWorldview,
  LocalModel,
  LtmCategory,
  LtmEntityRef,
  LtmInteractionLink,
  LtmMemoryNode,
  LtmRelationType,
  LtmSettings,
  RisuPreset,
} from '../types/studio';
import { sendLocalLlmChat } from './localBackends';
import { isMlKitFeatureUsable, summarizeWithMlKit } from './mlKitGenAiService';
import { runWithAuxiliaryRouting } from './onDeviceLifecycle';
import { applyPresetSampling, extractJsonFromLlm } from './presetUtils';

export const LTM_CATEGORY_META: Record<
  LtmCategory,
  { label: string; color: string; bg: string }
> = {
  event: {
    label: '사건',
    color: '#2DD4BF',
    bg: 'rgba(45, 212, 191, 0.14)',
  },
  emotion: {
    label: '감정',
    color: '#F472B6',
    bg: 'rgba(244, 114, 182, 0.14)',
  },
  relationship: {
    label: '관계',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.14)',
  },
  fact: {
    label: '사실/약속',
    color: '#FBBF24',
    bg: 'rgba(251, 191, 36, 0.14)',
  },
};

export function clampLtmTurnInterval(n: unknown): number {
  const num = Math.round(Number(n));
  if (!Number.isFinite(num)) return 4;
  return Math.max(2, Math.min(20, num));
}

export function normalizeLtmCategory(
  raw?: string,
  fallbackRel?: LtmRelationType,
  emotion?: string
): LtmCategory {
  const v = (raw || '').toLowerCase().trim();
  if (v === 'event' || v.includes('사건') || v.includes('전환')) return 'event';
  if (v === 'emotion' || v.includes('감정') || v.includes('기분') || v.includes('심리')) return 'emotion';
  if (v === 'relationship' || v.includes('관계') || v.includes('유대') || v.includes('갈등') || v.includes('호감')) {
    return 'relationship';
  }
  if (v === 'fact' || v.includes('사실') || v.includes('약속') || v.includes('정보') || v.includes('비밀')) {
    return 'fact';
  }
  if (fallbackRel === 'promise' || fallbackRel === 'secret') return 'fact';
  if (fallbackRel === 'trust' || fallbackRel === 'affection' || fallbackRel === 'conflict') {
    return 'relationship';
  }
  if (fallbackRel === 'event') return 'event';
  if (emotion && !/담담|교류|일상|중립/.test(emotion)) return 'emotion';
  return 'event';
}

export function inferLtmCategory(node: Pick<LtmMemoryNode, 'category' | 'interactions' | 'emotion'>): LtmCategory {
  if (node.category) return normalizeLtmCategory(node.category);
  const rel = node.interactions?.[0]?.relationType;
  return normalizeLtmCategory(undefined, rel, node.emotion);
}

export function isProtectedLtmNode(node: Pick<LtmMemoryNode, 'id' | 'sessionId' | 'pinned'>): boolean {
  return Boolean(
    node.pinned ||
      node.sessionId === 'manual-solo' ||
      node.sessionId === 'manual-group' ||
      node.sessionId === 'imported' ||
      node.id.startsWith('ltm-manual-')
  );
}

export const DEFAULT_LTM_SETTINGS: LtmSettings = {
  enabled: true,
  autoSummarize: true,
  turnInterval: 4,
  maxInjectedMemories: 6,
  includeCharToCharInSolo: true,
  summarizerEngine: 'auto',
};

export const INITIAL_GROUP_WORLDVIEWS: GroupWorldview[] = [
  {
    id: 'world-default-1',
    name: '별빛 라운지 (기본 공용 세계관)',
    description:
      '비 오는 밤마다 서로 다른 사연을 지닌 인물들이 모여 이야기를 나누는 조용한 심야 라운지. 이곳에서는 누구나 직함이나 과거를 내려놓고 진심을 털어놓을 수 있습니다.',
    scenario:
      '늦은 밤 창밖으로 잔비가 내리는 라운지. 따뜻한 조명 아래 모인 일행이 자연스럽게 대화를 이어갑니다.',
    lorebook: [
      {
        id: 'wlore-1',
        name: '별빛 라운지 공간 설정',
        keys: ['라운지', '카페', '창밖', '비', '테이블'],
        content:
          '유리 천장 너머로 밤하늘과 빗방울이 비치는 2층 라운지. 중앙의 긴 원목 테이블 주변에 여러 명이 둘러앉아 대화할 수 있으며, 벽면 서가에는 오래된 기록집들이 꽂혀 있다.',
        enabled: true,
        alwaysActive: true,
        constant: true,
        insertionOrder: 10,
      },
    ],
    loreSettings: {
      scanDepth: 6,
      tokenBudget: 1536,
      recursiveScanning: true,
      fullWordMatching: false,
    },
    updatedAt: '기본값',
  },
];

export const RELATION_META: Record<
  LtmRelationType,
  { label: string; color: string; stroke: string }
> = {
  trust: { label: '신뢰 · 유대', color: '#38BDF8', stroke: 'rgba(56, 189, 248, 0.72)' },
  affection: { label: '호감 · 애정', color: '#F472B6', stroke: 'rgba(244, 114, 182, 0.72)' },
  promise: { label: '약속 · 맹세', color: '#FBBF24', stroke: 'rgba(251, 191, 36, 0.76)' },
  secret: { label: '비밀 · 단서', color: '#A78BFA', stroke: 'rgba(167, 139, 250, 0.74)' },
  conflict: { label: '갈등 · 대립', color: '#FB7185', stroke: 'rgba(251, 113, 133, 0.74)' },
  event: { label: '사건 · 전환점', color: '#2DD4BF', stroke: 'rgba(45, 212, 191, 0.72)' },
  neutral: { label: '일상 · 상호작용', color: '#94A3B8', stroke: 'rgba(148, 163, 184, 0.56)' },
};

export interface LtmTurnInput {
  speakerId: string;
  speakerName: string;
  speakerKind: 'user' | 'char';
  content: string;
}

interface RawLtmExtraction {
  category?: string;
  title?: string;
  summary?: string;
  detail?: string;
  keywords?: string[];
  emotion?: string;
  importance?: number;
  interactions?: Array<{
    from?: string;
    to?: string;
    relationType?: string;
    label?: string;
    sentiment?: number;
  }>;
}

function nowCompact(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

function clampImportance(n: unknown): 1 | 2 | 3 | 4 | 5 {
  const num = Math.round(Number(n));
  if (!Number.isFinite(num)) return 3;
  if (num <= 1) return 1;
  if (num === 2) return 2;
  if (num === 3) return 3;
  if (num === 4) return 4;
  return 5;
}

function normalizeRelationType(raw?: string): LtmRelationType {
  const v = (raw || '').toLowerCase().trim();
  if (v === 'trust' || v.includes('신뢰') || v.includes('유대')) return 'trust';
  if (v === 'affection' || v.includes('호감') || v.includes('애정') || v.includes('사랑')) return 'affection';
  if (v === 'promise' || v.includes('약속') || v.includes('맹세')) return 'promise';
  if (v === 'secret' || v.includes('비밀') || v.includes('단서')) return 'secret';
  if (v === 'conflict' || v.includes('갈등') || v.includes('대립') || v.includes('다툼')) return 'conflict';
  if (v === 'event' || v.includes('사건') || v.includes('전환')) return 'event';
  return 'neutral';
}

export function normalizeImportedLtmNode(raw: unknown): LtmMemoryNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!id || !summary) return null;

  const rawRange = Array.isArray(obj.turnRange) ? obj.turnRange : [];
  const startRaw = Number(rawRange[0]);
  const endRaw = Number(rawRange[1]);
  const turnStart = Number.isFinite(startRaw) && startRaw >= 0 ? Math.floor(startRaw) : 1;
  const turnEnd = Number.isFinite(endRaw) && endRaw >= turnStart ? Math.floor(endRaw) : turnStart;

  const participants: LtmEntityRef[] = Array.isArray(obj.participants)
    ? obj.participants
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => {
          const kind: LtmEntityRef['kind'] = p.kind === 'user' ? 'user' : 'char';
          const pId = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : kind === 'user' ? 'user' : 'char';
          const pName = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : pId;
          return { id: pId, name: pName, kind };
        })
    : [];

  const interactions: LtmInteractionLink[] = Array.isArray(obj.interactions)
    ? obj.interactions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const fromId = typeof item.fromId === 'string' ? item.fromId.trim() : '';
          const toId = typeof item.toId === 'string' ? item.toId.trim() : '';
          if (!fromId || !toId || fromId === toId) return null;
          const sentNum = Number(item.sentiment);
          return {
            fromId,
            fromName: typeof item.fromName === 'string' && item.fromName.trim() ? item.fromName.trim() : fromId,
            toId,
            toName: typeof item.toName === 'string' && item.toName.trim() ? item.toName.trim() : toId,
            relationType: normalizeRelationType(typeof item.relationType === 'string' ? item.relationType : undefined),
            label:
              typeof item.label === 'string' && item.label.trim()
                ? item.label.trim().slice(0, 80)
                : `${fromId} ↔ ${toId}`,
            sentiment: Number.isFinite(sentNum) ? Math.max(-1, Math.min(1, sentNum)) : 0,
            isCharToChar: Boolean(item.isCharToChar),
          };
        })
        .filter((item): item is LtmInteractionLink => Boolean(item))
    : [];

  const keywords = Array.isArray(obj.keywords)
    ? obj.keywords
        .map((k) => (typeof k === 'string' ? k.trim() : ''))
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const importance = clampImportance(typeof obj.importance === 'number' ? obj.importance : Number(obj.importance));
  const emotion = typeof obj.emotion === 'string' && obj.emotion.trim() ? obj.emotion.trim().slice(0, 24) : '담담함';
  const category = normalizeLtmCategory(
    typeof obj.category === 'string' ? obj.category : undefined,
    interactions[0]?.relationType,
    emotion
  );

  return {
    id,
    scope: obj.scope === 'group' ? 'group' : 'solo',
    sessionId: typeof obj.sessionId === 'string' && obj.sessionId.trim() ? obj.sessionId.trim() : 'imported',
    sessionName: typeof obj.sessionName === 'string' && obj.sessionName.trim() ? obj.sessionName.trim() : '가져온 기억',
    ...(typeof obj.primaryCharId === 'string' && obj.primaryCharId.trim()
      ? { primaryCharId: obj.primaryCharId.trim() }
      : {}),
    turnRange: [turnStart, turnEnd],
    category,
    title:
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 64)
        : summary.slice(0, 32),
    summary,
    detail: typeof obj.detail === 'string' && obj.detail.trim() ? obj.detail.trim() : summary,
    keywords,
    emotion,
    importance,
    participants,
    interactions,
    sourceExcerpt:
      typeof obj.sourceExcerpt === 'string' && obj.sourceExcerpt.trim()
        ? obj.sourceExcerpt.trim()
        : summary,
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt.trim() ? obj.createdAt.trim() : '가져옴',
    pinned: Boolean(obj.pinned),
  };
}

function tokenizeKoLatin(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function resolveParticipantByName(
  name: string,
  participants: LtmEntityRef[],
  userName: string
): LtmEntityRef {
  const trimmed = (name || '').trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === 'user' ||
    lower === '사용자' ||
    lower === userName.toLowerCase()
  ) {
    return (
      participants.find((p) => p.kind === 'user') || {
        id: 'user',
        name: userName,
        kind: 'user',
      }
    );
  }
  const exact = participants.find(
    (p) => (p.name || '').trim().toLowerCase() === lower || p.id === trimmed
  );
  if (exact) return exact;
  if (lower.length >= 2) {
    const partial = participants.find((p) => {
      const pLower = (p.name || '').trim().toLowerCase();
      return pLower.length >= 2 && (pLower.includes(lower) || lower.includes(pLower));
    });
    if (partial) return partial;
  }
  return {
    id: `npc:${trimmed || 'unknown'}`,
    name: trimmed || '인물',
    kind: 'char',
  };
}

function buildHeuristicFallbackMemory(params: {
  turns: LtmTurnInput[];
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turnRange: [number, number];
  participants: LtmEntityRef[];
  userName: string;
}): LtmMemoryNode {
  const { turns, scope, sessionId, sessionName, primaryCharId, turnRange, participants, userName } =
    params;

  const excerptLines = turns.map(
    (t) => `${t.speakerName}: ${t.content.replace(/\s+/g, ' ').trim().slice(0, 140)}`
  );
  const fullText = turns.map((t) => t.content).join(' ');

  // Extract top keywords by frequency
  const freq = new Map<string, number>();
  for (const tok of tokenizeKoLatin(fullText)) {
    if (tok.length < 2 || tok.length > 16) continue;
    freq.set(tok, (freq.get(tok) || 0) + 1);
  }
  const keywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w);

  // Build interaction edges between consecutive distinct speakers
  const edgeMap = new Map<string, LtmInteractionLink>();
  for (let i = 1; i < turns.length; i++) {
    const prev = turns[i - 1];
    const curr = turns[i];
    if (prev.speakerId === curr.speakerId) continue;
    const key = [prev.speakerId, curr.speakerId].sort().join('::');
    if (!edgeMap.has(key)) {
      const isCharToChar = prev.speakerKind === 'char' && curr.speakerKind === 'char';
      edgeMap.set(key, {
        fromId: prev.speakerId,
        fromName: prev.speakerName,
        toId: curr.speakerId,
        toName: curr.speakerName,
        relationType: isCharToChar ? 'event' : 'neutral',
        label: isCharToChar
          ? `${prev.speakerName}와(과) ${curr.speakerName}의 대화 교류`
          : `${userName}와(과) ${curr.speakerKind === 'char' ? curr.speakerName : prev.speakerName}의 상호작용`,
        sentiment: 0.25,
        isCharToChar,
      });
    }
  }

  if (edgeMap.size === 0 && participants.length >= 2) {
    const a = participants[0];
    const b = participants[1];
    edgeMap.set(`${a.id}::${b.id}`, {
      fromId: a.id,
      fromName: a.name,
      toId: b.id,
      toName: b.name,
      relationType: 'neutral',
      label: `${a.name}와(과) ${b.name}의 대화 기록`,
      sentiment: 0.2,
      isCharToChar: a.kind === 'char' && b.kind === 'char',
    });
  }

  const firstSnippet = turns[0]?.content.replace(/\s+/g, ' ').trim().slice(0, 24) || '대화 기억';
  const summary = turns
    .slice(0, 3)
    .map((t) => `${t.speakerName}은(는) "${t.content.replace(/\s+/g, ' ').trim().slice(0, 68)}"라고 전했다.`)
    .join(' ');

  const interactions = [...edgeMap.values()];
  const category = normalizeLtmCategory(undefined, interactions[0]?.relationType, '교류');

  return {
    id: `ltm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    scope,
    sessionId,
    sessionName,
    primaryCharId,
    turnRange,
    category,
    title: keywords[0] ? `${keywords[0]}에 관한 대화 (턴 ${turnRange[0]}–${turnRange[1]})` : `${firstSnippet}…`,
    summary: summary || '대화 내용이 장기기억으로 요약되었습니다.',
    detail: excerptLines.join('\n'),
    keywords,
    emotion: '교류',
    importance: turns.length >= 4 ? 3 : 2,
    participants,
    interactions,
    sourceExcerpt: excerptLines.join('\n'),
    createdAt: nowCompact(),
  };
}

/**
 * Mem0g + HypaMemory hybrid episodic & relational crystallizer.
 * Summarizes 3~5 turns into a structured Constellation Memory Node capturing
 * both `user <-> char` AND `char <-> char` interactions.
 */
export async function summarizeTurnsToLtmNode(params: {
  turns: LtmTurnInput[];
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turnRange: [number, number];
  participants: LtmEntityRef[];
  userName: string;
  settings: EngineSettings;
  ltmSettings?: LtmSettings;
  models?: LocalModel[];
  activePreset?: RisuPreset | null;
  signal?: AbortSignal;
  rethrowOnLlmError?: boolean;
  mlKitOnly?: boolean;
  skipMlKit?: boolean;
}): Promise<LtmMemoryNode> {
  const {
    turns,
    scope,
    sessionId,
    sessionName,
    primaryCharId,
    turnRange,
    participants,
    userName,
    settings,
    activePreset,
    signal,
  } = params;

  const hasLlmReady =
    settings.activeLlmRuntime === 'aicore' ||
    settings.activeLlmRuntime === 'litert_native' ||
    settings.activeLlmRuntime === 'llama_native' ||
    Boolean(settings.llmBaseUrl.trim());

  const fallback = buildHeuristicFallbackMemory({
    turns,
    scope,
    sessionId,
    sessionName,
    primaryCharId,
    turnRange,
    participants,
    userName,
  });

  if (!hasLlmReady || turns.length === 0) {
    return fallback;
  }

  const transcript = turns
    .map((t, i) => `[턴 ${turnRange[0] + i}] ${t.speakerName}: ${t.content.slice(0, 700)}`)
    .join('\n');

  const preferMlKitSummarizer =
    !params.skipMlKit &&
    (params.ltmSettings?.summarizerEngine === 'mlkit_summarization' ||
      (params.ltmSettings?.summarizerEngine !== 'llm' &&
        settings.auxiliaryModelRouting?.ltm?.engine === 'mlkit_summarization'));

  if (preferMlKitSummarizer && isMlKitFeatureUsable('summarization', settings)) {
    try {
      const mlSummary = await summarizeWithMlKit({
        text: transcript,
        settings,
        models: params.models,
        inputType: 'conversation',
        outputType: 'three_bullets',
        signal,
        isBackground: true,
      });
      if (mlSummary.trim()) {
        const cleanLines = mlSummary
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-*•]\s*/, '').trim())
          .filter(Boolean);
        const titleCand = (cleanLines[0] || fallback.title).slice(0, 48);
        return {
          ...fallback,
          title: titleCand,
          summary: mlSummary.trim(),
          detail: `${mlSummary.trim()}\n\n${fallback.detail}`.trim(),
        };
      }
      if (params.mlKitOnly) {
        throw new Error('ML Kit 요약 결과가 비어 있습니다.');
      }
    } catch (mlErr) {
      if ((mlErr instanceof Error && mlErr.name === 'AbortError') || signal?.aborted || params.mlKitOnly) {
        throw mlErr;
      }
      // On SAFETY / REQUEST_TOO_LARGE / UNAVAILABLE / quota -> fall back seamlessly to LLM
    }
  }

  const participantList = participants
    .map((p) => `${p.name}(${p.kind === 'user' ? '사용자' : '캐릭터'})`)
    .join(', ');

  const systemPrompt = [
    '당신은 롤플레잉 장기기억(LTM) 별자리 그래프 엔진입니다.',
    '주어진 최근 대화를 분석해 반드시 유효한 JSON 객체 하나만 출력하세요. 마크다운 코드블록이나 부가 설명 없이 JSON만 반환합니다.',
    '규칙:',
    '- category: 반드시 "event" | "emotion" | "relationship" | "fact" 중 하나 선택 (사건=event, 감정=emotion, 관계=relationship, 사실/약속=fact)',
    '- title: 이 기억 조각을 대표하는 짧은 한국어 제목 (8~22자)',
    '- summary: LLM 장기기억 주입용 핵심 2~3문장 요약 (사실·약속·감정 변화·위치/상태 변화 포함)',
    '- detail: 사용자가 별자리 노드를 클릭했을 때 읽을 구체적인 기억 서술 (3~5문장)',
    '- keywords: 검색용 핵심 키워드 3~6개 배열',
    '- emotion: 대표 감정 단어 1개 (예: 신뢰, 설렘, 긴장, 따뜻함, 경계, 갈등)',
    '- importance: 중요도 정수 1~5 (평범한 일상=2, 중요한 약속/비밀/감정 전환=4~5)',
    '- interactions: 참여자 간의 모든 의미 있는 상호작용 배열. 특히 그룹채팅에서는 사용자↔캐릭터뿐 아니라 캐릭터↔캐릭터 간의 상호작용도 반드시 별도 항목으로 기록하세요.',
    '  각 항목 형식: {"from": "이름", "to": "이름", "relationType": "trust|affection|promise|secret|conflict|event|neutral", "label": "관계/상호작용 한 줄 설명", "sentiment": -1.0~1.0}',
  ].join('\n');

  const userPrompt = [
    `[대화 유형] ${scope === 'group' ? '그룹 채팅 (다중 캐릭터)' : '1:1 채팅'}`,
    `[대화방] ${sessionName}`,
    `[참여자] ${participantList}`,
    `[대화 구간] 턴 ${turnRange[0]} ~ ${turnRange[1]}`,
    '',
    transcript,
  ].join('\n');

  try {
    const baseSettings = applyPresetSampling(settings, activePreset || undefined);
    const ltmSettings: EngineSettings = {
      ...baseSettings,
      temperature: Math.min(0.45, baseSettings.temperature ?? 0.4),
      maxTokens:
        baseSettings.maxTokens > 0 ? Math.max(700, Math.min(1400, baseSettings.maxTokens)) : 1024,
    };
    const res = await sendLocalLlmChat(
      ltmSettings,
      systemPrompt,
      [{ role: 'user', content: userPrompt }],
      signal,
      undefined,
      undefined,
      { jsonMode: true }
    );
    const parsed = extractJsonFromLlm<RawLtmExtraction>(res.text);
    if (!parsed || typeof parsed !== 'object') {
      return fallback;
    }

    const interactions: LtmInteractionLink[] = [];
    if (Array.isArray(parsed.interactions)) {
      for (const item of parsed.interactions) {
        if (!item?.from || !item?.to) continue;
        const fromRef = resolveParticipantByName(String(item.from), participants, userName);
        const toRef = resolveParticipantByName(String(item.to), participants, userName);
        if (fromRef.id === toRef.id) continue;
        const sentimentNum = Number(item.sentiment);
        interactions.push({
          fromId: fromRef.id,
          fromName: fromRef.name,
          toId: toRef.id,
          toName: toRef.name,
          relationType: normalizeRelationType(item.relationType),
          label: String(item.label || `${fromRef.name} ↔ ${toRef.name} 상호작용`).trim().slice(0, 80),
          sentiment: Number.isFinite(sentimentNum)
            ? Math.max(-1, Math.min(1, sentimentNum))
            : 0.2,
          isCharToChar: fromRef.kind === 'char' && toRef.kind === 'char',
        });
      }
    }

    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
      : fallback.keywords;
    const resolvedEmotion = String(parsed.emotion || fallback.emotion).trim().slice(0, 16);
    const resolvedInteractions = interactions.length > 0 ? interactions : fallback.interactions;
    const resolvedCategory = normalizeLtmCategory(
      parsed.category,
      resolvedInteractions[0]?.relationType,
      resolvedEmotion
    );

    return {
      ...fallback,
      category: resolvedCategory,
      title: String(parsed.title || fallback.title).trim().slice(0, 48),
      summary: String(parsed.summary || fallback.summary).trim(),
      detail: String(parsed.detail || parsed.summary || fallback.detail).trim(),
      keywords: keywords.length > 0 ? keywords : fallback.keywords,
      emotion: resolvedEmotion,
      importance: clampImportance(parsed.importance ?? fallback.importance),
      interactions: resolvedInteractions,
    };
  } catch (err) {
    if ((err instanceof Error && err.name === 'AbortError') || params.rethrowOnLlmError) {
      throw err;
    }
    return fallback;
  }
}

/**
 * Coordinates periodic / manual LTM extraction through either ML Kit Summarization
 * (with RAM-guarded lifecycle) or `auxiliaryModelRouting.ltm` (`main` / `aicore` / `local_model` / `api`),
 * falling back cleanly to the auxiliary/main LLM if ML Kit is unavailable.
 */
export async function summarizeTurnsWithLtmRouting(params: {
  turns: LtmTurnInput[];
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turnRange: [number, number];
  participants: LtmEntityRef[];
  userName: string;
  settings: EngineSettings;
  ltmSettings?: LtmSettings;
  models?: LocalModel[];
  activePreset?: RisuPreset | null;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
}): Promise<LtmMemoryNode> {
  const { settings, ltmSettings, models = [], signal, onStatus } = params;
  const preferMlKit =
    ltmSettings?.summarizerEngine === 'mlkit_summarization' ||
    (ltmSettings?.summarizerEngine !== 'llm' &&
      settings.auxiliaryModelRouting?.ltm?.engine === 'mlkit_summarization');

  if (preferMlKit && isMlKitFeatureUsable('summarization', settings)) {
    try {
      return await summarizeTurnsToLtmNode({
        ...params,
        mlKitOnly: true,
      });
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || signal?.aborted) {
        throw err;
      }
    }
  }

  return await runWithAuxiliaryRouting({
    baseSettings: settings,
    models,
    taskKind: 'ltm',
    signal,
    onStatus,
    activityLabel: 'LTM 요약 중…',
    task: (routedSettings, auxSignal, meta) =>
      summarizeTurnsToLtmNode({
        ...params,
        settings: routedSettings,
        signal: auxSignal,
        rethrowOnLlmError: meta.usedAuxModel,
        skipMlKit: true,
      }),
  });
}

/**
 * Merges an auto-extracted memory into a matching non-protected node in the same session,
 * or inserts it at the head. Never modifies or deletes `manual-solo`, `manual-group`, `imported`, or `pinned` nodes.
 */
export function mergeOrInsertLtmNode(
  existing: LtmMemoryNode[],
  incoming: LtmMemoryNode
): { memories: LtmMemoryNode[]; mergedWithId?: string } {
  const incomingTokens = new Set(
    tokenizeKoLatin(`${incoming.title} ${incoming.summary} ${incoming.keywords.join(' ')}`)
  );
  const incomingTitleNorm = incoming.title.trim().toLowerCase();

  let matchIdx = -1;
  for (let i = 0; i < existing.length; i++) {
    const candidate = existing[i];
    if (isProtectedLtmNode(candidate)) continue;
    if (candidate.scope !== incoming.scope || candidate.sessionId !== incoming.sessionId) continue;
    if (
      incoming.scope === 'solo' &&
      incoming.primaryCharId &&
      candidate.primaryCharId &&
      candidate.primaryCharId !== incoming.primaryCharId
    ) {
      continue;
    }

    const sameTurnRange =
      candidate.turnRange[0] === incoming.turnRange[0] &&
      candidate.turnRange[1] === incoming.turnRange[1];
    const sameTitle =
      incomingTitleNorm.length >= 2 &&
      candidate.title.trim().toLowerCase() === incomingTitleNorm;

    if (sameTurnRange || sameTitle) {
      matchIdx = i;
      break;
    }

    const candTokens = new Set(
      tokenizeKoLatin(`${candidate.title} ${candidate.summary} ${candidate.keywords.join(' ')}`)
    );
    if (incomingTokens.size >= 3 && candTokens.size >= 3) {
      let inter = 0;
      for (const t of incomingTokens) {
        if (candTokens.has(t)) inter += 1;
      }
      const union = incomingTokens.size + candTokens.size - inter;
      const jaccard = union > 0 ? inter / union : 0;
      if (jaccard >= 0.45) {
        matchIdx = i;
        break;
      }
    }
  }

  if (matchIdx === -1) {
    return { memories: [incoming, ...existing] };
  }

  const prev = existing[matchIdx];
  const mergedKeywords = Array.from(
    new Set([...(prev.keywords || []), ...(incoming.keywords || [])])
  ).slice(0, 10);

  const mergedSummary =
    prev.summary.trim() === incoming.summary.trim()
      ? prev.summary
      : prev.summary.includes(incoming.summary.trim())
        ? prev.summary
        : `${prev.summary.trim()} ${incoming.summary.trim()}`.slice(0, 480);

  const mergedDetail =
    prev.detail.trim() === incoming.detail.trim() || prev.detail.includes(incoming.detail.trim())
      ? prev.detail
      : `${prev.detail.trim()}\n\n${incoming.detail.trim()}`;

  const linkMap = new Map<string, LtmInteractionLink>();
  for (const link of [...prev.interactions, ...incoming.interactions]) {
    const k = `${link.fromId}::${link.toId}::${link.relationType}`;
    linkMap.set(k, link);
  }

  const participantMap = new Map<string, LtmEntityRef>();
  for (const p of [...prev.participants, ...incoming.participants]) {
    participantMap.set(p.id, p);
  }

  const merged: LtmMemoryNode = {
    ...prev,
    category: incoming.category || prev.category || inferLtmCategory(prev),
    turnRange: [
      Math.min(prev.turnRange[0], incoming.turnRange[0]),
      Math.max(prev.turnRange[1], incoming.turnRange[1]),
    ],
    summary: mergedSummary,
    detail: mergedDetail,
    keywords: mergedKeywords,
    importance: Math.max(prev.importance, incoming.importance) as 1 | 2 | 3 | 4 | 5,
    participants: Array.from(participantMap.values()),
    interactions: Array.from(linkMap.values()),
    sourceExcerpt:
      prev.sourceExcerpt.includes(incoming.sourceExcerpt)
        ? prev.sourceExcerpt
        : `${prev.sourceExcerpt}\n${incoming.sourceExcerpt}`.slice(0, 2400),
    createdAt: incoming.createdAt || prev.createdAt,
  };

  const next = [merged, ...existing.filter((_, idx) => idx !== matchIdx)];
  return { memories: next, mergedWithId: prev.id };
}

/**
 * Retrieve relevant LTM Constellation Memories for either a 1:1 chat or Group Chat.
 * Combines pinned memories + lexical overlap + entity relevance + importance + recency.
 */
export function retrieveRelevantLtmNodes(params: {
  memories: LtmMemoryNode[];
  query: string;
  sessionId?: string;
  participantCharIds: string[];
  maxHits: number;
  includeCharToCharInSolo?: boolean;
  scope?: 'solo' | 'group';
  activeTurnCount?: number;
  sentHistoryWindow?: number;
}): LtmMemoryNode[] {
  const {
    memories,
    query,
    sessionId,
    participantCharIds,
    maxHits,
    includeCharToCharInSolo = true,
    scope,
    activeTurnCount,
    sentHistoryWindow,
  } = params;

  if (memories.length === 0 || maxHits <= 0) return [];

  const charSet = new Set(participantCharIds);
  const queryTokens = new Set(tokenizeKoLatin(query));

  const candidates = memories.filter((m) => {
    if (sessionId && m.sessionId === sessionId) return true;
    const involvesAnyChar =
      (m.primaryCharId && charSet.has(m.primaryCharId)) ||
      m.participants.some((p) => p.kind === 'char' && charSet.has(p.id));
    if (!involvesAnyChar) return false;
    if (scope === 'solo') {
      if (m.scope === 'group') {
        return Boolean(includeCharToCharInSolo);
      }
      if (
        sessionId &&
        m.sessionId !== sessionId &&
        m.sessionId !== 'manual-solo' &&
        m.sessionId !== 'imported' &&
        !m.pinned
      ) {
        return false;
      }
    }
    return true;
  });

  if (candidates.length === 0) return [];

  const droppedUpToTurn =
    activeTurnCount && sentHistoryWindow && sentHistoryWindow > 0
      ? Math.max(0, activeTurnCount - sentHistoryWindow)
      : 0;
  const maxTurnEnd = candidates.reduce((mx, m) => Math.max(mx, m.turnRange[1]), 1);

  const pinned = candidates.filter((m) => m.pinned);
  const unpinned = candidates.filter((m) => !m.pinned);

  const scored = unpinned.map((m, idx) => {
    let score = m.importance * 6;
    if (sessionId && m.sessionId === sessionId) score += 18;

    const docTokens = tokenizeKoLatin(
      `${m.title} ${m.summary} ${m.keywords.join(' ')} ${m.interactions.map((l) => l.label).join(' ')}`
    );
    let overlap = 0;
    for (const dt of new Set(docTokens)) {
      if (queryTokens.has(dt)) overlap++;
    }
    score += overlap * 16;

    // True recency boost (memories are prepended newest-first, so lower idx & higher turnRange[1] = newer)
    score += (m.turnRange[1] / Math.max(1, maxTurnEnd)) * 10 + Math.max(0, 4 - idx * 0.25);

    const isOutOfWindow =
      droppedUpToTurn > 0 &&
      Boolean(sessionId) &&
      m.sessionId === sessionId &&
      m.turnRange[0] <= droppedUpToTurn;
    const isInWindow =
      droppedUpToTurn > 0 &&
      Boolean(sessionId) &&
      m.sessionId === sessionId &&
      m.turnRange[0] > droppedUpToTurn;

    if (isOutOfWindow) {
      score += 12;
    } else if (isInWindow) {
      score -= 16;
    }

    return { memory: m, score, isOutOfWindow };
  });

  scored.sort((a, b) => b.score - a.score);

  const picked: LtmMemoryNode[] = [];
  const pickedIds = new Set<string>();
  const addNode = (node: LtmMemoryNode) => {
    if (pickedIds.has(node.id) || picked.length >= maxHits) return;
    pickedIds.add(node.id);
    picked.push(node);
  };

  // 1. Pinned memories first
  for (const p of pinned) {
    if (picked.length >= maxHits) break;
    addNode(p);
  }

  // 2. Seam bridging: reserve up to 2 most recent out-of-window same-session nodes
  const seamCap = Math.min(2, Math.max(0, maxHits - picked.length));
  if (seamCap > 0) {
    const recentOutOfWindow = scored
      .filter((s) => s.isOutOfWindow && !pickedIds.has(s.memory.id))
      .sort((a, b) => b.memory.turnRange[1] - a.memory.turnRange[1])
      .slice(0, seamCap);
    for (const s of recentOutOfWindow) {
      addNode(s.memory);
    }
  }

  // 3. Fill remaining slots by relevance score
  for (const s of scored) {
    if (picked.length >= maxHits) break;
    addNode(s.memory);
  }

  // 4. Present selected memories in chronological order for natural LLM timeline reading
  picked.sort((a, b) => a.turnRange[0] - b.turnRange[0] || a.turnRange[1] - b.turnRange[1]);
  return picked;
}

export function formatLtmPromptBlock(memories: LtmMemoryNode[]): string {
  if (memories.length === 0) return '';
  const lines = memories.map((m) => {
    const catLabel = LTM_CATEGORY_META[inferLtmCategory(m)].label;
    const rels = m.interactions
      .slice(0, 3)
      .map((l) => `${l.fromName}↔${l.toName}(${RELATION_META[l.relationType].label}): ${l.label}`)
      .join(' / ');
    return `- [${catLabel} · ${m.title} · ★${m.importance} · 턴 ${m.turnRange[0]}-${m.turnRange[1]}${m.scope === 'group' ? ' · 그룹' : ''}] ${m.summary}${rels ? ` | 관계: ${rels}` : ''}`;
  });
  return `[장기기억 · 별자리 메모리 (LTM)]\n${lines.join('\n')}`;
}

/* ============================================================================
 * Deterministic Astronomical Constellation Graph Layout Solver
 * Places User + Character anchor stars & Episode Memory stars smoothly without jitter
 * ============================================================================ */

export interface StarAnchorNode {
  id: string;
  name: string;
  kind: 'user' | 'char';
  x: number;
  y: number;
  color: string;
  memoryCount: number;
  avatar?: string;
}

export interface StarMemoryPoint {
  memory: LtmMemoryNode;
  x: number;
  y: number;
  radius: number;
  color: string;
}

export interface ConstellationEdge {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  kind: 'entity_link' | 'timeline' | 'char_bridge';
  memoryId?: string;
  label?: string;
}

export interface ConstellationGraphData {
  width: number;
  height: number;
  anchors: StarAnchorNode[];
  stars: StarMemoryPoint[];
  edges: ConstellationEdge[];
}

const CHAR_STAR_PALETTE = [
  '#38BDF8',
  '#A78BFA',
  '#F472B6',
  '#2DD4BF',
  '#FBBF24',
  '#FB7185',
  '#60A5FA',
  '#34D399',
];

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function computeConstellationLayout(
  memories: LtmMemoryNode[],
  characters: CharacterCard[],
  userName: string
): ConstellationGraphData {
  const width = 920;
  const height = 520;
  const cx = width / 2;
  const cy = height / 2;

  const charById = new Map(characters.map((c) => [c.id, c]));
  const entityMap = new Map<
    string,
    { id: string; name: string; kind: 'user' | 'char'; count: number }
  >();

  // Always include User star if any memory exists
  if (memories.length > 0) {
    entityMap.set('user', { id: 'user', name: userName || '사용자', kind: 'user', count: 0 });
  }

  for (const m of memories) {
    const seenInMem = new Set<string>();
    for (const p of m.participants) {
      if (seenInMem.has(p.id)) continue;
      seenInMem.add(p.id);
      const existing = entityMap.get(p.id);
      if (existing) {
        existing.count += 1;
      } else {
        entityMap.set(p.id, {
          id: p.id,
          name: p.kind === 'user' ? userName || p.name : charById.get(p.id)?.name || p.name,
          kind: p.kind,
          count: 1,
        });
      }
    }
    for (const link of m.interactions) {
      for (const [id, name] of [
        [link.fromId, link.fromName],
        [link.toId, link.toName],
      ] as const) {
        if (seenInMem.has(id)) continue;
        seenInMem.add(id);
        const existing = entityMap.get(id);
        if (existing) {
          existing.count += 1;
        } else {
          entityMap.set(id, {
            id,
            name: id === 'user' ? userName || name : charById.get(id)?.name || name,
            kind: id === 'user' ? 'user' : 'char',
            count: 1,
          });
        }
      }
    }
  }

  const anchors: StarAnchorNode[] = [];
  const anchorPos = new Map<string, StarAnchorNode>();

  const userEntity = entityMap.get('user');
  const charEntities = [...entityMap.values()].filter((e) => e.kind === 'char');

  if (userEntity) {
    const userNode: StarAnchorNode = {
      id: 'user',
      name: userEntity.name,
      kind: 'user',
      x: cx,
      y: charEntities.length <= 1 ? cy - 20 : cy,
      color: '#F8FAFC',
      memoryCount: userEntity.count,
    };
    anchors.push(userNode);
    anchorPos.set('user', userNode);
  }

  const ringRx = Math.min(340, Math.max(220, 210 + charEntities.length * 18));
  const ringRy = Math.min(195, Math.max(145, 140 + charEntities.length * 8));

  charEntities.forEach((ent, idx) => {
    const angle =
      charEntities.length === 1
        ? 0
        : -Math.PI / 2 + (idx / charEntities.length) * Math.PI * 2;
    const x =
      charEntities.length === 1 ? cx + 240 : cx + Math.cos(angle) * ringRx;
    const y =
      charEntities.length === 1 ? cy + 16 : cy + Math.sin(angle) * ringRy;
    const card = charById.get(ent.id);
    const node: StarAnchorNode = {
      id: ent.id,
      name: ent.name,
      kind: 'char',
      x,
      y,
      color: CHAR_STAR_PALETTE[idx % CHAR_STAR_PALETTE.length],
      memoryCount: ent.count,
      avatar: card?.avatar,
    };
    anchors.push(node);
    anchorPos.set(ent.id, node);
  });

  // Sort memories chronologically so constellation chains read smoothly
  const sortedMemories = [...memories].sort(
    (a, b) => a.turnRange[0] - b.turnRange[0] || a.createdAt.localeCompare(b.createdAt)
  );

  // Place each memory star near the midpoint of its participating anchors with deterministic orbital scatter
  const stars: StarMemoryPoint[] = sortedMemories.map((memory, idx) => {
    const relatedAnchors: StarAnchorNode[] = [];
    const seen = new Set<string>();
    const pushAnchor = (id: string) => {
      if (seen.has(id)) return;
      const found = anchorPos.get(id);
      if (found) {
        seen.add(id);
        relatedAnchors.push(found);
      }
    };
    memory.interactions.forEach((l) => {
      pushAnchor(l.fromId);
      pushAnchor(l.toId);
    });
    memory.participants.forEach((p) => pushAnchor(p.id));

    let baseX = cx;
    let baseY = cy;
    if (relatedAnchors.length > 0) {
      baseX =
        relatedAnchors.reduce((acc, a) => acc + a.x, 0) / relatedAnchors.length;
      baseY =
        relatedAnchors.reduce((acc, a) => acc + a.y, 0) / relatedAnchors.length;
    }

    const s1 = hashSeed(`${memory.id}:a`);
    const s2 = hashSeed(`${memory.id}:r`);
    const spreadAngle = s1 * Math.PI * 2 + idx * 0.85;
    const spreadDist = 36 + s2 * 56;
    let x = baseX + Math.cos(spreadAngle) * spreadDist;
    let y = baseY + Math.sin(spreadAngle) * (spreadDist * 0.78);

    x = Math.max(76, Math.min(width - 76, x));
    y = Math.max(66, Math.min(height - 66, y));

    const dominantRel: LtmRelationType =
      memory.interactions[0]?.relationType || 'neutral';
    const color = RELATION_META[dominantRel].color;
    const radius = 5.5 + memory.importance * 1.45;

    return { memory, x, y, radius, color };
  });

  // Light deterministic collision relaxation (keeps stars crisp and readable)
  for (let pass = 0; pass < 18; pass++) {
    for (let i = 0; i < stars.length; i++) {
      // Repel from anchors
      for (const a of anchors) {
        const dx = stars[i].x - a.x;
        const dy = stars[i].y - a.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const minDist = 66;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.45;
          stars[i].x += dx * push;
          stars[i].y += dy * push;
        }
      }
      // Repel from other memory stars
      for (let j = i + 1; j < stars.length; j++) {
        const dx = stars[j].x - stars[i].x;
        const dy = stars[j].y - stars[i].y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const minDist = 58;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.42;
          stars[i].x -= dx * push;
          stars[i].y -= dy * push;
          stars[j].x += dx * push;
          stars[j].y += dy * push;
        }
      }
      stars[i].x = Math.max(72, Math.min(width - 72, stars[i].x));
      stars[i].y = Math.max(60, Math.min(height - 60, stars[i].y));
    }
  }

  const edges: ConstellationEdge[] = [];
  const bridgeAdded = new Set<string>();

  // 1. Entity -> Memory Star filaments + Char <-> Char bridge highlights
  for (const star of stars) {
    const linkedIds = new Set<string>();
    for (const inter of star.memory.interactions) {
      const stroke = RELATION_META[inter.relationType].stroke;
      const a = anchorPos.get(inter.fromId);
      const b = anchorPos.get(inter.toId);
      if (a && !linkedIds.has(a.id)) {
        linkedIds.add(a.id);
        edges.push({
          id: `e-${star.memory.id}-${a.id}`,
          x1: a.x,
          y1: a.y,
          x2: star.x,
          y2: star.y,
          color: stroke,
          kind: 'entity_link',
          memoryId: star.memory.id,
          label: inter.label,
        });
      }
      if (b && !linkedIds.has(b.id)) {
        linkedIds.add(b.id);
        edges.push({
          id: `e-${star.memory.id}-${b.id}`,
          x1: b.x,
          y1: b.y,
          x2: star.x,
          y2: star.y,
          color: stroke,
          kind: 'entity_link',
          memoryId: star.memory.id,
          label: inter.label,
        });
      }
      if (inter.isCharToChar && a && b) {
        const bridgeKey = [a.id, b.id].sort().join('::');
        if (!bridgeAdded.has(bridgeKey)) {
          bridgeAdded.add(bridgeKey);
          edges.push({
            id: `bridge-${bridgeKey}`,
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            color: RELATION_META[inter.relationType].stroke,
            kind: 'char_bridge',
            memoryId: star.memory.id,
            label: `${a.name} ↔ ${b.name}: ${inter.label}`,
          });
        }
      }
    }

    // Ensure every participant has a filament even if interactions were sparse
    for (const p of star.memory.participants) {
      if (linkedIds.has(p.id)) continue;
      const a = anchorPos.get(p.id);
      if (a) {
        linkedIds.add(p.id);
        edges.push({
          id: `ep-${star.memory.id}-${a.id}`,
          x1: a.x,
          y1: a.y,
          x2: star.x,
          y2: star.y,
          color: 'rgba(148, 163, 184, 0.34)',
          kind: 'entity_link',
          memoryId: star.memory.id,
        });
      }
    }
  }

  // 2. Chronological constellation backbone connecting sequential memories within the same session
  const bySession = new Map<string, StarMemoryPoint[]>();
  for (const s of stars) {
    const arr = bySession.get(s.memory.sessionId) || [];
    arr.push(s);
    bySession.set(s.memory.sessionId, arr);
  }
  for (const [, list] of bySession) {
    for (let i = 1; i < list.length; i++) {
      edges.push({
        id: `tl-${list[i - 1].memory.id}-${list[i].memory.id}`,
        x1: list[i - 1].x,
        y1: list[i - 1].y,
        x2: list[i].x,
        y2: list[i].y,
        color: 'rgba(226, 232, 240, 0.28)',
        kind: 'timeline',
        memoryId: list[i].memory.id,
      });
    }
  }

  return { width, height, anchors, stars, edges };
}
