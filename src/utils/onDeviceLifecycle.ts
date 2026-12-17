import type {
  ActiveLlmRuntime,
  AuxiliaryTaskKind,
  EngineSettings,
  LocalModel,
  MlKitGenAiFeatureId,
} from '../types/studio';
import { DEFAULT_AUXILIARY_MODEL_ROUTING } from '../data/defaults';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
  type AiCoreAvailabilityStatus,
  type AiCoreStatusResult,
  type LoadLiteRtResult,
  type OnDeviceEngineStatus,
  type StartLlamaResult,
} from './nativeBridge';
import {
  getSelectedSdModelConfig,
  isExcludedImageModelPath,
} from './sdStudioHelpers';

function parsePortFromBaseUrl(rawUrl?: string): number | undefined {
  if (!rawUrl) return undefined;
  try {
    const p = Number(new URL(rawUrl).port);
    return Number.isFinite(p) && p > 0 ? p : undefined;
  } catch {
    return undefined;
  }
}

function matchesLoadedLiteRtBackend(loadedLabel: string, requestedBackend: string): boolean {
  const loaded = (loadedLabel || '').trim().toLowerCase();
  const requested = (requestedBackend || 'gpu').trim().toLowerCase();
  if (!loaded) return false;
  if (requested === 'cpu') return loaded.startsWith('cpu');
  if (requested === 'npu') return loaded.startsWith('npu');
  return loaded.startsWith('gpu');
}

// ==================== Idle Auto-Unload State ====================

export interface LocalEngineActivitySnapshot {
  busy: boolean;
  kind: 'idle' | 'llm' | 'ltm' | 'image';
  label: string;
  activeLlmRequests: number;
  activeImageRequests: number;
  backgroundLlmCount: number;
}

interface LocalActivityEntry {
  id: number;
  kind: 'llm' | 'ltm' | 'image';
  label: string;
}

let activeLlmRequests = 0;
let activeAuxRequests = 0;
let activeImageRequests = 0;
let idleUnloadTimer: number | null = null;
let auxIdleUnloadTimer: number | null = null;
let lastIdleUnloadSec = 60;
let lastLoadedSignature = '';
let mainModelSwappedOutForAux = false;
let activeAuxRuntimeKind: 'aicore' | 'llama' | 'litert' | 'api' | null = null;
let activeAuxMainRuntimeKind: ActiveLlmRuntime | null = null;
let visibilityHookInstalled = false;
let nextActivityId = 1;
const activeActivityEntries: LocalActivityEntry[] = [];
const activityListeners = new Set<(snap: LocalEngineActivitySnapshot) => void>();
const backgroundLlmControllers = new Set<AbortController>();
const backgroundAuxControllers = new Set<AbortController>();
const activeLocalLlmControllers = new Set<AbortController>();
const activeMlKitControllers = new Set<AbortController>();

// ==================== Active LiteRT-LM Context & Fallback State ====================

export interface ActiveLiteRtRuntimeInfo {
  modelPath: string;
  modelName: string;
  backend: string;
  requestedMaxTokens: number;
  effectiveMaxTokens: number;
  fallbackApplied: boolean;
  fallbackReason: string;
}

let activeLiteRtRuntimeInfo: ActiveLiteRtRuntimeInfo | null = null;
const liteRtRuntimeListeners = new Set<(info: ActiveLiteRtRuntimeInfo | null) => void>();

function emitLiteRtRuntimeInfo(): void {
  for (const fn of Array.from(liteRtRuntimeListeners)) {
    try {
      fn(activeLiteRtRuntimeInfo);
    } catch {
      // Ignore subscriber errors
    }
  }
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:litert-runtime-updated', { detail: activeLiteRtRuntimeInfo })
      );
    }
  } catch {
    // Ignore event dispatch failure
  }
}

function setActiveLiteRtRuntimeInfo(next: ActiveLiteRtRuntimeInfo | null): void {
  const prev = activeLiteRtRuntimeInfo;
  if (
    prev?.modelPath === next?.modelPath &&
    prev?.modelName === next?.modelName &&
    prev?.backend === next?.backend &&
    prev?.requestedMaxTokens === next?.requestedMaxTokens &&
    prev?.effectiveMaxTokens === next?.effectiveMaxTokens &&
    prev?.fallbackApplied === next?.fallbackApplied &&
    prev?.fallbackReason === next?.fallbackReason
  ) {
    return;
  }
  activeLiteRtRuntimeInfo = next;
  emitLiteRtRuntimeInfo();
}

export function getActiveLiteRtRuntimeInfo(): ActiveLiteRtRuntimeInfo | null {
  return activeLiteRtRuntimeInfo;
}

export function subscribeLiteRtRuntimeInfo(
  listener: (info: ActiveLiteRtRuntimeInfo | null) => void
): () => void {
  liteRtRuntimeListeners.add(listener);
  try {
    listener(activeLiteRtRuntimeInfo);
  } catch {
    // Ignore initial emit error
  }
  return () => {
    liteRtRuntimeListeners.delete(listener);
  };
}

export function syncActiveLiteRtRuntimeFromStatus(
  status: OnDeviceEngineStatus | null | undefined
): void {
  if (!status || !status.liteRtLoaded) {
    setActiveLiteRtRuntimeInfo(null);
    return;
  }
  const effectiveMaxTokens = Math.max(0, Math.round(status.liteRtMaxTokens || 0));
  const requestedMaxTokens = Math.max(
    effectiveMaxTokens,
    Math.round(status.liteRtRequestedMaxTokens || effectiveMaxTokens)
  );
  setActiveLiteRtRuntimeInfo({
    modelPath: status.liteRtLoadedPath || '',
    modelName: status.liteRtLoadedModel || '',
    backend: status.liteRtBackend || '',
    requestedMaxTokens,
    effectiveMaxTokens,
    fallbackApplied: Boolean(status.liteRtContextFallbackApplied),
    fallbackReason: status.liteRtContextFallbackReason || '',
  });
}

// ==================== Active llama.cpp Context & Thread State ====================

export interface ActiveLlamaRuntimeInfo {
  modelPath: string;
  modelName: string;
  backend: string;
  backendKind: string;
  fallbackReason: string;
  requestedContextSize: number;
  effectiveContextSize: number;
  threads: number;
  threadsBatch: number;
  batchSize: number;
  ubatchSize: number;
  contextReduced: boolean;
  memoryRescueMode: boolean;
  draftModelPath: string;
  specNgramActive: boolean;
  specNgramType: string;
  extraArgsFallback: boolean;
  draftFallback: boolean;
}

let activeLlamaRuntimeInfo: ActiveLlamaRuntimeInfo | null = null;
const llamaRuntimeListeners = new Set<(info: ActiveLlamaRuntimeInfo | null) => void>();

function emitLlamaRuntimeInfo(): void {
  for (const fn of Array.from(llamaRuntimeListeners)) {
    try {
      fn(activeLlamaRuntimeInfo);
    } catch {
      // Ignore subscriber errors
    }
  }
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:llama-runtime-updated', { detail: activeLlamaRuntimeInfo })
      );
    }
  } catch {
    // Ignore event dispatch failure
  }
}

function setActiveLlamaRuntimeInfo(next: ActiveLlamaRuntimeInfo | null): void {
  const prev = activeLlamaRuntimeInfo;
  if (
    prev?.modelPath === next?.modelPath &&
    prev?.modelName === next?.modelName &&
    prev?.backend === next?.backend &&
    prev?.backendKind === next?.backendKind &&
    prev?.fallbackReason === next?.fallbackReason &&
    prev?.requestedContextSize === next?.requestedContextSize &&
    prev?.effectiveContextSize === next?.effectiveContextSize &&
    prev?.threads === next?.threads &&
    prev?.threadsBatch === next?.threadsBatch &&
    prev?.batchSize === next?.batchSize &&
    prev?.ubatchSize === next?.ubatchSize &&
    prev?.contextReduced === next?.contextReduced &&
    prev?.memoryRescueMode === next?.memoryRescueMode &&
    prev?.draftModelPath === next?.draftModelPath &&
    prev?.specNgramActive === next?.specNgramActive &&
    prev?.specNgramType === next?.specNgramType &&
    prev?.extraArgsFallback === next?.extraArgsFallback &&
    prev?.draftFallback === next?.draftFallback
  ) {
    return;
  }
  activeLlamaRuntimeInfo = next;
  emitLlamaRuntimeInfo();
}

export function getActiveLlamaRuntimeInfo(): ActiveLlamaRuntimeInfo | null {
  return activeLlamaRuntimeInfo;
}

export function subscribeLlamaRuntimeInfo(
  listener: (info: ActiveLlamaRuntimeInfo | null) => void
): () => void {
  llamaRuntimeListeners.add(listener);
  try {
    listener(activeLlamaRuntimeInfo);
  } catch {
    // Ignore initial emit error
  }
  return () => {
    llamaRuntimeListeners.delete(listener);
  };
}

export function syncActiveLlamaRuntimeFromStatus(
  status: OnDeviceEngineStatus | null | undefined
): void {
  if (!status || !status.llamaRunning) {
    setActiveLlamaRuntimeInfo(null);
    return;
  }
  const effectiveContextSize = Math.max(0, Math.round(status.llamaContextSize || 0));
  const requestedContextSize = Math.max(
    effectiveContextSize,
    Math.round(status.llamaRequestedContextSize || effectiveContextSize)
  );
  const backend = status.llamaActiveBackend || '';
  setActiveLlamaRuntimeInfo({
    modelPath: status.llamaLoadedPath || '',
    modelName: status.llamaLoadedModel || '',
    backend,
    backendKind: status.llamaBackendKind || '',
    fallbackReason: status.llamaFallbackReason || '',
    requestedContextSize,
    effectiveContextSize,
    threads: Math.max(0, Math.round(status.llamaThreads || 0)),
    threadsBatch: Math.max(0, Math.round(status.llamaThreadsBatch || 0)),
    batchSize: Math.max(0, Math.round(status.llamaBatchSize || 0)),
    ubatchSize: Math.max(0, Math.round(status.llamaUbatchSize || 0)),
    contextReduced:
      requestedContextSize > 0 &&
      effectiveContextSize > 0 &&
      effectiveContextSize < requestedContextSize,
    memoryRescueMode: backend.includes('대용량 메모리 최적화'),
    draftModelPath: status.llamaLoadedDraftPath || '',
    specNgramActive: Boolean(status.llamaSpecNgramActive),
    specNgramType: status.llamaSpecNgramType || '',
    extraArgsFallback: Boolean(status.llamaExtraArgsFallback),
    draftFallback: Boolean(status.llamaDraftFallback),
  });
}

function updateLlamaRuntimeInfoFromStartResult(
  res: StartLlamaResult,
  requestedFallbackCtx: number
): void {
  const effectiveContextSize = Math.max(
    0,
    Math.round(res.contextSize || requestedFallbackCtx || 0)
  );
  const requestedContextSize = Math.max(
    effectiveContextSize,
    Math.round(res.requestedContextSize || requestedFallbackCtx || effectiveContextSize)
  );
  setActiveLlamaRuntimeInfo({
    modelPath: res.modelPath || '',
    modelName: res.modelName || '',
    backend: res.backend || '',
    backendKind: res.backendKind || '',
    fallbackReason: res.fallbackReason || '',
    requestedContextSize,
    effectiveContextSize,
    threads: Math.max(0, Math.round(res.threads || 0)),
    threadsBatch: Math.max(0, Math.round(res.threadsBatch || 0)),
    batchSize: Math.max(0, Math.round(res.batchSize || 0)),
    ubatchSize: Math.max(0, Math.round(res.ubatchSize || 0)),
    contextReduced:
      requestedContextSize > 0 &&
      effectiveContextSize > 0 &&
      effectiveContextSize < requestedContextSize,
    memoryRescueMode: Boolean(res.memoryRescueMode),
    draftModelPath: res.draftModelPath || '',
    specNgramActive: Boolean(res.specNgramActive),
    specNgramType: res.specNgramType || '',
    extraArgsFallback: Boolean(res.extraArgsFallback),
    draftFallback: Boolean(res.draftFallback),
  });
}

function updateLiteRtRuntimeInfoFromLoadResult(res: LoadLiteRtResult): void {
  const effectiveMaxTokens = Math.max(0, Math.round(res.maxTokens || 0));
  const requestedMaxTokens = Math.max(
    effectiveMaxTokens,
    Math.round(res.requestedMaxTokens || effectiveMaxTokens)
  );
  const fallbackApplied =
    Boolean(res.contextFallbackApplied) ||
    (requestedMaxTokens > 0 && effectiveMaxTokens > 0 && effectiveMaxTokens < requestedMaxTokens);
  const fallbackReason =
    res.contextFallbackReason ||
    (fallbackApplied
      ? `요청한 ${requestedMaxTokens} 토큰 대신 ${effectiveMaxTokens} 토큰으로 안전 로드되었습니다.`
      : '');
  setActiveLiteRtRuntimeInfo({
    modelPath: res.modelPath || '',
    modelName: res.modelName || '',
    backend: res.backend || '',
    requestedMaxTokens,
    effectiveMaxTokens,
    fallbackApplied,
    fallbackReason,
  });
}

export function getRequestedLiteRtContextSize(
  settings: Pick<EngineSettings, 'liteRtContextSize' | 'contextSize'>
): number {
  return Math.max(1024, Math.round(settings.liteRtContextSize || settings.contextSize || 8192));
}

// ==================== Active Android AICore (Gemini Nano) State ====================

export interface ActiveAiCoreRuntimeInfo {
  status: AiCoreAvailabilityStatus;
  available: boolean;
  loaded: boolean;
  modelName: string;
  baseModelName: string | null;
  tokenLimit: number | null;
  reason: string;
  supportsVision: boolean;
}

let activeAiCoreRuntimeInfo: ActiveAiCoreRuntimeInfo | null = null;
const aiCoreRuntimeListeners = new Set<(info: ActiveAiCoreRuntimeInfo | null) => void>();

function emitAiCoreRuntimeInfo(): void {
  for (const fn of Array.from(aiCoreRuntimeListeners)) {
    try {
      fn(activeAiCoreRuntimeInfo);
    } catch {
      // Ignore subscriber errors
    }
  }
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:aicore-runtime-updated', { detail: activeAiCoreRuntimeInfo })
      );
    }
  } catch {
    // Ignore event dispatch failure
  }
}

function setActiveAiCoreRuntimeInfo(next: ActiveAiCoreRuntimeInfo | null): void {
  const prev = activeAiCoreRuntimeInfo;
  if (
    prev?.status === next?.status &&
    prev?.available === next?.available &&
    prev?.loaded === next?.loaded &&
    prev?.modelName === next?.modelName &&
    prev?.baseModelName === next?.baseModelName &&
    prev?.tokenLimit === next?.tokenLimit &&
    prev?.reason === next?.reason &&
    prev?.supportsVision === next?.supportsVision
  ) {
    return;
  }
  activeAiCoreRuntimeInfo = next;
  emitAiCoreRuntimeInfo();
}

export function getActiveAiCoreRuntimeInfo(): ActiveAiCoreRuntimeInfo | null {
  return activeAiCoreRuntimeInfo;
}

export function subscribeAiCoreRuntimeInfo(
  listener: (info: ActiveAiCoreRuntimeInfo | null) => void
): () => void {
  aiCoreRuntimeListeners.add(listener);
  try {
    listener(activeAiCoreRuntimeInfo);
  } catch {
    // Ignore initial emit error
  }
  return () => {
    aiCoreRuntimeListeners.delete(listener);
  };
}

export function syncActiveAiCoreRuntimeFromStatus(
  status: OnDeviceEngineStatus | null | undefined
): void {
  if (!status) return;
  const loaded = Boolean(status.aiCoreLoaded);
  if (!activeAiCoreRuntimeInfo && !loaded) {
    return;
  }
  const tokenLimit = activeAiCoreRuntimeInfo
    ? activeAiCoreRuntimeInfo.tokenLimit
    : typeof status.aiCoreTokenLimit === 'number' && status.aiCoreTokenLimit > 0
      ? Math.round(status.aiCoreTokenLimit)
      : null;
  const baseModelName = activeAiCoreRuntimeInfo?.baseModelName ?? null;
  const modelName =
    status.aiCoreModelName || activeAiCoreRuntimeInfo?.modelName || 'Gemini Nano (AICore)';
  setActiveAiCoreRuntimeInfo({
    status: activeAiCoreRuntimeInfo?.status || (loaded ? 'available' : 'unavailable'),
    available: activeAiCoreRuntimeInfo?.available ?? loaded,
    loaded,
    modelName,
    baseModelName,
    tokenLimit,
    reason: activeAiCoreRuntimeInfo?.reason || '',
    supportsVision: activeAiCoreRuntimeInfo?.supportsVision ?? true,
  });
}

export async function refreshAiCoreStatus(): Promise<AiCoreStatusResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    const res = await KoraOnDevice.checkAiCoreStatus();
    const baseModelName =
      typeof res.baseModelName === 'string' && res.baseModelName.trim()
        ? res.baseModelName.trim()
        : null;
    const tokenLimit =
      typeof res.tokenLimit === 'number' &&
      Number.isFinite(res.tokenLimit) &&
      res.tokenLimit > 0
        ? Math.round(res.tokenLimit)
        : null;
    setActiveAiCoreRuntimeInfo({
      status: res.status,
      available: res.status === 'available',
      loaded: Boolean(res.loaded),
      modelName: res.modelName || baseModelName || 'Gemini Nano (AICore)',
      baseModelName,
      tokenLimit,
      reason: res.reason || '',
      supportsVision: res.status !== 'unavailable',
    });
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    setActiveAiCoreRuntimeInfo({
      status: 'unavailable',
      available: false,
      loaded: false,
      modelName: 'Gemini Nano (AICore)',
      baseModelName: null,
      tokenLimit: null,
      reason: msg || 'AICore 상태를 확인할 수 없습니다.',
      supportsVision: false,
    });
    return null;
  }
}

export function getEffectiveContextSizeForRuntime(
  settings: Pick<EngineSettings, 'activeLlmRuntime' | 'contextSize' | 'liteRtContextSize'>
): number {
  if (settings.activeLlmRuntime === 'aicore') {
    if (
      activeAiCoreRuntimeInfo &&
      typeof activeAiCoreRuntimeInfo.tokenLimit === 'number' &&
      activeAiCoreRuntimeInfo.tokenLimit > 0
    ) {
      return Math.min(8192, Math.max(1024, Math.round(activeAiCoreRuntimeInfo.tokenLimit)));
    }
    return 3584;
  }
  if (settings.activeLlmRuntime === 'litert_native') {
    if (activeLiteRtRuntimeInfo && activeLiteRtRuntimeInfo.effectiveMaxTokens > 0) {
      return activeLiteRtRuntimeInfo.effectiveMaxTokens;
    }
    return getRequestedLiteRtContextSize(settings);
  }
  if (settings.activeLlmRuntime === 'llama_native') {
    if (activeLlamaRuntimeInfo && activeLlamaRuntimeInfo.effectiveContextSize > 0) {
      return activeLlamaRuntimeInfo.effectiveContextSize;
    }
  }
  return Math.max(1024, Math.round(settings.contextSize || 8192));
}

export function getLocalEngineActivitySnapshot(): LocalEngineActivitySnapshot {
  const latest = activeActivityEntries[activeActivityEntries.length - 1];
  const busy = activeLlmRequests > 0 || activeImageRequests > 0;
  return {
    busy,
    kind: latest ? latest.kind : activeImageRequests > 0 ? 'image' : activeLlmRequests > 0 ? 'llm' : 'idle',
    label: latest
      ? latest.label
      : activeImageRequests > 0
        ? '로컬 이미지 (SD) 생성 중…'
        : activeLlmRequests > 0
          ? '로컬 LLM 실행 중…'
          : '',
    activeLlmRequests,
    activeImageRequests,
    backgroundLlmCount: backgroundLlmControllers.size,
  };
}

function emitLocalEngineActivity(): void {
  const snap = getLocalEngineActivitySnapshot();
  for (const fn of Array.from(activityListeners)) {
    try {
      fn(snap);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeLocalEngineActivity(
  listener: (snap: LocalEngineActivitySnapshot) => void
): () => void {
  activityListeners.add(listener);
  try {
    listener(getLocalEngineActivitySnapshot());
  } catch {
    // Ignore initial emit error
  }
  return () => {
    activityListeners.delete(listener);
  };
}

function pushLocalActivity(kind: 'llm' | 'ltm' | 'image', label: string): number {
  const id = nextActivityId++;
  activeActivityEntries.push({ id, kind, label });
  emitLocalEngineActivity();
  return id;
}

function popLocalActivity(id: number): void {
  const idx = activeActivityEntries.findIndex((e) => e.id === id);
  if (idx !== -1) {
    activeActivityEntries.splice(idx, 1);
  }
  emitLocalEngineActivity();
}

export function registerBackgroundLlmController(ctrl: AbortController): void {
  backgroundLlmControllers.add(ctrl);
  emitLocalEngineActivity();
}

export function unregisterBackgroundLlmController(ctrl: AbortController): void {
  backgroundLlmControllers.delete(ctrl);
  emitLocalEngineActivity();
}

export function registerActiveLocalLlmController(ctrl: AbortController): void {
  activeLocalLlmControllers.add(ctrl);
}

export function unregisterActiveLocalLlmController(ctrl: AbortController): void {
  activeLocalLlmControllers.delete(ctrl);
}

export function hasActiveLocalImageSlot(): boolean {
  return activeImageRequests > 0;
}

export function abortBackgroundLlm(): number {
  let aborted = 0;
  for (const ctrl of Array.from(backgroundLlmControllers)) {
    if (!ctrl.signal.aborted) {
      ctrl.abort();
      aborted += 1;
    }
    backgroundLlmControllers.delete(ctrl);
  }
  for (const ctrl of Array.from(backgroundAuxControllers)) {
    if (!ctrl.signal.aborted) {
      ctrl.abort();
      aborted += 1;
    }
    backgroundAuxControllers.delete(ctrl);
  }
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  if (isNativeAndroidApp() && (aborted > 0 || activeAuxRequests > 0)) {
    void KoraOnDevice.cancelAiCoreGeneration().catch(() => {});
    if (activeAuxRuntimeKind === 'litert') {
      void KoraOnDevice.cancelLiteRtChat().catch(() => {});
    }
  }
  if (aborted > 0) emitLocalEngineActivity();
  return aborted;
}

export function isMmprojModelFile(fileName: string): boolean {
  const lower = (fileName || '').toLowerCase();
  if (!lower.endsWith('.gguf')) return false;
  return (
    lower.includes('mmproj') ||
    lower.includes('vision-proj') ||
    lower.includes('vision_proj') ||
    lower.includes('visual-proj') ||
    lower.includes('visual_proj') ||
    lower.includes('projector')
  );
}

export function isImageDiffusionGgufFile(fileName: string): boolean {
  const lower = (fileName || '').toLowerCase();
  return (
    lower.includes('moss-image') ||
    lower.includes('moss_image') ||
    lower.includes('flux') ||
    lower.includes('sdxl') ||
    lower.includes('sd3') ||
    lower.includes('illustrious') ||
    lower.includes('noobai') ||
    lower.includes('pony') ||
    lower.includes('animagine') ||
    lower.includes('chroma') ||
    lower.includes('z-image') ||
    lower.includes('z_image') ||
    lower.includes('qwen-image') ||
    lower.includes('qwen_image') ||
    lower.includes('stable-diffusion') ||
    lower.includes('t5xxl') ||
    lower.includes('clip_l') ||
    lower.includes('clip_g') ||
    lower.includes('vae')
  );
}

export function isDraftEligibleGgufModel(
  model: LocalModel,
  activeMainFilePath?: string,
  activeMainId?: string
): boolean {
  if (!model.filePath || model.category !== 'llm') return false;
  const lowerName = (model.fileName || '').toLowerCase();
  if (!lowerName.endsWith('.gguf')) return false;
  if (isExcludedImageModelPath(model.filePath)) return false;
  if (isMmprojModelFile(model.fileName) || isImageDiffusionGgufFile(model.fileName)) return false;
  if (activeMainId && model.id === activeMainId) return false;
  if (
    activeMainFilePath &&
    model.filePath.trim().toLowerCase() === activeMainFilePath.trim().toLowerCase()
  ) {
    return false;
  }
  return true;
}

export function getInstalledMmprojModels(models: LocalModel[]): LocalModel[] {
  return models.filter(
    (m) =>
      Boolean(m.filePath) &&
      !isExcludedImageModelPath(m.filePath) &&
      isMmprojModelFile(m.fileName)
  );
}

function tokenizeModelStem(name: string): string[] {
  return (name || '')
    .toLowerCase()
    .replace(/\.gguf$/i, '')
    .split(/[^a-z0-9.]+/)
    .filter((t) => t.length >= 2 && !['gguf', 'mmproj', 'f16', 'bf16', 'f32', 'q8', 'q4', 'q5', 'q6', 'model', 'instruct', 'chat'].includes(t));
}

function parentDirOf(filePath?: string): string {
  if (!filePath) return '';
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

/**
 * Resolves the best mmproj .gguf path for a llama.cpp model.
 * - Explicit `'off'` disables mmproj.
 * - Explicit model ID attaches that mmproj.
 * - Auto mode (`''`):
 *   - Plain text chat (`requireVision` false): returns undefined to save 800MB-1.5GB RAM so huge models fit!
 *   - Vision request (`requireVision` true): automatically matches the best installed `mmproj*.gguf`.
 */
export function resolveMmprojPathForModel(
  settings: EngineSettings,
  models: LocalModel[],
  targetModel?: LocalModel,
  options?: { requireVision?: boolean; explicitMmprojModelId?: string }
): string | undefined {
  const mmprojList = getInstalledMmprojModels(models);
  if (mmprojList.length === 0) return undefined;

  const explicitId = (options?.explicitMmprojModelId ?? '').trim();
  if (explicitId === 'off') return undefined;
  if (explicitId) {
    const found = mmprojList.find((m) => m.id === explicitId);
    if (found?.filePath && isMmprojModelFile(found.fileName) && found.filePath !== targetModel?.filePath) {
      return found.filePath;
    }
  }

  const globalId = (settings.llamaMmprojModelId || '').trim();
  if (globalId === 'off') {
    return undefined;
  }
  if (globalId) {
    const found = mmprojList.find((m) => m.id === globalId);
    if (found?.filePath && isMmprojModelFile(found.fileName) && found.filePath !== targetModel?.filePath) {
      return found.filePath;
    }
  }

  // Auto mode: only attach mmproj when vision input is actually requested, saving RAM for large text models.
  if (!options?.requireVision) {
    return undefined;
  }
  if (mmprojList.length === 1) {
    return mmprojList[0].filePath;
  }

  const targetTokens = new Set(tokenizeModelStem(targetModel?.fileName || ''));
  const targetDir = parentDirOf(targetModel?.filePath);

  let best = mmprojList[0];
  let bestScore = -1;
  for (const cand of mmprojList) {
    let score = 0;
    if (targetDir && parentDirOf(cand.filePath) === targetDir) {
      score += 4;
    }
    const candTokens = tokenizeModelStem(cand.fileName);
    for (const tok of candTokens) {
      if (targetTokens.has(tok)) score += 3;
    }
    const targetLower = (targetModel?.fileName || '').toLowerCase();
    const candLower = cand.fileName.toLowerCase();
    for (const family of ['qwen4', 'qwen-4', 'qwen3.5', 'qwen3', 'qwen2.5', 'qwen2', 'gemma-4', 'gemma4', 'gemma-3', 'gemma3', 'llama-4', 'llama4', 'llama-3', 'llava', 'minicpm', 'internvl', 'pixtral', 'smolvlm']) {
      if (targetLower.includes(family) && candLower.includes(family)) {
        score += 6;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best.filePath;
}

export function cancelLocalLlmIdleUnload(): void {
  if (idleUnloadTimer !== null) {
    window.clearTimeout(idleUnloadTimer);
    idleUnloadTimer = null;
  }
}

function ensureVisibilityUnloadHook(): void {
  if (visibilityHookInstalled || typeof document === 'undefined' || !isNativeAndroidApp()) {
    return;
  }
  visibilityHookInstalled = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      return;
    }
    // Respect user's idle timeout instead of force-unloading after 5s while KeepAlive service keeps app alive
    if (lastIdleUnloadSec > 0 && activeLlmRequests === 0 && idleUnloadTimer === null) {
      scheduleLocalLlmIdleUnload(lastIdleUnloadSec);
    }
  });
}

export function updateLocalLlmIdleUnloadSetting(idleUnloadSec: number): void {
  lastIdleUnloadSec = idleUnloadSec;
  if (!isNativeAndroidApp()) return;
  if (idleUnloadSec < 0) {
    cancelLocalLlmIdleUnload();
    return;
  }
  if (activeLlmRequests === 0) {
    scheduleLocalLlmIdleUnload(idleUnloadSec);
  }
}

function buildLocalLlmLoadSignature(
  modelPath: string,
  settings: EngineSettings,
  isLiteRt: boolean
): string {
  if (isLiteRt) {
    return JSON.stringify({
      engine: 'litert',
      modelPath,
      backend: settings.liteRtBackend || 'gpu',
      contextSize: getRequestedLiteRtContextSize(settings),
      nThreads: settings.nThreads,
      speculative: Boolean(settings.liteRtSpeculativeDecoding),
    });
  }
  return JSON.stringify({
    engine: 'llama',
    modelPath,
    llamaMmprojModelId: settings.llamaMmprojModelId || '',
    contextSize: settings.contextSize,
    nThreads: settings.nThreads,
    nThreadsBatch: settings.nThreadsBatch,
    batchSize: settings.batchSize,
    ubatchSize: settings.ubatchSize,
    nGpuLayers: settings.nGpuLayers,
    llamaAccelerator: settings.llamaAccelerator || 'auto',
    kvCacheTypeK: settings.kvCacheTypeK,
    kvCacheTypeV: settings.kvCacheTypeV,
    flashAttn: settings.flashAttn || 'auto',
    useMmap: settings.useMmap !== false,
    useMlock: Boolean(settings.useMlock),
    contextShift: settings.contextShift,
    useJinja: settings.useJinja,
    chatTemplateMode: settings.chatTemplateMode,
    customChatTemplate: settings.customChatTemplate,
    ropeFreqBase: settings.ropeFreqBase,
    ropeFreqScale: settings.ropeFreqScale,
    llamaMaxMemoryMode: settings.llamaMaxMemoryMode !== false,
    llamaParallelSlots: settings.llamaParallelSlots ?? 1,
    llamaReasoningFormat: settings.llamaReasoningFormat ?? 'deepseek',
    enableThinking: settings.enableThinking !== false,
    llamaVulkanSafeMode: settings.llamaVulkanSafeMode !== false,
    llamaThreads: typeof settings.llamaThreads === 'number' ? settings.llamaThreads : 0,
    llamaThreadsBatch:
      typeof settings.llamaThreadsBatch === 'number' ? settings.llamaThreadsBatch : 0,
    llamaSpecNgramEnabled: Boolean(settings.llamaSpecNgramEnabled),
    llamaDraftModelPath: (settings.llamaDraftModelPath || '').trim(),
    llamaExtraArgs: (settings.llamaExtraArgs || '').trim(),
  });
}

/**
 * Schedules automatic unloading of local LLM weights after `idleUnloadSec` seconds of inactivity.
 * - `< 0`: keep resident (never auto-unload)
 * - `0`: unload immediately after a short 1.5s grace period
 * - `> 0`: unload after N seconds idle
 */
export function scheduleLocalLlmIdleUnload(idleUnloadSec: number): void {
  lastIdleUnloadSec = idleUnloadSec;
  if (!isNativeAndroidApp()) return;
  ensureVisibilityUnloadHook();

  if (idleUnloadTimer !== null) {
    window.clearTimeout(idleUnloadTimer);
    idleUnloadTimer = null;
  }
  if (idleUnloadSec < 0 || activeLlmRequests > 0) {
    return;
  }
  const delayMs = idleUnloadSec === 0 ? 1500 : Math.max(2000, Math.round(idleUnloadSec * 1000));
  idleUnloadTimer = window.setTimeout(() => {
    idleUnloadTimer = null;
    if (activeLlmRequests === 0) {
      void unloadAllLocalLlm({ excludeSd: true });
    }
  }, delayMs);
}

let engineTransitionQueue: Promise<void> = Promise.resolve();

function withLocalEngineLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = engineTransitionQueue;
  let release!: () => void;
  engineTransitionQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => {
    release();
  });
}

function dispatchEngineMemoryTrim(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kora:engine-memory-trim'));
      window.dispatchEvent(new CustomEvent('kora:engine-unloaded'));
    }
  } catch {
    // Ignore event dispatch failure
  }
}

/**
 * Unloads all on-device LLM runtimes (llama.cpp & LiteRT-LM),
 * waiting until native processes/contexts exit and OS memory is reclaimed.
 */
export async function unloadAllLocalLlm(options?: {
  excludeAiCore?: boolean;
  excludeSd?: boolean;
}): Promise<void> {
  cancelLocalLlmIdleUnload();
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  lastLoadedSignature = '';
  setActiveLiteRtRuntimeInfo(null);
  setActiveLlamaRuntimeInfo(null);
  if (!options?.excludeAiCore && activeAiCoreRuntimeInfo?.loaded) {
    setActiveAiCoreRuntimeInfo({
      ...activeAiCoreRuntimeInfo,
      loaded: false,
    });
  }
  dispatchEngineMemoryTrim();
  if (!isNativeAndroidApp()) return;
  await withLocalEngineLock(async () => {
    try {
      await KoraOnDevice.unloadAllLocalEngines({
        excludeAiCore: Boolean(options?.excludeAiCore),
        excludeSd: Boolean(options?.excludeSd) || activeImageRequests > 0,
      });
      return;
    } catch {
      // Fallback for older APKs before native reinstall
    }
    try {
      const status = await KoraOnDevice.getEngineStatus({ light: true });
      if (status.llamaRunning) {
        await KoraOnDevice.stopLlamaServer().catch(() => {});
      }
      if (status.liteRtLoaded) {
        await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      }
      if (!options?.excludeAiCore && status.aiCoreLoaded) {
        await KoraOnDevice.unloadAiCoreModel().catch(() => {});
      }
    } catch {
      // Ignore errors when already unloaded
    }
  });
  dispatchEngineMemoryTrim();
}

/**
 * Safely releases resident local LLM RAM when switching from a local runtime to remote API,
 * unless disabled by user preference or a local request is currently active.
 */
export function handleRemoteApiSwitchMemoryCleanup(
  prevRuntime: ActiveLlmRuntime,
  nextRuntime: ActiveLlmRuntime,
  unloadEnabled = true
): void {
  if (
    (prevRuntime === 'llama_native' ||
      prevRuntime === 'litert_native' ||
      prevRuntime === 'aicore') &&
    nextRuntime === 'api' &&
    unloadEnabled !== false &&
    activeLlmRequests === 0 &&
    isNativeAndroidApp()
  ) {
    void unloadAllLocalLlm({ excludeSd: true }).catch(() => undefined);
  }
}

async function readAvailableRamSnapshot(): Promise<{
  freeRamGB: number | null;
  lowMemory: boolean;
}> {
  if (!isNativeAndroidApp()) {
    return { freeRamGB: null, lowMemory: false };
  }
  try {
    const hw = await KoraOnDevice.getHardwareMetrics();
    if (typeof hw?.freeRamGB === 'number' && hw.freeRamGB > 0) {
      return {
        freeRamGB: hw.freeRamGB,
        lowMemory: Boolean(hw.lowMemory),
      };
    }
  } catch {
    // Fallback to light engine status
  }
  try {
    const st = await KoraOnDevice.getEngineStatus({ light: true });
    if (typeof st?.freeRamGB === 'number' && st.freeRamGB > 0) {
      return {
        freeRamGB: st.freeRamGB,
        lowMemory: Boolean(st.lowMemory),
      };
    }
  } catch {
    // Ignore RAM query error
  }
  return { freeRamGB: null, lowMemory: false };
}

function getEffectiveRamGuard(settings: EngineSettings) {
  const routing = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  return {
    autoRamGuard: routing.autoRamGuard !== false,
    ramThresholdGB:
      typeof routing.ramThresholdGB === 'number' && Number.isFinite(routing.ramThresholdGB)
        ? Math.max(1.5, Math.min(8, routing.ramThresholdGB))
        : 3.5,
    auxIdleUnloadSec:
      typeof routing.auxIdleUnloadSec === 'number' && Number.isFinite(routing.auxIdleUnloadSec)
        ? Math.max(0, Math.min(300, Math.round(routing.auxIdleUnloadSec)))
        : 15,
    allowAiCoreCoexistWhenRamHigh: routing.allowAiCoreCoexistWhenRamHigh !== false,
  };
}

/**
 * Ensures the currently selected local LLM (.gguf, .litertlm, or Android AICore) is loaded on demand
 * without requiring the user to ever press a manual "Load" button.
 * Strictly enforces single-engine mutual exclusion: unloads any previous LLM first
 * (with conditional RAM-checked coexistence when calling system AICore).
 */
export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  models: LocalModel[],
  onStatus?: (msg: string) => void,
  options?: {
    requireVision?: boolean;
    explicitMmprojModelId?: string;
    isAuxiliary?: boolean;
  }
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  if (
    settings.activeLlmRuntime !== 'llama_native' &&
    settings.activeLlmRuntime !== 'litert_native' &&
    settings.activeLlmRuntime !== 'aicore'
  ) {
    return;
  }

  cancelLocalLlmIdleUnload();
  ensureVisibilityUnloadHook();

  await withLocalEngineLock(async () => {
    if (activeImageRequests > 0) {
      throw new Error('현재 로컬 이미지 생성(SD)이 진행 중입니다. 이미지 생성이 끝난 뒤 다시 시도해 주세요.');
    }

    if (settings.activeLlmRuntime === 'aicore') {
      const status = await KoraOnDevice.getEngineStatus({ light: true });
      syncActiveAiCoreRuntimeFromStatus(status);
      syncActiveLiteRtRuntimeFromStatus(status);
      syncActiveLlamaRuntimeFromStatus(status);

      const guard = getEffectiveRamGuard(settings);
      const hasCompetingLocal = Boolean(status.llamaRunning || status.liteRtLoaded);
      let shouldUnloadCompeting = false;
      if (hasCompetingLocal) {
        if (!guard.autoRamGuard) {
          shouldUnloadCompeting = !guard.allowAiCoreCoexistWhenRamHigh;
        } else {
          const ram = await readAvailableRamSnapshot();
          const hasHighRam =
            !ram.lowMemory && ram.freeRamGB !== null && ram.freeRamGB >= guard.ramThresholdGB;
          shouldUnloadCompeting = !(guard.allowAiCoreCoexistWhenRamHigh && hasHighRam);
        }
      }

      if (shouldUnloadCompeting) {
        lastLoadedSignature = '';
        setActiveLiteRtRuntimeInfo(null);
        setActiveLlamaRuntimeInfo(null);
        dispatchEngineMemoryTrim();
        onStatus?.(options?.isAuxiliary ? '보조 모델 전환 중…' : '기존 로컬 엔진 메모리 해제 중...');
        try {
          await KoraOnDevice.unloadAllLocalEngines({
            excludeAiCore: true,
          });
        } catch {
          if (status.llamaRunning) await KoraOnDevice.stopLlamaServer().catch(() => {});
          if (status.liteRtLoaded) await KoraOnDevice.unloadLiteRtModel().catch(() => {});
        }
        if (options?.isAuxiliary) {
          mainModelSwappedOutForAux = true;
        }
      }

      const aiStatus = await refreshAiCoreStatus();
      if (!aiStatus) {
        throw Object.assign(new Error('Android AICore 상태를 확인할 수 없습니다.'), {
          code: 'UNAVAILABLE',
        });
      }
      if (aiStatus.status === 'unavailable') {
        throw Object.assign(
          new Error(
            aiStatus.reason || '이 기기에서는 Android AICore (Gemini Nano)를 사용할 수 없습니다.'
          ),
          { code: 'UNAVAILABLE' }
        );
      }
      if (aiStatus.status === 'downloadable' || aiStatus.status === 'downloading') {
        throw Object.assign(
          new Error(
            aiStatus.status === 'downloading'
              ? 'Gemini Nano 모델이 백그라운드에서 다운로드 중입니다. 완료 후 다시 시도해 주세요.'
              : 'Gemini Nano 모델이 아직 다운로드되지 않았습니다. [설정 → 모델 · API] 또는 [로컬 모델]에서 먼저 다운로드해 주세요.'
          ),
          { code: 'UNAVAILABLE' }
        );
      }
      return;
    }

    if (!options?.isAuxiliary && mainModelSwappedOutForAux) {
      onStatus?.('메인 모델 복귀 중…');
      mainModelSwappedOutForAux = false;
    }
    const localLlms = models.filter(
      (m) =>
        m.category === 'llm' &&
        Boolean(m.filePath) &&
        !isExcludedImageModelPath(m.filePath) &&
        !isMmprojModelFile(m.fileName) &&
        ((m.format || '').toUpperCase() === 'GGUF' ||
          (m.format || '').toUpperCase() === 'LITERT' ||
          /\.(gguf|litertlm|task)$/i.test(m.fileName))
    );

    const runtimeIsLiteRt = settings.activeLlmRuntime === 'litert_native';
    const matchesRuntime = (m: LocalModel) => {
      const isL =
        (m.format || '').toUpperCase() === 'LITERT' ||
        /\.(litertlm|task)$/i.test(m.fileName);
      return runtimeIsLiteRt ? isL : !isL;
    };

    const target =
      localLlms.find((m) => m.id === settings.activeLocalModelId) ||
      localLlms.find(matchesRuntime) ||
      localLlms[0];
    if (!target?.filePath) {
      throw new Error(
        '선택된 로컬 LLM 모델 파일이 없습니다. [설정 → 모델 · API]에서 .gguf 또는 .litertlm 모델을 선택해 주세요.'
      );
    }

    const isLiteRt =
      (target.format || '').toUpperCase() === 'LITERT' ||
      /\.(litertlm|task)$/i.test(target.fileName);

    const wantLiteRtVision = isLiteRt && Boolean(options?.requireVision);
    const desiredMmprojPath = isLiteRt
      ? undefined
      : resolveMmprojPathForModel(settings, models, target, options);

    if (options?.requireVision && !isLiteRt && !desiredMmprojPath) {
      throw new Error(
        '비전(이미지) 인식에 필요한 프로젝터(mmproj-*.gguf) 파일이 없습니다. [설정 → 모델 · API]에서 사용 중인 비전 GGUF 모델과 짝이 맞는 mmproj .gguf 파일을 추가하거나 LiteRT-LM / 비전 API를 사용해 주세요.'
      );
    }

    const desiredSignature = buildLocalLlmLoadSignature(
      target.filePath,
      settings,
      isLiteRt
    );

    const status = await KoraOnDevice.getEngineStatus({ light: true });
    setLocalLlmAuthToken(status?.localApiToken, parsePortFromBaseUrl(status?.llamaBaseUrl));
    syncActiveLiteRtRuntimeFromStatus(status);
    syncActiveLlamaRuntimeFromStatus(status);
    if (
      isLiteRt &&
      status.liteRtLoaded &&
      status.liteRtLoadedPath === target.filePath &&
      (!wantLiteRtVision || status.liteRtHasVision) &&
      matchesLoadedLiteRtBackend(status.liteRtBackend || '', settings.liteRtBackend || 'gpu') &&
      Boolean(status.liteRtSpeculative) === Boolean(settings.liteRtSpeculativeDecoding) &&
      (!lastLoadedSignature || lastLoadedSignature === desiredSignature)
    ) {
      lastLoadedSignature = desiredSignature;
      return;
    }
    const rawDraftPath = (settings.llamaDraftModelPath || '').trim();
    const expectedDraftPath =
      rawDraftPath && rawDraftPath.toLowerCase() !== target.filePath.trim().toLowerCase()
        ? rawDraftPath
        : '';
    if (
      !isLiteRt &&
      status.llamaRunning &&
      status.llamaLoadedPath === target.filePath &&
      (status.llamaLoadedDraftPath || '').trim() === expectedDraftPath &&
      (!lastLoadedSignature || lastLoadedSignature === desiredSignature)
    ) {
      const loadedMmproj = status.llamaLoadedMmprojPath || '';
      if (desiredMmprojPath) {
        if (loadedMmproj === desiredMmprojPath && status.llamaHasVision) {
          lastLoadedSignature = desiredSignature;
          return;
        }
      } else if (settings.llamaMmprojModelId !== 'off' || !loadedMmproj) {
        lastLoadedSignature = desiredSignature;
        return;
      }
    }

    // Trim WebView buffers and unload any competing local engine first
    lastLoadedSignature = '';
    setActiveLiteRtRuntimeInfo(null);
    setActiveLlamaRuntimeInfo(null);
    dispatchEngineMemoryTrim();
    onStatus?.('기존 로컬 엔진 메모리 해제 중...');
    try {
      await KoraOnDevice.unloadAllLocalEngines();
    } catch {
      if (status.llamaRunning) await KoraOnDevice.stopLlamaServer().catch(() => {});
      if (status.liteRtLoaded) await KoraOnDevice.unloadLiteRtModel().catch(() => {});
    }

    const mmprojName = desiredMmprojPath
      ? desiredMmprojPath.split('/').pop() || 'mmproj'
      : '';
    onStatus?.(
      options?.isAuxiliary
        ? `보조 모델 전환 중… (${target.fileName})`
        : desiredMmprojPath
          ? `로컬 비전 모델 로드 중: ${target.fileName} + ${mmprojName}`
          : wantLiteRtVision
            ? `로컬 비전(LiteRT-LM) 모델 로드 중: ${target.fileName}`
            : `로컬 모델 자동 로드 중: ${target.fileName}`
    );

    if (isLiteRt) {
      const requestedLiteRtCtx = getRequestedLiteRtContextSize(settings);
      const liteRes = await KoraOnDevice.loadLiteRtModel({
        modelPath: target.filePath,
        backend: settings.liteRtBackend || 'gpu',
        maxTokens: requestedLiteRtCtx,
        threads: settings.nThreads,
        enableVision: wantLiteRtVision,
        enableSpeculative: Boolean(settings.liteRtSpeculativeDecoding),
      });
      setLocalLlmAuthToken(liteRes?.localApiToken, parsePortFromBaseUrl(liteRes?.baseUrl) ?? 8080);
      updateLiteRtRuntimeInfoFromLoadResult(liteRes);
      if (liteRes.contextFallbackApplied && liteRes.contextFallbackReason) {
        onStatus?.(liteRes.contextFallbackReason);
      }
    } else {
      const startRes = await KoraOnDevice.startLlamaServer(
        buildStartLlamaParams(target.filePath, settings, {
          mmprojPath: desiredMmprojPath,
        })
      );
      setLocalLlmAuthToken(startRes?.localApiToken, startRes?.port);
      updateLlamaRuntimeInfoFromStartResult(startRes, settings.contextSize);
      if (startRes.fallbackReason) {
        onStatus?.(
          `${startRes.backend || '로컬 백엔드'} 로드됨 (${startRes.fallbackReason})`
        );
      } else if (startRes.contextSize && startRes.contextSize < settings.contextSize) {
        onStatus?.(
          `메모리 보호를 위해 GGUF 컨텍스트가 ${settings.contextSize} → ${startRes.contextSize}으로 자동 조정되었습니다.`
        );
      } else if (startRes.memoryRescueMode) {
        onStatus?.('대용량 모델 RAM 최적화(CPU mmap) 모드로 로드되었습니다.');
      }
    }
    lastLoadedSignature = desiredSignature;
  });
}

/**
 * Reference-counted on-device LLM lifecycle wrapper:
 * - Loads the local LLM on demand right before inference (and attaches mmproj if vision is required)
 * - Cancels any pending idle unload while a request is in flight
 * - Automatically schedules idle unload (`settings.llmIdleUnloadSec`) once all requests complete
 * - Transparently reloads again on the next user input
 */
export async function preemptAuxiliaryTasksForMainChat(): Promise<void> {
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  const hasRunningAux = activeAuxRequests > 0 || backgroundAuxControllers.size > 0;
  if (hasRunningAux) {
    for (const ctrl of Array.from(backgroundAuxControllers)) {
      if (!ctrl.signal.aborted) {
        ctrl.abort();
      }
      backgroundAuxControllers.delete(ctrl);
    }
    if (isNativeAndroidApp()) {
      await KoraOnDevice.cancelAiCoreGeneration().catch(() => {});
      if (activeAuxRuntimeKind === 'litert') {
        await KoraOnDevice.cancelLiteRtChat().catch(() => {});
      }
    }
    emitLocalEngineActivity();
  }
  if (isNativeAndroidApp() && activeAuxRuntimeKind && activeAuxRuntimeKind !== 'api') {
    const auxKind = activeAuxRuntimeKind;
    activeAuxRuntimeKind = null;
    if (auxKind === 'aicore') {
      await withLocalEngineLock(async () => {
        await KoraOnDevice.unloadAiCoreModel().catch(() => {});
        if (activeAiCoreRuntimeInfo?.loaded) {
          setActiveAiCoreRuntimeInfo({ ...activeAiCoreRuntimeInfo, loaded: false });
        }
      });
    } else if (mainModelSwappedOutForAux) {
      await unloadAllLocalLlm();
    }
  }
}

export async function runWithLocalLlmLifecycle<T>(
  settings: EngineSettings,
  models: LocalModel[],
  task: () => Promise<T>,
  options?: {
    onStatus?: (msg: string) => void;
    requireVision?: boolean;
    explicitMmprojModelId?: string;
    activityKind?: 'llm' | 'ltm';
    activityLabel?: string;
  }
): Promise<T> {
  const isLocal =
    isNativeAndroidApp() &&
    (settings.activeLlmRuntime === 'llama_native' ||
      settings.activeLlmRuntime === 'litert_native' ||
      settings.activeLlmRuntime === 'aicore');

  // Preempt active background/auxiliary tasks on explicit user chat/generation turn
  if (options?.activityKind !== 'ltm' && (activeAuxRequests > 0 || activeAuxRuntimeKind !== null)) {
    if (mainModelSwappedOutForAux) {
      options?.onStatus?.('메인 모델 복귀 중…');
    }
    await preemptAuxiliaryTasksForMainChat().catch(() => undefined);
  }

  if (!isLocal) {
    return await task();
  }

  ensureVisibilityUnloadHook();
  cancelLocalLlmIdleUnload();
  activeLlmRequests += 1;
  const kind = options?.activityKind || 'llm';
  const label =
    options?.activityLabel ||
    (kind === 'ltm' ? 'LTM 요약 중…' : mainModelSwappedOutForAux ? '메인 모델 복귀 중…' : '로컬 LLM 실행 중…');
  const activityId = pushLocalActivity(kind, label);

  try {
    await ensureLocalLlmLoaded(settings, models, options?.onStatus, {
      requireVision: options?.requireVision,
      explicitMmprojModelId: options?.explicitMmprojModelId,
    });
    return await task();
  } finally {
    activeLlmRequests = Math.max(0, activeLlmRequests - 1);
    popLocalActivity(activityId);
    if (activeLlmRequests === 0) {
      const idleSec =
        typeof settings.llmIdleUnloadSec === 'number'
          ? settings.llmIdleUnloadSec
          : 60;
      scheduleLocalLlmIdleUnload(idleSec);
    }
  }
}

export interface ResolvedAuxiliaryRoute {
  routeKind: 'main' | 'aicore' | 'local_model' | 'api';
  effectiveSettings: EngineSettings;
  usedAuxModel: boolean;
  executionLabel: string;
  targetModel?: LocalModel;
}

function getMainModelExecutionLabel(
  baseSettings: EngineSettings,
  models: LocalModel[]
): string {
  return baseSettings.activeLlmRuntime === 'aicore'
    ? activeAiCoreRuntimeInfo?.modelName || 'Gemini Nano (AICore)'
    : baseSettings.activeLlmRuntime === 'api'
      ? baseSettings.llmModelName.trim() || '원격 API'
      : models.find((m) => m.id === baseSettings.activeLocalModelId)?.fileName || '로컬 모델';
}

export function resolveAuxiliaryRouteSettings(
  baseSettings: EngineSettings,
  models: LocalModel[],
  taskKind: AuxiliaryTaskKind
): ResolvedAuxiliaryRoute {
  const routing = baseSettings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const slot =
    taskKind === 'ltm'
      ? routing.ltm
      : taskKind === 'scene_prompt'
        ? routing.scenePrompt
        : routing.utility;

  const mainLabel = getMainModelExecutionLabel(baseSettings, models);

  if (!slot || slot.engine === 'main') {
    return {
      routeKind: 'main',
      effectiveSettings: baseSettings,
      usedAuxModel: false,
      executionLabel: mainLabel,
    };
  }

  if (slot.engine === 'aicore') {
    if (!isNativeAndroidApp()) {
      return {
        routeKind: 'main',
        effectiveSettings: baseSettings,
        usedAuxModel: false,
        executionLabel: mainLabel,
      };
    }
    return {
      routeKind: 'aicore',
      effectiveSettings: {
        ...baseSettings,
        activeLlmRuntime: 'aicore',
      },
      usedAuxModel: baseSettings.activeLlmRuntime !== 'aicore',
      executionLabel: activeAiCoreRuntimeInfo?.modelName || 'Gemini Nano (AICore)',
    };
  }

  if (slot.engine === 'api') {
    if (!baseSettings.llmBaseUrl?.trim()) {
      return {
        routeKind: 'main',
        effectiveSettings: baseSettings,
        usedAuxModel: false,
        executionLabel: mainLabel,
      };
    }
    return {
      routeKind: 'api',
      effectiveSettings: {
        ...baseSettings,
        activeLlmRuntime: 'api',
      },
      usedAuxModel: baseSettings.activeLlmRuntime !== 'api',
      executionLabel: baseSettings.llmModelName.trim() || '원격 API',
    };
  }

  if (slot.engine === 'local_model') {
    const localLlms = models.filter(
      (m) =>
        m.category === 'llm' &&
        Boolean(m.filePath) &&
        !isExcludedImageModelPath(m.filePath) &&
        !isMmprojModelFile(m.fileName)
    );
    const target = localLlms.find((m) => m.id === slot.localModelId);
    if (!target || !isNativeAndroidApp()) {
      return {
        routeKind: 'main',
        effectiveSettings: baseSettings,
        usedAuxModel: false,
        executionLabel: mainLabel,
      };
    }
    const isLiteRt =
      (target.format || '').toUpperCase() === 'LITERT' ||
      /\.(litertlm|task)$/i.test(target.fileName);
    const runtime: ActiveLlmRuntime = isLiteRt ? 'litert_native' : 'llama_native';
    const sameAsMain =
      baseSettings.activeLlmRuntime === runtime && baseSettings.activeLocalModelId === target.id;
    return {
      routeKind: sameAsMain ? 'main' : 'local_model',
      effectiveSettings: sameAsMain
        ? baseSettings
        : {
            ...baseSettings,
            activeLlmRuntime: runtime,
            activeLocalModelId: target.id,
          },
      usedAuxModel: !sameAsMain,
      executionLabel: target.fileName,
      targetModel: target,
    };
  }

  return {
    routeKind: 'main',
    effectiveSettings: baseSettings,
    usedAuxModel: false,
    executionLabel: mainLabel,
  };
}

function isRecoverableAuxiliaryError(err: unknown): boolean {
  if (!err) return true;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toUpperCase()
      : '';
  if (code === 'CANCELLED') return false;
  if (
    code === 'SAFETY' ||
    code === 'BACKGROUND_USE_BLOCKED' ||
    code === 'BUSY' ||
    code === 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED' ||
    code === 'UNAVAILABLE' ||
    code === 'REQUEST_TOO_LARGE' ||
    code === 'RESPONSE_ERROR' ||
    code === 'NOT_ENOUGH_DISK_SPACE'
  ) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('aicore') ||
    msg.includes('gemini nano') ||
    msg.includes('안전 필터') ||
    msg.includes('포그라운드') ||
    msg.includes('배터리') ||
    msg.includes('다른 요청') ||
    msg.includes('사용할 수 없습니다') ||
    msg.includes('모델 파일이 없습니다') ||
    msg.includes('로드')
  );
}

async function unloadAuxEngineNow(
  auxKind: 'aicore' | 'llama' | 'litert' | 'api' | null,
  mainWasLocalAndIntact: boolean
): Promise<void> {
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  if (!isNativeAndroidApp() || !auxKind || auxKind === 'api') {
    activeAuxRuntimeKind = null;
    activeAuxMainRuntimeKind = null;
    return;
  }
  activeAuxRuntimeKind = null;
  activeAuxMainRuntimeKind = null;
  if (auxKind === 'aicore' && mainWasLocalAndIntact) {
    await withLocalEngineLock(async () => {
      await KoraOnDevice.unloadAiCoreModel().catch(() => {});
      if (activeAiCoreRuntimeInfo?.loaded) {
        setActiveAiCoreRuntimeInfo({ ...activeAiCoreRuntimeInfo, loaded: false });
      }
    });
    return;
  }
  await unloadAllLocalLlm().catch(() => undefined);
}

function scheduleAuxIdleUnload(
  auxKind: 'aicore' | 'llama' | 'litert',
  mainWasLocalAndIntact: boolean,
  delaySec: number,
  ramThresholdGB: number
): void {
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  if (!isNativeAndroidApp()) return;
  const runUnload = async () => {
    if (activeAuxRequests > 0) return;
    await unloadAuxEngineNow(auxKind, mainWasLocalAndIntact);
  };
  if (delaySec <= 0) {
    void runUnload();
    return;
  }
  void readAvailableRamSnapshot().then((ram) => {
    if (activeAuxRequests > 0) return;
    if (ram.lowMemory || (ram.freeRamGB !== null && ram.freeRamGB < ramThresholdGB)) {
      void runUnload();
      return;
    }
    auxIdleUnloadTimer = window.setTimeout(() => {
      auxIdleUnloadTimer = null;
      void runUnload();
    }, delaySec * 1000);
  });
}

export interface AuxiliaryRoutingTaskMeta {
  usedAuxModel: boolean;
  fallbackUsed: boolean;
  executionLabel: string;
}

/**
 * Coordinates task-specific auxiliary model execution (LTM, scene prompts, utility):
 * - Checks live available RAM before swapping and enforces exclusive single-slot swap on tight RAM
 * - Optionally keeps resident main local LLM alive when calling system AICore if RAM >= threshold
 * - Supports user-input preemption (aborts aux work + cancels native stream immediately)
 * - Auto-unloads aux weights immediately on tight RAM or after short idle delay (`auxIdleUnloadSec`)
 * - Falls back cleanly to the main engine on recoverable AICore/aux errors (SAFETY, BUSY, quota, etc.)
 */
export async function runWithAuxiliaryRouting<T>(options: {
  baseSettings: EngineSettings;
  models: LocalModel[];
  taskKind: AuxiliaryTaskKind;
  task: (
    effectiveSettings: EngineSettings,
    signal: AbortSignal,
    meta: AuxiliaryRoutingTaskMeta
  ) => Promise<T>;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  activityLabel?: string;
  requireVision?: boolean;
  allowFallbackToMain?: boolean;
}): Promise<T> {
  const resolved = resolveAuxiliaryRouteSettings(
    options.baseSettings,
    options.models,
    options.taskKind
  );
  const auxCtrl = new AbortController();
  const onParentAbort = () => {
    if (!auxCtrl.signal.aborted) auxCtrl.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      auxCtrl.abort();
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const cleanupSignalLink = () => {
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  };

  if (!resolved.usedAuxModel) {
    try {
      return await runWithLocalLlmLifecycle(
        options.baseSettings,
        options.models,
        () =>
          options.task(options.baseSettings, auxCtrl.signal, {
            usedAuxModel: false,
            fallbackUsed: false,
            executionLabel: resolved.executionLabel,
          }),
        {
          onStatus: options.onStatus,
          requireVision: options.requireVision,
          activityKind: options.taskKind === 'ltm' ? 'ltm' : 'llm',
          activityLabel: options.activityLabel,
        }
      );
    } finally {
      cleanupSignalLink();
    }
  }

  const guard = getEffectiveRamGuard(options.baseSettings);
  const auxRuntime = resolved.effectiveSettings.activeLlmRuntime;
  const auxKind: 'aicore' | 'llama' | 'litert' | 'api' =
    auxRuntime === 'aicore'
      ? 'aicore'
      : auxRuntime === 'litert_native'
        ? 'litert'
        : auxRuntime === 'llama_native'
          ? 'llama'
          : 'api';

  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }

  activeAuxRequests += 1;
  backgroundAuxControllers.add(auxCtrl);
  const activityId = pushLocalActivity(
    options.taskKind === 'ltm' ? 'ltm' : 'llm',
    options.activityLabel || '보조 모델 전환 중…'
  );

  let usedFallback = false;
  try {
    if (auxCtrl.signal.aborted) {
      const abortErr = new Error('보조 작업이 취소되었습니다.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (auxKind !== 'api' && isNativeAndroidApp()) {
      const mainWasLocal =
        options.baseSettings.activeLlmRuntime === 'llama_native' ||
        options.baseSettings.activeLlmRuntime === 'litert_native';
      if (auxKind !== 'aicore' && mainWasLocal) {
        mainModelSwappedOutForAux = true;
      }
      activeAuxRuntimeKind = auxKind;
      activeAuxMainRuntimeKind = options.baseSettings.activeLlmRuntime;
      if (auxKind !== 'aicore' || guard.autoRamGuard || !guard.allowAiCoreCoexistWhenRamHigh) {
        options.onStatus?.('보조 모델 전환 중…');
      }
      await ensureLocalLlmLoaded(
        resolved.effectiveSettings,
        options.models,
        options.onStatus,
        {
          requireVision: options.requireVision,
          isAuxiliary: true,
        }
      );
    }

    return await options.task(resolved.effectiveSettings, auxCtrl.signal, {
      usedAuxModel: true,
      fallbackUsed: false,
      executionLabel: resolved.executionLabel,
    });
  } catch (err) {
    const canFallback =
      options.allowFallbackToMain !== false &&
      !auxCtrl.signal.aborted &&
      !options.signal?.aborted &&
      isRecoverableAuxiliaryError(err);

    if (canFallback) {
      usedFallback = true;
      await unloadAuxEngineNow(
        activeAuxRuntimeKind,
        !mainModelSwappedOutForAux &&
          (activeAuxMainRuntimeKind === 'llama_native' ||
            activeAuxMainRuntimeKind === 'litert_native')
      );
      options.onStatus?.('보조 모델 사용 불가 — 메인 모델로 전환 중…');
      return await runWithLocalLlmLifecycle(
        options.baseSettings,
        options.models,
        () =>
          options.task(options.baseSettings, auxCtrl.signal, {
            usedAuxModel: false,
            fallbackUsed: true,
            executionLabel: getMainModelExecutionLabel(
              options.baseSettings,
              options.models
            ),
          }),
        {
          onStatus: options.onStatus,
          requireVision: options.requireVision,
          activityKind: options.taskKind === 'ltm' ? 'ltm' : 'llm',
          activityLabel: mainModelSwappedOutForAux ? '메인 모델 복귀 중…' : options.activityLabel,
        }
      );
    }
    throw err;
  } finally {
    backgroundAuxControllers.delete(auxCtrl);
    cleanupSignalLink();
    activeAuxRequests = Math.max(0, activeAuxRequests - 1);
    popLocalActivity(activityId);

    if (!usedFallback && activeAuxRequests === 0 && auxKind !== 'api' && isNativeAndroidApp()) {
      const mainStillIntact =
        !mainModelSwappedOutForAux &&
        (options.baseSettings.activeLlmRuntime === 'llama_native' ||
          options.baseSettings.activeLlmRuntime === 'litert_native');
      scheduleAuxIdleUnload(auxKind, mainStillIntact, guard.auxIdleUnloadSec, guard.ramThresholdGB);
    }
  }
}

const mlKitReleaseTimers = new Map<string, number>();
let activeMlKitRequests = 0;

function cancelMlKitFeatureReleaseTimer(feature: MlKitGenAiFeatureId): void {
  const existing = mlKitReleaseTimers.get(feature);
  if (existing !== undefined) {
    window.clearTimeout(existing);
    mlKitReleaseTimers.delete(feature);
  }
}

function scheduleMlKitFeatureRelease(
  feature: MlKitGenAiFeatureId,
  delaySec: number,
  ramThresholdGB: number,
  keepResident?: boolean
): void {
  if (!isNativeAndroidApp() || keepResident) return;
  cancelMlKitFeatureReleaseTimer(feature);
  const runRelease = () => {
    mlKitReleaseTimers.delete(feature);
    if (activeMlKitRequests > 0) return;
    void KoraOnDevice.releaseMlKitGenAiFeature({ feature }).catch(() => {});
  };
  if (delaySec <= 0) {
    runRelease();
    return;
  }
  void readAvailableRamSnapshot().then((ram) => {
    if (activeMlKitRequests > 0) return;
    if (ram.lowMemory || (ram.freeRamGB !== null && ram.freeRamGB < ramThresholdGB)) {
      runRelease();
      return;
    }
    const tid = window.setTimeout(runRelease, delaySec * 1000);
    mlKitReleaseTimers.set(feature, tid);
  });
}

/**
 * Single RAM-guarded coordinator for ALL ML Kit GenAI feature invocations across KORA.
 * - Checks live available RAM against `ramThresholdGB` and unloads competing local GGUF/LiteRT weights when tight.
 * - Registers background tasks so user chat input (`abortBackgroundLlm` / `preemptAuxiliaryTasksForMainChat`) preempts them.
 * - Releases unused ML Kit feature clients via `close()` automatically on idle or low RAM.
 */
export async function runWithMlKitCoordinator<T>(options: {
  feature: MlKitGenAiFeatureId;
  settings: EngineSettings;
  models?: LocalModel[];
  task: (signal: AbortSignal) => Promise<T>;
  signal?: AbortSignal;
  isBackground?: boolean;
  keepResident?: boolean;
  activityLabel?: string;
  onStatus?: (msg: string) => void;
}): Promise<T> {
  if (!isNativeAndroidApp()) {
    const err = new Error('Android ML Kit GenAI 기능은 Android APK 환경에서만 실행됩니다.');
    Object.assign(err, { code: 'UNAVAILABLE' });
    throw err;
  }

  if (activeImageRequests > 0) {
    if (options.isBackground) {
      const abortErr = new Error('로컬 이미지 생성 중 백그라운드 ML Kit 작업이 보류되었습니다.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw new Error('현재 로컬 이미지 생성(SD)이 진행 중입니다. 완료 후 다시 시도해 주세요.');
  }

  const ctrl = new AbortController();
  const onParentAbort = () => {
    if (!ctrl.signal.aborted) ctrl.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      ctrl.abort();
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const cleanupSignal = () => {
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  };

  activeMlKitControllers.add(ctrl);
  if (options.isBackground) {
    backgroundAuxControllers.add(ctrl);
  } else if (activeAuxRequests > 0 || backgroundAuxControllers.size > 0) {
    await preemptAuxiliaryTasksForMainChat().catch(() => undefined);
  }

  cancelMlKitFeatureReleaseTimer(options.feature);
  activeMlKitRequests += 1;
  const activityId = pushLocalActivity(
    options.feature === 'summarization' ? 'ltm' : 'llm',
    options.activityLabel || 'ML Kit GenAI 실행 중…'
  );

  const guard = getEffectiveRamGuard(options.settings);
  try {
    if (ctrl.signal.aborted || activeImageRequests > 0) {
      const abortErr = new Error('ML Kit 작업이 취소되었습니다.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
    const hasCompetingLocal = Boolean(status?.llamaRunning || status?.liteRtLoaded);
    if (hasCompetingLocal) {
      let shouldUnload = false;
      if (!guard.autoRamGuard) {
        shouldUnload = !guard.allowAiCoreCoexistWhenRamHigh;
      } else {
        const ram = await readAvailableRamSnapshot();
        const highRam =
          !ram.lowMemory && ram.freeRamGB !== null && ram.freeRamGB >= guard.ramThresholdGB;
        shouldUnload = !(guard.allowAiCoreCoexistWhenRamHigh && highRam);
      }
      if (shouldUnload) {
        options.onStatus?.('여유 RAM 확보를 위해 기존 로컬 엔진을 안전 해제 중…');
        await unloadAllLocalLlm({ excludeAiCore: true }).catch(() => {});
      }
    }

    return await options.task(ctrl.signal);
  } finally {
    activeMlKitControllers.delete(ctrl);
    if (options.isBackground) {
      backgroundAuxControllers.delete(ctrl);
    }
    cleanupSignal();
    activeMlKitRequests = Math.max(0, activeMlKitRequests - 1);
    popLocalActivity(activityId);
    if (activeMlKitRequests === 0) {
      scheduleMlKitFeatureRelease(
        options.feature,
        guard.auxIdleUnloadSec,
        guard.ramThresholdGB,
        options.keepResident
      );
    }
  }
}

/**
 * Returns true ONLY when the selected image backend runs locally on the phone's RAM
 * (local loopback SD engine at localhost/127.0.0.1).
 * External server backends (ComfyUI, Forge Neo, OpenRouter, NovelAI, Custom API, remote SD API)
 * return false so active local LLMs are NEVER unnecessarily unloaded!
 */
export function isOnDeviceLocalImageBackend(settings: EngineSettings): boolean {
  if (!isNativeAndroidApp()) {
    return false;
  }
  if (settings.imageBackend === 'sd') {
    const selectedModel = getSelectedSdModelConfig(settings);
    if (selectedModel?.kind === 'api' && selectedModel.apiEndpoint?.trim()) {
      const apiUrl = selectedModel.apiEndpoint.trim().toLowerCase();
      return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(apiUrl);
    }
    const rawUrl = (settings.sdBaseUrl || 'http://127.0.0.1:8081').trim().toLowerCase();
    return !rawUrl || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(rawUrl);
  }
  return false;
}

export type ReloadLocalLlmResult =
  | { engine: 'litert'; res: LoadLiteRtResult }
  | { engine: 'llama'; res: StartLlamaResult };

/**
 * Forces a clean reload of an active local LLM inside the global engine lock,
 * cancelling any pending idle unload and re-scheduling it cleanly afterwards.
 */
export async function reloadLocalLlmWithLifecycle(
  settings: EngineSettings,
  models: LocalModel[],
  targetModel: LocalModel
): Promise<ReloadLocalLlmResult> {
  if (!isNativeAndroidApp() || !targetModel.filePath) {
    throw new Error('로컬 모델 재시작은 Android APK에서 유효한 모델 파일이 있을 때만 가능합니다.');
  }

  ensureVisibilityUnloadHook();
  cancelLocalLlmIdleUnload();
  activeLlmRequests += 1;
  const activityId = pushLocalActivity('llm', '로컬 LLM 재로드 중…');

  try {
    return await withLocalEngineLock(async () => {
      if (activeImageRequests > 0) {
        throw new Error('현재 로컬 이미지 생성(SD)이 진행 중입니다. 이미지 생성이 끝난 뒤 다시 시도해 주세요.');
      }
      lastLoadedSignature = '';
      setActiveLiteRtRuntimeInfo(null);
      setActiveLlamaRuntimeInfo(null);
      dispatchEngineMemoryTrim();
      try {
        await KoraOnDevice.unloadAllLocalEngines();
      } catch {
        await KoraOnDevice.stopLlamaServer().catch(() => {});
        await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      }

      const isLiteRt =
        targetModel.format === 'LITERT' ||
        /\.(litertlm|task)$/i.test(targetModel.fileName);

      if (isLiteRt) {
        const res = await KoraOnDevice.loadLiteRtModel({
          modelPath: targetModel.filePath!,
          backend: settings.liteRtBackend || 'gpu',
          maxTokens: getRequestedLiteRtContextSize(settings),
          threads: settings.nThreads,
          enableSpeculative: Boolean(settings.liteRtSpeculativeDecoding),
        });
        setLocalLlmAuthToken(res?.localApiToken, parsePortFromBaseUrl(res?.baseUrl) ?? 8080);
        updateLiteRtRuntimeInfoFromLoadResult(res);
        lastLoadedSignature = buildLocalLlmLoadSignature(
          targetModel.filePath!,
          settings,
          true
        );
        return { engine: 'litert' as const, res };
      }

      const resolvedMmproj = resolveMmprojPathForModel(settings, models, targetModel, {
        requireVision: false,
      });
      const res = await KoraOnDevice.startLlamaServer(
        buildStartLlamaParams(targetModel.filePath!, settings, {
          mmprojPath: resolvedMmproj,
        })
      );
      setLocalLlmAuthToken(res?.localApiToken, res?.port);
      updateLlamaRuntimeInfoFromStartResult(res, settings.contextSize);
      lastLoadedSignature = buildLocalLlmLoadSignature(
        targetModel.filePath!,
        settings,
        false
      );
      return { engine: 'llama' as const, res };
    });
  } finally {
    activeLlmRequests = Math.max(0, activeLlmRequests - 1);
    popLocalActivity(activityId);
    if (activeLlmRequests === 0) {
      const idleSec =
        typeof settings.llmIdleUnloadSec === 'number' ? settings.llmIdleUnloadSec : 60;
      scheduleLocalLlmIdleUnload(idleSec);
    }
  }
}

/**
 * Coordinates local loopback endpoints for external/iframe clients such as the embedded RisuAI mini-app.
 * Local LLM port 8080 is intentionally disconnected from RisuAI so RisuAI operates purely with APIs/SD.
 */
export async function prepareLocalEndpointForExternalClient(
  _rawUrl: string,
  _settings?: EngineSettings,
  _models?: LocalModel[]
): Promise<() => void> {
  return () => {};
}

/**
 * Full Resource Dedicate hook before local on-device SD (`127.0.0.1:8081`) image generation:
 * 1) Aborts all background LTM/embedding/aux tasks, active LLM streams, and TTS/STT/ML Kit sessions.
 * 2) Unloads resident GGUF (`llama.cpp`) & LiteRT-LM (`cancelProcess()` pre-flight) sessions.
 * 3) Closes Android AICore (`GenerativeModel`) & all ML Kit GenAI feature clients (`releaseFeature("all")`).
 * 4) Verifies native memory release completion before SD `/sdapi/v1/txt2img` runs.
 * Subsequent chat turns transparently re-load the main LLM via `ensureLocalLlmLoaded`.
 */
export async function dedicateResourcesForLocalImageGeneration(options?: {
  onStatus?: (msg: string) => void;
  signal?: AbortSignal;
}): Promise<void> {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kora:engine-memory-trim'));
    }
  } catch {
    // Ignore event dispatch failure
  }
  if (!isNativeAndroidApp()) return;

  // Fast-path: when sd-server is already alive and no local LLM/LiteRT/AICore/MLKit is active,
  // avoid 5 ML Kit cancel RPCs, WebView cache clears, GC, and sleep delays between consecutive images.
  if (activeLlmRequests === 0 && activeAuxRequests === 0 && activeMlKitRequests === 0) {
    const fastStatus = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
    if (
      fastStatus &&
      fastStatus.sdRunning &&
      !fastStatus.llamaRunning &&
      !fastStatus.liteRtLoaded &&
      !fastStatus.aiCoreLoaded
    ) {
      return;
    }
  }

  // Stage 1: Abort background tasks, active local LLM/ML Kit work, and pending idle timers
  options?.onStatus?.('백그라운드 작업 및 로컬 추론 중단 중...');
  abortBackgroundLlm();
  for (const ctrl of Array.from(activeLocalLlmControllers)) {
    if (!ctrl.signal.aborted) ctrl.abort();
    activeLocalLlmControllers.delete(ctrl);
  }
  for (const ctrl of Array.from(activeMlKitControllers)) {
    if (!ctrl.signal.aborted) ctrl.abort();
    activeMlKitControllers.delete(ctrl);
  }
  cancelLocalLlmIdleUnload();
  if (auxIdleUnloadTimer !== null) {
    window.clearTimeout(auxIdleUnloadTimer);
    auxIdleUnloadTimer = null;
  }
  for (const tid of Array.from(mlKitReleaseTimers.values())) {
    window.clearTimeout(tid);
  }
  mlKitReleaseTimers.clear();

  await Promise.allSettled([
    KoraOnDevice.cancelLiteRtChat().catch(() => {}),
    KoraOnDevice.cancelAiCoreGeneration().catch(() => {}),
    KoraOnDevice.stopMlKitTts().catch(() => {}),
    KoraOnDevice.stopMlKitSpeechRecognition().catch(() => {}),
    KoraOnDevice.stopMlKitSpeechTranslation().catch(() => {}),
  ]);

  const settleDeadline = Date.now() + 800;
  while (
    (activeLlmRequests > 0 || activeAuxRequests > 0 || activeMlKitRequests > 0) &&
    Date.now() < settleDeadline &&
    !options?.signal?.aborted
  ) {
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }

  if (options?.signal?.aborted) {
    const err = new Error('이미지 생성이 취소되었습니다.');
    err.name = 'AbortError';
    throw err;
  }

  // Stage 2 & 3: Unload GGUF, LiteRT-LM, AICore & ML Kit GenAI inside global engine lock
  await withLocalEngineLock(async () => {
    lastLoadedSignature = '';
    mainModelSwappedOutForAux = false;
    activeAuxRuntimeKind = null;
    activeAuxMainRuntimeKind = null;
    setActiveLiteRtRuntimeInfo(null);
    setActiveLlamaRuntimeInfo(null);
    if (activeAiCoreRuntimeInfo?.loaded) {
      setActiveAiCoreRuntimeInfo({ ...activeAiCoreRuntimeInfo, loaded: false });
    }
    dispatchEngineMemoryTrim();
    options?.onStatus?.('GGUF · LiteRT-LM · AICore/ML Kit 전체 메모리 해제 중...');

    try {
      await KoraOnDevice.unloadAllLocalEngines({
        excludeAiCore: false,
        excludeSd: true,
        forceMemoryReclaim: true,
      });
    } catch {
      await KoraOnDevice.stopLlamaServer().catch(() => {});
      await KoraOnDevice.cancelLiteRtChat().catch(() => {});
      await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      await KoraOnDevice.unloadAiCoreModel().catch(() => {});
      await KoraOnDevice.releaseMlKitGenAiFeature({ feature: 'all' }).catch(() => {});
    }

    // Stage 4: Verify memory release completion before returning to SD txt2img
    for (let attempt = 0; attempt < 3; attempt++) {
      const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
      if (!status) break;
      const stillLoaded =
        Boolean(status.llamaRunning) ||
        Boolean(status.liteRtLoaded) ||
        Boolean(status.aiCoreLoaded);
      if (!stillLoaded) {
        syncActiveLiteRtRuntimeFromStatus(status);
        syncActiveLlamaRuntimeFromStatus(status);
        syncActiveAiCoreRuntimeFromStatus(status);
        break;
      }
      if (status.llamaRunning) {
        await KoraOnDevice.stopLlamaServer().catch(() => {});
      }
      if (status.liteRtLoaded) {
        await KoraOnDevice.cancelLiteRtChat().catch(() => {});
        await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      }
      if (status.aiCoreLoaded) {
        await KoraOnDevice.unloadAiCoreModel().catch(() => {});
        await KoraOnDevice.releaseMlKitGenAiFeature({ feature: 'all' }).catch(() => {});
      }
      if (attempt < 2) {
        await new Promise((resolve) => window.setTimeout(resolve, 120));
      }
    }
    dispatchEngineMemoryTrim();
  });
}

/**
 * Coordinates on-device RAM before running an image generation backend:
 * - Local loopback SD engine: dedicates 100% of device RAM/GPU/NPU by cancelling active/background
 *   work and unloading GGUF, LiteRT-LM, AICore, and ML Kit GenAI sessions before SD runs.
 * - External servers (ComfyUI / Forge Neo / cloud APIs / remote SD API): does NOT consume phone RAM, so
 *   keeps any active local LLM resident untouched!
 */
export async function runWithImageBackendLifecycle<T>(
  settings: EngineSettings,
  task: () => Promise<T>,
  options?: {
    onStatus?: (msg: string) => void;
    signal?: AbortSignal;
    activityLabel?: string;
  }
): Promise<T> {
  const localImage = isOnDeviceLocalImageBackend(settings);
  let acquiredImageSlot = false;
  let activityId = -1;
  try {
    if (localImage) {
      activeImageRequests += 1;
      acquiredImageSlot = true;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.sdGenerating = 'true';
      }
      activityId = pushLocalActivity('image', options?.activityLabel || '로컬 이미지 (SD) 생성 중…');
      await dedicateResourcesForLocalImageGeneration({
        onStatus: options?.onStatus,
        signal: options?.signal,
      });
      if (options?.signal?.aborted) {
        const err = new Error('이미지 생성이 취소되었습니다.');
        err.name = 'AbortError';
        throw err;
      }
    }
    return await task();
  } finally {
    if (acquiredImageSlot) {
      activeImageRequests = Math.max(0, activeImageRequests - 1);
      if (activeImageRequests === 0 && typeof document !== 'undefined') {
        delete document.documentElement.dataset.sdGenerating;
      }
    }
    if (activityId !== -1) {
      popLocalActivity(activityId);
    }
  }
}
