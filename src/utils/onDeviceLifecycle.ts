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

/**
 * Unloads all on-device LLM runtimes (llama.cpp & LiteRT-LM) to free RAM.
 * Safe no-op on web or when already unloaded.
 */
export async function unloadAllLocalLlm(): Promise<void> {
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
 * Keeps the model resident while chatting; unloads SD server first to avoid OOM.
 */
export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  models: LocalModel[],
  onStatus?: (msg: string) => void
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  if (
    settings.activeLlmRuntime !== 'llama_native' &&
    settings.activeLlmRuntime !== 'litert_native'
  ) {
    return;
  }

  const localLlms = models.filter(
    (m) =>
      m.category === 'llm' &&
      Boolean(m.filePath) &&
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
    return;
  }

  // Free image server RAM before loading LLM
  if (status.sdRunning) {
    await KoraOnDevice.stopSdServer().catch(() => {});
  }

  onStatus?.(`로컬 모델 자동 로드 중: ${target.fileName}`);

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
    await KoraOnDevice.startLlamaServer(
      buildStartLlamaParams(target.filePath, settings)
    );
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
  const localImageModels = allLocalFiles.filter(
    (m) =>
      m.category === 'image' ||
      /\.(safetensors|ckpt|gguf)$/i.test(m.fileName)
  );
  const chosen =
    localImageModels.find((m) => m.id === settings.activeLocalImageModelId) ||
    localImageModels[0];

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
        options?.onProgress?.({
          accelerator: prog.backend || undefined,
          phase: prog.phase || '모델 가중치 로드 중...',
          lastLog: prog.lastLog || undefined,
        });
        if (prog.phase) {
          options?.onStatus?.(
            prog.backend ? `${prog.phase} (${prog.backend})` : prog.phase
          );
        }
      })
      .catch(() => {});
  }, 1000);

  let startedBackend = '';
  try {
    const startRes = await KoraOnDevice.startSdServer({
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
      useMmap: settings.useMmap,
      accelerator: settings.sdNativeAccelerator || 'auto',
    });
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
    return await task();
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
