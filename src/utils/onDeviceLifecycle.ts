import type { EngineSettings, LocalModel } from '../types/studio';
import {
  isStandaloneDitModelName,
  type ImageGenerationProgress,
} from './imageBackends';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
} from './nativeBridge';

// ==================== Idle Auto-Unload State ====================

let activeLlmRequests = 0;
let idleUnloadTimer: number | null = null;
let bgUnloadTimer: number | null = null;
let lastIdleUnloadSec = 60;
let visibilityHookInstalled = false;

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
  return models.filter((m) => Boolean(m.filePath) && isMmprojModelFile(m.fileName));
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
    for (const family of ['qwen3', 'qwen2.5', 'qwen2', 'gemma-3', 'gemma3', 'llava', 'minicpm', 'internvl', 'pixtral', 'smolvlm', 'llama-3']) {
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
  if (bgUnloadTimer !== null) {
    window.clearTimeout(bgUnloadTimer);
    bgUnloadTimer = null;
  }
}

function ensureVisibilityUnloadHook(): void {
  if (visibilityHookInstalled || typeof document === 'undefined' || !isNativeAndroidApp()) {
    return;
  }
  visibilityHookInstalled = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (lastIdleUnloadSec >= 0 && activeLlmRequests === 0) {
        if (bgUnloadTimer !== null) window.clearTimeout(bgUnloadTimer);
        bgUnloadTimer = window.setTimeout(() => {
          bgUnloadTimer = null;
          if (document.hidden && activeLlmRequests === 0 && lastIdleUnloadSec >= 0) {
            void unloadAllLocalLlm();
          }
        }, 5000);
      }
    } else if (bgUnloadTimer !== null) {
      window.clearTimeout(bgUnloadTimer);
      bgUnloadTimer = null;
    }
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

/**
 * Unloads all on-device LLM runtimes (llama.cpp & LiteRT-LM) to free RAM.
 * Safe no-op on web or when already unloaded.
 */
export async function unloadAllLocalLlm(): Promise<void> {
  cancelLocalLlmIdleUnload();
  if (!isNativeAndroidApp()) return;
  try {
    const status = await KoraOnDevice.getEngineStatus();
    if (status.llamaRunning) {
      await KoraOnDevice.stopLlamaServer().catch(() => {});
    }
    if (status.liteRtLoaded) {
      await KoraOnDevice.unloadLiteRtModel().catch(() => {});
    }
  } catch {
    // Ignore errors when already unloaded
  }
}

/**
 * Unloads on-device stable-diffusion.cpp server to free RAM immediately after generation.
 */
export async function unloadLocalSdServer(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await KoraOnDevice.stopSdServer().catch(() => {});
  } catch {
    // Ignore
  }
}

/**
 * Ensures the currently selected local LLM (.gguf or .litertlm) is loaded on demand
 * without requiring the user to ever press a manual "Load" button.
 * Supports automatic mmproj attachment for local Vision OCR/image translation
 * and frees SD server RAM before booting large models.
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

  const localLlms = models.filter(
    (m) =>
      m.category === 'llm' &&
      Boolean(m.filePath) &&
      !isMmprojModelFile(m.fileName) &&
      (m.format === 'GGUF' ||
        m.format === 'LITERT' ||
        /\.(gguf|litertlm|task)$/i.test(m.fileName))
  );

  const target =
    localLlms.find((m) => m.id === settings.activeLocalModelId) || localLlms[0];
  if (!target?.filePath) {
    throw new Error(
      '선택된 로컬 LLM 모델 파일이 없습니다. [모델] 화면에서 .gguf 또는 .litertlm 모델을 선택해 주세요.'
    );
  }

  const isLiteRt =
    target.format === 'LITERT' || /\.(litertlm|task)$/i.test(target.fileName);

  if (options?.requireVision && isLiteRt) {
    throw new Error(
      '로컬 화면 이미지 번역은 GGUF 비전 모델 + mmproj(.gguf) 조합이 필요합니다. LiteRT(.litertlm) 대신 비전 GGUF 모델(예: Qwen2.5-VL / Gemma-3)과 mmproj 파일을 추가해 주세요.'
    );
  }

  const desiredMmprojPath = isLiteRt
    ? undefined
    : resolveMmprojPathForModel(settings, models, target, options);

  if (options?.requireVision && !desiredMmprojPath) {
    throw new Error(
      '로컬 이미지 번역에 필요한 비전 프로젝터(mmproj-*.gguf) 파일이 없습니다. [모델] 화면에서 사용 중인 비전 GGUF 모델과 짝이 맞는 mmproj .gguf 파일을 추가한 뒤 다시 시도해 주세요.'
    );
  }

  const status = await KoraOnDevice.getEngineStatus();
  if (
    isLiteRt &&
    status.liteRtLoaded &&
    status.liteRtLoadedPath === target.filePath
  ) {
    return;
  }
  if (
    !isLiteRt &&
    status.llamaRunning &&
    status.llamaLoadedPath === target.filePath
  ) {
    const loadedMmproj = status.llamaLoadedMmprojPath || '';
    if (desiredMmprojPath) {
      if (loadedMmproj === desiredMmprojPath && status.llamaHasVision) {
        return;
      }
    } else if (settings.llamaMmprojModelId !== 'off' || !loadedMmproj) {
      return;
    }
  }

  // Free image server RAM before loading LLM
  if (status.sdRunning) {
    await KoraOnDevice.stopSdServer().catch(() => {});
  }

  const mmprojName = desiredMmprojPath
    ? desiredMmprojPath.split('/').pop() || 'mmproj'
    : '';
  onStatus?.(
    desiredMmprojPath
      ? `로컬 비전 모델 로드 중: ${target.fileName} + ${mmprojName}`
      : `로컬 모델 자동 로드 중: ${target.fileName}`
  );

  if (isLiteRt) {
    if (status.llamaRunning) {
      await KoraOnDevice.stopLlamaServer().catch(() => {});
    }
    await KoraOnDevice.loadLiteRtModel({
      modelPath: target.filePath,
      backend: settings.liteRtBackend || 'gpu',
      maxTokens: settings.contextSize,
    });
  } else {
    if (status.liteRtLoaded) {
      await KoraOnDevice.unloadLiteRtModel().catch(() => {});
    }
    const startRes = await KoraOnDevice.startLlamaServer(
      buildStartLlamaParams(target.filePath, settings, {
        mmprojPath: desiredMmprojPath,
      })
    );
    if (startRes.memoryRescueMode) {
      onStatus?.('대용량 모델 RAM 최적화(CPU mmap) 모드로 로드되었습니다.');
    }
  }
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

  try {
    await ensureLocalLlmLoaded(settings, models, options?.onStatus, {
      requireVision: options?.requireVision,
      explicitMmprojModelId: options?.explicitMmprojModelId,
    });
    return await task();
  } finally {
    activeLlmRequests = Math.max(0, activeLlmRequests - 1);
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
 * Resolves the active local image model and starts sd.cpp on demand,
 * executes `task`, and ALWAYS unloads sd.cpp immediately afterwards (unless keepLoaded=true)
 * so the phone never holds 5-10 GB of diffusion weights idle in RAM.
 */
export async function runWithOnDeviceSdLifecycle<T>(
  settings: EngineSettings,
  models: LocalModel[],
  task: () => Promise<T>,
  options?: {
    onStatus?: (msg: string) => void;
    onProgress?: (progress: ImageGenerationProgress) => void;
    keepLoaded?: boolean;
    signal?: AbortSignal;
  }
): Promise<T> {
  if (settings.imageBackend !== 'sd_native' || !isNativeAndroidApp()) {
    return await task();
  }

  const allLocalFiles = models.filter((m) => Boolean(m.filePath));
  const primaryImageModels = allLocalFiles.filter((m) => m.category === 'image');
  const fallbackImageModels = allLocalFiles.filter(
    (m) =>
      m.category !== 'vae' &&
      m.category !== 'encoder' &&
      m.category !== 'lora' &&
      m.category !== 'llm' &&
      /\.(safetensors|ckpt|gguf)$/i.test(m.fileName)
  );
  const chosen =
    allLocalFiles.find((m) => m.id === settings.activeLocalImageModelId) ||
    primaryImageModels[0] ||
    fallbackImageModels[0];

  if (!chosen?.filePath) {
    throw new Error(
      '실행할 로컬 이미지 모델(.safetensors / .gguf)을 먼저 선택해 주세요.'
    );
  }

  const vaeFile = allLocalFiles.find(
    (m) => m.id === settings.sdNativeVaeModelId
  )?.filePath;
  const llmEncFile = allLocalFiles.find(
    (m) => m.id === settings.sdNativeLlmEncoderId
  )?.filePath;
  const t5File = allLocalFiles.find(
    (m) => m.id === settings.sdNativeT5xxlId
  )?.filePath;
  const clipLFile = allLocalFiles.find(
    (m) => m.id === settings.sdNativeClipLId
  )?.filePath;
  const clipGFile = allLocalFiles.find(
    (m) => m.id === settings.sdNativeClipGId
  )?.filePath;
  const firstLoraPath =
    (settings.activeLoras || []).find((l) => l.filePath)?.filePath ||
    allLocalFiles.find((m) => m.category === 'lora')?.filePath;
  const loraDir =
    firstLoraPath && firstLoraPath.includes('/')
      ? firstLoraPath.slice(0, firstLoraPath.lastIndexOf('/'))
      : undefined;

  const autoStandalone =
    settings.sdNativeUseStandaloneDiffusion ||
    isStandaloneDitModelName(chosen.fileName) ||
    Boolean(llmEncFile || t5File);

  const onAbortKillSd = () => {
    void unloadLocalSdServer();
  };
  if (options?.signal) {
    options.signal.addEventListener('abort', onAbortKillSd, { once: true });
  }

  // Step 1: Unload any resident LLM first to avoid OOM during image generation
  options?.onStatus?.('메모리 확보 및 이미지 모델 자동 로드 중...');
  await unloadAllLocalLlm();

  if (options?.signal?.aborted) {
    const err = new Error('이미지 생성이 취소되었습니다.');
    err.name = 'AbortError';
    throw err;
  }

  // Step 2: Boot sd-server fresh with the exact current model / VAE / Encoder / LoRA selection
  // Poll native sd-server boot logs so the user immediately sees model loading & detected GPU/NPU backend
  let bootPollActive = true;
  const bootPollTimer = window.setInterval(() => {
    if (!bootPollActive || options?.signal?.aborted) return;
    void KoraOnDevice.getSdProgress()
      .then((prog) => {
        if (!bootPollActive) return;
        const tailLines = prog.logTail
          ? prog.logTail
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .slice(-4)
              .join('\n')
          : undefined;
        options?.onProgress?.({
          accelerator: prog.backend || undefined,
          phase: prog.phase || '모델 가중치 로드 중...',
          lastLog: prog.lastLog || undefined,
          logTail: tailLines || undefined,
        });
        if (prog.phase) {
          options?.onStatus?.(
            prog.backend ? `${prog.phase} (${prog.backend})` : prog.phase
          );
        }
      })
      .catch(() => {});
  }, 1000);

  const baseStartParams = {
    modelPath: chosen.filePath,
    port: 8081,
    useDiffusionModelFlag: autoStandalone,
    vaePath: vaeFile,
    taesdPath: settings.sdNativeTaesdPath?.trim() || undefined,
    llmPath: llmEncFile,
    t5xxlPath: t5File,
    clipLPath: clipLFile,
    clipGPath: clipGFile,
    tokenizerPath: settings.sdNativeTokenizerPath?.trim() || undefined,
    controlNetPath: settings.sdNativeControlNetPath?.trim() || undefined,
    embdDir: settings.sdNativeEmbdDir?.trim() || undefined,
    flowShift:
      settings.sdNativeFlowShift > 0 ? settings.sdNativeFlowShift : undefined,
    clipSkip:
      typeof settings.sdNativeClipSkip === 'number' && settings.sdNativeClipSkip >= 0
        ? settings.sdNativeClipSkip
        : undefined,
    eta:
      typeof settings.sdNativeEta === 'number' && settings.sdNativeEta >= 0
        ? settings.sdNativeEta
        : undefined,
    customSigmas: settings.sdNativeCustomSigmas?.trim() || undefined,
    loraDir,
    threads: settings.sdNativeThreads,
    flashAttn: settings.sdNativeFlashAttn,
    diffusionFlashAttn: settings.sdNativeDiffusionFa,
    diffusionConvDirect: settings.sdNativeDiffusionConvDirect,
    vaeConvDirect: settings.sdNativeVaeConvDirect,
    vaeTiling: settings.sdNativeVaeTiling,
    vaeTileOverlap: settings.sdNativeVaeTileOverlap,
    offloadToCpu: settings.sdNativeOffloadCpu,
    clipOnCpu: settings.sdNativeClipOnCpu,
    vaeOnCpu: settings.sdNativeVaeOnCpu,
    weightType: settings.sdNativeWeightType,
    tensorTypeRules: settings.sdNativeTensorTypeRules?.trim() || undefined,
    prediction: settings.sdNativePrediction,
    rng: settings.sdNativeRng,
    samplerRng: settings.sdNativeSamplerRng,
    stepCacheMode: settings.sdNativeStepCacheMode,
    stepCacheThreshold: settings.sdNativeStepCacheThreshold,
    stepCacheStart: settings.sdNativeStepCacheStart,
    stepCacheEnd: settings.sdNativeStepCacheEnd,
    slgLayers: settings.sdNativeSlgLayers?.trim() || undefined,
    slgScale: settings.sdNativeSlgScale > 0 ? settings.sdNativeSlgScale : undefined,
    slgStart: settings.sdNativeSlgStart,
    slgEnd: settings.sdNativeSlgEnd,
    extraModelArgs: settings.sdNativeExtraModelArgs?.trim() || undefined,
    loraApplyMode: settings.sdNativeLoraApplyMode,
    useMmap: settings.sdNativeAccelerator === 'cpu' ? settings.useMmap : false,
    accelerator: settings.sdNativeAccelerator || 'auto',
  };

  let startedBackend = '';
  try {
    const startRes = await KoraOnDevice.startSdServer(baseStartParams);
    startedBackend = startRes.backend || '';
  } finally {
    bootPollActive = false;
    window.clearInterval(bootPollTimer);
  }

  try {
    options?.onProgress?.({
      accelerator: startedBackend || undefined,
      phase: '프롬프트 인코딩 및 디노이징 준비 중...',
      step: 0,
      totalSteps: settings.imgSteps,
      percent: 0,
    });
    options?.onStatus?.(
      startedBackend ? `이미지 생성 중 (${startedBackend})...` : '이미지 생성 중...'
    );
    try {
      return await task();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      const isAbort = firstErr instanceof Error && firstErr.name === 'AbortError';
      const isNativeGpuSignalCrash =
        !isAbort &&
        settings.sdNativeAccelerator !== 'cpu' &&
        /(exit (139|134|135|132)|SIGSEGV|KORA-CRASH)/i.test(msg);

      if (isNativeGpuSignalCrash && !options?.signal?.aborted) {
        options?.onStatus?.('GPU 호환 안전 모드로 전환하여 자동 재시도 중...');
        options?.onProgress?.({
          accelerator: 'Vulkan GPU (안전 호환 모드)',
          phase: 'GPU 셰이더 안전 모드로 자동 재시작 중...',
          step: 0,
          totalSteps: settings.imgSteps,
          percent: 0,
        });
        await unloadLocalSdServer();
        const safeRes = await KoraOnDevice.startSdServer({
          ...baseStartParams,
          accelerator: 'vulkan',
          vulkanSafeMode: true,
        });
        const safeBackend = safeRes.backend || 'Vulkan GPU (안전 호환 모드)';
        options?.onStatus?.(`이미지 생성 중 (${safeBackend})...`);
        return await task();
      }
      throw firstErr;
    }
  } finally {
    if (options?.signal) {
      options.signal.removeEventListener('abort', onAbortKillSd);
    }
    if (!options?.keepLoaded) {
      options?.onStatus?.('생성 완료 — 이미지 모델 메모리 자동 해제 중...');
      await unloadLocalSdServer();
    }
  }
}
