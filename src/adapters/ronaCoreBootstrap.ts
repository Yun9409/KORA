import { configureKoreanTagStorage } from '@rona/data-tags-kr';
import {
  configureCodecsAdapters,
  applyPresetSampling,
  boundedUnzipBytes,
  buildNormalizedRemoteSamplingPayload,
  extractJsonFromLlm,
  normalizeMinP,
  normalizePenalty,
  normalizeRepetitionPenalty,
  normalizeTemperature,
  normalizeTopP,
} from '@rona/core-codecs';
import {
  configureCoreAiAdapters,
  buildHttpFallbackUrl,
  buildHttpsUpgradeUrl,
  cosineSimilarity,
  dedicateResourcesForLocalImageGeneration,
  deriveChatCompletionsUrl,
  deriveModelsUrl,
  embedWithMlKit,
  estimateTextTokens,
  getActiveAiCoreRuntimeInfo,
  getEffectiveContextSizeForRuntime,
  getNativeWebViewFetch,
  getWebProxyAuthHeaders,
  hasActiveLocalImageSlot,
  isImageDiffusionGgufFile,
  isLocalOrLanUrl,
  isLoopbackHttpUrl,
  isMlKitFeatureUsable,
  isMmprojModelFile,
  isPlainHttpNetworkFailure,
  isPlainHttpToHttpsPortResponse,
  isPrivateOrLocalCleartextAllowed,
  isTlsProtocolMismatchError,
  normalizeUrl,
  parseExtraHeadersJson,
  recordHttpFallbackForOrigin,
  recordHttpsUpgradeForOrigin,
  resolveEffectiveHttpUrl,
  resolveMmprojPathForModel,
  sanitizeBearerToken,
  summarizeWithMlKit,
} from '@rona/core-ai';
import {
  runWithAuxiliaryRouting,
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  sendLocalLlmChat,
  sendVisionLlmPrompt,
} from '../utils/pcServerRouting';
import {
  configureImageHubAdapters,
  detectComfyWorkflowControls,
  getSelectedSdModelConfig,
  isExcludedImageModelPath,
} from '@rona/core-image-hub';
import { configureRagLtmAdapters } from '@rona/core-rag-ltm';
import { configureRpgMakerBridgeAdapters } from '@rona/engine-rpgmaker-bridge';
import {
  buildStartLlamaParams,
  getLocalLlmAuthPort,
  getLocalLlmAuthToken,
  getLocalSdAuthToken,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
  setLocalSdAuthToken,
} from '../utils/nativeBridge';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import {
  idbDeleteValue,
  idbGetValue,
  idbSetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';

let initialized = false;

export function ensureRonaCoreAdaptersInitialized(): void {
  if (initialized) return;
  initialized = true;

  configureKoreanTagStorage({
    getValue: idbGetValue,
    setValue: idbSetValue,
    deleteValue: idbDeleteValue,
  });

  configureCodecsAdapters({
    detectComfyWorkflowControls: (graph) => detectComfyWorkflowControls(graph as any),
    downloadBlobCrossPlatform,
  });

  configureCoreAiAdapters({
    nativeBridge: {
      isNativeAndroidApp,
      KoraOnDevice,
      buildStartLlamaParams,
      getLocalLlmAuthPort,
      getLocalLlmAuthToken,
      setLocalLlmAuthToken,
    },
    presetUtils: {
      buildNormalizedRemoteSamplingPayload,
      normalizeMinP,
      normalizePenalty,
      normalizeRepetitionPenalty,
      normalizeTemperature,
      normalizeTopP,
    },
    sdHelpers: {
      getSelectedSdModelConfig,
      isExcludedImageModelPath,
    },
  });

  configureImageHubAdapters({
    native: {
      isNativeAndroidApp,
      KoraOnDevice,
      getLocalSdAuthToken,
      setLocalSdAuthToken,
    },
    http: {
      buildHttpFallbackUrl,
      buildHttpsUpgradeUrl,
      deriveChatCompletionsUrl,
      deriveModelsUrl,
      getNativeWebViewFetch,
      getWebProxyAuthHeaders,
      isLocalOrLanUrl,
      isLoopbackHttpUrl,
      isPlainHttpNetworkFailure,
      isPlainHttpToHttpsPortResponse,
      isPrivateOrLocalCleartextAllowed,
      isTlsProtocolMismatchError,
      normalizeUrl,
      parseExtraHeadersJson,
      recordHttpFallbackForOrigin,
      recordHttpsUpgradeForOrigin,
      resolveEffectiveHttpUrl,
      sanitizeBearerToken,
    },
    ai: {
      sendLocalLlmChat,
      sendVisionLlmPrompt,
      dedicateResourcesForLocalImageGeneration,
      hasActiveLocalImageSlot,
      runWithImageBackendLifecycle,
      runWithLocalLlmLifecycle,
      isImageDiffusionGgufFile,
      isMmprojModelFile,
      getActiveAiCoreRuntimeInfo,
      resolveMmprojPathForModel,
    },
    codecs: {
      boundedUnzipBytes,
    },
  });

  configureRagLtmAdapters({
    tokens: {
      estimateTextTokens,
      getEffectiveContextSizeForRuntime,
    },
    embedding: {
      isMlKitFeatureUsable,
      embedWithMlKit,
      cosineSimilarity,
    },
    llm: {
      sendLocalLlmChat,
      runWithAuxiliaryRouting,
      summarizeWithMlKit,
    },
    codecs: {
      applyPresetSampling,
      extractJsonFromLlm,
    },
  });

  configureRpgMakerBridgeAdapters({
    idbGetValue,
    schedulePersistedWrite,
    persistKeys: {
      RPGMAKER_LIBRARY: PERSIST_KEYS.RPGMAKER_LIBRARY,
      RPGMAKER_PREFS: PERSIST_KEYS.RPGMAKER_PREFS,
      RPGMAKER_TR_CACHE: PERSIST_KEYS.RPGMAKER_TR_CACHE,
      LOCALE_EMULATOR: PERSIST_KEYS.LOCALE_EMULATOR,
    },
    isNativeAndroidApp,
    saveLocaleConfigNative: async (configJson: string) => {
      await KoraOnDevice.saveLocaleConfig({ configJson });
    },
    sendLocalLlmChat,
    sendVisionLlmPrompt,
    isMmprojModelFile,
    resolveMmprojPathForModel,
    runWithLocalLlmLifecycle,
  });
}

ensureRonaCoreAdaptersInitialized();
