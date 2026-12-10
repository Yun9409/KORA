import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Globe2,
  Image as ImageIcon,
  Images,
  Languages,
  Loader2,
  MessageSquare,
  MoreVertical,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shirt,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  CharacterCard,
  CharxAsset,
  EngineSettings,
  GeneratedImageItem,
  GroupWorldview,
  LocalModel,
  LorebookEntry,
  LtmMemoryNode,
  RisuPreset,
} from '../types/studio';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { CommaTokenInput } from './CommaTokenInput';
import { loadSingleCharAssetsFromIdb } from '../utils/assetStore';
import { parseCharacterFile, parseRisuPresetFile } from '../utils/fileParsers';
import {
  combineImagePrompt,
  generateStudioImage,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import {
  probeImageDimensions,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import { sendLocalLlmChat } from '../utils/localBackends';
import {
  appLanguageToTargetName,
  resolveTranslationTargetLang,
} from '../utils/i18n';
import {
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  scheduleLocalLlmIdleUnload,
} from '../utils/onDeviceLifecycle';
import {
  buildWorkshopRagIndex,
  clearWorkshopRagLogs,
  composeWorkshopImagePrompt,
  getWorkshopRagLogs,
  loadWorkshopGlobalRagEnabled,
  runWorkshopGlobalRagSync,
  sanitizeBaseVisualTags,
  saveWorkshopGlobalRagEnabled,
  type WorkshopGlobalRagSyncSummary,
  type WorkshopImagePromptResult,
  type WorkshopRagQueryOptions,
  type WorkshopRagTraceEntry,
  type WorkshopSheetPreset,
} from '../utils/workshopRag';
import {
  clearUnifiedRagLogs,
  getUnifiedRagEngine,
  getUnifiedRagLogs,
  syncUnifiedRagIndex,
  type UnifiedRagResult,
  type UnifiedRagTraceEntry,
} from '../utils/unifiedRagEngine';
import { RagContextBadge } from './RagContextBadge';
import {
  applyPresetSampling,
  buildPresetGuidanceText,
  extractJsonFromLlm,
  resolveActivePreset,
} from '../utils/presetUtils';
import {
  exportCharacterCardCharx,
  exportCharacterCardJson,
  exportCharacterCardPng,
  exportLorebookJson,
  parseLorebookJsonText,
} from '../utils/cardExport';
import { useOverlayBackHandler } from '../utils/backNavigation';

export type WorkshopTab = 'character' | 'lorebook' | 'group_world' | 'ai_builder';

type EditableCardField =
  | 'name'
  | 'subtitle'
  | 'tags'
  | 'personality'
  | 'description'
  | 'scenario'
  | 'firstMessage'
  | 'mesExample'
  | 'systemPrompt'
  | 'postHistoryInstructions'
  | 'creatorNotes';

type CardTranslateLang = 'auto' | '한국어' | 'English' | '日本語' | '中文' | 'Français';

function normalizeCardResponseLang(lang: string): CharacterCard['responseLang'] {
  if (lang === '中文' || lang === '简体中文') return '简体中文';
  if (lang === '한국어' || lang === 'English' || lang === '日本語' || lang === 'Français') {
    return lang;
  }
  return '자동 (원문 유지)';
}

interface CharacterWorkshopViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSelectChar: (id: string) => void;
  onAddCharacter: (card: CharacterCard) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  onDeleteCharacter: (id: string) => void;
  worldviews: GroupWorldview[];
  activeWorldviewId: string;
  onSelectWorldview: (id: string) => void;
  onAddWorldview: (worldview: GroupWorldview) => void;
  onUpdateWorldview: (worldview: GroupWorldview) => void;
  onDeleteWorldview: (id: string) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  models?: LocalModel[];
  settings: EngineSettings;
  ltmMemories?: LtmMemoryNode[];
  initialTab?: WorkshopTab;
  onSyncFirstMessage?: (charId: string, firstMessage: string) => void;
  onSendToRisuAI?: (card: CharacterCard) => void | Promise<void>;
  onOpenChat: () => void;
  onOpenGroupChat: () => void;
  onOpenSettings: () => void;
  onOpenModels: () => void;
}

interface GeneratedCharacterDraft {
  name?: string;
  subtitle?: string;
  personality?: string;
  description?: string;
  scenario?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  mesExample?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creatorNotes?: string;
  tags?: string[];
  visualAppearance?: string;
  visualOutfits?: Array<{
    name?: string;
    prompt?: string;
  }>;
  lorebook?: Array<{
    name?: string;
    keys?: string[];
    content?: string;
    alwaysActive?: boolean;
  }>;
}

interface GeneratedLoreDraft {
  id?: string;
  name?: string;
  keys?: string[];
  content?: string;
  alwaysActive?: boolean;
}

function stripThinkAndFences(raw: string): string {
  let out = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = out.match(/^```(?:\w+)?\s*([\s\S]*?)```$/);
  if (fenced) out = fenced[1].trim();
  return out.trim();
}

function parseLlmJsonSafe<T>(
  raw: string,
  opts?: { expectArray?: boolean; debugLabel?: string }
): T {
  return extractJsonFromLlm<T>(raw, opts);
}

const STRICT_JSON_OBJECT_OUTPUT_RULE = [
  '[출력 형식 엄수 규칙]',
  '- 마크다운 코드블록(```json, ```), 인사말, 부연 설명 없이 오직 유효한 단일 JSON 객체({ ... })만 출력하세요.',
  '- 문자열 값 내부의 큰따옴표(")는 반드시 백슬래시로 이스케이프(\\")하고, 줄바꿈은 실제 개행 대신 \\n을 사용하세요.',
  '- 마지막 항목 뒤에 불필요한 후행 쉼표(trailing comma)를 절대 넣지 마세요.',
].join('\n');

const STRICT_JSON_ARRAY_OUTPUT_RULE = [
  '[출력 형식 엄수 규칙]',
  '- 마크다운 코드블록(```json, ```), 인사말, 부연 설명 없이 오직 유효한 단일 JSON 배열([ ... ])만 출력하세요.',
  '- 문자열 값 내부의 큰따옴표(")는 반드시 백슬래시로 이스케이프(\\")하고, 줄바꿈은 실제 개행 대신 \\n을 사용하세요.',
  '- 마지막 항목 뒤에 불필요한 후행 쉼표(trailing comma)를 절대 넣지 마세요.',
].join('\n');

function coerceOptionalText(val: unknown): string | undefined {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    const joined = val
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .join('\n');
    return joined || undefined;
  }
  return undefined;
}

function coerceStringArray(val: unknown): string[] | undefined {
  if (Array.isArray(val)) {
    return val.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof val === 'string') {
    return val
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
}

function normalizeGeneratedLoreList(raw: unknown): GeneratedLoreDraft[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.lorebook ?? obj.entries ?? obj.items ?? obj.data;
    if (Array.isArray(candidate)) {
      list = candidate;
    } else if (typeof obj.name === 'string' || typeof obj.content === 'string') {
      list = [obj];
    }
  }
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...(typeof item.id === 'string' && item.id.trim() ? { id: item.id.trim() } : {}),
      name: coerceOptionalText(item.name) ?? '',
      keys: coerceStringArray(item.keys ?? item.keywords) ?? [],
      content: coerceOptionalText(item.content ?? item.description) ?? '',
      alwaysActive: Boolean(item.alwaysActive ?? item.constant),
    }));
}

function normalizeGeneratedCharacterDraft(
  raw: unknown,
  fillMissingDefaults = false
): GeneratedCharacterDraft {
  let src: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    const first = raw.find((x) => x && typeof x === 'object');
    if (first && typeof first === 'object') src = first as Record<string, unknown>;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const wrapped = obj.character ?? obj.card ?? obj.data ?? obj.result;
    src =
      wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped)
        ? (wrapped as Record<string, unknown>)
        : obj;
  }

  const pickStr = (key: string): string | undefined => {
    const v = coerceOptionalText(src[key]);
    if (v !== undefined) return v;
    return fillMissingDefaults ? '' : undefined;
  };
  const pickArr = (key: string): string[] | undefined => {
    const v = coerceStringArray(src[key]);
    if (v !== undefined) return v;
    return fillMissingDefaults ? [] : undefined;
  };

  const outfitsRaw = Array.isArray(src.visualOutfits) ? src.visualOutfits : undefined;
  const visualOutfits = outfitsRaw
    ? outfitsRaw
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o) => ({
          name: coerceOptionalText(o.name) ?? '',
          prompt: coerceOptionalText(o.prompt) ?? '',
        }))
    : fillMissingDefaults
      ? []
      : undefined;

  const loreRaw = src.lorebook !== undefined ? normalizeGeneratedLoreList(src.lorebook) : undefined;

  return {
    name: pickStr('name'),
    subtitle: pickStr('subtitle'),
    personality: pickStr('personality'),
    description: pickStr('description'),
    scenario: pickStr('scenario'),
    firstMessage: pickStr('firstMessage'),
    alternateGreetings: pickArr('alternateGreetings'),
    mesExample: pickStr('mesExample'),
    systemPrompt: pickStr('systemPrompt'),
    postHistoryInstructions: pickStr('postHistoryInstructions'),
    creatorNotes: pickStr('creatorNotes'),
    tags: pickArr('tags'),
    visualAppearance: pickStr('visualAppearance'),
    visualOutfits,
    lorebook: loreRaw ?? (fillMissingDefaults ? [] : undefined),
  };
}

const WORKSHOP_BACKEND_LABELS: Record<EngineSettings['imageBackend'], string> = {
  nightmare: 'Nightmare',
  comfyui: 'ComfyUI',
  forge: 'WebUI Forge Neo',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI V5',
  custom_api: '커스텀 API',
};

const DETAILED_PROFILE_WRITING_RULES = [
  '상세 프로필 작성 기준 (추상적·짧은 요약 금지, 구체적 묘사 필수):',
  '1. description 항목에는 반드시 다음 5개 섹션 제목을 순서대로 포함하여 입체적으로 서술하세요:',
  '   [외형 디테일] 헤어스타일·색상, 눈동자(색상·눈매·시선), 체형·인상, 시그니처 액세서리/소품, 기본 의상 구성',
  '   [성격 및 내면] 겉으로 드러나는 태도, 내면의 가치관·핵심 동기, 약점/콤플렉스, 감정 기복 패턴',
  '   [말투 및 행동 습관] 고유 어미·화법, {{user}} 및 타인 호칭 규칙, 상황별 대표 대사 예시 3가지 이상(평상시 / 당황 / 분노·진지함), 무의식적 버릇·제스처',
  '   [배경 스토리 및 현재 목표] 출신·과거 주요 사건, 현재 처한 상황, 단기·장기 목표',
  '   [관계 및 세계관 접점] 주변 인물·세력과의 구체적 관계, 세계관 규칙·질서 속 역할과 위치',
  '2. personality 항목에는 겉태도·내면 동기·약점/콤플렉스·감정 패턴·고유 말투 및 호칭 핵심을 밀도 있게 정리하세요.',
  '3. visualAppearance 항목에는 이미지 모델 전용 고정 외형(Base) 영어 태그만 쉼표(,)로 구분해 작성하세요(예: silver long hair, crimson eyes, slender build, silver hairpin). 서술문·성격·배경·한국어를 절대 섞지 마세요.',
  '4. visualOutfits 항목에는 대표 기본 의상 1~2개를 {"name":"의상명","prompt":"clean English outfit tags"} 형태로 작성하세요.',
].join('\n');

const CARD_FIELD_META: Record<
  EditableCardField,
  { label: string; guide: string; singleLine?: boolean }
> = {
  name: {
    label: '캐릭터 이름',
    guide: '캐릭터의 이름만 간결하게 한 줄로 출력하세요. 설명이나 따옴표 없이 이름만 출력하세요.',
    singleLine: true,
  },
  subtitle: {
    label: '한 줄 소개',
    guide: '캐릭터의 매력을 한 줄로 요약한 짧은 소개문만 출력하세요.',
    singleLine: true,
  },
  tags: {
    label: '태그',
    guide: '캐릭터와 세계관을 대표하는 태그 4~8개를 쉼표(,)로 구분한 한 줄 텍스트로만 출력하세요. 예: 판타지, 츤데레, 학원, 한국어',
    singleLine: true,
  },
  personality: {
    label: '성격 · 말투 요약',
    guide: '추상적 단어 나열을 피하고, 겉으로 드러나는 태도, 내면의 가치관·핵심 동기, 약점/콤플렉스, 감정 기복 패턴, 고유 어미·화법·호칭 규칙, 무의식적 행동 버릇을 구체적으로 정리한 본문만 출력하세요.',
  },
  description: {
    label: '상세 설정 (외형 · 배경 · 관계)',
    guide: '반드시 [외형 디테일], [성격 및 내면], [말투 및 행동 습관](상황별 대표 대사 예시 3가지 이상 포함), [배경 스토리 및 현재 목표], [관계 및 세계관 접점] 섹션으로 구분해 매우 구체적이고 입체적인 프로필 본문만 출력하세요.',
  },
  scenario: {
    label: '시나리오 (초기 상황)',
    guide: '{{user}}와 {{char}}가 처한 현재 시간·장소·분위기, 직전 사건의 맥락, 서로의 관계 및 당면한 목표를 생생하게 서술한 본문만 출력하세요.',
  },
  firstMessage: {
    label: '첫 메시지',
    guide: '롤플레잉 시작 시 {{char}}가 {{user}}에게 건네는 몰입감 있는 첫 지문과 대사 본문만 출력하세요. {{char}}, {{user}} 매크로를 자연스럽게 유지/활용하세요.',
  },
  mesExample: {
    label: '예시 대화',
    guide: '평상시, 당황했을 때, 분노/진지할 때 등 3가지 이상의 상황별 {{user}}와 {{char}}의 대표 대화({{user}}: ... / {{char}}: ...)를 말투와 무의식적 버릇이 드러나게 작성하세요.',
  },
  systemPrompt: {
    label: '캐릭터 전용 시스템 프롬프트',
    guide: '이 캐릭터 전용 롤플레잉 지침/서술 규칙 프롬프트 본문만 출력하세요.',
  },
  postHistoryInstructions: {
    label: '대화 후 지시사항 (Post-History)',
    guide: '대화 기록 직후 모델에 전달할 리마인드/연출 지시문 본문만 출력하세요.',
  },
  creatorNotes: {
    label: '제작자 메모',
    guide: '권장 플레이 방식, 주의사항, 설정 메모 본문만 출력하세요.',
  },
};

function createBlankCharacter(): CharacterCard {
  const id = `char-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  return {
    id,
    spec: 'chara_card_v2',
    name: '새 캐릭터',
    subtitle: '',
    creator: '사용자',
    creatorNotes: '',
    version: '1.0',
    avatar: '',
    description: '',
    personality: '',
    scenario: '',
    firstMessage: '',
    alternateGreetings: [],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    tags: [],
    lorebook: [],
    loreSettings: {
      scanDepth: 4,
      tokenBudget: 1024,
      recursiveScanning: true,
      fullWordMatching: false,
    },
    regexScripts: [],
    assets: [],
    responseLang: '한국어',
    auxStatusMode: 'off',
  };
}

function createBlankLoreEntry(order: number): LorebookEntry {
  return {
    id: `lore-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: '새 로어북 항목',
    keys: [],
    secondaryKeys: [],
    content: '',
    enabled: true,
    alwaysActive: false,
    constant: false,
    insertionOrder: order,
  };
}

export const CharacterWorkshopView: React.FC<CharacterWorkshopViewProps> = ({
  characters,
  activeCharId,
  onSelectChar,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  worldviews,
  activeWorldviewId,
  onSelectWorldview,
  onAddWorldview,
  onUpdateWorldview,
  onDeleteWorldview,
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  models = [],
  settings,
  ltmMemories = [],
  initialTab,
  onSyncFirstMessage,
  onSendToRisuAI,
  onOpenChat,
  onOpenGroupChat,
  onOpenSettings,
  onOpenModels,
}) => {
  const activeChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0],
    [characters, activeCharId]
  );
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const activeCharIdRef = useRef(activeChar?.id || '');
  activeCharIdRef.current = activeChar?.id || '';
  const activeWorldview = useMemo(
    () => worldviews.find((w) => w.id === activeWorldviewId) || worldviews[0] || null,
    [worldviews, activeWorldviewId]
  );
  const worldviewsRef = useRef(worldviews);
  worldviewsRef.current = worldviews;
  const activeWorldviewIdRef = useRef(activeWorldview?.id || '');
  activeWorldviewIdRef.current = activeWorldview?.id || '';
  const activePreset = useMemo(
    () => resolveActivePreset(presets, activePresetId),
    [presets, activePresetId]
  );

  const [tab, setTab] = useState<WorkshopTab>(initialTab || 'character');
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  useOverlayBackHandler(manageMenuOpen, () => setManageMenuOpen(false));
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      workshopImgAbortRef.current?.abort();
      if (
        (settings.activeLlmRuntime === 'llama_native' ||
          settings.activeLlmRuntime === 'litert_native') &&
        settings.llmIdleUnloadSec === 0
      ) {
        scheduleLocalLlmIdleUnload(0);
      }
    };
  }, []);

  const [usePresetForAi, setUsePresetForAi] = useState(true);
  const [aiRequest, setAiRequest] = useState('');
  const [translateTargetLang, setTranslateTargetLang] = useState<CardTranslateLang>('auto');
  const [undoSnapshot, setUndoSnapshot] = useState<CharacterCard | null>(null);
  const [aiStatusText, setAiStatusText] = useState<string | null>(null);

  // Workshop Global Lightweight RAG & Visual Sheet Generation State (lazily indexed on demand / debounced)
  const ragIndexCacheRef = useRef<{
    characters: CharacterCard[];
    worldviews: GroupWorldview[];
    index: ReturnType<typeof buildWorkshopRagIndex>;
  } | null>(null);
  const getWorkshopRagIndex = () => {
    const cached = ragIndexCacheRef.current;
    if (cached && cached.characters === characters && cached.worldviews === worldviews) {
      return cached.index;
    }
    const index = buildWorkshopRagIndex(characters, worldviews);
    ragIndexCacheRef.current = { characters, worldviews, index };
    return index;
  };
  const [ragChunkSummary, setRagChunkSummary] = useState<{
    total: number;
    characterChunkCount: number;
    lorebookChunkCount: number;
    worldviewChunkCount: number;
  }>(() => ({
    total: 0,
    characterChunkCount: 0,
    lorebookChunkCount: 0,
    worldviewChunkCount: 0,
  }));
  useEffect(() => {
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const stats = getUnifiedRagEngine().getStats();
    const t = window.setTimeout(() => {
      const idx = getWorkshopRagIndex();
      setRagChunkSummary({
        total: stats.totalChunks || idx.chunks.length,
        characterChunkCount: stats.charChunks || idx.characterChunkCount,
        lorebookChunkCount: stats.loreChunks || idx.lorebookChunkCount,
        worldviewChunkCount: stats.worldChunks || idx.worldviewChunkCount,
      });
    }, 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, worldviews, ltmMemories]);
  const [ragEnabled, setRagEnabled] = useState<boolean>(() =>
    loadWorkshopGlobalRagEnabled()
  );
  const includeLoreInWholeAi = ragEnabled;
  const [ragDebugOpen, setRagDebugOpen] = useState(false);
  const [ragTestQuery, setRagTestQuery] = useState('');
  const [ragLogs, setRagLogs] = useState<WorkshopRagTraceEntry[]>(() =>
    getWorkshopRagLogs()
  );
  const [unifiedRagLogs, setUnifiedRagLogs] = useState<UnifiedRagTraceEntry[]>(() =>
    getUnifiedRagLogs()
  );
  const [lastWorkshopRagResult, setLastWorkshopRagResult] =
    useState<UnifiedRagResult | null>(null);
  const [lastGlobalRagSync, setLastGlobalRagSync] =
    useState<WorkshopGlobalRagSyncSummary | null>(null);
  const [sheetPreset, setSheetPreset] = useState<WorkshopSheetPreset>('portrait');
  const [userPoseOverride, setUserPoseOverride] = useState('');
  const [userBgOverride, setUserBgOverride] = useState('');
  const [userVisualExtra, setUserVisualExtra] = useState('');
  const [composedImagePrompt, setComposedImagePrompt] = useState('');
  const [lastVisualComposition, setLastVisualComposition] =
    useState<WorkshopImagePromptResult | null>(null);
  const [generatingWorkshopImg, setGeneratingWorkshopImg] = useState(false);
  const [workshopImgStatus, setWorkshopImgStatus] = useState<string | null>(null);
  const [workshopImgProgress, setWorkshopImgProgress] =
    useState<ImageGenerationProgress | null>(null);
  const [workshopImgPreview, setWorkshopImgPreview] = useState<string | null>(null);
  const workshopImgAbortRef = useRef<AbortController | null>(null);

  const runScopedRag = (opts: Omit<WorkshopRagQueryOptions, 'enabled'>) => {
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const resolvedWorldviewId =
      opts.targetWorldviewId ||
      (opts.targetCharacterId
        ? characters.find((c) => c.id === opts.targetCharacterId)?.worldviewId
        : undefined) ||
      activeWorldview?.id;
    const linkedCharIds = resolvedWorldviewId
      ? characters.filter((c) => c.worldviewId === resolvedWorldviewId).map((c) => c.id)
      : [];
    const unified = getUnifiedRagEngine().search({
      caller: `workshop:${opts.caller}`,
      mode: 'workshop',
      query: opts.query,
      keywords: opts.keywords,
      activeCharacterId: opts.targetCharacterId,
      linkedCharacterIds: opts.targetCharacterId ? [] : linkedCharIds,
      worldviewId: opts.includeWorldview === false ? undefined : resolvedWorldviewId,
      settings,
      loreSettings: activeChar?.loreSettings || activeWorldview?.loreSettings,
      tokenBudgetOverride: opts.maxChars ? Math.round(opts.maxChars / 3.5) : undefined,
      enabled: ragEnabled,
      silentPreview: false,
    });
    setLastWorkshopRagResult(unified);
    setUnifiedRagLogs(getUnifiedRagLogs());
    return {
      promptContextBlock: unified.promptBlock,
      unified,
    };
  };

  const [loreSearch, setLoreSearch] = useState('');
  const [worldLoreSearch, setWorldLoreSearch] = useState('');
  const [worldAiTopic, setWorldAiTopic] = useState('');
  const [worldAiLoreCount, setWorldAiLoreCount] = useState(4);
  const [aiConcept, setAiConcept] = useState('');
  const [aiTone, setAiTone] = useState('자연스러운 한국어 롤플레잉');
  const [aiLoreCount, setAiLoreCount] = useState(3);
  const [aiDraft, setAiDraft] = useState<GeneratedCharacterDraft | null>(null);
  const [aiLoreTopic, setAiLoreTopic] = useState('');
  const [aiLoreBatchCount, setAiLoreBatchCount] = useState(3);

  const [aiBusyKey, setAiBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [galleryPickerMode, setGalleryPickerMode] = useState<
    'avatar' | 'asset' | 'ai_draft' | null
  >(null);
  const [aiDraftAvatar, setAiDraftAvatar] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);
  const cardImportRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const assetInputRef = useRef<HTMLInputElement>(null);
  const loreImportRef = useRef<HTMLInputElement>(null);
  const worldLoreImportRef = useRef<HTMLInputElement>(null);
  const presetImportRef = useRef<HTMLInputElement>(null);

  // Clear undo snapshot & visual draft when switching to a different character card
  useEffect(() => {
    setUndoSnapshot((prev) => (prev && prev.id === activeChar?.id ? prev : null));
    setComposedImagePrompt('');
    setLastVisualComposition(null);
    setWorkshopImgPreview(null);
    setLastGlobalRagSync(null);
  }, [activeChar?.id]);

  const filteredWorldLorebook = useMemo(() => {
    const list = activeWorldview?.lorebook || [];
    const q = worldLoreSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.keys.some((k) => k.toLowerCase().includes(q))
    );
  }, [activeWorldview, worldLoreSearch]);

  const updateWorldviewField = (patch: Partial<GroupWorldview>, targetId?: string) => {
    const idToUpdate = targetId || activeWorldviewIdRef.current;
    const cur =
      worldviewsRef.current.find((w) => w.id === idToUpdate) || activeWorldview;
    if (!cur) return;
    onUpdateWorldview({
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    });
  };

  const handleCreateNewWorldview = () => {
    const fresh: GroupWorldview = {
      id: `world-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `새 그룹 세계관 ${worldviews.length + 1}`,
      description: '',
      scenario: '',
      lorebook: [
        {
          id: `wlore-${Date.now()}`,
          name: '공유 세계관 핵심 규칙',
          keys: ['세계관', '배경', '규칙'],
          secondaryKeys: [],
          content: '',
          enabled: true,
          alwaysActive: true,
          constant: true,
          insertionOrder: 10,
        },
      ],
      updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    onAddWorldview(fresh);
    onSelectWorldview(fresh.id);
    setNotice('새 그룹 세계관을 만들었습니다.');
    setErrorMsg(null);
  };

  const handleAddWorldLoreEntry = () => {
    if (!activeWorldview) return;
    const nextOrder = (activeWorldview.lorebook.length + 1) * 10;
    const entry = createBlankLoreEntry(nextOrder);
    entry.name = '공유 로어북 항목';
    updateWorldviewField({
      lorebook: [...activeWorldview.lorebook, entry],
    });
  };

  const handleUpdateWorldLoreEntry = (id: string, patch: Partial<LorebookEntry>) => {
    if (!activeWorldview) return;
    updateWorldviewField({
      lorebook: activeWorldview.lorebook.map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    });
  };

  const handleDeleteWorldLoreEntry = (id: string) => {
    if (!activeWorldview) return;
    updateWorldviewField({
      lorebook: activeWorldview.lorebook.filter((item) => item.id !== id),
    });
  };

  const handleImportWorldLoreJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeWorldview) return;
    const targetWvId = activeWorldview.id;
    try {
      const text = await file.text();
      const imported = parseLorebookJsonText(text);
      const latestWv =
        worldviewsRef.current.find((w) => w.id === targetWvId) || activeWorldview;
      updateWorldviewField(
        {
          lorebook: [...latestWv.lorebook, ...imported],
        },
        targetWvId
      );
      setNotice(`공유 로어북 항목 ${imported.length}개를 추가했습니다.`);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '로어북 JSON을 읽지 못했습니다.');
    }
  };

  const handleGenerateWorldviewWithAi = async (mode: 'full' | 'lore_only') => {
    const targetWv = activeWorldview;
    if (!targetWv) return;
    const targetWvId = targetWv.id;
    const topic = worldAiTopic.trim() || targetWv.name || '판타지 학원 도시';
    const ragRes = runScopedRag({
      caller: `worldview:${mode}`,
      query: [topic, targetWv.name, targetWv.description.slice(0, 200)]
        .filter(Boolean)
        .join(' '),
      targetWorldviewId: targetWvId,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });
    const ragBlock = ragRes.promptContextBlock
      ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
      : '';
    if (mode === 'full') {
      const sys = [
        '당신은 다인 그룹 롤플레잉(그룹 채팅)용 세계관 및 공유 로어북 전문 작가입니다.',
        '모든 캐릭터가 함께 공유할 수 있는 세계관 설정과 로어북 항목을 반드시 유효한 JSON 객체 하나로만 출력하세요.',
        STRICT_JSON_OBJECT_OUTPUT_RULE,
        '스키마: {"name":"세계관 이름","description":"세계관 핵심 개요(3~5문장)","scenario":"그룹 캐릭터들이 함께 모이는 기본 시나리오","lorebook":[{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]}',
      ].join('\n');
      const userMsg = [
        `[세계관 컨셉/주제] ${topic}`,
        `[생성할 공유 로어북 수] ${worldAiLoreCount}개 (첫 항목은 alwaysActive: true로 핵심 배경 요약)`,
        ragBlock,
        '한국어로 자연스럽고 구체적으로 작성하세요.',
      ]
        .filter(Boolean)
        .join('\n');
      await runAiTask(
        'world-full',
        sys,
        userMsg,
        (raw) => {
          const parsed = parseLlmJsonSafe<{
            name?: unknown;
            description?: unknown;
            scenario?: unknown;
            lorebook?: unknown;
          }>(raw, { debugLabel: 'world-full' });
          const normalizedLore = normalizeGeneratedLoreList(parsed.lorebook);
          const generatedLore: LorebookEntry[] = normalizedLore
            .filter((l) => Boolean(l.name || l.content))
            .map((l, idx) => ({
              id: `wlore-ai-${Date.now()}-${idx}`,
              name: (l.name || `공유 설정 ${idx + 1}`).trim(),
              keys: Array.isArray(l.keys) ? l.keys : [],
              secondaryKeys: [],
              content: (l.content || '').trim(),
              enabled: true,
              alwaysActive: Boolean(l.alwaysActive),
              constant: Boolean(l.alwaysActive),
              insertionOrder: (idx + 1) * 10,
            }));
          const curWv =
            worldviewsRef.current.find((w) => w.id === targetWvId) || targetWv;
          const nextName = coerceOptionalText(parsed.name);
          const nextDesc = coerceOptionalText(parsed.description);
          const nextScenario = coerceOptionalText(parsed.scenario);
          updateWorldviewField(
            {
              name: nextName || curWv.name,
              description: nextDesc || curWv.description,
              scenario: nextScenario || curWv.scenario,
              lorebook:
                generatedLore.length > 0 ? generatedLore : curWv.lorebook,
            },
            targetWvId
          );
          setNotice(
            `AI가 그룹 세계관과 공유 로어북 ${generatedLore.length}개를 생성해 반영했습니다.`
          );
        },
        { minOutputTokens: 4096, jsonMode: true }
      );
    } else {
      const sys = [
        '당신은 다인 그룹 채팅용 공유 로어북 작가입니다.',
        '현재 세계관에 자연스럽게 이어지는 새 공유 로어북 항목을 JSON 배열로만 출력하세요.',
        STRICT_JSON_ARRAY_OUTPUT_RULE,
        '스키마: [{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]',
      ].join('\n');
      const userMsg = [
        `[현재 세계관] ${activeWorldview.name}`,
        activeWorldview.description ? `[세계관 개요] ${activeWorldview.description}` : '',
        `[추가할 로어북 주제] ${topic}`,
        `[생성 개수] ${worldAiLoreCount}개`,
        ragBlock,
      ]
        .filter(Boolean)
        .join('\n');
      await runAiTask(
        'world-lore',
        sys,
        userMsg,
        (raw) => {
          const parsed = parseLlmJsonSafe<unknown>(raw, {
            expectArray: true,
            debugLabel: 'world-lore',
          });
          const curWv =
            worldviewsRef.current.find((w) => w.id === targetWvId) || targetWv;
          const list = normalizeGeneratedLoreList(parsed);
          const baseOrder = curWv.lorebook.length * 10;
          const added: LorebookEntry[] = list
            .filter((l) => Boolean(l.name || l.content))
            .map((l, idx) => ({
              id: `wlore-ai-${Date.now()}-${idx}`,
              name: (l.name || `공유 설정 ${idx + 1}`).trim(),
              keys: Array.isArray(l.keys) ? l.keys : [],
              secondaryKeys: [],
              content: (l.content || '').trim(),
              enabled: true,
              alwaysActive: Boolean(l.alwaysActive),
              constant: Boolean(l.alwaysActive),
              insertionOrder: baseOrder + (idx + 1) * 10,
            }));
          updateWorldviewField(
            {
              lorebook: [...curWv.lorebook, ...added],
            },
            targetWvId
          );
          setNotice(`공유 로어북 ${added.length}개를 추가했습니다.`);
        },
        { minOutputTokens: 4096 }
      );
    }
  };

  const filteredLorebook = useMemo(() => {
    const list = activeChar?.lorebook || [];
    const q = loreSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.keys.some((k) => k.toLowerCase().includes(q))
    );
  }, [activeChar, loreSearch]);

  const activeModelSummary = useMemo(() => {
    const localModel = models.find((m) => m.id === settings.activeLocalModelId);
    if (settings.activeLlmRuntime === 'litert_native') {
      return `LiteRT-LM · ${localModel?.fileName || '로컬 모델 미선택'}`;
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      return `llama.cpp · ${localModel?.fileName || '로컬 모델 미선택'}`;
    }
    if (settings.llmBaseUrl.trim()) {
      return settings.llmModelName || settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
    }
    return '연결된 모델 없음';
  }, [settings, models]);

  const hasLlmReady =
    ((settings.activeLlmRuntime === 'litert_native' ||
      settings.activeLlmRuntime === 'llama_native') &&
      models.some((m) => m.category === 'llm' && Boolean(m.filePath))) ||
    Boolean(settings.llmBaseUrl.trim());

  const updateCharById = (
    charId: string,
    updater: (cur: CharacterCard) => CharacterCard
  ) => {
    const cur = charactersRef.current.find((c) => c.id === charId);
    if (!cur) return;
    onUpdateCharacter(updater(cur));
  };

  const updateCharField = (patch: Partial<CharacterCard>, charId?: string) => {
    const id = charId || activeCharIdRef.current;
    updateCharById(id, (cur) => ({ ...cur, ...patch }));
  };

  const handleCreateNewChar = () => {
    const fresh = createBlankCharacter();
    onAddCharacter(fresh);
    onSelectChar(fresh.id);
    setTab('character');
    setNotice('새 캐릭터를 만들었습니다.');
    setErrorMsg(null);
  };

  const handleImportCardFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setNotice(null);
    try {
      const card = await parseCharacterFile(file);
      onAddCharacter(card);
      onSelectChar(card.id);
      setTab('character');
      setNotice(`"${card.name}" 카드를 불러왔습니다 (로어북 ${card.lorebook.length}개).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '캐릭터 카드를 불러오지 못했습니다.');
    }
  };

  const handleImportPresetFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setNotice(null);
    try {
      const preset = await parseRisuPresetFile(file);
      onAddPreset(preset);
      onSelectPreset(preset.id);
      setNotice(`전역 프리셋 "${preset.name}"을 불러와 적용했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '프리셋 파일을 읽지 못했습니다.');
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChar) return;
    const targetCharId = activeChar.id;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateCharField({ avatar: reader.result }, targetCharId);
        setNotice('캐릭터 아바타를 변경했습니다.');
      }
    };
    reader.readAsDataURL(file);
  };

  const inferImageMetaFromDataUrl = (dataUrl: string): { type: string; ext: string } => {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/i.exec(dataUrl);
    const mime = match ? match[1].toLowerCase() : 'image/png';
    if (mime.includes('jpeg') || mime.includes('jpg')) return { type: 'image/jpeg', ext: 'jpg' };
    if (mime.includes('webp')) return { type: 'image/webp', ext: 'webp' };
    if (mime.includes('gif')) return { type: 'image/gif', ext: 'gif' };
    return { type: mime, ext: 'png' };
  };

  const handleAssetUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !activeChar) return;
    const targetCharId = activeChar.id;

    Promise.all(
      files.map(
        (file) =>
          new Promise<CharxAsset | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result !== 'string') {
                resolve(null);
                return;
              }
              const meta = inferImageMetaFromDataUrl(reader.result);
              const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'asset';
              resolve({
                name: baseName,
                type: file.type || meta.type,
                ext: meta.ext,
                dataUrl: reader.result,
              });
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
          })
      )
    ).then(async (loaded) => {
      const valid = loaded.filter((item): item is CharxAsset => Boolean(item));
      if (valid.length === 0) return;
      const latest = charactersRef.current.find((c) => c.id === targetCharId);
      let baseAssets = latest?.assets || [];
      if (baseAssets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(targetCharId);
        if (stored && stored.assets.length > 0) baseAssets = stored.assets;
      }
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        assets: [...(cur.assets.length > 0 ? cur.assets : baseAssets), ...valid],
      }));
      setNotice(`캐릭터 에셋 이미지 ${valid.length}장을 추가했습니다.`);
    });
  };

  const handleSelectFromUnifiedGallery = async (item: GeneratedImageItem) => {
    if (galleryPickerMode === 'ai_draft') {
      setAiDraftAvatar(item.dataUrl);
      setNotice('통합 갤러리 이미지를 생성 초안 아바타로 선택했습니다.');
      return;
    }
    if (!activeChar) return;
    const targetCharId = activeChar.id;
    if (galleryPickerMode === 'asset') {
      let baseAssets = activeChar.assets;
      if (baseAssets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(targetCharId);
        if (stored && stored.assets.length > 0) baseAssets = stored.assets;
      }
      const meta = inferImageMetaFromDataUrl(item.dataUrl);
      const nextIndex = baseAssets.length + 1;
      const newAsset: CharxAsset = {
        name: `gallery_${nextIndex}`,
        type: meta.type,
        ext: meta.ext,
        dataUrl: item.dataUrl,
      };
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        assets: [...(cur.assets.length > 0 ? cur.assets : baseAssets), newAsset],
      }));
      setNotice('통합 갤러리 이미지를 캐릭터 에셋에 추가했습니다.');
      return;
    }
    updateCharField({ avatar: item.dataUrl }, targetCharId);
    setNotice('통합 갤러리 이미지를 캐릭터 아바타로 적용했습니다.');
  };

  const handleExportPng = async () => {
    if (!activeChar) return;
    setErrorMsg(null);
    try {
      await exportCharacterCardPng(activeChar);
      setNotice(`"${activeChar.name}.png" 카드를 저장했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PNG 내보내기에 실패했습니다.');
    }
  };

  const handleExportCharx = async () => {
    if (!activeChar) return;
    setErrorMsg(null);
    try {
      let cardToExport = activeChar;
      if (cardToExport.assets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(cardToExport.id);
        if (stored && stored.assets.length > 0) {
          cardToExport = {
            ...cardToExport,
            avatar: stored.avatar || cardToExport.avatar,
            assets: stored.assets,
          };
        }
      }
      await exportCharacterCardCharx(cardToExport);
      setNotice(`"${cardToExport.name}.charx" (에셋·정규식 포함) 카드를 저장했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '.charx 내보내기에 실패했습니다.');
    }
  };

  const handleSendToRisuAI = async () => {
    if (!activeChar || !onSendToRisuAI) return;
    setErrorMsg(null);
    try {
      await onSendToRisuAI(activeChar);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'RisuAI로 캐릭터 카드를 전달하는 데 실패했습니다.'
      );
    }
  };

  const handleImportLorebookFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChar) return;
    const targetCharId = activeChar.id;
    setErrorMsg(null);
    setNotice(null);
    try {
      const text = await file.text();
      const imported = parseLorebookJsonText(text);
      if (imported.length === 0) {
        setErrorMsg('가져올 수 있는 로어북 항목이 없습니다.');
        return;
      }
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        lorebook: [...cur.lorebook, ...imported],
      }));
      setNotice(`로어북 항목 ${imported.length}개를 추가했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '로어북 JSON을 해석하지 못했습니다.');
    }
  };

  const buildEffectiveAiRequest = (
    taskSystemPrompt: string,
    opts?: { skipPreset?: boolean }
  ) => {
    const effectiveSettings =
      usePresetForAi && !opts?.skipPreset
        ? applyPresetSampling(settings, activePreset)
        : settings;
    const presetGuidance =
      usePresetForAi && !opts?.skipPreset && activePreset
        ? buildPresetGuidanceText(activePreset, {
            charName: activeChar?.name || '캐릭터',
            userName: settings.userPersonaName || '사용자',
            modelName: settings.llmModelName,
            maxContext: settings.contextSize,
          })
        : '';

    // Place preset as secondary style reference BEFORE core task rules so user request & output format always win
    const combinedSystem = presetGuidance
      ? `[참고용 문체·표현 지침 — 전역 RisuP 프리셋 (${activePreset?.name})]\n아래 문체 참고 사항보다 핵심 작업 규칙과 사용자 요청사항이 항상 최우선이며, 출력 형식(JSON/단일 항목 본문)을 절대 위반하지 마세요.\n${presetGuidance}\n\n[핵심 작업 규칙]\n${taskSystemPrompt}`
      : taskSystemPrompt;

    return { effectiveSettings, combinedSystem };
  };

  const invokeWorkshopLlm = async (
    taskSystemPrompt: string,
    userPrompt: string,
    signal: AbortSignal,
    opts?: {
      skipPreset?: boolean;
      onStatus?: (msg: string) => void;
      minOutputTokens?: number;
      jsonMode?: boolean;
    }
  ): Promise<string> => {
    const { effectiveSettings, combinedSystem } = buildEffectiveAiRequest(
      taskSystemPrompt,
      opts
    );
    let requestSettings = effectiveSettings;
    if (opts?.minOutputTokens && opts.minOutputTokens > 0) {
      if (effectiveSettings.activeLlmRuntime === 'api') {
        if (
          effectiveSettings.maxTokens <= 0 ||
          effectiveSettings.maxTokens < opts.minOutputTokens
        ) {
          requestSettings = { ...effectiveSettings, maxTokens: opts.minOutputTokens };
        }
      } else {
        const ctxCap = Math.max(
          2048,
          Math.floor((effectiveSettings.contextSize || 8192) * 0.7)
        );
        const desired = Math.min(ctxCap, opts.minOutputTokens);
        if (effectiveSettings.maxTokens <= 0 || effectiveSettings.maxTokens < desired) {
          requestSettings = { ...effectiveSettings, maxTokens: desired };
        }
      }
    }
    const runCall = () =>
      sendLocalLlmChat(
        requestSettings,
        combinedSystem,
        [{ role: 'user', content: userPrompt }],
        signal,
        settings.userPersonaName || '사용자',
        undefined,
        opts?.jsonMode ? { jsonMode: true } : undefined
      );

    const res =
      settings.activeLlmRuntime !== 'api' && models.length > 0
        ? await runWithLocalLlmLifecycle(requestSettings, models, runCall, {
            onStatus: opts?.onStatus,
          })
        : await runCall();
    return res.text;
  };

  const runAiTask = async <T,>(
    busyKey: string,
    taskSystemPrompt: string,
    userPrompt: string,
    onResult: (text: string) => T,
    opts?: {
      skipPreset?: boolean;
      statusLabel?: string;
      minOutputTokens?: number;
      jsonMode?: boolean;
    }
  ) => {
    if (!hasLlmReady) {
      setErrorMsg('연결된 AI 모델이 없습니다. [설정 → 모델 · API]에서 먼저 연결해 주세요.');
      return;
    }
    const startCharId = activeCharIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyKey(busyKey);
    setAiStatusText(opts?.statusLabel || 'AI가 요청사항을 반영하고 있습니다...');
    setErrorMsg(null);
    setNotice(null);

    try {
      const text = await invokeWorkshopLlm(
        taskSystemPrompt,
        userPrompt,
        controller.signal,
        {
          skipPreset: opts?.skipPreset,
          minOutputTokens: opts?.minOutputTokens,
          jsonMode: opts?.jsonMode,
          onStatus: (m) => setAiStatusText(m),
        }
      );
      if (controller.signal.aborted) return;
      if (
        startCharId &&
        busyKey !== 'full-char' &&
        busyKey !== 'world-full' &&
        busyKey !== 'world-lore' &&
        activeCharIdRef.current !== startCharId
      ) {
        setNotice('캐릭터가 전환되어 이전 AI 작업 결과 반영을 취소했습니다.');
        return;
      }
      onResult(text);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setNotice('AI 작업을 중단했습니다.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'AI 처리 중 오류가 발생했습니다.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setAiBusyKey(null);
      setAiStatusText(null);
    }
  };

  const handleCancelAi = () => {
    abortRef.current?.abort();
  };

  const saveUndoSnapshot = (card: CharacterCard) => {
    setUndoSnapshot({
      ...card,
      tags: [...card.tags],
      alternateGreetings: [...card.alternateGreetings],
      lorebook: card.lorebook.map((l) => ({
        ...l,
        keys: [...l.keys],
        secondaryKeys: l.secondaryKeys ? [...l.secondaryKeys] : undefined,
      })),
    });
  };

  const handleUndoLastAiChange = () => {
    if (!undoSnapshot || !activeChar || undoSnapshot.id !== activeChar.id) return;
    onUpdateCharacter(undoSnapshot);
    setUndoSnapshot(null);
    setNotice('직전 AI 수정/번역 전 상태로 되돌렸습니다.');
    setErrorMsg(null);
  };

  const getTargetOutputLanguage = (card: CharacterCard): string =>
    card.responseLang === '자동 (원문 유지)'
      ? appLanguageToTargetName(settings.language)
      : card.responseLang;

  const buildCardContextSummary = (
    card: CharacterCard,
    excludeField?: EditableCardField
  ): string => {
    const lines: string[] = [];
    if (excludeField !== 'name' && card.name.trim()) lines.push(`- 캐릭터 이름: ${card.name}`);
    if (excludeField !== 'subtitle' && card.subtitle.trim()) lines.push(`- 한 줄 소개: ${card.subtitle}`);
    if (excludeField !== 'tags' && card.tags.length > 0) lines.push(`- 태그: ${card.tags.join(', ')}`);
    if (excludeField !== 'personality' && card.personality.trim()) {
      lines.push(`- 성격·말투:\n${card.personality.slice(0, 1600)}`);
    }
    if (excludeField !== 'description' && card.description.trim()) {
      lines.push(`- 상세 설정:\n${card.description.slice(0, 3200)}`);
    }
    if (excludeField !== 'scenario' && card.scenario.trim()) {
      lines.push(`- 시나리오:\n${card.scenario.slice(0, 1400)}`);
    }
    if (excludeField !== 'firstMessage' && card.firstMessage.trim()) {
      lines.push(`- 첫 메시지:\n${card.firstMessage.slice(0, 1600)}`);
    }
    if (excludeField !== 'mesExample' && card.mesExample.trim()) {
      lines.push(`- 예시 대화:\n${card.mesExample.slice(0, 1400)}`);
    }
    if (excludeField !== 'systemPrompt' && card.systemPrompt.trim()) {
      lines.push(`- 캐릭터 시스템 프롬프트:\n${card.systemPrompt.slice(0, 800)}`);
    }
    if (excludeField !== 'postHistoryInstructions' && card.postHistoryInstructions.trim()) {
      lines.push(`- 대화 후 지시사항:\n${card.postHistoryInstructions.slice(0, 800)}`);
    }
    if (card.lorebook.length > 0) {
      lines.push(
        `- 연결된 로어북(${card.lorebook.length}개): ${card.lorebook
          .slice(0, 8)
          .map((l) => `${l.name}(${l.keys.slice(0, 3).join('/')})`)
          .join(', ')}`
      );
    }
    return lines.join('\n');
  };

  /**
   * Top-level Whole-Card AI Actions:
   * - generate: create full character content from user request / seed
   * - edit: modify existing card content faithfully according to user request
   * - regenerate: rewrite all card fields fresh with a new take while honoring user request
   */
  const handleAiWholeCard = async (mode: 'generate' | 'edit' | 'regenerate') => {
    if (!activeChar) return;
    const req = aiRequest.trim();

    if (mode === 'edit' && !req) {
      setErrorMsg('전체내용 수정을 하려면 위 [AI 요청사항] 칸에 어떻게 수정할지 먼저 적어 주세요.');
      return;
    }

    const hasExistingContent = Boolean(
      activeChar.description.trim() ||
        activeChar.personality.trim() ||
        activeChar.scenario.trim() ||
        activeChar.firstMessage.trim()
    );

    if (mode === 'generate' && !req && !activeChar.subtitle.trim() && (!activeChar.name.trim() || activeChar.name === '새 캐릭터')) {
      setErrorMsg('전체내용 생성을 하려면 [AI 요청사항] 칸에 원하는 캐릭터 컨셉이나 키워드를 입력해 주세요.');
      return;
    }

    const targetLang = getTargetOutputLanguage(activeChar);
    const schemaLine = includeLoreInWholeAi
      ? '{"name":"이름","subtitle":"한 줄 소개","tags":["태그1","태그2"],"personality":"겉태도·내면동기·약점·감정패턴·말투·호칭 요약","description":"[외형 디테일]\\n...\\n[성격 및 내면]\\n...\\n[말투 및 행동 습관]\\n...\\n[배경 스토리 및 현재 목표]\\n...\\n[관계 및 세계관 접점]\\n...","scenario":"현재 시간·장소·사건 맥락과 당면 목표","firstMessage":"{{user}}에게 건네는 생생한 첫 메시지","alternateGreetings":["대체 첫 상황 1"],"mesExample":"{{user}}: ...\\n{{char}}: ...","visualAppearance":"clean English Base tags only","visualOutfits":[{"name":"기본 의상","prompt":"clean English outfit tags"}],"systemPrompt":"캐릭터 전용 시스템 프롬프트(불필요 시 빈 문자열)","postHistoryInstructions":"대화 후 지시사항(불필요 시 빈 문자열)","creatorNotes":"제작자 메모(불필요 시 빈 문자열)","lorebook":[{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]}'
      : '{"name":"이름","subtitle":"한 줄 소개","tags":["태그1","태그2"],"personality":"겉태도·내면동기·약점·감정패턴·말투·호칭 요약","description":"[외형 디테일]\\n...\\n[성격 및 내면]\\n...\\n[말투 및 행동 습관]\\n...\\n[배경 스토리 및 현재 목표]\\n...\\n[관계 및 세계관 접점]\\n...","scenario":"현재 시간·장소·사건 맥락과 당면 목표","firstMessage":"{{user}}에게 건네는 생생한 첫 메시지","alternateGreetings":["대체 첫 상황 1"],"mesExample":"{{user}}: ...\\n{{char}}: ...","visualAppearance":"clean English Base tags only","visualOutfits":[{"name":"기본 의상","prompt":"clean English outfit tags"}],"systemPrompt":"캐릭터 전용 시스템 프롬프트(불필요 시 빈 문자열)","postHistoryInstructions":"대화 후 지시사항(불필요 시 빈 문자열)","creatorNotes":"제작자 메모(불필요 시 빈 문자열)"}';

    const modeRules =
      mode === 'edit'
        ? [
            '작업 모드: [전체내용 수정]',
            '1. <user_request>에 적힌 사용자의 수정 요청사항을 최우선으로 정확하고 철저하게 반영하여 관련 있는 모든 항목을 일관되게 수정하세요.',
            '2. 사용자가 변경을 요청하지 않은 기존 설정, 고유명사, 관계, 서식, {{char}}/{{user}} 매크로, 분량은 절대 임의로 삭제하거나 축약하지 말고 그대로 유지하세요.',
            '3. 수정·확장이 필요한 부분은 아래 상세 프로필 작성 기준에 맞춰 입체적이고 구체적으로 보강하세요.',
          ].join('\n')
        : mode === 'regenerate'
          ? [
              '작업 모드: [전체내용 재생성]',
              '1. 기존 카드의 핵심 정체성/테마와 <user_request>를 바탕으로 모든 항목을 처음부터 새롭고 더 입체적인 설정·대표 대사·전개로 다시 작성하세요.',
              '2. 기존 문장을 그대로 복사하지 말고 참신한 디테일, 뚜렷한 말투, 몰입감 있는 첫 메시지로 재구성하세요.',
              '3. <user_request>가 있다면 그 조건을 100% 최우선으로 반영하세요.',
            ].join('\n')
          : [
              '작업 모드: [전체내용 생성]',
              '1. <user_request>와 기본 정보를 바탕으로 완성도 높은 RisuAI/SillyTavern 캐릭터 카드 전체 항목을 새로 창작하세요.',
              '2. 모든 설정이 서로 유기적으로 이어지도록 구체적이고 입체적으로 작성하세요.',
            ].join('\n');

    const sys = [
      '당신은 RisuAI · SillyTavern 캐릭터 카드 및 로어북 전문 작가이자 정밀 편집자입니다.',
      modeRules,
      DETAILED_PROFILE_WRITING_RULES,
      `출력 언어: ${targetLang} (단, visualAppearance와 visualOutfits[].prompt는 이미지 모델용 영문 태그로 유지하고, 사용자가 다른 언어를 지정했다면 사용자 요청을 따르세요.)`,
      '대사와 지문에서는 {{char}}, {{user}} 매크로를 자연스럽게 유지·활용하세요.',
      STRICT_JSON_OBJECT_OUTPUT_RULE,
      `JSON 스키마: ${schemaLine}`,
    ].join('\n\n');

    const currentCardJson = JSON.stringify(
      {
        name: activeChar.name,
        subtitle: activeChar.subtitle,
        tags: activeChar.tags,
        personality: activeChar.personality,
        description: activeChar.description,
        scenario: activeChar.scenario,
        firstMessage: activeChar.firstMessage,
        alternateGreetings: activeChar.alternateGreetings,
        mesExample: activeChar.mesExample,
        systemPrompt: activeChar.systemPrompt,
        postHistoryInstructions: activeChar.postHistoryInstructions,
        creatorNotes: activeChar.creatorNotes || '',
        ...(includeLoreInWholeAi
          ? {
              lorebook: activeChar.lorebook.map((l) => ({
                id: l.id,
                name: l.name,
                keys: l.keys,
                content: l.content,
                alwaysActive: Boolean(l.alwaysActive || l.constant),
              })),
            }
          : {}),
      },
      null,
      2
    );

    const ragRes = runScopedRag({
      caller: `character-whole:${mode}`,
      query: [req, activeChar.name, activeChar.subtitle, activeChar.scenario.slice(0, 140)]
        .filter(Boolean)
        .join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 6,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `<user_request>\n${req || (mode === 'regenerate' ? '기존 테마를 살려 더 입체적이고 매력적인 버전으로 새롭게 재작성해 주세요.' : '입력된 기본 정보를 바탕으로 완성도 높은 캐릭터 카드를 작성해 주세요.')}\n</user_request>`,
      hasExistingContent || activeChar.name.trim()
        ? `<current_card>\n${currentCardJson}\n</current_card>`
        : '',
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      includeLoreInWholeAi && (mode === 'generate' || (mode === 'regenerate' && activeChar.lorebook.length === 0))
        ? '로어북(lorebook)은 세계관·장소·인물·핵심 규칙 중심으로 3개 내외를 함께 생성해 주세요.'
        : '',
      '반드시 ``` 코드블록이나 서문·후문 없이 { 로 시작해 } 로 끝나는 단일 JSON 객체만 출력하세요. 문자열 내부 큰따옴표는 \\", 줄바꿈은 \\n으로 이스케이프하세요.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const statusLabel =
      mode === 'edit'
        ? '요청사항대로 카드 전체를 수정하는 중...'
        : mode === 'regenerate'
          ? '카드 전체 내용을 새롭게 재생성하는 중...'
          : '카드 전체 내용을 생성하는 중...';

    await runAiTask(
      `whole-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const parsed = normalizeGeneratedCharacterDraft(
          parseLlmJsonSafe<unknown>(raw, { debugLabel: `whole-${mode}` }),
          mode === 'generate'
        );
        saveUndoSnapshot(latestChar);

        const prevById = new Map(latestChar.lorebook.map((e) => [e.id, e]));
        const prevByName = new Map(
          latestChar.lorebook.map((e) => [e.name.trim().toLowerCase(), e])
        );
        const matchedPrevIds = new Set<string>();
        const nextLore: LorebookEntry[] =
          includeLoreInWholeAi && Array.isArray(parsed.lorebook)
            ? (() => {
                const mapped: LorebookEntry[] = parsed.lorebook
                  .filter((l) => l && (l.name || l.content))
                  .map((l, idx) => {
                    const rawObj = l as Record<string, unknown>;
                    const incomingId =
                      typeof rawObj.id === 'string' ? rawObj.id.trim() : '';
                    const incomingName = String(l.name || '').trim();
                    const prevEntry =
                      (incomingId ? prevById.get(incomingId) : undefined) ||
                      (incomingName
                        ? prevByName.get(incomingName.toLowerCase())
                        : undefined) ||
                      (mode === 'edit' ? undefined : latestChar.lorebook[idx]);
                    if (prevEntry) matchedPrevIds.add(prevEntry.id);
                    const incomingKeys = Array.isArray(l.keys)
                      ? l.keys.map((k) => String(k).trim()).filter(Boolean)
                      : [];
                    return {
                      ...(prevEntry || {}),
                      id: prevEntry?.id || `lore-ai-${Date.now()}-${idx}`,
                      name: incomingName || prevEntry?.name || `로어북 ${idx + 1}`,
                      keys:
                        incomingKeys.length > 0
                          ? incomingKeys
                          : prevEntry?.keys || [],
                      secondaryKeys: prevEntry?.secondaryKeys || [],
                      content:
                        String(l.content || '').trim() || prevEntry?.content || '',
                      enabled: prevEntry ? prevEntry.enabled : true,
                      alwaysActive: Boolean(l.alwaysActive),
                      constant: Boolean(l.alwaysActive),
                      insertionOrder: prevEntry?.insertionOrder ?? (idx + 1) * 10,
                    };
                  });
                if (mode === 'edit') {
                  for (const orig of latestChar.lorebook) {
                    if (!matchedPrevIds.has(orig.id)) {
                      mapped.push(orig);
                    }
                  }
                }
                return mapped;
              })()
            : latestChar.lorebook;

        const pickStr = (incoming: unknown, fallback: string) =>
          typeof incoming === 'string'
            ? mode === 'edit'
              ? incoming.trim()
              : incoming.trim() || fallback
            : fallback;

        const cleanedBase = sanitizeBaseVisualTags(parsed.visualAppearance);
        const existingOutfits = latestChar.visualOutfits || [];
        const hasNewOutfits =
          Array.isArray(parsed.visualOutfits) &&
          parsed.visualOutfits.some((o) => o && (o.name?.trim() || o.prompt?.trim()));
        const shouldReplaceOutfits =
          existingOutfits.length === 0 || mode === 'edit' || mode === 'regenerate';
        const parsedOutfits =
          shouldReplaceOutfits && hasNewOutfits && Array.isArray(parsed.visualOutfits)
            ? parsed.visualOutfits
                .filter((o) => o && (o.name?.trim() || o.prompt?.trim()))
                .slice(0, 3)
                .map((o, idx) => ({
                  id: existingOutfits[idx]?.id || `outfit-ai-${Date.now()}-${idx}`,
                  name: String(o.name || `기본 의상 ${idx + 1}`).trim(),
                  prompt: sanitizeBaseVisualTags(o.prompt) || String(o.prompt || '').trim(),
                }))
            : existingOutfits;

        const updated: CharacterCard = {
          ...latestChar,
          name: pickStr(parsed.name, latestChar.name),
          subtitle: pickStr(parsed.subtitle, latestChar.subtitle),
          tags: Array.isArray(parsed.tags) && parsed.tags.length > 0
            ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
            : latestChar.tags,
          personality: pickStr(parsed.personality, latestChar.personality),
          description: pickStr(parsed.description, latestChar.description),
          scenario: pickStr(parsed.scenario, latestChar.scenario),
          firstMessage: pickStr(parsed.firstMessage, latestChar.firstMessage),
          alternateGreetings: Array.isArray(parsed.alternateGreetings)
            ? parsed.alternateGreetings.map((g) => String(g).trim()).filter(Boolean)
            : latestChar.alternateGreetings,
          mesExample: pickStr(parsed.mesExample, latestChar.mesExample),
          systemPrompt:
            typeof parsed.systemPrompt === 'string'
              ? parsed.systemPrompt.trim()
              : latestChar.systemPrompt,
          postHistoryInstructions:
            typeof parsed.postHistoryInstructions === 'string'
              ? parsed.postHistoryInstructions.trim()
              : latestChar.postHistoryInstructions,
          creatorNotes:
            typeof parsed.creatorNotes === 'string'
              ? parsed.creatorNotes.trim()
              : latestChar.creatorNotes,
          visualAppearance:
            cleanedBase || latestChar.visualAppearance,
          visualOutfits: parsedOutfits,
          activeOutfitId:
            latestChar.activeOutfitId ||
            (existingOutfits.length === 0 && parsedOutfits[0]?.id ? parsedOutfits[0].id : latestChar.activeOutfitId),
          lorebook: nextLore,
        };

        onUpdateCharacter(updated);
        if (ragEnabled) {
          const nextIdx = buildWorkshopRagIndex(
            characters.map((c) => (c.id === updated.id ? updated : c)),
            worldviews
          );
          const syncSummary = runWorkshopGlobalRagSync(nextIdx, updated, activeWorldview, true);
          setLastGlobalRagSync(syncSummary);
          setRagLogs(getWorkshopRagLogs());
        }
        setNotice(
          mode === 'edit'
            ? '요청사항을 반영해 카드 전체 내용을 수정했습니다. (마음에 들지 않으면 되돌리기 가능)'
            : mode === 'regenerate'
              ? '카드 전체 내용을 새롭게 재생성했습니다.'
              : `"${updated.name}" 캐릭터 카드 전체 내용을 생성했습니다.`
        );
      },
      { statusLabel, minOutputTokens: 8192, jsonMode: true }
    );
  };

  /**
   * Per-field AI Edit & Regenerate:
   * - edit: strictly applies aiRequest to the CURRENT value entered in this input box
   * - regenerate: creates a fresh new value for this field from scratch using card context + aiRequest
   */
  const handleAiFieldAction = async (
    field: EditableCardField,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const meta = CARD_FIELD_META[field];
    const req = aiRequest.trim();
    const currentVal =
      field === 'tags'
        ? activeChar.tags.join(', ')
        : String(activeChar[field] || '');
    const targetLang = getTargetOutputLanguage(activeChar);

    if (mode === 'edit' && !currentVal.trim() && !req) {
      setErrorMsg(
        `[${meta.label}] 칸이 비어 있습니다. 내용을 입력하거나 [AI 요청사항]을 적은 뒤 누르거나 [재생성]을 사용해 주세요.`
      );
      return;
    }

    const sys = [
      `당신은 RisuAI 캐릭터 카드 정밀 편집 전문가입니다. 대상 항목: "${meta.label}".`,
      meta.guide,
      mode === 'edit'
        ? [
            '작업 모드: [AI 수정]',
            '- <current_value>에 현재 입력된 값을 기반으로 <user_request>의 지시사항을 정확히 반영해 수정하세요.',
            '- 사용자가 수정하라고 한 부분은 확실하게 고치고, 수정 요청과 무관한 기존 정보·고유명사·서식·{{char}}/{{user}} 매크로는 최대한 유지하세요.',
            '- <user_request>가 비어 있다면 현재 입력된 값의 의도를 유지하면서 문장을 더 자연스럽고 구체적으로 다듬으세요.',
          ].join('\n')
        : [
            '작업 모드: [재생성]',
            '- 카드의 전체 설정(<card_context>)과 <user_request>를 바탕으로 이 항목을 처음부터 새롭게 다시 작성하세요.',
            '- <previous_value>가 있더라도 그대로 베끼지 말고 새로운 구상·표현으로 다시 생성하세요.',
          ].join('\n'),
      `기본 언어: ${targetLang} (단, <user_request>나 <current_value>에서 다른 언어를 원하면 그에 맞추세요.)`,
      '절대 설명, 머리말("수정 결과:" 등), 마크다운 코드블록(```)을 붙이지 말고 해당 항목에 바로 들어갈 최종 텍스트만 출력하세요.',
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: `character-field:${field}`,
      query: [req, meta.label, currentVal.slice(0, 180)].filter(Boolean).join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const contextSummary = buildCardContextSummary(activeChar, field);
    const userMsg = [
      contextSummary ? `<card_context>\n${contextSummary}\n</card_context>` : '',
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${currentVal || '(비어 있음)'}\n</current_value>`
        : currentVal.trim()
          ? `<previous_value>\n${currentVal}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '현재 입력된 내용을 더 자연스럽고 완성도 높게 다듬어 주세요.' : '캐릭터 설정에 잘 어울리게 새롭게 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const targetCharId = activeChar.id;
    await runAiTask(
      `field-${field}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        let cleaned = stripThinkAndFences(raw);
        if (meta.singleLine) {
          cleaned = cleaned.split('\n').map((s) => s.trim()).filter(Boolean)[0] || cleaned;
          cleaned = cleaned.replace(/^["'「『]+|["'」』]+$/g, '').trim();
        }
        const latestChar =
          charactersRef.current.find((c) => c.id === targetCharId) || activeChar;
        saveUndoSnapshot(latestChar);
        if (field === 'tags') {
          const parsedTags = cleaned
            .split(/[,\n#]+/)
            .map((t) => t.trim())
            .filter(Boolean);
          updateCharField({ tags: parsedTags }, targetCharId);
        } else {
          updateCharField({ [field]: cleaned } as Partial<CharacterCard>, targetCharId);
        }
        setNotice(
          `[${meta.label}] 항목을 ${mode === 'edit' ? '요청사항에 맞춰 AI 수정' : '새롭게 재생성'}했습니다.`
        );
      },
      {
        statusLabel: `[${meta.label}] ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
        ...(field === 'description' ||
        field === 'personality' ||
        field === 'scenario' ||
        field === 'firstMessage' ||
        field === 'mesExample'
          ? { minOutputTokens: 2048 }
          : {}),
      }
    );
  };

  /**
   * Per-item AI Edit & Regenerate for Alternate Greetings
   */
  const handleAiAltGreetingAction = async (
    idx: number,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const currentVal = activeChar.alternateGreetings[idx] || '';
    const req = aiRequest.trim();
    const targetLang = getTargetOutputLanguage(activeChar);

    const sys = [
      '당신은 RisuAI 캐릭터 카드 첫 메시지 전문 작가입니다.',
      mode === 'edit'
        ? '작업 모드: [AI 수정] — <current_value>에 입력된 대체 첫 메시지를 <user_request>대로 정확히 수정하세요. 요청과 무관한 서식과 {{char}}/{{user}} 매크로는 유지하세요.'
        : '작업 모드: [재생성] — 기본 첫 메시지 및 기존 대체 인사말과 겹치지 않는 새롭고 매력적인 시작 상황의 대체 첫 메시지를 작성하세요.',
      `언어: ${targetLang}. 설명이나 코드블록 없이 대체 첫 메시지 본문만 출력하세요.`,
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: 'character-alt-greeting',
      query: [req, activeChar.scenario.slice(0, 160), currentVal.slice(0, 160)]
        .filter(Boolean)
        .join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `<card_context>\n${buildCardContextSummary(activeChar)}\n</card_context>`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${currentVal || '(비어 있음)'}\n</current_value>`
        : currentVal.trim()
          ? `<previous_value>\n${currentVal}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '기존 대체 첫 메시지를 더 생생하고 자연스럽게 다듬어 주세요.' : '기존과 다른 새로운 만남/상황의 대체 첫 메시지를 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    await runAiTask(
      `alt-${idx}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const cleaned = stripThinkAndFences(raw);
        saveUndoSnapshot(latestChar);
        const next = [...latestChar.alternateGreetings];
        next[idx] = cleaned;
        updateCharField({ alternateGreetings: next }, latestChar.id);
        setNotice(
          `대체 인사말 #${idx + 1}을 ${mode === 'edit' ? 'AI 수정' : '재생성'}했습니다.`
        );
      },
      {
        statusLabel: `대체 인사말 #${idx + 1} ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
      }
    );
  };

  /**
   * Full Character Card Translator (Core fields + Alternate Greetings + Lorebook)
   */
  const handleTranslateFullCard = async () => {
    if (!activeChar) return;
    if (!hasLlmReady) {
      setErrorMsg('연결된 AI 모델이 없습니다. [설정 → 모델 · API]에서 먼저 연결해 주세요.');
      return;
    }

    const startChar = activeChar;
    const startCharId = startChar.id;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyKey('translate-card');
    setErrorMsg(null);
    setNotice(null);

    try {
      const targetLang = resolveTranslationTargetLang(
        translateTargetLang,
        settings.language
      );

      const payload: Record<string, unknown> = {};
      if (startChar.subtitle.trim()) payload.subtitle = startChar.subtitle;
      if (startChar.personality.trim()) payload.personality = startChar.personality;
      if (startChar.description.trim()) payload.description = startChar.description;
      if (startChar.scenario.trim()) payload.scenario = startChar.scenario;
      if (startChar.firstMessage.trim()) payload.firstMessage = startChar.firstMessage;
      if (startChar.alternateGreetings.some((g) => g.trim())) {
        payload.alternateGreetings = startChar.alternateGreetings;
      }
      if (startChar.mesExample.trim()) payload.mesExample = startChar.mesExample;
      if (startChar.systemPrompt.trim()) payload.systemPrompt = startChar.systemPrompt;
      if (startChar.postHistoryInstructions.trim()) {
        payload.postHistoryInstructions = startChar.postHistoryInstructions;
      }
      if ((startChar.creatorNotes || '').trim()) {
        payload.creatorNotes = startChar.creatorNotes;
      }
      if (startChar.tags.length > 0) payload.tags = startChar.tags;

      const loreChunks: LorebookEntry[][] = [];
      const CHUNK_SIZE = 6;
      for (let i = 0; i < startChar.lorebook.length; i += CHUNK_SIZE) {
        loreChunks.push(startChar.lorebook.slice(i, i + CHUNK_SIZE));
      }
      const totalSteps = (Object.keys(payload).length > 0 ? 1 : 0) + loreChunks.length;
      let stepIdx = 0;

      let translatedCore: Partial<CharacterCard> = {};
      if (Object.keys(payload).length > 0) {
        stepIdx += 1;
        setAiStatusText(
          `카드 본문 ${targetLang} 번역 중... (${stepIdx}/${Math.max(1, totalSteps)})`
        );
        const sys = [
          `당신은 RisuAI · SillyTavern 캐릭터 카드 전문 번역가입니다.`,
          `입력된 JSON 객체의 모든 문자열 값을 자연스럽고 문학적인 ${targetLang}(으)로 번역하여 동일한 키 구조의 유효한 JSON 객체 하나로만 반환하세요.`,
          '필수 규칙:',
          '1. {{char}}, {{user}}, {{original}}, HTML 태그, CSS, 정규식, 마크다운 기호(*, ", ```, <...>) 등 구조와 매크로는 절대 변형하지 말고 그대로 유지하세요.',
          '2. 내용을 생략하거나 요약하지 말고 원문의 의미·뉘앙스·말투를 빠짐없이 번역하세요.',
          '3. JSON 키 이름은 절대 바꾸지 마세요.',
          STRICT_JSON_OBJECT_OUTPUT_RULE,
        ].join('\n');

        const raw = await invokeWorkshopLlm(
          sys,
          JSON.stringify(payload, null, 2),
          controller.signal,
          {
            skipPreset: true,
            minOutputTokens: 8192,
            jsonMode: true,
            onStatus: (m) => setAiStatusText(m),
          }
        );
        if (controller.signal.aborted) return;

        const parsed = normalizeGeneratedCharacterDraft(
          parseLlmJsonSafe<unknown>(raw, { debugLabel: 'translate-card' })
        );
        translatedCore = {
          ...(typeof parsed.subtitle === 'string' ? { subtitle: parsed.subtitle.trim() } : {}),
          ...(typeof parsed.personality === 'string' ? { personality: parsed.personality.trim() } : {}),
          ...(typeof parsed.description === 'string' ? { description: parsed.description.trim() } : {}),
          ...(typeof parsed.scenario === 'string' ? { scenario: parsed.scenario.trim() } : {}),
          ...(typeof parsed.firstMessage === 'string' ? { firstMessage: parsed.firstMessage.trim() } : {}),
          ...(Array.isArray(parsed.alternateGreetings)
            ? { alternateGreetings: parsed.alternateGreetings.map((g) => String(g)) }
            : {}),
          ...(typeof parsed.mesExample === 'string' ? { mesExample: parsed.mesExample.trim() } : {}),
          ...(typeof parsed.systemPrompt === 'string' ? { systemPrompt: parsed.systemPrompt.trim() } : {}),
          ...(typeof parsed.postHistoryInstructions === 'string'
            ? { postHistoryInstructions: parsed.postHistoryInstructions.trim() }
            : {}),
          ...(typeof parsed.creatorNotes === 'string' ? { creatorNotes: parsed.creatorNotes.trim() } : {}),
          ...(Array.isArray(parsed.tags)
            ? { tags: parsed.tags.map((t) => String(t).trim()).filter(Boolean) }
            : {}),
        };
      }

      const translatedLore: LorebookEntry[] = [];
      for (const chunk of loreChunks) {
        if (controller.signal.aborted) return;
        stepIdx += 1;
        setAiStatusText(
          `로어북 ${targetLang} 번역 중... (${stepIdx}/${Math.max(1, totalSteps)})`
        );
        const loreInput = chunk.map((entry) => ({
          id: entry.id,
          name: entry.name,
          keys: entry.keys,
          content: entry.content,
        }));
        const loreSys = [
          `당신은 RisuAI 로어북 전문 번역가입니다.`,
          `입력된 JSON 배열 각 항목의 name, keys, content를 자연스러운 ${targetLang}(으)로 번역하여 동일한 id와 키 구조의 JSON 배열로만 반환하세요.`,
          '{{char}}, {{user}}, 매크로, 마크다운/HTML 서식은 유지하고, 트리거 키워드(keys)는 번역어와 핵심 원문 키워드가 잘 매칭되도록 자연스럽게 번역하세요.',
          STRICT_JSON_ARRAY_OUTPUT_RULE,
        ].join('\n');

        const rawLore = await invokeWorkshopLlm(
          loreSys,
          JSON.stringify(loreInput, null, 2),
          controller.signal,
          { skipPreset: true, minOutputTokens: 4096, onStatus: (m) => setAiStatusText(m) }
        );
        if (controller.signal.aborted) return;

        const parsedLore = normalizeGeneratedLoreList(
          parseLlmJsonSafe<unknown>(rawLore, {
            expectArray: true,
            debugLabel: 'translate-lore',
          })
        );
        const byId = new Map(
          parsedLore.map((item, i) => [item.id || chunk[i]?.id, item])
        );
        for (let i = 0; i < chunk.length; i++) {
          const orig = chunk[i];
          const tr = byId.get(orig.id) || parsedLore[i];
          translatedLore.push({
            ...orig,
            name: typeof tr?.name === 'string' && tr.name.trim() ? tr.name.trim() : orig.name,
            keys: Array.isArray(tr?.keys) && tr.keys.length > 0
              ? tr.keys.map((k) => String(k).trim()).filter(Boolean)
              : orig.keys,
            content:
              typeof tr?.content === 'string' && tr.content.trim().length > 0
                ? tr.content.trim()
                : orig.content,
          });
        }
      }

      if (controller.signal.aborted || activeCharIdRef.current !== startCharId) {
        setNotice('캐릭터가 전환되어 카드 번역 결과 반영을 취소했습니다.');
        return;
      }
      const latestChar =
        charactersRef.current.find((c) => c.id === startCharId);
      if (!latestChar) return;
      const nextCard: CharacterCard = {
        ...latestChar,
        ...translatedCore,
        responseLang: normalizeCardResponseLang(targetLang),
        lorebook: loreChunks.length > 0 ? translatedLore : latestChar.lorebook,
      };
      saveUndoSnapshot(latestChar);
      onUpdateCharacter(nextCard);
      setNotice(
        `"${nextCard.name}" 카드${loreChunks.length > 0 ? `와 로어북 ${translatedLore.length}개` : ''}를 ${targetLang}(으)로 번역했습니다. (원본 복원은 되돌리기)`
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setNotice('카드 번역을 중단했습니다.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : '카드 번역 중 오류가 발생했습니다.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setAiBusyKey(null);
      setAiStatusText(null);
    }
  };

  const handleGenerateFullCharacter = async () => {
    const concept = aiConcept.trim() || aiRequest.trim();
    if (!concept) {
      setErrorMsg('생성할 캐릭터 컨셉이나 키워드를 입력해 주세요.');
      return;
    }
    const sys = [
      '당신은 RisuAI · SillyTavern 캐릭터 카드 및 로어북 전문 작가입니다.',
      '사용자의 컨셉을 바탕으로 입체적이고 디테일이 살아 있는 캐릭터 카드와 로어북 초안을 반드시 유효한 JSON 객체 하나로만 출력하세요.',
      DETAILED_PROFILE_WRITING_RULES,
      STRICT_JSON_OBJECT_OUTPUT_RULE,
      '스키마는 다음 키를 포함하세요:',
      '{"name":"이름","subtitle":"한 줄 소개","personality":"겉태도·내면동기·약점·감정패턴·말투·호칭 요약","description":"[외형 디테일]\\n...\\n[성격 및 내면]\\n...\\n[말투 및 행동 습관]\\n...\\n[배경 스토리 및 현재 목표]\\n...\\n[관계 및 세계관 접점]\\n...","scenario":"현재 시간·장소·사건 맥락과 당면 목표","firstMessage":"{{user}}에게 건네는 생생한 첫 대사 및 지문","alternateGreetings":["대체 첫 상황 1"],"mesExample":"{{user}}: ...\\n{{char}}: ...","tags":["태그1","태그2"],"visualAppearance":"clean English Base tags only","visualOutfits":[{"name":"기본 의상","prompt":"clean English outfit tags"}],"lorebook":[{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"세계관/장소/인물 설정 본문","alwaysActive":false}]}',
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: 'ai-builder-full',
      query: concept,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `[캐릭터 컨셉 및 요청사항] ${concept}`,
      `[문체/언어] ${aiTone}`,
      `[생성할 로어북 항목 수] ${aiLoreCount}개`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      '대사와 지문에는 {{char}}, {{user}} 매크로를 자연스럽게 활용해 주세요.',
      '반드시 ``` 코드블록이나 서문·후문 없이 { 로 시작해 } 로 끝나는 단일 JSON 객체만 출력하세요. 문자열 내부 큰따옴표는 \\", 줄바꿈은 \\n으로 이스케이프하세요.',
    ]
      .filter(Boolean)
      .join('\n');

    await runAiTask(
      'full-char',
      sys,
      userMsg,
      (raw) => {
        const parsed = normalizeGeneratedCharacterDraft(
          parseLlmJsonSafe<unknown>(raw, { debugLabel: 'full-char' }),
          true
        );
        setAiDraft(parsed);
        setNotice(`"${parsed.name || '새 캐릭터'}" 상세 초안을 생성했습니다. 아래에서 검토 후 적용하세요.`);
      },
      { minOutputTokens: 8192, jsonMode: true }
    );
  };

  const applyAiDraftToCard = (mode: 'new' | 'overwrite') => {
    if (!aiDraft) return;
    if (mode === 'overwrite' && activeChar) saveUndoSnapshot(activeChar);
    const base = mode === 'new' || !activeChar ? createBlankCharacter() : activeChar;
    const nextLore: LorebookEntry[] = Array.isArray(aiDraft.lorebook)
      ? aiDraft.lorebook
          .filter((l) => l && (l.content || l.name))
          .map((l, idx) => ({
            id: `lore-ai-${Date.now()}-${idx}`,
            name: (l.name || `로어북 ${idx + 1}`).trim(),
            keys: Array.isArray(l.keys)
              ? l.keys.map((k) => String(k).trim()).filter(Boolean)
              : [],
            secondaryKeys: [],
            content: String(l.content || '').trim(),
            enabled: true,
            alwaysActive: Boolean(l.alwaysActive),
            constant: Boolean(l.alwaysActive),
            insertionOrder: (idx + 1) * 10,
          }))
      : base.lorebook;

    const cleanedDraftBase = sanitizeBaseVisualTags(aiDraft.visualAppearance);
    const hasDraftOutfits =
      Array.isArray(aiDraft.visualOutfits) &&
      aiDraft.visualOutfits.some((o) => o && (o.name?.trim() || o.prompt?.trim()));
    const shouldReplaceOutfits =
      mode === 'new' ||
      (mode === 'overwrite' && hasDraftOutfits) ||
      !(base.visualOutfits && base.visualOutfits.length > 0);
    const nextOutfits =
      shouldReplaceOutfits && Array.isArray(aiDraft.visualOutfits)
        ? aiDraft.visualOutfits
            .filter((o) => o && (o.name?.trim() || o.prompt?.trim()))
            .slice(0, 3)
            .map((o, idx) => ({
              id: `outfit-ai-${Date.now()}-${idx}`,
              name: String(o.name || `기본 의상 ${idx + 1}`).trim(),
              prompt: sanitizeBaseVisualTags(o.prompt) || String(o.prompt || '').trim(),
            }))
        : base.visualOutfits;

    const strOr = (v: unknown, fallback: string) =>
      typeof v === 'string' ? v.trim() : fallback.trim();

    const built: CharacterCard = {
      ...base,
      avatar: aiDraftAvatar || base.avatar,
      name: strOr(aiDraft.name, '') || base.name || '새 캐릭터',
      subtitle: strOr(aiDraft.subtitle, base.subtitle),
      personality: strOr(aiDraft.personality, base.personality),
      description: strOr(aiDraft.description, base.description),
      scenario: strOr(aiDraft.scenario, base.scenario),
      firstMessage: strOr(aiDraft.firstMessage, base.firstMessage),
      alternateGreetings: Array.isArray(aiDraft.alternateGreetings)
        ? aiDraft.alternateGreetings.map((g) => String(g).trim()).filter(Boolean)
        : base.alternateGreetings,
      mesExample: strOr(aiDraft.mesExample, base.mesExample),
      systemPrompt: strOr(aiDraft.systemPrompt, base.systemPrompt),
      postHistoryInstructions: strOr(
        aiDraft.postHistoryInstructions,
        base.postHistoryInstructions
      ),
      creatorNotes: strOr(aiDraft.creatorNotes, base.creatorNotes || ''),
      tags: Array.isArray(aiDraft.tags)
        ? aiDraft.tags.map((t) => String(t).trim()).filter(Boolean)
        : base.tags,
      visualAppearance: cleanedDraftBase || base.visualAppearance,
      visualOutfits: nextOutfits,
      activeOutfitId:
        base.activeOutfitId || (nextOutfits && nextOutfits[0]?.id ? nextOutfits[0].id : base.activeOutfitId),
      lorebook: mode === 'new' ? nextLore : [...base.lorebook, ...nextLore],
    };

    if (mode === 'new') {
      onAddCharacter(built);
      onSelectChar(built.id);
      setNotice(`"${built.name}"을 새 캐릭터로 추가했습니다.`);
    } else {
      onUpdateCharacter(built);
      setNotice(`"${built.name}"에 AI 초안을 반영했습니다.`);
    }
    if (ragEnabled) {
      const nextChars =
        mode === 'new'
          ? [built, ...characters]
          : characters.map((c) => (c.id === built.id ? built : c));
      const nextIdx = buildWorkshopRagIndex(nextChars, worldviews);
      const syncSummary = runWorkshopGlobalRagSync(nextIdx, built, activeWorldview, true);
      setLastGlobalRagSync(syncSummary);
      setRagLogs(getWorkshopRagLogs());
    }
    setAiDraftAvatar('');
    setTab('character');
  };

  const handleAiGenerateLoreEntries = async () => {
    if (!activeChar) return;
    const topic = aiLoreTopic.trim() || aiRequest.trim();
    if (!topic) {
      setErrorMsg('생성할 로어북 주제(지역, 세력, 인물, 규칙 등)를 입력해 주세요.');
      return;
    }
    const sys = [
      '당신은 롤플레잉 세계관 로어북 설계자입니다.',
      '요청한 주제에 맞는 로어북 항목들을 반드시 유효한 JSON 배열로만 출력하세요.',
      STRICT_JSON_ARRAY_OUTPUT_RULE,
      '형식: [{"name":"항목 제목","keys":["트리거키워드1","키워드2"],"content":"상세 세계관 설정","alwaysActive":false}]',
    ].join('\n');

    const ragRes = runScopedRag({
      caller: 'lorebook-batch-gen',
      query: topic,
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 6,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `캐릭터: ${activeChar.name}`,
      activeChar.description ? `배경 설정: ${activeChar.description.slice(0, 900)}` : '',
      activeChar.scenario ? `시나리오: ${activeChar.scenario.slice(0, 500)}` : '',
      `기존 로어북 제목들: ${activeChar.lorebook.map((l) => l.name).join(', ') || '없음'}`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      `[추가할 로어북 주제/요청사항] ${topic}`,
      `[항목 수] ${aiLoreBatchCount}개`,
      '기존 로어북과 겹치지 않으면서 대화에서 키워드로 잘 발동되도록 작성해 주세요.',
    ]
      .filter(Boolean)
      .join('\n');

    await runAiTask(
      'lore-gen',
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const list = normalizeGeneratedLoreList(
          parseLlmJsonSafe<unknown>(raw, { expectArray: true, debugLabel: 'lore-gen' })
        );
        const baseOrder = (latestChar.lorebook.length + 1) * 10;
        const newEntries: LorebookEntry[] = list
          .filter((item) => Boolean(item.content || item.name))
          .map((item, idx) => ({
            id: `lore-ai-${Date.now()}-${idx}`,
            name: (item.name || `로어북 ${latestChar.lorebook.length + idx + 1}`).trim(),
            keys: Array.isArray(item.keys) ? item.keys : [],
            secondaryKeys: [],
            content: (item.content || '').trim(),
            enabled: true,
            alwaysActive: Boolean(item.alwaysActive),
            constant: Boolean(item.alwaysActive),
            insertionOrder: baseOrder + idx * 10,
          }));
        if (newEntries.length === 0) {
          setErrorMsg('생성된 로어북 항목이 비어 있습니다.');
          return;
        }
        saveUndoSnapshot(latestChar);
        updateCharField({ lorebook: [...latestChar.lorebook, ...newEntries] }, latestChar.id);
        setAiLoreTopic('');
        setNotice(`AI가 로어북 항목 ${newEntries.length}개를 추가했습니다.`);
      },
      { minOutputTokens: 4096 }
    );
  };

  const handleAiLoreEntryAction = async (
    entry: LorebookEntry,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const req = aiRequest.trim() || aiLoreTopic.trim();
    const sys = [
      '당신은 롤플레잉 로어북 전문 작가이자 편집자입니다.',
      mode === 'edit'
        ? '작업 모드: [AI 수정] — <current_value>의 기존 로어북 본문을 <user_request>에 맞춰 정확히 수정하고, 무관한 설정은 유지하세요.'
        : '작업 모드: [재생성] — 항목 제목, 트리거 키워드, <user_request>를 바탕으로 새롭고 입체적인 로어북 본문을 처음부터 다시 작성하세요.',
      '설명이나 코드블록 없이 로어북 본문 텍스트만 출력하세요.',
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: `lorebook-entry:${mode}`,
      query: [entry.name, entry.keys.join(' '), req].filter(Boolean).join(' '),
      keywords: [activeChar.name, ...entry.keys],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `캐릭터: ${activeChar.name}`,
      `항목 제목: ${entry.name}`,
      `트리거 키워드: ${entry.keys.join(', ') || '없음'}`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${entry.content || '(비어 있음)'}\n</current_value>`
        : entry.content.trim()
          ? `<previous_value>\n${entry.content}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '기존 설정을 유지하면서 디테일과 표현을 더 구체적으로 다듬어 주세요.' : '이 제목과 키워드에 어울리는 새로운 로어북 설정 본문을 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    await runAiTask(
      `lore-${entry.id}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        saveUndoSnapshot(latestChar);
        const nextContent = stripThinkAndFences(raw);
        updateCharById(latestChar.id, (cur) => ({
          ...cur,
          lorebook: cur.lorebook.map((item) =>
            item.id === entry.id ? { ...item, content: nextContent } : item
          ),
        }));
        setNotice(
          `"${entry.name}" 로어북 내용을 ${mode === 'edit' ? 'AI 수정' : '재생성'}했습니다.`
        );
      },
      {
        statusLabel: `"${entry.name}" 로어북 ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
      }
    );
  };

  const renderFieldAiButtons = (field: EditableCardField, compact = false) => {
    const editKey = `field-${field}-edit`;
    const regenKey = `field-${field}-regenerate`;
    const editBusy = aiBusyKey === editKey;
    const regenBusy = aiBusyKey === regenKey;
    const btnHeight = compact ? 'min-h-[28px] px-2 text-[10px]' : 'min-h-[32px] px-2.5 text-[11px]';

    return (
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={Boolean(aiBusyKey)}
          onClick={() => void handleAiFieldAction(field, 'edit')}
          className={`${btnHeight} rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 font-semibold flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap transition-colors`}
          title="상단 AI 요청사항을 반영해 현재 입력된 값을 수정"
        >
          <Wand2 className={`w-3 h-3 shrink-0 ${editBusy ? 'animate-spin' : ''}`} />
          AI 수정
        </button>
        <button
          type="button"
          disabled={Boolean(aiBusyKey)}
          onClick={() => void handleAiFieldAction(field, 'regenerate')}
          className={`kora-btn-glass ${btnHeight} rounded-lg text-slate-700 dark:text-slate-200 hover:text-[#3B9EFF] font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap transition-colors`}
          title="카드 설정과 요청사항을 바탕으로 이 항목을 새로 생성"
        >
          <RefreshCw className={`w-3 h-3 shrink-0 ${regenBusy ? 'animate-spin' : ''}`} />
          재생성
        </button>
      </div>
    );
  };

  const updateLoreEntry = (entryId: string, patch: Partial<LorebookEntry>) => {
    if (!activeChar) return;
    updateCharField({
      lorebook: activeChar.lorebook.map((item) =>
        item.id === entryId ? { ...item, ...patch } : item
      ),
    });
  };

  const handleAddLoreEntry = () => {
    if (!activeChar) return;
    const nextOrder = (activeChar.lorebook.length + 1) * 10;
    updateCharField({
      lorebook: [createBlankLoreEntry(nextOrder), ...activeChar.lorebook],
    });
  };

  const handleDuplicateLoreEntry = (entry: LorebookEntry) => {
    if (!activeChar) return;
    const copy: LorebookEntry = {
      ...entry,
      id: `lore-copy-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `${entry.name} (복사)`,
    };
    updateCharField({ lorebook: [...activeChar.lorebook, copy] });
  };

  const handleDeleteLoreEntry = (entryId: string) => {
    if (!activeChar) return;
    updateCharField({
      lorebook: activeChar.lorebook.filter((item) => item.id !== entryId),
    });
  };

  const handleComposeWorkshopPrompt = (
    overrideRagEnabled?: boolean
  ): WorkshopImagePromptResult | null => {
    if (!activeChar) return null;
    const outfitExplicitlyOmitted = activeChar.activeOutfitId === '__none__';
    const selectedOutfit = outfitExplicitlyOmitted
      ? null
      : (activeChar.visualOutfits || []).find((o) => o.id === activeChar.activeOutfitId) ||
        activeChar.visualOutfits?.[0] ||
        null;

    const composed = composeWorkshopImagePrompt({
      index: getWorkshopRagIndex(),
      character: activeChar,
      worldview: activeWorldview,
      mode: 'auto',
      sheetPreset,
      selectedOutfit,
      outfitExplicitlyOmitted,
      userPoseOverride,
      userBackgroundOverride: userBgOverride,
      userExtraPrompt: userVisualExtra,
      ragEnabled: overrideRagEnabled ?? ragEnabled,
    });
    setRagLogs(getWorkshopRagLogs());
    setLastVisualComposition(composed);
    setComposedImagePrompt(composed.prompt);
    return composed;
  };

  const handleToggleGlobalRag = () => {
    const next = !ragEnabled;
    setRagEnabled(next);
    saveWorkshopGlobalRagEnabled(next);
    const summary = runWorkshopGlobalRagSync(
      getWorkshopRagIndex(),
      activeChar,
      activeWorldview,
      next
    );
    setLastGlobalRagSync(summary);
    setRagLogs(getWorkshopRagLogs());
    setErrorMsg(null);
    setNotice(
      next
        ? `공방 전역 RAG(캐릭터 · 세계관 · 로어북)를 일괄 활성화했습니다 (hits=${summary.totalHits}, ${summary.durationMs}ms).`
        : '공방 전역 RAG를 일괄 비활성화했습니다 (기본 설정/Base만 사용).'
    );
  };

  const handleBatchApplyGlobalRag = () => {
    setRagEnabled(true);
    saveWorkshopGlobalRagEnabled(true);
    const summary = runWorkshopGlobalRagSync(
      getWorkshopRagIndex(),
      activeChar,
      activeWorldview,
      true
    );
    setLastGlobalRagSync(summary);
    handleComposeWorkshopPrompt(true);
    setRagLogs(getWorkshopRagLogs());
    setErrorMsg(null);
    setNotice(
      `공방 전역 RAG를 캐릭터·세계관·로어북에 일괄 적용했습니다 (hits=${summary.totalHits}, ${summary.durationMs}ms).`
    );
  };

  const handleResetGlobalRag = () => {
    clearWorkshopRagLogs();
    clearUnifiedRagLogs();
    setRagLogs([]);
    setUnifiedRagLogs([]);
    setLastWorkshopRagResult(null);
    setUserPoseOverride('');
    setUserBgOverride('');
    setUserVisualExtra('');
    setComposedImagePrompt('');
    setLastVisualComposition(null);
    setLastGlobalRagSync(null);
    setRagEnabled(true);
    saveWorkshopGlobalRagEnabled(true);
    setErrorMsg(null);
    setNotice('공방 RAG 로그와 이미지 오버라이드 옵션을 초기화했습니다.');
  };

  const handleCancelWorkshopImage = () => {
    workshopImgAbortRef.current?.abort();
  };

  const handleGenerateWorkshopImage = async () => {
    if (!activeChar || generatingWorkshopImg) return;

    let rawPrompt = composedImagePrompt.trim();
    if (!rawPrompt || !lastVisualComposition) {
      const composed = handleComposeWorkshopPrompt();
      if (!rawPrompt) {
        rawPrompt = composed?.prompt.trim() || '';
      }
    }
    if (!rawPrompt) {
      setErrorMsg('이미지 프롬프트가 비어 있습니다. 고정 외형이나 추가 키워드를 입력해 주세요.');
      return;
    }

    const finalPrompt = combineImagePrompt(settings.imgPromptPrefix || '', rawPrompt);
    const activeToolLabel =
      WORKSHOP_BACKEND_LABELS[settings.imageBackend] || settings.imageBackend;

    const controller = new AbortController();
    workshopImgAbortRef.current = controller;
    setGeneratingWorkshopImg(true);
    setWorkshopImgProgress(null);
    setWorkshopImgStatus(`${activeToolLabel}로 캐릭터 이미지 생성 중...`);
    setErrorMsg(null);
    setNotice(null);

    try {
      const res = await runWithImageBackendLifecycle(
        settings,
        () =>
          generateStudioImage(settings, {
            prompt: finalPrompt,
            negativePrompt: settings.imgNegativePrompt,
            promptOnly: true,
            signal: controller.signal,
            onProgress: (prog) => {
              if (controller.signal.aborted) return;
              setWorkshopImgProgress(prog);
              if (prog.phase) {
                setWorkshopImgStatus(prog.phase);
              }
            },
          }),
        {
          onStatus: (msg) => {
            if (controller.signal.aborted) return;
            setWorkshopImgStatus(`${activeToolLabel} · ${msg}`);
          },
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted) return;

      const dims = await probeImageDimensions(res.dataUrl);
      if (controller.signal.aborted) return;

      const resolvedSource =
        res.backend === 'nightmare'
          ? ('nightmare' as const)
          : res.backend === 'comfyui' || res.backend === 'forge'
            ? ('webui' as const)
            : ('chat' as const);

      const item: GeneratedImageItem = {
        id: `workshop-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: res.dataUrl,
        mediaType: 'image',
        prompt: finalPrompt,
        negativePrompt: settings.imgNegativePrompt,
        width: dims.width,
        height: dims.height,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: res.backend,
        source: resolvedSource,
        createdAt: new Date().toISOString(),
      };

      await saveGalleryImageToIdb(item, { force: true });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
        );
      }
      setWorkshopImgPreview(res.dataUrl);
      setNotice(`캐릭터 이미지를 생성해 통합 갤러리에 저장했습니다 (Seed: ${res.seed}).`);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('캐릭터 이미지 생성을 중단했습니다.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : '캐릭터 이미지 생성에 실패했습니다.'
        );
      }
    } finally {
      if (workshopImgAbortRef.current === controller) {
        workshopImgAbortRef.current = null;
      }
      setGeneratingWorkshopImg(false);
      setWorkshopImgStatus(null);
      setWorkshopImgProgress(null);
    }
  };

  if (!activeChar) {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center p-6 gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">등록된 캐릭터가 없습니다.</p>
        <button
          type="button"
          onClick={handleCreateNewChar}
          className="kora-btn-primary min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
        >
          <UserPlus className="w-4 h-4" />
          새 캐릭터 만들기
        </button>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      {/* No restrictive accept attribute on custom Risu extensions (.risup/.charx/.risum) so Android Files picker never greys them out */}
      <input
        ref={cardImportRef}
        type="file"
        onChange={(e) => void handleImportCardFile(e)}
        className="hidden"
      />
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/*"
        onChange={handleAvatarUpload}
        className="hidden"
      />
      <input
        ref={assetInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleAssetUpload}
        className="hidden"
      />
      <input
        ref={loreImportRef}
        type="file"
        onChange={(e) => void handleImportLorebookFile(e)}
        className="hidden"
      />
      <input
        ref={presetImportRef}
        type="file"
        onChange={(e) => void handleImportPresetFile(e)}
        className="hidden"
      />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-3 pb-[max(2rem,var(--safe-bottom))] space-y-4">
        {/* Compact 1-2 Line Top Bar */}
        <section className="kora-surface rounded-3xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeChar.id}
              onChange={(e) => onSelectChar(e.target.value)}
              aria-label="편집할 캐릭터 선택"
              className="kora-input flex-1 min-w-[150px] min-h-[42px] px-3.5 rounded-2xl text-sm font-semibold text-slate-900 dark:text-[#E3E3E3]"
            >
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (로어북 {c.lorebook.length})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCreateNewChar}
                className="kora-btn-glass min-h-[42px] px-3 rounded-full text-xs font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
                <span>+ 새 캐릭터</span>
              </button>

              <button
                type="button"
                onClick={() => setManageMenuOpen(true)}
                className="kora-btn-glass min-h-[42px] px-3 rounded-full text-xs font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5 whitespace-nowrap"
                title="가져오기 · 내보내기 · 번역 · 프리셋 · RAG 관리"
              >
                <MoreVertical className="w-3.5 h-3.5" />
                <span>관리</span>
              </button>

              <button
                type="button"
                onClick={onOpenChat}
                className="kora-btn-primary min-h-[42px] px-3.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>채팅 열기</span>
              </button>
            </div>
          </div>

          {(notice || errorMsg || aiBusyKey || undoSnapshot) && (
            <div className="flex items-center justify-between gap-2 px-1 pt-0.5 flex-wrap">
              <div className="min-w-0 flex-1">
                {aiBusyKey && (
                  <p className="text-xs text-[var(--kora-accent-text)] flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      {aiStatusText || 'AI가 내용을 작성하고 있습니다...'}
                    </span>
                  </p>
                )}
                {!aiBusyKey && notice && (
                  <p className="text-xs text-emerald-500 dark:text-emerald-400">{notice}</p>
                )}
                {!aiBusyKey && errorMsg && (
                  <p className="text-xs text-rose-500 dark:text-rose-400">{errorMsg}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!aiBusyKey && undoSnapshot && undoSnapshot.id === activeChar.id && (
                  <button
                    type="button"
                    onClick={handleUndoLastAiChange}
                    className="kora-btn-glass h-8 px-3 rounded-full text-slate-700 dark:text-[#E3E3E3] text-xs font-semibold flex items-center justify-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    되돌리기
                  </button>
                )}
                {aiBusyKey && (
                  <button
                    type="button"
                    onClick={handleCancelAi}
                    className="h-8 px-3 rounded-full bg-rose-500/15 text-rose-400 text-xs font-semibold flex items-center justify-center gap-1 shrink-0"
                  >
                    <Square className="w-3 h-3" />
                    중단
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Material 3 Section Tab Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200/70 dark:border-white/[0.08] w-full">
          {(
            [
              { id: 'character', label: '캐릭터 편집', icon: Wand2 },
              {
                id: 'lorebook',
                label: `로어북 (${activeChar.lorebook.length})`,
                icon: BookOpen,
              },
              {
                id: 'group_world',
                label: `그룹 세계관 (${worldviews.length})`,
                icon: Globe2,
              },
              { id: 'ai_builder', label: 'AI 전체 생성', icon: Sparkles },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative min-h-[42px] px-3 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  selected
                    ? 'text-[var(--kora-accent-text)]'
                    : 'text-slate-500 dark:text-[#9AA0A6] hover:text-slate-800 dark:hover:text-[#E3E3E3]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                {selected && (
                  <motion.span
                    layoutId="workshop-tab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[var(--kora-accent)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: Direct Character Editing + Top Whole-Card AI Bar + Per-Field AI Edit & Regenerate */}
        {tab === 'character' && (
          <div className="space-y-4">
            {/* TOP AI COMMAND BAR: Request Input + Whole-Card Generate / Edit / Regenerate */}
            <section className="kora-surface rounded-2xl !border-[#3B9EFF]/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                    AI 도우미
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    입력한 요청이 전체 생성과 항목별 수정에 함께 반영됩니다.
                  </p>
                </div>
                <RagContextBadge
                  result={lastWorkshopRagResult}
                  ragEnabled={ragEnabled}
                  label="통합 RAG"
                  compact
                  onToggleRag={handleToggleGlobalRag}
                  onOpenLogs={() => {
                    setManageMenuOpen(true);
                    setRagDebugOpen(true);
                  }}
                />
              </div>

              <div className="relative">
                <textarea
                  rows={2}
                  value={aiRequest}
                  onChange={(e) => setAiRequest(e.target.value)}
                  placeholder="예: 말투를 더 차갑고 츤데레하게 수정해줘 / 현대 판타지 학원물로 배경 변경 / 첫 메시지를 비 오는 밤 골목 만남으로 바꿔줘..."
                  className="kora-input w-full rounded-xl p-3 pr-14 text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed"
                />
                {aiRequest.trim() && (
                  <button
                    type="button"
                    onClick={() => setAiRequest('')}
                    className="absolute top-2 right-2 px-2 py-1 rounded-md text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    지우기
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('generate')}
                  className="kora-btn-primary min-h-[42px] px-1.5 sm:px-2.5 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap"
                >
                  <Sparkles
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-generate' ? 'animate-spin' : ''}`}
                  />
                  <span>전체내용 생성</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('edit')}
                  className="min-h-[42px] px-1.5 sm:px-2.5 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 hover:bg-[#3B9EFF]/24 text-[#1A7FE8] dark:text-[#7CC4FF] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap transition-colors"
                >
                  <Wand2
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-edit' ? 'animate-spin' : ''}`}
                  />
                  <span>전체내용 수정</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('regenerate')}
                  className="kora-btn-glass min-h-[42px] px-1.5 sm:px-2.5 rounded-xl text-slate-800 dark:text-slate-100 hover:text-[#3B9EFF] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-regenerate' ? 'animate-spin' : ''}`}
                  />
                  <span>전체내용 재생성</span>
                </button>
              </div>
            </section>

            {/* Avatar + Basic Metadata */}
            <section className="kora-surface rounded-2xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4">
                {/* Avatar Picker */}
                <div className="flex sm:flex-col items-center gap-3 shrink-0 sm:w-32">
                  <button
                    type="button"
                    onClick={() => setGalleryPickerMode('avatar')}
                    className="kora-glass-tile w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden flex items-center justify-center hover:border-[#3B9EFF]/60 transition-colors shrink-0"
                    title="통합 갤러리에서 아바타 선택"
                  >
                    {activeChar.avatar ? (
                      <img
                        src={activeChar.avatar}
                        alt={activeChar.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400">
                        <ImageIcon className="w-6 h-6" />
                        <span className="text-[11px]">이미지</span>
                      </div>
                    )}
                  </button>
                  <div className="flex flex-col gap-1.5 flex-1 sm:flex-none sm:w-full min-w-0">
                    <button
                      type="button"
                      onClick={() => setGalleryPickerMode('avatar')}
                      className="h-9 px-2.5 rounded-xl border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap transition-colors"
                    >
                      <Images className="w-3.5 h-3.5 shrink-0" />
                      통합 갤러리
                    </button>
                    <div className={`grid ${activeChar.avatar ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5`}>
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3 shrink-0" />
                        기기 파일
                      </button>
                      {activeChar.avatar && (
                        <button
                          type="button"
                          onClick={() => updateCharField({ avatar: '' })}
                          className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] text-slate-500 hover:text-rose-500 flex items-center justify-center whitespace-nowrap"
                        >
                          제거
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Basic Fields — each text input has AI 수정 & 재생성 */}
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        캐릭터 이름
                      </label>
                      {renderFieldAiButtons('name', true)}
                    </div>
                    <input
                      type="text"
                      value={activeChar.name}
                      onChange={(e) => updateCharField({ name: e.target.value })}
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        한 줄 소개
                      </label>
                      {renderFieldAiButtons('subtitle', true)}
                    </div>
                    <input
                      type="text"
                      value={activeChar.subtitle}
                      onChange={(e) => updateCharField({ subtitle: e.target.value })}
                      placeholder="예: 왕립 도서관의 까칠한 사서"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      응답 언어
                    </label>
                    <select
                      value={activeChar.responseLang}
                      onChange={(e) =>
                        updateCharField({
                          responseLang: e.target.value as CharacterCard['responseLang'],
                        })
                      }
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    >
                      <option value="한국어">한국어</option>
                      <option value="English">English</option>
                      <option value="日本語">日本語</option>
                      <option value="简体中文">简体中文</option>
                      <option value="Français">Français</option>
                      <option value="자동 (원문 유지)">자동 (원문 유지)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        태그 (쉼표 구분)
                      </label>
                      {renderFieldAiButtons('tags', true)}
                    </div>
                    <CommaTokenInput
                      values={activeChar.tags}
                      onCommit={(tags) => updateCharField({ tags })}
                      placeholder="판타지, 일상, 한국어"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Editable Sections — every field has AI 수정 + 재생성 */}
            {(
              [
                {
                  key: 'personality',
                  label: '성격 · 말투 요약',
                  rows: 3,
                  placeholder: '성격 키워드, 말버릇, 태도 등을 직접 적거나 AI 수정/재생성하세요.',
                },
                {
                  key: 'description',
                  label: '상세 설정 (외형 · 배경 · 관계)',
                  rows: 7,
                  placeholder: '캐릭터의 외형, 배경 스토리, 능력, 습관 등을 자유롭게 작성하세요.',
                },
                {
                  key: 'scenario',
                  label: '시나리오 (초기 상황)',
                  rows: 4,
                  placeholder: '{{user}}와 {{char}}가 처음 마주치는 장소와 상황을 적어주세요.',
                },
                {
                  key: 'firstMessage',
                  label: '첫 메시지',
                  rows: 6,
                  placeholder: '채팅 시작 시 캐릭터가 먼저 출력할 지문과 대사를 입력하세요.',
                },
                {
                  key: 'mesExample',
                  label: '예시 대화 (선택)',
                  rows: 4,
                  placeholder: '{{user}}: 안녕?\n{{char}}: ...무슨 일이지?',
                },
              ] as const
            ).map((sec) => (
              <section
                key={sec.key}
                className="kora-surface rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {sec.label}
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {sec.key === 'firstMessage' && onSyncFirstMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          onSyncFirstMessage(activeChar.id, activeChar.firstMessage);
                          setNotice('수정된 첫 메시지를 현재 1:1 채팅 첫 인사에 반영했습니다.');
                        }}
                        className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] flex items-center justify-center gap-1 whitespace-nowrap"
                        title="현재 활성 채팅방의 첫 인사말(0번 메시지)로 즉시 동기화"
                      >
                        <MessageSquare className="w-3 h-3 shrink-0" />
                        현재 채팅에 반영
                      </button>
                    )}
                    {renderFieldAiButtons(sec.key)}
                  </div>
                </div>
                <textarea
                  rows={sec.rows}
                  value={activeChar[sec.key] || ''}
                  onChange={(e) => updateCharField({ [sec.key]: e.target.value })}
                  placeholder={sec.placeholder}
                  className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </section>
            ))}

            {/* Alternate Greetings — each item has AI 수정 + 재생성 */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  대체 첫 메시지 ({activeChar.alternateGreetings.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateCharField({
                      alternateGreetings: [...activeChar.alternateGreetings, ''],
                    })
                  }
                  className="kora-btn-glass min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  인사말 추가
                </button>
              </div>
              {activeChar.alternateGreetings.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  다른 시작 상황을 추가하면 채팅 시작 시 좌우로 스와이프해 선택할 수 있습니다.
                </p>
              ) : (
                <div className="space-y-3">
                  {activeChar.alternateGreetings.map((greet, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[11px] font-medium text-slate-500">
                          대체 인사말 #{idx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(aiBusyKey)}
                            onClick={() => void handleAiAltGreetingAction(idx, 'edit')}
                            className="min-h-[28px] px-2 rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-[10px] font-semibold flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap"
                          >
                            <Wand2
                              className={`w-3 h-3 ${aiBusyKey === `alt-${idx}-edit` ? 'animate-spin' : ''}`}
                            />
                            AI 수정
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(aiBusyKey)}
                            onClick={() => void handleAiAltGreetingAction(idx, 'regenerate')}
                            className="kora-btn-glass min-h-[28px] px-2 rounded-lg text-slate-700 dark:text-slate-200 text-[10px] font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${aiBusyKey === `alt-${idx}-regenerate` ? 'animate-spin' : ''}`}
                            />
                            재생성
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCharField({
                                alternateGreetings: activeChar.alternateGreetings.filter(
                                  (_, i) => i !== idx
                                ),
                              })
                            }
                            className="min-h-[28px] px-2 rounded-lg text-[11px] text-rose-500 hover:bg-rose-500/10"
                          >
                            삭제
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={3}
                        value={greet}
                        onChange={(e) => {
                          const next = [...activeChar.alternateGreetings];
                          next[idx] = e.target.value;
                          updateCharField({ alternateGreetings: next });
                        }}
                        className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Fixed Visual Appearance & Manual Outfit Switcher (Image-Gen Only, Excluded from Chat) */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shirt className="w-4 h-4 text-pink-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    이미지 전용 외형 · 의상 목록
                  </h3>
                </div>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-pink-500/10 text-pink-700 dark:text-pink-300 border border-pink-500/20">
                  대화 프롬프트 제외
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                아래 외형과 의상은 채팅 LLM 컨텍스트에 포함되지 않고, 채팅 중 [장면 생성] 시 이미지 프롬프트에만 반영됩니다.
              </p>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  고정 외형 (머리색 · 눈동자 · 체형 · 인상)
                </label>
                <textarea
                  value={activeChar.visualAppearance || ''}
                  onChange={(e) => updateCharField({ visualAppearance: e.target.value })}
                  rows={3}
                  placeholder="예: silver long hair, crimson eyes, slender build, calm expression (영문/태그 권장)"
                  className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    의상 목록 ({(activeChar.visualOutfits || []).length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = activeChar.visualOutfits || [];
                      const nextId = `outfit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                      const next = [
                        ...prev,
                        { id: nextId, name: `의상 ${prev.length + 1}`, prompt: '' },
                      ];
                      updateCharField({
                        visualOutfits: next,
                        activeOutfitId:
                          activeChar.activeOutfitId && activeChar.activeOutfitId !== '__none__'
                            ? activeChar.activeOutfitId
                            : nextId,
                      });
                    }}
                    className="kora-btn px-3 py-1.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1 text-slate-800 dark:text-slate-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>의상 추가</span>
                  </button>
                </div>

                {(activeChar.visualOutfits || []).length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500 py-2">
                    등록된 의상이 없습니다. 의상을 추가하면 채팅 중 이미지 생성 시 원하는 의상으로 수동 전환할 수 있습니다.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(activeChar.visualOutfits || []).map((outfit, idx) => {
                      const resolvedActiveId =
                        activeChar.activeOutfitId === '__none__'
                          ? '__none__'
                          : activeChar.activeOutfitId || activeChar.visualOutfits?.[0]?.id || '';
                      const isSelected = resolvedActiveId === outfit.id;
                      return (
                        <div
                          key={outfit.id}
                          className={`rounded-xl p-3 border space-y-2 transition-colors ${
                            isSelected
                              ? 'border-pink-500/40 bg-pink-500/5'
                              : 'border-slate-300/60 dark:border-white/10 bg-white/40 dark:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => updateCharField({ activeOutfitId: outfit.id })}
                              className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                isSelected
                                  ? 'bg-pink-500 text-white'
                                  : 'bg-slate-200/70 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isSelected ? '현재 착용' : '착용 선택'}
                            </button>
                            <input
                              type="text"
                              value={outfit.name}
                              onChange={(e) => {
                                const next = [...(activeChar.visualOutfits || [])];
                                next[idx] = { ...outfit, name: e.target.value };
                                updateCharField({ visualOutfits: next });
                              }}
                              placeholder="의상 이름 (예: 교복, 드레스)"
                              className="kora-input flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = (activeChar.visualOutfits || []).filter(
                                  (o) => o.id !== outfit.id
                                );
                                updateCharField({
                                  visualOutfits: next,
                                  activeOutfitId:
                                    activeChar.activeOutfitId === outfit.id
                                      ? next[0]?.id || ''
                                      : activeChar.activeOutfitId,
                                });
                              }}
                              className="shrink-0 p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                              aria-label="의상 삭제"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <textarea
                            value={outfit.prompt}
                            onChange={(e) => {
                              const next = [...(activeChar.visualOutfits || [])];
                              next[idx] = { ...outfit, prompt: e.target.value };
                              updateCharField({ visualOutfits: next });
                            }}
                            rows={2}
                            placeholder="의상 프롬프트 / 태그 (예: navy blazer, pleated skirt, white ribbon)"
                            className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* RAG Visual Prompt & Character Sheet Generation (known_char + custom_rag) */}
              <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      RAG 이미지 프롬프트 · 캐릭터 시트 생성
                    </span>
                  </div>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] border border-[#3B9EFF]/25">
                    {WORKSHOP_BACKEND_LABELS[settings.imageBackend] || settings.imageBackend}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                      외형 · RAG 반영 (상단 전역 RAG 연동)
                    </span>
                    <div
                      className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 truncate ${
                        ragEnabled
                          ? 'bg-[#3B9EFF]/12 border-[#3B9EFF]/30 text-[#1A7FE8] dark:text-[#7CC4FF]'
                          : 'border-slate-300/60 dark:border-white/10 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Database className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {ragEnabled
                          ? '전역 RAG ON · Base 우선 + 미등록/커스텀 자동 보강'
                          : '전역 RAG OFF · 고정 외형(Base)만 사용'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                      구도 · 시트 프리셋
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          { id: 'portrait', label: '포트레이트' },
                          { id: 'sheet', label: '캐릭터 시트' },
                          { id: 'full_body', label: '전신' },
                          { id: 'scene', label: '자유 장면' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSheetPreset(p.id)}
                          className={`h-8 px-1.5 rounded-lg text-[11px] font-medium border transition-colors truncate ${
                            sheetPreset === p.id
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent'
                              : 'border-slate-300/60 dark:border-white/10 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={userPoseOverride}
                    onChange={(e) => setUserPoseOverride(e.target.value)}
                    placeholder="포즈 · 표정 (최우선, 예: dynamic action pose)"
                    className="kora-input h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={userBgOverride}
                    onChange={(e) => setUserBgOverride(e.target.value)}
                    placeholder="배경 · 장소 (최우선, 예: rocky canyon)"
                    className="kora-input h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={userVisualExtra}
                    onChange={(e) => setUserVisualExtra(e.target.value)}
                    placeholder="추가 키워드 / RAG 쿼리 (예: 초사이어인)"
                    className="kora-input h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={generatingWorkshopImg}
                    onClick={() => handleComposeWorkshopPrompt()}
                    className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Database className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    RAG 프롬프트 조합
                  </button>
                  <button
                    type="button"
                    disabled={generatingWorkshopImg}
                    onClick={() => void handleGenerateWorkshopImage()}
                    className="kora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    {generatingWorkshopImg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    이미지 / 시트 생성
                  </button>
                  {generatingWorkshopImg && (
                    <button
                      type="button"
                      onClick={handleCancelWorkshopImage}
                      className="h-9 px-3 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-500 text-xs font-semibold flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      중단
                    </button>
                  )}
                </div>

                {generatingWorkshopImg && (
                  <div className="rounded-xl border border-[#3B9EFF]/35 bg-[#3B9EFF]/10 p-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#1A7FE8] dark:text-[#7CC4FF]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">{workshopImgStatus || '이미지 생성 중...'}</span>
                    </div>
                    {typeof workshopImgProgress?.percent === 'number' && (
                      <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#3B9EFF] transition-all duration-200"
                          style={{
                            width: `${Math.min(100, Math.max(0, workshopImgProgress.percent))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <textarea
                    rows={3}
                    value={composedImagePrompt}
                    onChange={(e) => setComposedImagePrompt(e.target.value)}
                    placeholder="[RAG 프롬프트 조합]을 누르면 Base 외형 + RAG 외형/세계관·로어북 맥락 + 사용자 지정 옵션이 결합된 프롬프트가 채워집니다."
                    className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                  {lastVisualComposition && (
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 font-mono">
                        hits={lastVisualComposition.ragResult.trace.hitCount} ({lastVisualComposition.ragResult.trace.durationMs}ms)
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-pink-500/10 text-pink-700 dark:text-pink-300">
                        Base {lastVisualComposition.slots.baseAppearance.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]">
                        RAG 외형 {lastVisualComposition.slots.ragAppearance.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                        RAG 맥락 {lastVisualComposition.slots.ragContext.length}
                      </span>
                    </div>
                  )}
                </div>

                {workshopImgPreview && (
                  <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-black/20 p-2.5 flex flex-col sm:flex-row items-center gap-3">
                    <img
                      src={workshopImgPreview}
                      alt="생성된 캐릭터 이미지"
                      className="w-28 h-28 rounded-xl object-contain bg-black/40 shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        통합 갤러리에 자동 저장되었습니다.
                      </p>
                      <div className="flex flex-wrap justify-center sm:justify-start gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            updateCharField({ avatar: workshopImgPreview });
                            setNotice('생성한 이미지를 캐릭터 아바타로 적용했습니다.');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[#3B9EFF] text-white text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Check className="w-3 h-3" />
                          아바타로 적용
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const meta = inferImageMetaFromDataUrl(workshopImgPreview);
                            const newAsset: CharxAsset = {
                              name: `rag_${sheetPreset}_${activeChar.assets.length + 1}`,
                              type: meta.type,
                              ext: meta.ext,
                              dataUrl: workshopImgPreview,
                            };
                            updateCharField({ assets: [...activeChar.assets, newAsset] });
                            setNotice('생성한 이미지를 캐릭터 에셋에 추가했습니다.');
                          }}
                          className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                        >
                          에셋에 추가
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Character Image Assets (Unified Gallery + Local Files) */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    캐릭터 이미지 에셋 ({activeChar.assets.length})
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    통합 갤러리나 파일에서 표정·장면 이미지를 추가합니다.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setGalleryPickerMode('asset')}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Images className="w-3.5 h-3.5" />
                    통합 갤러리 추가
                  </button>
                  <button
                    type="button"
                    onClick={() => assetInputRef.current?.click()}
                    className="kora-btn-glass min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    파일 추가
                  </button>
                </div>
              </div>

              {activeChar.assets.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  등록된 에셋이 없습니다.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {activeChar.assets.map((asset, idx) => (
                    <div
                      key={`${asset.name}-${idx}`}
                      className="kora-glass-tile rounded-xl overflow-hidden flex flex-col"
                    >
                      <div className="aspect-square bg-black/25 overflow-hidden">
                        {asset.type.startsWith('image/') || asset.dataUrl.startsWith('data:image/') ? (
                          <img
                            src={asset.dataUrl}
                            alt={asset.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[11px] font-mono text-slate-400">
                            {asset.ext || asset.type}
                          </div>
                        )}
                      </div>
                      <div className="p-2 space-y-1.5">
                        <input
                          type="text"
                          value={asset.name}
                          onChange={(e) => {
                            const next = [...activeChar.assets];
                            next[idx] = { ...asset, name: e.target.value };
                            updateCharField({ assets: next });
                          }}
                          className="kora-input w-full h-7 px-2 rounded-md text-[11px] font-mono text-slate-900 dark:text-slate-100"
                          aria-label="에셋 이름"
                        />
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              updateCharField({ avatar: asset.dataUrl });
                              setNotice(`"${asset.name}" 에셋을 대표 아바타로 적용했습니다.`);
                            }}
                            className="kora-btn-glass flex-1 h-7 px-1.5 rounded-md text-[10px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap"
                          >
                            아바타로
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCharField({
                                assets: activeChar.assets.filter((_, i) => i !== idx),
                              })
                            }
                            className="kora-btn-glass h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-500 shrink-0"
                            aria-label="에셋 삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* System Prompt, Post-History & Creator Notes — each with AI 수정 + 재생성 */}
            <section className="kora-surface rounded-2xl p-4 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    캐릭터 전용 시스템 프롬프트 (선택)
                  </label>
                  {renderFieldAiButtons('systemPrompt')}
                </div>
                <textarea
                  rows={3}
                  value={activeChar.systemPrompt}
                  onChange={(e) => updateCharField({ systemPrompt: e.target.value })}
                  placeholder="비워두면 전역 RisuP 프리셋의 시스템 프롬프트를 그대로 사용합니다."
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    대화 후 지시사항 (Post-History · 선택)
                  </label>
                  {renderFieldAiButtons('postHistoryInstructions')}
                </div>
                <textarea
                  rows={2}
                  value={activeChar.postHistoryInstructions || ''}
                  onChange={(e) => updateCharField({ postHistoryInstructions: e.target.value })}
                  placeholder="대화 기록 바로 뒤에 덧붙일 연출/말투 리마인드 지침"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    제작자 메모 (대화 전송 안 됨)
                  </label>
                  {renderFieldAiButtons('creatorNotes')}
                </div>
                <textarea
                  rows={2}
                  value={activeChar.creatorNotes || ''}
                  onChange={(e) => updateCharField({ creatorNotes: e.target.value })}
                  placeholder="권장 프리셋, 주의사항, 버전 기록 등을 남겨두세요."
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: Lorebook Direct + AI Editor */}
        {tab === 'lorebook' && (
          <div className="space-y-4">
            {/* AI Quick Lorebook Generator */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  AI로 로어북 항목 추가
                </h2>
                <select
                  value={aiLoreBatchCount}
                  onChange={(e) => setAiLoreBatchCount(Number(e.target.value))}
                  aria-label="생성할 로어북 개수"
                  className="kora-input h-8 px-2.5 rounded-lg text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value={1}>1개 생성</option>
                  <option value={3}>3개 생성</option>
                  <option value={5}>5개 생성</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={aiLoreTopic}
                  onChange={(e) => setAiLoreTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !aiBusyKey) {
                      e.preventDefault();
                      void handleAiGenerateLoreEntries();
                    }
                  }}
                  placeholder="예: 마법 아카데미 3대 세력, 주요 장소, 주변 NPC..."
                  className="kora-input flex-1 min-w-0 h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiGenerateLoreEntries()}
                  className="kora-btn-primary h-11 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  AI 로어북 생성
                </button>
              </div>
            </section>

            {/* Lorebook Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={loreSearch}
                  onChange={(e) => setLoreSearch(e.target.value)}
                  placeholder="로어북 제목 · 키워드 · 내용 검색..."
                  className="kora-input w-full h-10 pl-9 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleAddLoreEntry}
                  className="kora-btn-primary min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  직접 추가
                </button>
                <button
                  type="button"
                  onClick={() => loreImportRef.current?.click()}
                  className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  JSON 열기
                </button>
                <button
                  type="button"
                  disabled={activeChar.lorebook.length === 0}
                  onClick={() =>
                    void exportLorebookJson(activeChar.lorebook, activeChar.name).catch((err) =>
                      setErrorMsg(
                        `로어북 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                      )
                    )
                  }
                  className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  내보내기
                </button>
              </div>
            </div>

            {/* Lorebook Entries List */}
            {filteredLorebook.length === 0 ? (
              <div className="kora-surface rounded-2xl border-dashed p-8 text-center space-y-2">
                <BookOpen className="w-7 h-7 mx-auto text-slate-400" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {activeChar.lorebook.length === 0
                    ? '로어북 항목이 아직 없습니다'
                    : '검색 결과가 없습니다'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  위에서 직접 추가하거나 AI로 세계관 로어북을 자동 생성해 보세요.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredLorebook.map((entry) => (
                  <article
                    key={entry.id}
                    className={`kora-surface rounded-2xl p-4 space-y-3 transition-opacity ${
                      entry.enabled ? '' : 'opacity-65'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="text"
                        value={entry.name}
                        onChange={(e) =>
                          updateLoreEntry(entry.id, { name: e.target.value })
                        }
                        placeholder="항목 이름"
                        className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-sm font-semibold text-slate-900 dark:text-white"
                      />
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <label className="kora-glass-tile h-9 px-2.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={entry.enabled}
                            onChange={(e) =>
                              updateLoreEntry(entry.id, { enabled: e.target.checked })
                            }
                            className="accent-[#3B9EFF]"
                          />
                          활성
                        </label>
                        <label className="kora-glass-tile h-9 px-2.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.alwaysActive || entry.constant)}
                            onChange={(e) =>
                              updateLoreEntry(entry.id, {
                                alwaysActive: e.target.checked,
                                constant: e.target.checked,
                              })
                            }
                            className="accent-[#3B9EFF]"
                          />
                          항상 포함
                        </label>
                        <button
                          type="button"
                          disabled={Boolean(aiBusyKey)}
                          onClick={() => void handleAiLoreEntryAction(entry, 'edit')}
                          className="h-9 px-2.5 rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                          title="요청사항에 맞춰 현재 로어북 본문을 수정"
                        >
                          <Wand2
                            className={`w-3 h-3 ${aiBusyKey === `lore-${entry.id}-edit` ? 'animate-spin' : ''}`}
                          />
                          AI 수정
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(aiBusyKey)}
                          onClick={() => void handleAiLoreEntryAction(entry, 'regenerate')}
                          className="kora-btn-glass h-9 px-2.5 rounded-lg text-slate-700 dark:text-slate-200 hover:text-[#3B9EFF] text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                          title="이 로어북 항목 본문을 새로 생성"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${aiBusyKey === `lore-${entry.id}-regenerate` ? 'animate-spin' : ''}`}
                          />
                          재생성
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateLoreEntry(entry)}
                          className="kora-btn-glass h-9 w-9 rounded-lg text-slate-500 hover:text-[#3B9EFF] flex items-center justify-center shrink-0"
                          title="항목 복제"
                          aria-label="항목 복제"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLoreEntry(entry.id)}
                          className="kora-btn-glass h-9 w-9 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center shrink-0"
                          title="항목 삭제"
                          aria-label="항목 삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <div className="sm:col-span-3 space-y-1">
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                          발동 키워드 (쉼표 구분)
                        </label>
                        <CommaTokenInput
                          values={entry.keys}
                          onCommit={(keys) => updateLoreEntry(entry.id, { keys })}
                          placeholder="예: 왕립 도서관, 아카이브, 금지 구역"
                          className="kora-input w-full h-9 px-3 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                          삽입 순서
                        </label>
                        <input
                          type="number"
                          value={entry.insertionOrder}
                          onChange={(e) =>
                            updateLoreEntry(entry.id, {
                              insertionOrder: Number(e.target.value) || 0,
                            })
                          }
                          className="kora-input w-full h-9 px-3 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <textarea
                      rows={4}
                      value={entry.content}
                      onChange={(e) =>
                        updateLoreEntry(entry.id, { content: e.target.value })
                      }
                      placeholder="키워드가 대화에 등장할 때 AI 컨텍스트에 주입될 설정 내용을 입력하세요."
                      className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Full AI Character + Lorebook Generator */}
        {tab === 'ai_builder' && (
          <div className="space-y-4">
            <section className="kora-surface rounded-2xl p-4 space-y-4">
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  AI 캐릭터 · 로어북 일괄 생성
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  컨셉만 입력하면 프로필·시나리오·첫 메시지·로어북을 한 번에 생성합니다.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  캐릭터 · 세계관 컨셉
                </label>
                <textarea
                  rows={4}
                  value={aiConcept}
                  onChange={(e) => setAiConcept(e.target.value)}
                  placeholder="예: 비 오는 밤에만 열리는 심야 골동품 가게의 주인. 겉으로는 무심하고 차갑지만 손님의 사연을 잘 들어주는 신비로운 인물. 현대 판타지 분위기."
                  className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-white leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    문체 · 언어
                  </label>
                  <input
                    type="text"
                    value={aiTone}
                    onChange={(e) => setAiTone(e.target.value)}
                    placeholder="자연스러운 한국어 소설체"
                    className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    함께 생성할 로어북 항목 수
                  </label>
                  <select
                    value={aiLoreCount}
                    onChange={(e) => setAiLoreCount(Number(e.target.value))}
                    className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                  >
                    <option value={0}>로어북 없이 캐릭터만</option>
                    <option value={2}>2개</option>
                    <option value={3}>3개 (권장)</option>
                    <option value={5}>5개</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={Boolean(aiBusyKey)}
                onClick={() => void handleGenerateFullCharacter()}
                className="kora-btn-primary w-full h-12 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                {aiBusyKey === 'full-char'
                  ? 'AI 초안 생성 중...'
                  : 'AI로 캐릭터 + 로어북 초안 생성'}
              </button>
            </section>

            {/* Generated Draft Preview & Apply */}
            {aiDraft && (
              <section className="kora-surface rounded-2xl ring-1 ring-[#3B9EFF]/40 p-4 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-white/[0.08]">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setGalleryPickerMode('ai_draft')}
                      className="kora-glass-tile w-14 h-14 rounded-xl overflow-hidden flex items-center justify-center shrink-0 hover:border-[#3B9EFF]/60 transition-colors"
                      title="통합 갤러리에서 이미지 선택"
                    >
                      {aiDraftAvatar ? (
                        <img
                          src={aiDraftAvatar}
                          alt="초안 아바타"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Images className="w-5 h-5 text-[#3B9EFF]" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                        {aiDraft.name || '생성된 캐릭터'}
                      </h3>
                      {aiDraft.subtitle && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {aiDraft.subtitle}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => setGalleryPickerMode('ai_draft')}
                        className="mt-1 text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] hover:underline flex items-center justify-center gap-1"
                      >
                        <Images className="w-3 h-3" />
                        {aiDraftAvatar ? '통합 갤러리 이미지 변경' : '통합 갤러리에서 아바타 선택'}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => applyAiDraftToCard('new')}
                      className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      새 캐릭터로 추가
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAiDraftToCard('overwrite')}
                      className="kora-btn-glass min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      현재 캐릭터에 덮어쓰기
                    </button>
                  </div>
                </div>

                {aiDraft.visualAppearance && sanitizeBaseVisualTags(aiDraft.visualAppearance) && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-pink-600 dark:text-pink-300">
                      고정 외형 (Base · 이미지 전용)
                    </span>
                    <p className="text-[11px] font-mono text-slate-700 dark:text-slate-200 bg-pink-500/5 border border-pink-500/20 rounded-xl px-2.5 py-1.5 break-words">
                      {sanitizeBaseVisualTags(aiDraft.visualAppearance)}
                    </p>
                  </div>
                )}
                {aiDraft.personality && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500">성격</span>
                    <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {aiDraft.personality}
                    </p>
                  </div>
                )}
                {aiDraft.description && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500">상세 설정</span>
                    <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {aiDraft.description}
                    </p>
                  </div>
                )}
                {aiDraft.scenario && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500">시나리오</span>
                    <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {aiDraft.scenario}
                    </p>
                  </div>
                )}
                {aiDraft.firstMessage && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500">첫 메시지</span>
                    <p className="kora-glass-tile text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed rounded-xl p-3">
                      {aiDraft.firstMessage}
                    </p>
                  </div>
                )}
                {Array.isArray(aiDraft.lorebook) && aiDraft.lorebook.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      생성된 로어북 ({aiDraft.lorebook.length}개)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {aiDraft.lorebook.map((item, idx) => (
                        <div
                          key={idx}
                          className="kora-glass-tile rounded-xl p-3 space-y-1"
                        >
                          <p className="text-xs font-bold text-slate-900 dark:text-white">
                            {item.name || `항목 ${idx + 1}`}
                          </p>
                          {Array.isArray(item.keys) && item.keys.length > 0 && (
                            <p className="text-[11px] font-mono text-[#3B9EFF] truncate">
                              {item.keys.join(', ')}
                            </p>
                          )}
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                            {item.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* TAB 4: Group Chat Shared Worldview & Lorebook Studio */}
        {tab === 'group_world' && (
          <div className="space-y-4">
            <input
              ref={worldLoreImportRef}
              type="file"
              className="hidden"
              onChange={(e) => void handleImportWorldLoreJson(e)}
            />

            {/* Worldview Selector & Quick Actions */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe2 className="w-4 h-4 text-[#14B8A6] shrink-0" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    그룹 채팅 공유 세계관
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCreateNewWorldview}
                    className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#14B8A6]" />
                    새 세계관
                  </button>
                  <button
                    type="button"
                    onClick={onOpenGroupChat}
                    className="kora-btn-primary min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5" />
                    그룹 채팅 열기
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={activeWorldview?.id || ''}
                  onChange={(e) => onSelectWorldview(e.target.value)}
                  aria-label="편집할 그룹 세계관 선택"
                  className="kora-input flex-1 min-w-0 min-h-[42px] px-3 rounded-xl text-sm font-semibold text-slate-900 dark:text-white"
                >
                  {worldviews.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} (공유 로어북 {w.lorebook.length}개)
                    </option>
                  ))}
                </select>
                {activeWorldview && worldviews.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteWorldview(activeWorldview.id);
                      setNotice(`"${activeWorldview.name}" 세계관을 삭제했습니다.`);
                    }}
                    className="kora-btn-glass min-h-[42px] min-w-[42px] rounded-xl text-rose-500 flex items-center justify-center shrink-0"
                    aria-label="현재 세계관 삭제"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {activeWorldview && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        세계관 이름
                      </span>
                      <input
                        type="text"
                        value={activeWorldview.name}
                        onChange={(e) => updateWorldviewField({ name: e.target.value })}
                        placeholder="예: 네오 서울 아카데미, 별빛 여관"
                        className="kora-input w-full min-h-[42px] px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        기본 그룹 시나리오
                      </span>
                      <input
                        type="text"
                        value={activeWorldview.scenario}
                        onChange={(e) => updateWorldviewField({ scenario: e.target.value })}
                        placeholder="캐릭터들이 함께 모이는 상황·분위기"
                        className="kora-input w-full min-h-[42px] px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      공통 세계관 설명 (그룹 채팅 모든 캐릭터에 자동 공유)
                    </span>
                    <textarea
                      value={activeWorldview.description}
                      onChange={(e) => updateWorldviewField({ description: e.target.value })}
                      rows={3}
                      placeholder="시대 배경, 장소, 공통 규칙, 세력 관계 등 모든 참가 캐릭터가 알아야 할 핵심 설정을 적어 주세요."
                      className="kora-input w-full p-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed"
                    />
                  </label>
                </div>
              )}
            </section>

            {/* AI Worldview & Shared Lorebook Generator */}
            {activeWorldview && (
              <section className="kora-surface rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#14B8A6]" />
                    AI 세계관 · 공유 로어북 생성
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {activeModelSummary}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={worldAiTopic}
                    onChange={(e) => setWorldAiTopic(e.target.value)}
                    placeholder="예: 마법과 사이버펑크가 공존하는 심야 탐정 사무소, 각자 비밀을 가진 용병단"
                    className="kora-input flex-1 min-w-0 min-h-[42px] px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white"
                  />
                  <select
                    value={worldAiLoreCount}
                    onChange={(e) => setWorldAiLoreCount(Number(e.target.value))}
                    aria-label="생성할 공유 로어북 수"
                    className="kora-input min-h-[42px] px-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100"
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        로어 {n}개
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => void handleGenerateWorldviewWithAi('full')}
                    className="kora-btn-primary min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    세계관 + 로어북 전체 생성
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => void handleGenerateWorldviewWithAi('lore_only')}
                    className="kora-btn-glass min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#14B8A6]" />
                    공유 로어북만 추가 생성
                  </button>
                </div>
              </section>
            )}

            {/* Shared Lorebook Entries */}
            {activeWorldview && (
              <section className="kora-surface rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#14B8A6]" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      공유 로어북 ({activeWorldview.lorebook.length})
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => worldLoreImportRef.current?.click()}
                      className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      가져오기
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void exportLorebookJson(
                          activeWorldview.lorebook,
                          activeWorldview.name || 'group-world'
                        ).catch((err) =>
                          setErrorMsg(
                            `세계관 로어북 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                          )
                        )
                      }
                      className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      JSON 내보내기
                    </button>
                    <button
                      type="button"
                      onClick={handleAddWorldLoreEntry}
                      className="kora-btn-primary min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      항목 추가
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={worldLoreSearch}
                    onChange={(e) => setWorldLoreSearch(e.target.value)}
                    placeholder="공유 로어북 제목·키워드·내용 검색..."
                    className="kora-input w-full min-h-[38px] pl-8 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                </div>

                {filteredWorldLorebook.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300/70 dark:border-white/10 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    등록된 공유 로어북 항목이 없습니다. 항목을 추가하거나 AI로 생성해 보세요.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredWorldLorebook.map((entry) => (
                      <div
                        key={entry.id}
                        className="kora-glass-tile rounded-xl p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={entry.name}
                            onChange={(e) =>
                              handleUpdateWorldLoreEntry(entry.id, { name: e.target.value })
                            }
                            placeholder="로어북 항목 이름"
                            className="kora-input flex-1 min-w-[160px] min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-slate-900 dark:text-white"
                          />
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1.5">
                            <input
                              type="checkbox"
                              checked={entry.enabled}
                              onChange={(e) =>
                                handleUpdateWorldLoreEntry(entry.id, {
                                  enabled: e.target.checked,
                                })
                              }
                              className="accent-[#14B8A6]"
                            />
                            활성
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(entry.alwaysActive || entry.constant)}
                              onChange={(e) =>
                                handleUpdateWorldLoreEntry(entry.id, {
                                  alwaysActive: e.target.checked,
                                  constant: e.target.checked,
                                })
                              }
                              className="accent-[#14B8A6]"
                            />
                            항상 활성화
                          </label>
                          <button
                            type="button"
                            onClick={() => handleDeleteWorldLoreEntry(entry.id)}
                            className="min-h-[34px] min-w-[34px] rounded-lg text-rose-500 hover:bg-rose-500/10 flex items-center justify-center"
                            aria-label="로어북 항목 삭제"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <CommaTokenInput
                          values={entry.keys}
                          onCommit={(keys) => handleUpdateWorldLoreEntry(entry.id, { keys })}
                          placeholder="트리거 키워드 (쉼표로 구분: 예: 마법탑, 기사단, 아카데미)"
                          className="kora-input w-full min-h-[36px] px-2.5 rounded-lg text-xs font-mono text-slate-700 dark:text-slate-200"
                        />

                        <textarea
                          value={entry.content}
                          onChange={(e) =>
                            handleUpdateWorldLoreEntry(entry.id, { content: e.target.value })
                          }
                          rows={3}
                          placeholder="그룹 채팅에서 키워드가 등장하거나 항상 활성화일 때 모든 캐릭터에게 주입되는 세계관 설정"
                          className="kora-input w-full p-2.5 rounded-lg text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      <UnifiedGalleryPickerModal
        isOpen={galleryPickerMode !== null}
        onClose={() => setGalleryPickerMode(null)}
        onSelect={handleSelectFromUnifiedGallery}
        title={
          galleryPickerMode === 'asset'
            ? '통합 갤러리에서 캐릭터 에셋 추가'
            : '통합 갤러리에서 캐릭터 아바타 선택'
        }
        currentImageUrl={
          galleryPickerMode === 'ai_draft'
            ? aiDraftAvatar
            : galleryPickerMode === 'avatar'
              ? activeChar.avatar
              : undefined
        }
      />

      {/* Unified Workshop Management Sheet (Import / Export / Translate / Preset / RAG) */}
      {manageMenuOpen && (
        <div
          onClick={() => setManageMenuOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-lg max-h-[86dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-4 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                  카드 관리 · 내보내기
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#9AA0A6]">
                  {activeChar.name} · 가져오기, 번역, 프리셋, RAG 설정
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageMenuOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
              {/* Import / Export Actions */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                  파일 가져오기 · 내보내기
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      cardImportRef.current?.click();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                    카드 열기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleExportPng();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                    PNG 내보내기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleExportCharx();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    .charx 내보내기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void exportCharacterCardJson(activeChar).catch((err) =>
                        setErrorMsg(
                          `JSON 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                        )
                      );
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    JSON 내보내기
                  </button>
                </div>

                {onSendToRisuAI && (
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleSendToRisuAI();
                    }}
                    className="kora-btn-tonal w-full h-10 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    RisuAI로 보내기
                  </button>
                )}
              </div>

              {/* Card Full Translation */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                  카드 전체 번역
                </p>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <select
                    value={translateTargetLang}
                    onChange={(e) => setTranslateTargetLang(e.target.value as CardTranslateLang)}
                    aria-label="번역 대상 언어"
                    className="kora-input h-10 px-3 rounded-xl text-xs font-medium min-w-0"
                  >
                    <option value="auto">
                      앱 언어 자동 ({appLanguageToTargetName(settings.language)})
                    </option>
                    <option value="한국어">한국어</option>
                    <option value="English">English</option>
                    <option value="日本語">日本語</option>
                    <option value="中文">中文</option>
                    <option value="Français">Français</option>
                  </select>
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleTranslateFullCard();
                    }}
                    className="kora-btn-primary h-10 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                  >
                    <Languages className="w-3.5 h-3.5 shrink-0" />
                    카드 번역
                  </button>
                </div>
              </div>

              {/* Global Preset & Engine */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                    전역 프리셋 · 모델
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      (hasLlmReady ? onOpenSettings : onOpenModels)();
                    }}
                    className="text-[11px] font-mono text-[var(--kora-accent-text)] hover:underline truncate max-w-[170px]"
                  >
                    {activeModelSummary}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={activePreset?.id || ''}
                    onChange={(e) => onSelectPreset(e.target.value)}
                    aria-label="전역 RisuP 프리셋 선택"
                    className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-xl text-xs"
                  >
                    <option value="">프리셋 사용 안 함 (끄기)</option>
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sourceFormat})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => presetImportRef.current?.click()}
                    className="kora-btn-glass h-9 px-3 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0"
                  >
                    .risup
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#C4C7C5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={usePresetForAi}
                    onChange={(e) => setUsePresetForAi(e.target.checked)}
                    className="accent-[var(--kora-accent)]"
                  />
                  AI 입력에 프리셋 반영
                </label>
              </div>

              {/* Global RAG Controls & Logs */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                    전역 RAG · 청크 {ragChunkSummary.total}
                  </span>
                  {(lastGlobalRagSync || ragLogs[0]) && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-mono">
                      {ragLogs[0]
                        ? ragLogs[0].called
                          ? `hits=${ragLogs[0].hitCount} · ${ragLogs[0].durationMs}ms`
                          : 'off'
                        : `hits=${lastGlobalRagSync?.totalHits ?? 0} · ${lastGlobalRagSync?.durationMs ?? 0}ms`}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleGlobalRag}
                    className={`h-8 px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                      ragEnabled
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
                    }`}
                  >
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    {ragEnabled ? '전역 RAG ON' : '전역 RAG OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchApplyGlobalRag}
                    className="kora-btn-tonal h-8 px-3 rounded-full text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3 shrink-0" />
                    일괄 적용
                  </button>
                  <button
                    type="button"
                    onClick={handleResetGlobalRag}
                    className="kora-btn-glass h-8 px-3 rounded-full text-[11px] text-slate-600 dark:text-[#C4C7C5] flex items-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    초기화
                  </button>
                  <button
                    type="button"
                    onClick={() => setRagDebugOpen((prev) => !prev)}
                    className="kora-btn-glass h-8 px-3 rounded-full text-[11px] font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center gap-1 whitespace-nowrap"
                  >
                    로그 ({unifiedRagLogs.length + ragLogs.length})
                    {ragDebugOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {ragDebugOpen && (
                  <div className="rounded-xl bg-[var(--kora-surface-2)] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={ragTestQuery}
                        onChange={(e) => setRagTestQuery(e.target.value)}
                        placeholder="RAG 검색 테스트 쿼리..."
                        className="kora-input flex-1 min-w-[160px] h-8 px-2.5 rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          runScopedRag({
                            caller: `debug-test:${tab}`,
                            query:
                              ragTestQuery.trim() ||
                              activeChar.name ||
                              activeWorldview?.name ||
                              '',
                            targetCharacterId:
                              tab === 'group_world' || tab === 'ai_builder'
                                ? undefined
                                : activeChar.id,
                            targetWorldviewId: activeWorldview?.id,
                            includeWorldview: true,
                            allowEmptyQueryFallback: true,
                          })
                        }
                        className="kora-btn-tonal h-8 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap"
                      >
                        검색 테스트
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearWorkshopRagLogs();
                          clearUnifiedRagLogs();
                          setRagLogs([]);
                          setUnifiedRagLogs([]);
                        }}
                        className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] whitespace-nowrap"
                      >
                        로그 지우기
                      </button>
                    </div>

                    {unifiedRagLogs.length === 0 && ragLogs.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6]">
                        아직 실행된 RAG 검색 기록이 없습니다.
                      </p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                        {unifiedRagLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-lg bg-black/15 px-2.5 py-1.5 text-[11px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                              <span className="font-semibold">
                                [{log.timestamp}] {log.caller}
                              </span>
                              <span className="text-[var(--kora-accent-text)]">
                                T1:{log.tierCounts.tier1}/T2:{log.tierCounts.tier2}/T3:{log.tierCounts.tier3} · {log.totalTokensUsed}t · {log.durationMs}ms
                              </span>
                            </div>
                            <p className="text-slate-500 dark:text-[#9AA0A6] truncate">
                              쿼리: {log.querySummary}
                            </p>
                          </div>
                        ))}
                        {ragLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-lg bg-black/15 px-2.5 py-1.5 text-[11px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                              <span className="font-semibold">
                                [{log.timestamp}] {log.caller}
                              </span>
                              <span className="text-[var(--kora-accent-text)]">
                                hits={log.hitCount} · {log.durationMs}ms
                              </span>
                            </div>
                            <p className="text-slate-500 dark:text-[#9AA0A6] truncate">
                              쿼리: {log.querySummary}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {characters.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setManageMenuOpen(false);
                    onDeleteCharacter(activeChar.id);
                  }}
                  className="w-full min-h-[44px] px-4 rounded-full bg-rose-500/15 text-rose-500 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  현재 캐릭터 삭제
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
