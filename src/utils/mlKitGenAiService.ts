import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import type {
  EngineSettings,
  LocalModel,
  MlKitAgentToolId,
  MlKitFeatureAvailabilityStatus,
  MlKitGenAiFeatureId,
  MlKitRewriteTone,
} from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type MlKitAgentToolDefinition,
  type MlKitCapabilitiesResult,
  type MlKitDownloadEvent,
  type MlKitFeatureCapabilityInfo,
  type MlKitSpeechEvent,
  type MlKitSpeechTranslationEvent,
  type MlKitTtsEvent,
} from './nativeBridge';
import { runWithMlKitCoordinator } from './onDeviceLifecycle';

export interface MlKitCapabilitiesSnapshot {
  checked: boolean;
  loading: boolean;
  baseModelName: string | null;
  modelName: string;
  tokenLimit: number | null;
  supportsSystemPrompt: boolean;
  supportsStructuredOutput: boolean;
  supportsFunctionCalling: boolean;
  features: Record<MlKitGenAiFeatureId, MlKitFeatureCapabilityInfo>;
}

const DEFAULT_FEATURE_META: Array<{
  id: MlKitGenAiFeatureId;
  group: 'generation' | 'audio' | 'vision_text';
  label: string;
}> = [
  { id: 'prompt', group: 'generation', label: 'Prompt (커스텀 생성)' },
  { id: 'agent', group: 'generation', label: 'AgentRunner (에이전트 · 도구)' },
  { id: 'speech_recognition', group: 'audio', label: 'Speech Recognition (음성 인식)' },
  { id: 'speech_translation', group: 'audio', label: 'Speech Translation (실시간 음성 번역)' },
  { id: 'text_to_speech', group: 'audio', label: 'Text to Speech (음성 합성)' },
  { id: 'image_description', group: 'vision_text', label: 'Image Description (이미지 설명)' },
  { id: 'summarization', group: 'vision_text', label: 'Summarization (대화 · 문서 요약)' },
  { id: 'proofreading', group: 'vision_text', label: 'Proofreading (맞춤법 · 문장 교정)' },
  { id: 'rewriting', group: 'vision_text', label: 'Rewriting (어조 · 스타일 변환)' },
  { id: 'embedding', group: 'vision_text', label: 'Embedding API (시맨틱 벡터 검색)' },
];

function buildInitialFeatureMap(): Record<MlKitGenAiFeatureId, MlKitFeatureCapabilityInfo> {
  const native = isNativeAndroidApp();
  const map = {} as Record<MlKitGenAiFeatureId, MlKitFeatureCapabilityInfo>;
  for (const item of DEFAULT_FEATURE_META) {
    map[item.id] = {
      id: item.id,
      group: item.group,
      label: item.label,
      status: 'unavailable',
      reason: !native ? 'Android APK 전용 기능' : '상태 확인 전',
      errorCode: '',
      loaded: false,
    };
  }
  return map;
}

let capabilitiesSnapshot: MlKitCapabilitiesSnapshot = {
  checked: false,
  loading: false,
  baseModelName: null,
  modelName: 'Gemini Nano',
  tokenLimit: null,
  supportsSystemPrompt: false,
  supportsStructuredOutput: false,
  supportsFunctionCalling: false,
  features: buildInitialFeatureMap(),
};

const capabilityListeners = new Set<(snap: MlKitCapabilitiesSnapshot) => void>();
let refreshInFlight: Promise<MlKitCapabilitiesSnapshot> | null = null;

function emitCapabilities(): void {
  for (const fn of Array.from(capabilityListeners)) {
    try {
      fn(capabilitiesSnapshot);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getMlKitCapabilitiesSnapshot(): MlKitCapabilitiesSnapshot {
  return capabilitiesSnapshot;
}

export function subscribeMlKitCapabilities(
  listener: (snap: MlKitCapabilitiesSnapshot) => void
): () => void {
  capabilityListeners.add(listener);
  try {
    listener(capabilitiesSnapshot);
  } catch {
    // Ignore initial emit error
  }
  return () => {
    capabilityListeners.delete(listener);
  };
}

export async function refreshMlKitCapabilities(force = false): Promise<MlKitCapabilitiesSnapshot> {
  if (!isNativeAndroidApp()) {
    capabilitiesSnapshot = {
      ...capabilitiesSnapshot,
      checked: true,
      loading: false,
      features: buildInitialFeatureMap(),
    };
    emitCapabilities();
    return capabilitiesSnapshot;
  }
  if (refreshInFlight && !force) {
    return refreshInFlight;
  }

  capabilitiesSnapshot = { ...capabilitiesSnapshot, loading: true };
  emitCapabilities();

  const run = (async () => {
    try {
      const res: MlKitCapabilitiesResult = await KoraOnDevice.checkMlKitGenAiCapabilities();
      const nextMap = buildInitialFeatureMap();
      for (const f of res.features || []) {
        if (f && f.id in nextMap) {
          nextMap[f.id] = f;
        }
      }
      if (
        nextMap.speech_recognition?.status === 'available' &&
        nextMap.speech_translation?.status !== 'available'
      ) {
        nextMap.speech_translation = {
          ...nextMap.speech_translation,
          status: 'available',
          engineMode: 'hybrid',
          errorCode: '',
          reason:
            '음성 인식(STT) + 활성 AI Core/LLM 온디바이스 하이브리드 번역 파이프라인 사용 가능',
        };
      }
      capabilitiesSnapshot = {
        checked: true,
        loading: false,
        baseModelName: res.baseModelName ?? null,
        modelName: res.modelName || res.baseModelName || 'Gemini Nano',
        tokenLimit: typeof res.tokenLimit === 'number' && res.tokenLimit > 0 ? res.tokenLimit : null,
        supportsSystemPrompt: Boolean(res.supportsSystemPrompt),
        supportsStructuredOutput: Boolean(res.supportsStructuredOutput),
        supportsFunctionCalling: Boolean(res.supportsFunctionCalling),
        features: nextMap,
      };
    } catch {
      capabilitiesSnapshot = {
        ...capabilitiesSnapshot,
        checked: true,
        loading: false,
      };
    } finally {
      refreshInFlight = null;
      emitCapabilities();
    }
    return capabilitiesSnapshot;
  })();

  refreshInFlight = run;
  return run;
}

export function ensureMlKitCapabilitiesChecked(): void {
  if (!capabilitiesSnapshot.checked && !capabilitiesSnapshot.loading && isNativeAndroidApp()) {
    void refreshMlKitCapabilities();
  }
}

export function isMlKitFeatureEnabledInSettings(
  feature: MlKitGenAiFeatureId,
  settings?: EngineSettings | null
): boolean {
  const cfg = settings?.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  if (cfg.enabled === false) return false;
  return !(cfg.disabledFeatures || []).includes(feature);
}

export function getMlKitFeatureStatus(feature: MlKitGenAiFeatureId): MlKitFeatureAvailabilityStatus {
  return capabilitiesSnapshot.features[feature]?.status ?? 'unavailable';
}

export function getMlKitFeatureCapability(
  feature: MlKitGenAiFeatureId
): MlKitFeatureCapabilityInfo & { checked: boolean; loading: boolean } {
  const base = capabilitiesSnapshot.features[feature] ?? {
    id: feature,
    group: 'vision_text' as const,
    label: feature,
    status: 'unavailable' as const,
    reason: '',
    errorCode: '',
    loaded: false,
  };
  return {
    ...base,
    checked: capabilitiesSnapshot.checked,
    loading: capabilitiesSnapshot.loading,
  };
}

export function shouldShowMlKitFeatureButton(
  feature: MlKitGenAiFeatureId,
  settings?: EngineSettings | null
): boolean {
  if (!isNativeAndroidApp()) return false;
  return isMlKitFeatureEnabledInSettings(feature, settings);
}

export function isMlKitFeatureUsable(
  feature: MlKitGenAiFeatureId,
  settings?: EngineSettings | null
): boolean {
  if (!isNativeAndroidApp()) return false;
  if (!isMlKitFeatureEnabledInSettings(feature, settings)) return false;
  return getMlKitFeatureStatus(feature) === 'available';
}

export async function checkMlKitFeatureReadyOrExplain(
  feature: MlKitGenAiFeatureId
): Promise<{
  ready: boolean;
  status: MlKitFeatureAvailabilityStatus;
  message?: string;
}> {
  if (!isNativeAndroidApp()) {
    return {
      ready: false,
      status: 'unavailable',
      message: 'Android APK 환경에서만 사용할 수 있는 온디바이스 기능입니다.',
    };
  }
  if (!capabilitiesSnapshot.checked) {
    await refreshMlKitCapabilities();
  }
  const cap = capabilitiesSnapshot.features[feature];
  const status = cap?.status ?? 'unavailable';
  const label = cap?.label || feature;
  const reason = (cap?.reason || '').trim();

  if (status === 'available') {
    return { ready: true, status };
  }
  if (status === 'downloadable') {
    return {
      ready: false,
      status,
      message: `모델 다운로드 필요 · AI Core 허브에서 [${label}] 모델을 다운로드해 주세요.${reason ? ` (${reason})` : ''}`,
    };
  }
  if (status === 'downloading') {
    return {
      ready: false,
      status,
      message: `[${label}] 모델 다운로드가 진행 중입니다. 완료 후 다시 시도해 주세요.`,
    };
  }
  if (status === 'sdk_unavailable') {
    return {
      ready: false,
      status,
      message: `현재 앱 빌드에서 지원 대기 중인 기능입니다.${reason ? ` (${reason})` : ''}`,
    };
  }
  return {
    ready: false,
    status: 'unavailable',
    message: `기기 미지원: ${reason || '이 기기 또는 Android AICore에서 해당 기능을 지원하지 않습니다.'}`,
  };
}

export const MLKIT_AGENT_TOOLS: Array<{
  id: MlKitAgentToolId;
  label: string;
  description: string;
  surface: string;
}> = [
  {
    id: 'search_lorebook',
    label: '로어북 검색 (search_lorebook)',
    description: '캐릭터 로어북과 세계관 설정 항목을 실시간 검색합니다.',
    surface: '1:1 · 그룹 채팅',
  },
  {
    id: 'search_ltm',
    label: '장기기억 검색 (search_ltm)',
    description: '과거 대화에서 결정화된 LTM 기억 노드를 조회합니다.',
    surface: '1:1 · 그룹 채팅',
  },
  {
    id: 'prepare_scene_prompt',
    label: '장면 프롬프트 준비 (prepare_scene_prompt)',
    description: '현재 대화 맥락에서 이미지 생성용 장면 태그 초안을 구성합니다.',
    surface: '1:1 채팅',
  },
  {
    id: 'search_worldview_lore',
    label: '세계관 자료 검색 (search_worldview_lore)',
    description: '캐릭터 공방 AI 상담 시 공유 세계관과 로어북을 참조합니다.',
    surface: '캐릭터 공방',
  },
];

export function isMlKitAgentToolEnabled(
  toolId: MlKitAgentToolId,
  settings?: EngineSettings | null
): boolean {
  const cfg = settings?.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  if (cfg.enabled === false || cfg.enableAgentToolsInChat === false) return false;
  if ((cfg.disabledFeatures || []).includes('agent')) return false;
  return !(cfg.disabledAgentTools || []).includes(toolId);
}

export interface MlKitFeatureDownloadState {
  status: 'idle' | 'downloading' | 'error';
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number;
  errorMessage?: string;
  updatedAt: number;
}

const downloadStatesMap: Partial<Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>> = {};
const downloadListeners = new Set<
  (states: Partial<Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>>) => void
>();

function emitDownloadStates(): void {
  const snapshot = { ...downloadStatesMap };
  for (const fn of Array.from(downloadListeners)) {
    try {
      fn(snapshot);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getMlKitDownloadStates(): Partial<
  Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>
> {
  return { ...downloadStatesMap };
}

export function subscribeMlKitDownloadStates(
  listener: (states: Partial<Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>>) => void
): () => void {
  downloadListeners.add(listener);
  try {
    listener({ ...downloadStatesMap });
  } catch {
    // Ignore initial emit error
  }
  return () => {
    downloadListeners.delete(listener);
  };
}

export function clearMlKitFeatureDownloadError(feature: MlKitGenAiFeatureId): void {
  if (downloadStatesMap[feature]?.status === 'error') {
    delete downloadStatesMap[feature];
    emitDownloadStates();
  }
}

export async function cancelMlKitFeatureDownload(feature: MlKitGenAiFeatureId): Promise<void> {
  if (isNativeAndroidApp() && typeof KoraOnDevice.cancelMlKitGenAiDownload === 'function') {
    await KoraOnDevice.cancelMlKitGenAiDownload({ feature }).catch(() => {});
  }
  downloadStatesMap[feature] = {
    status: 'error',
    percent: null,
    downloadedBytes: 0,
    totalBytes: 0,
    errorMessage: '다운로드가 취소되었습니다. 필요 시 다시 시도해 주세요.',
    updatedAt: Date.now(),
  };
  emitDownloadStates();
  await refreshMlKitCapabilities(true).catch(() => undefined);
}

export function formatMlKitError(err: unknown): string {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : String(err || '');
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toUpperCase()
      : '';
  const suffix = rawMsg ? (code && !rawMsg.includes(code) ? `[${code}] ${rawMsg}` : rawMsg) : code ? `[${code}]` : '';

  if (code === 'SAFETY') {
    return `안전 정책 필터에 의해 온디바이스 생성이 차단되었습니다.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'DOWNLOADABLE' || code === 'FEATURE_NOT_DOWNLOADED') {
    return `모델 다운로드 필요 · AI Core 허브에서 모델을 먼저 다운로드해 주세요.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'DOWNLOAD_TIMEOUT' || code === 'DOWNLOAD_INCOMPLETE') {
    return suffix || '모델 다운로드 응답이 지연되거나 중단되었습니다.';
  }
  if (code === 'CANCELLED') {
    return suffix || '요청이 취소되었습니다.';
  }
  if (code === 'UNAVAILABLE') {
    return `기기 미지원: ${suffix || '이 기기 또는 Android AICore에서 지원되지 않습니다.'}`;
  }
  if (code === 'BACKGROUND_USE_BLOCKED') {
    return `앱이 화면에 활성 상태(포그라운드)일 때만 실행할 수 있습니다.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'BUSY') {
    return `Android AICore가 다른 요청을 처리 중입니다. 잠시 후 다시 시도해 주세요.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED') {
    return `단말기 AICore 일시적 배터리 사용 할당량을 초과했습니다.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'PERMISSION_DENIED') {
    return `마이크 권한이 필요합니다. 앱 권한 설정에서 마이크를 허용해 주세요.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'SDK_UNAVAILABLE') {
    return `현재 앱 빌드에서 호환 대기 중인 기능입니다.${suffix ? ` (${suffix})` : ''}`;
  }
  if (code === 'UNSUPPORTED_LANGUAGE') {
    return `선택한 언어 미지원: ${suffix || '현재 선택한 언어는 해당 온디바이스 기능에서 지원되지 않습니다.'}`;
  }
  if (code === 'REQUEST_TOO_LARGE') {
    return `입력이 온디바이스 토큰 한도를 초과했습니다. 길이를 줄여 주세요.${suffix ? ` (${suffix})` : ''}`;
  }
  return suffix || 'ML Kit GenAI 요청 처리 중 오류가 발생했습니다.';
}

export async function downloadMlKitFeature(
  feature: MlKitGenAiFeatureId,
  onProgress?: (ev: MlKitDownloadEvent) => void
): Promise<void> {
  let handle: { remove: () => Promise<void> } | null = null;

  downloadStatesMap[feature] = {
    status: 'downloading',
    percent: null,
    downloadedBytes: 0,
    totalBytes: 0,
    updatedAt: Date.now(),
  };
  emitDownloadStates();

  if (typeof KoraOnDevice.addListener === 'function') {
    handle = await KoraOnDevice.addListener('mlKitDownload', (ev) => {
      if (ev.feature !== feature) return;
      if (ev.status === 'downloading') {
        const nextPct =
          typeof ev.percent === 'number' && ev.percent >= 0
            ? Math.min(100, Math.max(0, Math.round(ev.percent)))
            : ev.totalBytes && ev.totalBytes > 0 && typeof ev.downloadedBytes === 'number'
              ? Math.min(100, Math.max(0, Math.round((ev.downloadedBytes / ev.totalBytes) * 100)))
              : null;
        downloadStatesMap[feature] = {
          status: 'downloading',
          percent: nextPct,
          downloadedBytes: ev.downloadedBytes || 0,
          totalBytes: ev.totalBytes || 0,
          updatedAt: Date.now(),
        };
        emitDownloadStates();
      } else if (ev.status === 'available') {
        delete downloadStatesMap[feature];
        emitDownloadStates();
      } else if (ev.status === 'error') {
        downloadStatesMap[feature] = {
          status: 'error',
          percent: null,
          downloadedBytes: 0,
          totalBytes: 0,
          errorMessage: formatMlKitError({ code: ev.errorCode, message: ev.message }),
          updatedAt: Date.now(),
        };
        emitDownloadStates();
      }
      onProgress?.(ev);
    });
  }

  try {
    // Allow native download to run without premature JS watchdog cancellation;
    // only explicit user cancel or native failure/completion terminates it.
    await KoraOnDevice.downloadMlKitGenAiFeature({ feature });
    delete downloadStatesMap[feature];
    emitDownloadStates();
  } catch (err) {
    const msg = formatMlKitError(err);
    downloadStatesMap[feature] = {
      status: 'error',
      percent: null,
      downloadedBytes: 0,
      totalBytes: 0,
      errorMessage: msg,
      updatedAt: Date.now(),
    };
    emitDownloadStates();
    throw err;
  } finally {
    if (handle) {
      await handle.remove().catch(() => {});
    }
    await refreshMlKitCapabilities(true).catch(() => undefined);
  }
}

export async function releaseMlKitFeature(
  feature: MlKitGenAiFeatureId | 'all' = 'all'
): Promise<string[]> {
  if (!isNativeAndroidApp()) return [];
  const res = await KoraOnDevice.releaseMlKitGenAiFeature({ feature });
  await refreshMlKitCapabilities(true).catch(() => undefined);
  return res.released || [];
}

// ==================== Global Single-Speaker TTS State ====================

interface TtsActiveState {
  activeItemId: string | null;
  speaking: boolean;
}

let ttsState: TtsActiveState = { activeItemId: null, speaking: false };
let activeTtsRequestId = '';
let activeTtsListenerHandle: { remove: () => Promise<void> } | null = null;
const ttsListeners = new Set<(state: TtsActiveState) => void>();

function emitTtsState(): void {
  for (const fn of Array.from(ttsListeners)) {
    try {
      fn(ttsState);
    } catch {
      // Ignore subscriber error
    }
  }
}

export function getMlKitTtsState(): TtsActiveState {
  return ttsState;
}

export function subscribeMlKitTtsState(listener: (state: TtsActiveState) => void): () => void {
  ttsListeners.add(listener);
  try {
    listener(ttsState);
  } catch {
    // Ignore initial emit error
  }
  return () => {
    ttsListeners.delete(listener);
  };
}

export async function stopMlKitTts(): Promise<void> {
  activeTtsRequestId = '';
  if (activeTtsListenerHandle) {
    await activeTtsListenerHandle.remove().catch(() => {});
    activeTtsListenerHandle = null;
  }
  ttsState = { activeItemId: null, speaking: false };
  emitTtsState();
  if (isNativeAndroidApp()) {
    await KoraOnDevice.stopMlKitTts().catch(() => {});
  }
}

export async function listMlKitTtsVoices(locale?: string): Promise<
  Array<{
    voiceId: string;
    displayName: string;
    locale: string;
    gender: string;
    quality: string;
    status: string;
  }>
> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.listMlKitTtsVoices !== 'function') {
    return [];
  }
  const res = await KoraOnDevice.listMlKitTtsVoices({ locale: locale || 'ko-KR' });
  return Array.isArray(res?.voices) ? res.voices : [];
}

export async function speakWithMlKitTts(options: {
  itemId: string;
  text: string;
  settings: EngineSettings;
  models?: LocalModel[];
  locale?: string;
  voiceName?: string;
  speechRate?: number;
  pitch?: number;
}): Promise<void> {
  const cleanText = (options.text || '').trim();
  if (!cleanText) return;

  await stopMlKitTts();
  const reqId = `tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  activeTtsRequestId = reqId;
  ttsState = { activeItemId: options.itemId, speaking: true };
  emitTtsState();

  const speechRate =
    typeof options.speechRate === 'number'
      ? options.speechRate
      : typeof options.settings.mlKitGenAi?.preferredTtsRate === 'number'
        ? options.settings.mlKitGenAi.preferredTtsRate
        : 1.0;
  const pitch =
    typeof options.pitch === 'number'
      ? options.pitch
      : typeof options.settings.mlKitGenAi?.preferredTtsPitch === 'number'
        ? options.settings.mlKitGenAi.preferredTtsPitch
        : 1.0;

  await runWithMlKitCoordinator({
    feature: 'text_to_speech',
    settings: options.settings,
    models: options.models,
    activityLabel: '온디바이스 TTS 재생 중…',
    keepResident: true,
    task: async () => {
      if (typeof KoraOnDevice.addListener === 'function') {
        activeTtsListenerHandle = await KoraOnDevice.addListener(
          'mlKitTtsEvent',
          (ev: MlKitTtsEvent) => {
            if (ev.requestId !== activeTtsRequestId) return;
            if (
              ev.type === 'error' ||
              (ev.type === 'status' && (ev.status === 'done' || ev.status === 'stop'))
            ) {
              activeTtsRequestId = '';
              if (activeTtsListenerHandle) {
                void activeTtsListenerHandle.remove().catch(() => {});
                activeTtsListenerHandle = null;
              }
              ttsState = { activeItemId: null, speaking: false };
              emitTtsState();
            }
          }
        );
      }
      await KoraOnDevice.synthesizeMlKitTts({
        text: cleanText.slice(0, 4000),
        locale:
          options.locale || options.settings.mlKitGenAi?.preferredSpeechLocale || 'ko-KR',
        voiceName:
          options.voiceName || options.settings.mlKitGenAi?.preferredTtsVoice || undefined,
        speechRate,
        pitch,
        requestId: reqId,
      });
    },
  }).catch((err) => {
    ttsState = { activeItemId: null, speaking: false };
    emitTtsState();
    throw err;
  });
}

// ==================== Speech Recognition (STT) ====================

let activeSttListenerHandle: { remove: () => Promise<void> } | null = null;
let activeSttRequestId = '';

export async function stopMlKitStt(): Promise<void> {
  activeSttRequestId = '';
  if (activeSttListenerHandle) {
    await activeSttListenerHandle.remove().catch(() => {});
    activeSttListenerHandle = null;
  }
  if (isNativeAndroidApp()) {
    await KoraOnDevice.stopMlKitSpeechRecognition().catch(() => {});
  }
}

export async function startMlKitStt(options: {
  settings: EngineSettings;
  models?: LocalModel[];
  locale?: string;
  onPartial?: (text: string) => void;
  onFinal?: (text: string) => void;
  onAudioLevel?: (level: number) => void;
  onCompleted?: () => void;
  onError?: (msg: string) => void;
}): Promise<void> {
  await stopMlKitStt();
  const reqId = `stt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  activeSttRequestId = reqId;

  await runWithMlKitCoordinator({
    feature: 'speech_recognition',
    settings: options.settings,
    models: options.models,
    activityLabel: '온디바이스 음성 인식 중…',
    keepResident: true,
    task: async () => {
      if (typeof KoraOnDevice.addListener === 'function') {
        activeSttListenerHandle = await KoraOnDevice.addListener(
          'mlKitSpeechEvent',
          (ev: MlKitSpeechEvent) => {
            if (ev.requestId !== activeSttRequestId) return;
            if (ev.type === 'partial' && ev.text) {
              options.onPartial?.(ev.text);
            } else if (ev.type === 'final' && ev.text) {
              options.onFinal?.(ev.text);
            } else if (ev.type === 'audio_level' && typeof ev.level === 'number') {
              options.onAudioLevel?.(ev.level);
            } else if (ev.type === 'completed') {
              void stopMlKitStt();
              options.onCompleted?.();
            } else if (ev.type === 'error') {
              void stopMlKitStt();
              options.onError?.(
                formatMlKitError({ code: ev.errorCode, message: ev.message })
              );
            }
          }
        );
      }
      await KoraOnDevice.startMlKitSpeechRecognition({
        locale:
          options.locale || options.settings.mlKitGenAi?.preferredSpeechLocale || 'ko-KR',
        preferAdvanced: false,
        requestId: reqId,
      });
    },
  });
}

let activeSpeechTranslationListenerHandle: { remove: () => Promise<void> } | null = null;
let activeSpeechTranslationRequestId = '';
let hybridSpeechTranslationAbort: AbortController | null = null;
let hybridSpeechTranslationActive = false;

function localeTagToLangName(tag?: string): string {
  const lower = (tag || '').trim().toLowerCase();
  if (lower.startsWith('ko')) return 'Korean';
  if (lower.startsWith('ja')) return 'Japanese';
  if (lower.startsWith('zh')) return 'Chinese';
  if (lower.startsWith('fr')) return 'French';
  if (lower.startsWith('de')) return 'German';
  if (lower.startsWith('es')) return 'Spanish';
  if (lower.startsWith('en')) return 'English';
  return tag || 'English';
}

function cleanTranslatedSpeechOutput(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/^["'「『]+|["'」』]+$/g, '')
    .trim();
}

async function translateSpeechUtteranceHybrid(options: {
  text: string;
  sourceLocale: string;
  targetLocale: string;
  settings?: EngineSettings;
  models?: LocalModel[];
  signal?: AbortSignal;
}): Promise<string> {
  const clean = options.text.trim();
  if (!clean) return '';
  const srcName = localeTagToLangName(options.sourceLocale);
  const dstName = localeTagToLangName(options.targetLocale);
  const systemInstruction =
    `You are an on-device real-time speech translator. ` +
    `Translate the spoken input from ${srcName} into natural ${dstName}. ` +
    `Output ONLY the translated sentence with no explanation, quotes, or markdown.`;

  const aiCoreReady =
    isNativeAndroidApp() &&
    (capabilitiesSnapshot.features.prompt?.status === 'available' ||
      options.settings?.activeLlmRuntime === 'aicore');

  if (aiCoreReady) {
    try {
      const reqId = `st-hybrid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await KoraOnDevice.generateAiCoreStream({
        systemInstruction,
        messages: [{ role: 'user', content: clean }],
        temperature: 0.1,
        maxOutputTokens: 256,
        requestId: reqId,
      });
      const out = cleanTranslatedSpeechOutput(res?.text || '');
      if (out) return out;
    } catch {
      // Fall through to active default LLM runtime
    }
  }

  if (options.signal?.aborted) return '';

  if (options.settings) {
    const [{ sendLocalLlmChat }, { runWithLocalLlmLifecycle }] = await Promise.all([
      import('./localBackends'),
      import('./onDeviceLifecycle'),
    ]);
    const translateSettings: EngineSettings = {
      ...options.settings,
      temperature: 0.1,
      maxTokens: 256,
      streamEnabled: false,
      enableThinking: false,
    };
    const runCall = async () =>
      await sendLocalLlmChat(
        translateSettings,
        systemInstruction,
        [{ role: 'user', content: clean }],
        options.signal,
        options.settings?.userPersonaName || '사용자'
      );

    const res =
      translateSettings.activeLlmRuntime === 'llama_native' ||
      translateSettings.activeLlmRuntime === 'litert_native'
        ? await runWithLocalLlmLifecycle(
            translateSettings,
            options.models || [],
            async () => await runCall(),
            { activityLabel: '실시간 음성 번역 중…' }
          )
        : await runCall();

    const out = cleanTranslatedSpeechOutput(res?.text || '');
    if (out) return out;
  }

  throw new Error(
    '번역할 AI Core(Gemini Nano) 또는 기본 LLM 모델이 준비되지 않았습니다. 설정에서 모델을 연결해 주세요.'
  );
}

export async function stopMlKitSpeechTranslation(): Promise<void> {
  activeSpeechTranslationRequestId = '';
  if (hybridSpeechTranslationAbort) {
    hybridSpeechTranslationAbort.abort();
    hybridSpeechTranslationAbort = null;
  }
  const wasHybrid = hybridSpeechTranslationActive;
  hybridSpeechTranslationActive = false;
  if (activeSpeechTranslationListenerHandle) {
    await activeSpeechTranslationListenerHandle.remove().catch(() => {});
    activeSpeechTranslationListenerHandle = null;
  }
  if (wasHybrid) {
    await stopMlKitStt().catch(() => {});
  }
  if (isNativeAndroidApp()) {
    await KoraOnDevice.stopMlKitSpeechTranslation().catch(() => {});
  }
}

export async function startMlKitSpeechTranslation(options?: {
  settings?: EngineSettings;
  models?: LocalModel[];
  sourceLocale?: string;
  targetLocale?: string;
  onText?: (text: string, locale?: string) => void;
  onAudio?: (audioBase64: string, locale?: string) => void;
  onCompleted?: () => void;
  onError?: (msg: string) => void;
}): Promise<void> {
  await stopMlKitSpeechTranslation();
  const reqId = `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  activeSpeechTranslationRequestId = reqId;

  const sourceLocale =
    options?.sourceLocale ||
    options?.settings?.mlKitGenAi?.preferredSpeechLocale ||
    'ko-KR';
  const targetLocale =
    options?.targetLocale ||
    (sourceLocale.toLowerCase().startsWith('en') ? 'ko-KR' : 'en-US');

  const launchHybrid = async () => {
    const abortCtrl = new AbortController();
    hybridSpeechTranslationAbort = abortCtrl;
    hybridSpeechTranslationActive = true;

    let latestPartial = '';
    let gotAnyFinal = false;
    let pendingTranslateChain: Promise<void> = Promise.resolve();

    const enqueueTranslation = (spokenText: string) => {
      const clean = spokenText.trim();
      if (!clean || abortCtrl.signal.aborted || activeSpeechTranslationRequestId !== reqId) {
        return;
      }
      pendingTranslateChain = pendingTranslateChain.then(async () => {
        if (abortCtrl.signal.aborted || activeSpeechTranslationRequestId !== reqId) return;
        try {
          const translated = await translateSpeechUtteranceHybrid({
            text: clean,
            sourceLocale,
            targetLocale,
            settings: options?.settings,
            models: options?.models,
            signal: abortCtrl.signal,
          });
          if (
            translated &&
            !abortCtrl.signal.aborted &&
            activeSpeechTranslationRequestId === reqId
          ) {
            options?.onText?.(translated, targetLocale);
          }
        } catch (err) {
          if (!abortCtrl.signal.aborted && activeSpeechTranslationRequestId === reqId) {
            options?.onError?.(formatMlKitError(err));
          }
        }
      });
    };

    const effectiveSettings = options?.settings ?? ({ mlKitGenAi: DEFAULT_MLKIT_GENAI_SETTINGS } as EngineSettings);
    await startMlKitStt({
      settings: effectiveSettings,
      models: options?.models,
      locale: sourceLocale,
      onPartial: (partial) => {
        latestPartial = partial;
      },
      onFinal: (finalText) => {
        gotAnyFinal = true;
        latestPartial = '';
        enqueueTranslation(finalText);
      },
      onCompleted: () => {
        if (!gotAnyFinal && latestPartial.trim()) {
          enqueueTranslation(latestPartial);
          latestPartial = '';
        }
        void pendingTranslateChain.finally(() => {
          if (activeSpeechTranslationRequestId === reqId) {
            hybridSpeechTranslationActive = false;
            hybridSpeechTranslationAbort = null;
            activeSpeechTranslationRequestId = '';
            options?.onCompleted?.();
          }
        });
      },
      onError: (msg) => {
        if (activeSpeechTranslationRequestId === reqId) {
          hybridSpeechTranslationActive = false;
          hybridSpeechTranslationAbort = null;
          activeSpeechTranslationRequestId = '';
          options?.onError?.(msg);
        }
      },
    });
  };

  const cap = capabilitiesSnapshot.features.speech_translation;
  const shouldUseHybrid =
    !cap || cap.engineMode === 'hybrid' || cap.status !== 'available';

  if (shouldUseHybrid) {
    await launchHybrid();
    return;
  }

  const launchNative = async () => {
    if (typeof KoraOnDevice.addListener === 'function') {
      activeSpeechTranslationListenerHandle = await KoraOnDevice.addListener(
        'mlKitSpeechTranslationEvent',
        (ev: MlKitSpeechTranslationEvent) => {
          if (ev.requestId !== activeSpeechTranslationRequestId) return;
          if (ev.type === 'text' && ev.text) {
            options?.onText?.(ev.text, ev.locale);
          } else if (ev.type === 'audio' && ev.audioBase64) {
            options?.onAudio?.(ev.audioBase64, ev.locale);
          } else if (ev.type === 'completed') {
            void stopMlKitSpeechTranslation();
            options?.onCompleted?.();
          } else if (ev.type === 'error') {
            void stopMlKitSpeechTranslation();
            options?.onError?.(
              formatMlKitError({ code: ev.errorCode, message: ev.message })
            );
          }
        }
      );
    }
    try {
      await KoraOnDevice.startMlKitSpeechTranslation({
        sourceLocale,
        targetLocale,
        requestId: reqId,
      });
    } catch (nativeErr) {
      if (activeSpeechTranslationListenerHandle) {
        await activeSpeechTranslationListenerHandle.remove().catch(() => {});
        activeSpeechTranslationListenerHandle = null;
      }
      const code =
        typeof nativeErr === 'object' && nativeErr !== null && 'code' in nativeErr
          ? String((nativeErr as { code?: unknown }).code || '').toUpperCase()
          : '';
      if (code === 'PERMISSION_DENIED') {
        throw nativeErr;
      }
      await launchHybrid();
    }
  };

  if (options?.settings) {
    await runWithMlKitCoordinator({
      feature: 'speech_translation',
      settings: options.settings,
      models: options.models,
      activityLabel: '온디바이스 실시간 음성 번역 중…',
      keepResident: true,
      task: launchNative,
    });
  } else {
    await launchNative();
  }
}

// ==================== Specialized Text & Vision APIs ====================

export async function describeImageWithMlKit(options: {
  imageDataUrl?: string;
  imageUri?: string;
  settings: EngineSettings;
  models?: LocalModel[];
  signal?: AbortSignal;
}): Promise<string> {
  return await runWithMlKitCoordinator({
    feature: 'image_description',
    settings: options.settings,
    models: options.models,
    signal: options.signal,
    activityLabel: '온디바이스 이미지 설명 추출 중…',
    task: async () => {
      const res = await KoraOnDevice.describeImageWithMlKit({
        imageDataUrl: options.imageDataUrl,
        imageUri: options.imageUri,
      });
      return (res.description || '').trim();
    },
  });
}

export async function summarizeWithMlKit(options: {
  text: string;
  settings: EngineSettings;
  models?: LocalModel[];
  inputType?: 'conversation' | 'article';
  outputType?: 'one_bullet' | 'two_bullets' | 'three_bullets';
  language?: 'ko' | 'en' | 'ja';
  signal?: AbortSignal;
  isBackground?: boolean;
}): Promise<string> {
  return await runWithMlKitCoordinator({
    feature: 'summarization',
    settings: options.settings,
    models: options.models,
    signal: options.signal,
    isBackground: options.isBackground,
    activityLabel: '온디바이스 요약 중…',
    task: async () => {
      const res = await KoraOnDevice.summarizeWithMlKit({
        text: options.text,
        inputType: options.inputType ?? 'conversation',
        outputType: options.outputType ?? 'three_bullets',
        language: options.language ?? 'ko',
      });
      return (res.summary || '').trim();
    },
  });
}

export async function proofreadWithMlKit(options: {
  text: string;
  settings: EngineSettings;
  models?: LocalModel[];
  inputType?: 'keyboard' | 'voice';
  language?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; suggestions: string[] }> {
  return await runWithMlKitCoordinator({
    feature: 'proofreading',
    settings: options.settings,
    models: options.models,
    signal: options.signal,
    activityLabel: '온디바이스 문장 교정 중…',
    task: async () => {
      const res = await KoraOnDevice.proofreadWithMlKit({
        text: options.text,
        inputType: options.inputType ?? 'keyboard',
        language: options.language ?? 'ko',
      });
      return {
        text: (res.text || options.text).trim(),
        suggestions: res.suggestions || [],
      };
    },
  });
}

export async function rewriteWithMlKit(options: {
  text: string;
  tone: MlKitRewriteTone;
  settings: EngineSettings;
  models?: LocalModel[];
  language?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; suggestions: string[] }> {
  return await runWithMlKitCoordinator({
    feature: 'rewriting',
    settings: options.settings,
    models: options.models,
    signal: options.signal,
    activityLabel: '온디바이스 어조 변환 중…',
    task: async () => {
      const res = await KoraOnDevice.rewriteWithMlKit({
        text: options.text,
        tone: options.tone,
        language: options.language ?? 'ko',
      });
      return {
        text: (res.text || options.text).trim(),
        suggestions: res.suggestions || [],
      };
    },
  });
}

// ==================== Embedding & Cosine Similarity ====================

export async function embedWithMlKit(options: {
  text?: string;
  image?: string;
  taskType?:
    | 'retrieval_query'
    | 'retrieval_document'
    | 'semantic_similarity'
    | 'classification'
    | 'clustering';
  documentTitle?: string;
  settings: EngineSettings;
  models?: LocalModel[];
  isBackground?: boolean;
  signal?: AbortSignal;
}): Promise<{ vector: number[]; dimension: number; modelSignature: string }> {
  return await runWithMlKitCoordinator({
    feature: 'embedding',
    settings: options.settings,
    models: options.models,
    isBackground: options.isBackground ?? true,
    keepResident: true,
    signal: options.signal,
    activityLabel: '시맨틱 임베딩 계산 중…',
    task: async () => {
      const res = await KoraOnDevice.embedWithMlKit({
        text: options.text,
        image: options.image,
        taskType: options.taskType ?? 'retrieval_query',
        documentTitle: options.documentTitle,
      });
      return {
        vector: Array.isArray(res.vector) ? res.vector : [],
        dimension: res.dimension || 0,
        modelSignature: res.modelSignature || '',
      };
    },
  });
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    magA += x * x;
    magB += y * y;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom <= 1e-12) return 0;
  return dot / denom;
}

// ==================== Session ID Sanitization ====================

const MAX_MLKIT_SESSION_ID_LENGTH = 120;
const DEFAULT_MLKIT_SESSION_ID = 'kora_sess_default';
const SAFE_MLKIT_SESSION_ID_RE = /^[A-Za-z0-9_.-]+$/;

function fnv1a32Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sanitizeOptionalMlKitSessionId(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (
    trimmed.length <= MAX_MLKIT_SESSION_ID_LENGTH &&
    trimmed !== '.' &&
    trimmed !== '..' &&
    SAFE_MLKIT_SESSION_ID_RE.test(trimmed)
  ) {
    return trimmed;
  }

  const hashHex = fnv1a32Hex(trimmed);
  let cleaned = trimmed
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+|_+$/g, '');

  const maxBaseLen = MAX_MLKIT_SESSION_ID_LENGTH - 1 - hashHex.length;
  if (cleaned.length > maxBaseLen) {
    cleaned = cleaned.slice(0, maxBaseLen).replace(/_+$/g, '');
  }

  if (!cleaned || cleaned === '.' || cleaned === '..' || !/[A-Za-z0-9]/.test(cleaned)) {
    return `kora_sess_${hashHex}`;
  }
  return `${cleaned}_${hashHex}`;
}

export function sanitizeMlKitSessionId(
  raw?: string | null,
  fallback = DEFAULT_MLKIT_SESSION_ID
): string {
  return (
    sanitizeOptionalMlKitSessionId(raw) ??
    sanitizeOptionalMlKitSessionId(fallback) ??
    DEFAULT_MLKIT_SESSION_ID
  );
}

// ==================== AgentRunner + Tool Loop ====================

export interface MlKitRegisteredTool {
  definition: MlKitAgentToolDefinition;
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown> | string>;
}

export async function runMlKitAgentWithTools(options: {
  sessionId: string;
  systemInstruction: string;
  userMessage: string;
  tools: MlKitRegisteredTool[];
  settings: EngineSettings;
  models?: LocalModel[];
  temperature?: number;
  maxTurns?: number;
  onToolActivity?: (label: string) => void;
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; toolTraces: string[] }> {
  const maxTurns = Math.max(1, Math.min(4, options.maxTurns ?? 3));
  const safeSessionId = sanitizeMlKitSessionId(options.sessionId, 'kora-agent-default');
  const reqId = `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const toolTraces: string[] = [];

  return await runWithMlKitCoordinator({
    feature: 'agent',
    settings: options.settings,
    models: options.models,
    signal: options.signal,
    activityLabel: 'AgentRunner 도구 추론 중…',
    task: async (signal) => {
      let handle: { remove: () => Promise<void> } | null = null;
      if (typeof KoraOnDevice.addListener === 'function') {
        handle = await KoraOnDevice.addListener('mlKitAgentEvent', (ev) => {
          if (ev.requestId !== reqId) return;
          if (ev.type === 'delta' && ev.delta) {
            options.onDelta?.(ev.delta);
          } else if (ev.type === 'tool_call' && ev.name) {
            options.onToolActivity?.(`도구 호출: ${ev.name}`);
          }
        });
      }

      try {
        const toolDefs = options.tools.map((t) => t.definition);
        let pendingResults: Array<{
          id?: string;
          name: string;
          response?: Record<string, unknown>;
          result?: string;
        }> = [];
        let lastText = '';

        for (let turn = 0; turn < maxTurns; turn++) {
          if (signal.aborted) {
            const abortErr = new Error('Agent 작업이 취소되었습니다.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }

          const res = await KoraOnDevice.runMlKitAgentTurn({
            sessionId: safeSessionId,
            systemInstruction: options.systemInstruction,
            userMessage: turn === 0 ? options.userMessage : '',
            tools: toolDefs,
            toolResults: pendingResults.length > 0 ? pendingResults : undefined,
            temperature: options.temperature ?? 0.35,
            requestId: reqId,
          });
          lastText = res.text || lastText;

          let calls = Array.isArray(res.toolCalls) ? res.toolCalls : [];
          // Parse fallback JSON tool call if native FunctionCalling was unavailable
          if (calls.length === 0 && lastText.trim().startsWith('{') && lastText.includes('"tool_call"')) {
            try {
              const parsed = JSON.parse(lastText.trim()) as {
                tool_call?: { name?: string; args?: Record<string, unknown> };
              };
              if (parsed?.tool_call?.name) {
                calls = [{ name: parsed.tool_call.name, args: parsed.tool_call.args || {} }];
              }
            } catch {
              // Not a JSON tool call
            }
          }

          if (calls.length === 0) {
            break;
          }

          pendingResults = [];
          for (const call of calls) {
            const matchedTool = options.tools.find((t) => t.definition.name === call.name);
            if (!matchedTool) {
              pendingResults.push({
                id: call.id,
                name: call.name,
                response: { error: `Unknown tool: ${call.name}` },
              });
              continue;
            }
            options.onToolActivity?.(`도구 실행 중: ${call.name}`);
            toolTraces.push(call.name);
            const out = await matchedTool.execute(call.args || {});
            pendingResults.push({
              id: call.id,
              name: call.name,
              response: typeof out === 'string' ? { result: out } : out,
            });
          }
        }

        return { text: lastText, toolTraces };
      } finally {
        if (handle) {
          await handle.remove().catch(() => {});
        }
      }
    },
  });
}

// ==================== Shared Semantic Gallery Vector Cache ====================

const galleryItemVecCache = new Map<string, { sig: string; vector: number[] }>();
const galleryQueryVecCache = new Map<string, number[]>();
const galleryInFlightKeys = new Set<string>();

export interface SemanticGalleryItemLike {
  id: string;
  prompt?: string;
  model?: string;
  fileName?: string;
  dataUrl?: string;
}

export function getCachedGallerySemanticScores(
  items: SemanticGalleryItemLike[],
  query: string
): { active: boolean; scores: Map<string, number> } {
  const cleanQ = query.trim().toLowerCase();
  const scores = new Map<string, number>();
  if (!cleanQ) return { active: false, scores };
  const qVec = galleryQueryVecCache.get(cleanQ);
  if (!qVec || qVec.length === 0) return { active: false, scores };

  for (const item of items) {
    const entry = galleryItemVecCache.get(item.id);
    if (!entry) continue;
    const sim = cosineSimilarity(qVec, entry.vector);
    if (sim > 0.2) {
      scores.set(item.id, sim);
    }
  }
  return { active: scores.size > 0, scores };
}

export function scheduleGallerySemanticSearch(options: {
  query: string;
  items: SemanticGalleryItemLike[];
  descriptions?: Record<string, string>;
  settings?: EngineSettings | null;
  forceEnabled?: boolean;
  onUpdated?: () => void;
}): void {
  const settings = options.settings;
  if (!settings) return;
  if (options.forceEnabled === false) return;
  if (
    options.forceEnabled !== true &&
    settings.mlKitGenAi?.enableSemanticGallerySearch === false
  ) {
    return;
  }
  if (!isMlKitFeatureUsable('embedding', settings)) {
    return;
  }
  const cleanQ = options.query.trim().toLowerCase();
  if (cleanQ.length < 2) return;

  const qKey = `q:${cleanQ}`;
  if (!galleryQueryVecCache.has(cleanQ) && !galleryInFlightKeys.has(qKey)) {
    galleryInFlightKeys.add(qKey);
    void embedWithMlKit({
      text: cleanQ,
      taskType: 'retrieval_query',
      settings,
      isBackground: true,
    })
      .then((res) => {
        if (res.vector.length > 0) {
          if (galleryQueryVecCache.size >= 40) {
            const firstKey = galleryQueryVecCache.keys().next().value;
            if (firstKey) galleryQueryVecCache.delete(firstKey);
          }
          galleryQueryVecCache.set(cleanQ, res.vector);
          options.onUpdated?.();
        }
      })
      .catch(() => {})
      .finally(() => {
        galleryInFlightKeys.delete(qKey);
      });
  }

  let scheduled = 0;
  for (const item of options.items) {
    if (scheduled >= 10) break;
    const extraDesc = options.descriptions?.[item.id] || '';
    const textDoc = [item.prompt, extraDesc, item.model, item.fileName]
      .filter((s) => typeof s === 'string' && s.trim().length > 0)
      .join(' ')
      .trim()
      .slice(0, 600);
    const sig = `${textDoc}|${item.dataUrl ? item.dataUrl.length : 0}`;
    const cached = galleryItemVecCache.get(item.id);
    if (cached && cached.sig === sig) continue;
    if (!textDoc && !item.dataUrl) continue;

    const itemKey = `item:${item.id}:${sig.length}`;
    if (galleryInFlightKeys.has(itemKey)) continue;
    galleryInFlightKeys.add(itemKey);
    scheduled += 1;

    void embedWithMlKit({
      text: textDoc || undefined,
      image: !textDoc && item.dataUrl ? item.dataUrl : undefined,
      taskType: 'retrieval_document',
      documentTitle: item.fileName || item.model || 'gallery',
      settings,
      isBackground: true,
    })
      .then((res) => {
        if (res.vector.length > 0) {
          galleryItemVecCache.set(item.id, { sig, vector: res.vector });
          options.onUpdated?.();
        }
      })
      .catch(() => {})
      .finally(() => {
        galleryInFlightKeys.delete(itemKey);
      });
  }
}
