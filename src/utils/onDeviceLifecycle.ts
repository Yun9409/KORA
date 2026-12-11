import type { ActiveLlmRuntime, EngineSettings, LocalModel } from '../types/studio';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
  type LoadLiteRtResult,
  type OnDeviceEngineStatus,
  type StartLlamaResult,
} from './nativeBridge';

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
let activeImageRequests = 0;
let idleUnloadTimer: number | null = null;
let lastIdleUnloadSec = 60;
let lastLoadedSignature = '';
let visibilityHookInstalled = false;
let nextActivityId = 1;
const activeActivityEntries: LocalActivityEntry[] = [];
const activityListeners = new Set<(snap: LocalEngineActivitySnapshot) => void>();
const backgroundLlmControllers = new Set<AbortController>();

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
    prev?.memoryRescueMode === next?.memoryRescueMode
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

export function getEffectiveContextSizeForRuntime(
  settings: Pick<EngineSettings, 'activeLlmRuntime' | 'contextSize' | 'liteRtContextSize'>
): number {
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
        ? 'Nightmare 생성 중…'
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

export function abortBackgroundLlm(): number {
  let aborted = 0;
  for (const ctrl of Array.from(backgroundLlmControllers)) {
    if (!ctrl.signal.aborted) {
      ctrl.abort();
      aborted += 1;
    }
    backgroundLlmControllers.delete(ctrl);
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

export function getInstalledMmprojModels(models: LocalModel[]): LocalModel[] {
  return models.filter(
    (m) =>
      Boolean(m.filePath) &&
      (m.category === 'encoder' || (m.category !== 'llm' && isMmprojModelFile(m.fileName)))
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
    if (found?.filePath) return found.filePath;
  }

  const globalId = (settings.llamaMmprojModelId || '').trim();
  if (globalId === 'off') {
    return undefined;
  }
  if (globalId) {
    const found = mmprojList.find((m) => m.id === globalId);
    if (found?.filePath) return found.filePath;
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
      void unloadAllLocalLlm();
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
      window.dispatchEvent(new CustomEvent('kora:engine-unloaded'));
    }
  } catch {
    // Ignore event dispatch failure
  }
}

/**
 * Unloads all on-device LLM runtimes (llama.cpp & LiteRT-LM) — and optionally embedded Nightmare —
 * waiting until native processes/contexts exit and OS memory is reclaimed.
 */
export async function unloadAllLocalLlm(options?: {
  includeNightmare?: boolean;
}): Promise<void> {
  cancelLocalLlmIdleUnload();
  lastLoadedSignature = '';
  setActiveLiteRtRuntimeInfo(null);
  setActiveLlamaRuntimeInfo(null);
  dispatchEngineMemoryTrim();
  if (!isNativeAndroidApp()) return;
  await withLocalEngineLock(async () => {
    try {
      await KoraOnDevice.unloadAllLocalEngines({
        excludeNightmare: !options?.includeNightmare,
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
      if (options?.includeNightmare) {
        await KoraOnDevice.unloadNightmareEngine().catch(() => {});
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
    (prevRuntime === 'llama_native' || prevRuntime === 'litert_native') &&
    nextRuntime === 'api' &&
    unloadEnabled !== false &&
    activeLlmRequests === 0 &&
    isNativeAndroidApp()
  ) {
    void unloadAllLocalLlm({ includeNightmare: false }).catch(() => undefined);
  }
}

/**
 * Opens embedded Nightmare Studio ONLY AFTER completely unloading any active local LLM
 * and releasing native RAM / WebView caches so LLM and Nightmare never coexist in RAM.
 */
export async function openEmbeddedNightmareWithLifecycle(): Promise<void> {
  if (!isNativeAndroidApp()) {
    throw new Error('내장 Nightmare는 Android APK에서 바로 실행됩니다.');
  }
  await unloadAllLocalLlm({ includeNightmare: false });
  await KoraOnDevice.openNightmareStudio();
}

/**
 * Ensures the currently selected local LLM (.gguf or .litertlm) is loaded on demand
 * without requiring the user to ever press a manual "Load" button.
 * Strictly enforces single-engine mutual exclusion: unloads Nightmare and any previous LLM first.
 */
export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  models: LocalModel[],
  onStatus?: (msg: string) => void,
  options?: {
    requireVision?: boolean;
    explicitMmprojModelId?: string;
  }
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  if (
    settings.activeLlmRuntime !== 'llama_native' &&
    settings.activeLlmRuntime !== 'litert_native'
  ) {
    return;
  }

  cancelLocalLlmIdleUnload();
  ensureVisibilityUnloadHook();

  await withLocalEngineLock(async () => {
    if (activeImageRequests > 0) {
      throw new Error('현재 로컬 이미지 생성(Nightmare)이 진행 중입니다. 이미지 생성이 끝난 뒤 다시 시도해 주세요.');
    }
    const localLlms = models.filter(
      (m) =>
        m.category === 'llm' &&
        Boolean(m.filePath) &&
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
    if (
      !isLiteRt &&
      status.llamaRunning &&
      status.llamaLoadedPath === target.filePath &&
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

    // Trim WebView buffers and unload any competing local engine (including embedded Nightmare) first
    lastLoadedSignature = '';
    setActiveLiteRtRuntimeInfo(null);
    setActiveLlamaRuntimeInfo(null);
    dispatchEngineMemoryTrim();
    onStatus?.('기존 로컬 엔진 메모리 해제 중...');
    try {
      await KoraOnDevice.unloadAllLocalEngines({ excludeNightmare: false });
    } catch {
      if (status.llamaRunning) await KoraOnDevice.stopLlamaServer().catch(() => {});
      if (status.liteRtLoaded) await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      await KoraOnDevice.unloadNightmareEngine().catch(() => {});
    }

    const mmprojName = desiredMmprojPath
      ? desiredMmprojPath.split('/').pop() || 'mmproj'
      : '';
    onStatus?.(
      desiredMmprojPath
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
      settings.activeLlmRuntime === 'litert_native');

  if (!isLocal) {
    return await task();
  }

  ensureVisibilityUnloadHook();
  cancelLocalLlmIdleUnload();
  activeLlmRequests += 1;
  const kind = options?.activityKind || 'llm';
  const label =
    options?.activityLabel ||
    (kind === 'ltm' ? 'LTM 요약 중…' : '로컬 LLM 실행 중…');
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

/**
 * Returns true ONLY when the selected image backend runs locally on the phone's RAM
 * (embedded Nightmare Mobile at localhost/127.0.0.1).
 * External server backends (ComfyUI, Forge Neo, OpenRouter, NovelAI, Custom API, remote Nightmare)
 * return false so active local LLMs are NEVER unnecessarily unloaded!
 */
export function isOnDeviceLocalImageBackend(settings: EngineSettings): boolean {
  if (settings.imageBackend !== 'nightmare' || !isNativeAndroidApp()) {
    return false;
  }
  const rawUrl = (settings.nightmareBaseUrl || 'http://127.0.0.1:8820').trim().toLowerCase();
  return !rawUrl || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(rawUrl);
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
        throw new Error('현재 로컬 이미지 생성(Nightmare)이 진행 중입니다. 이미지 생성이 끝난 뒤 다시 시도해 주세요.');
      }
      lastLoadedSignature = '';
      setActiveLiteRtRuntimeInfo(null);
      setActiveLlamaRuntimeInfo(null);
      dispatchEngineMemoryTrim();
      try {
        await KoraOnDevice.unloadAllLocalEngines({ excludeNightmare: false });
      } catch {
        await KoraOnDevice.stopLlamaServer().catch(() => {});
        await KoraOnDevice.unloadLiteRtModel().catch(() => {});
        await KoraOnDevice.unloadNightmareEngine().catch(() => {});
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
 * Coordinates embedded local Nightmare SDAPI endpoint (127.0.0.1:8820)
 * for external/iframe clients such as the embedded RisuAI mini-app so:
 * - Local Nightmare SDAPI requests cleanly unload competing LLMs and wake Nightmare's API server.
 * - Local LLM port 8080 is intentionally disconnected from RisuAI so RisuAI operates purely with APIs/Nightmare.
 */
export async function prepareLocalEndpointForExternalClient(
  rawUrl: string,
  _settings?: EngineSettings,
  _models?: LocalModel[]
): Promise<() => void> {
  if (!isNativeAndroidApp() || !rawUrl) {
    return () => {};
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return () => {};
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return () => {};
  }
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');

  if (port === '8820') {
    try {
      await unloadAllLocalLlm({ includeNightmare: false });
      await KoraOnDevice.ensureNightmareApi();
    } catch {
      // Ignore if Nightmare is not embedded or already running
    }
    return () => {};
  }

  return () => {};
}

/**
 * Coordinates on-device RAM before running an image generation backend:
 * - On-device Nightmare Mobile (NPU/Vulkan/OpenCL): strictly unloads any resident local LLM
 *   (llama.cpp / LiteRT-LM) and confirms native memory release before Nightmare runs.
 * - External servers (ComfyUI / Forge Neo / cloud APIs): does NOT consume phone RAM, so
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
  const localNightmare = isOnDeviceLocalImageBackend(settings);
  let acquiredImageSlot = false;
  let activityId = -1;
  try {
    if (localNightmare) {
      if (activeLlmRequests > 0) {
        throw new Error('현재 로컬 LLM 추론이 진행 중입니다. 응답이 끝난 뒤 Nightmare 이미지 생성을 실행해 주세요.');
      }
      activeImageRequests += 1;
      acquiredImageSlot = true;
      activityId = pushLocalActivity('image', options?.activityLabel || 'Nightmare 생성 중…');
      options?.onStatus?.('Nightmare 실행 전 로컬 LLM 메모리 해제 중...');
      await unloadAllLocalLlm({ includeNightmare: false });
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
    }
    if (activityId !== -1) {
      popLocalActivity(activityId);
    }
  }
}
