import {
  ensureLocalLlmLoaded as coreEnsureLocalLlmLoaded,
  isOnDeviceLocalImageBackend as coreIsOnDeviceLocalImageBackend,
  resolveLocalExecutionModelLabel as coreResolveLocalExecutionModelLabel,
  runWithAuxiliaryRouting as coreRunWithAuxiliaryRouting,
  runWithImageBackendLifecycle as coreRunWithImageBackendLifecycle,
  runWithLocalLlmLifecycle as coreRunWithLocalLlmLifecycle,
  sendLocalLlmChat as coreSendLocalLlmChat,
  sendVisionLlmPrompt as coreSendVisionLlmPrompt,
} from '@rona/core-ai';
import {
  cancelSdStudioGeneration as coreCancelSdStudioGeneration,
  generateStudioImage as coreGenerateStudioImage,
  testImageBackendConnection as coreTestImageBackendConnection,
  type GenerateImageParams,
  type GenerateImageResult,
  type ImageBackendProbeResult,
} from '@rona/core-image-hub';
import type { EngineSettings, ImageBackendMode } from '../types/studio';
import {
  buildServerLlmSettings,
  cancelActivePcServerImageJob,
  generatePcServerImage,
  isPcServerImage,
  isPcServerLlm,
  testPcServerConnection,
} from './pcServerClient';

/**
 * Server 모드(PC 서버)일 때는 온디바이스 엔진(llama.cpp · LiteRT-LM · AICore · sd-server)을
 * 절대 로드하거나 건드리지 않도록 core 함수를 감싸는 얇은 라우팅 계층입니다.
 */

type Rest<F extends (...args: never[]) => unknown> = F extends (first: never, ...rest: infer R) => unknown ? R : never;

// ───────────── LLM ─────────────

export function sendLocalLlmChat(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendLocalLlmChat>
): ReturnType<typeof coreSendLocalLlmChat> {
  return coreSendLocalLlmChat(isPcServerLlm(settings) ? buildServerLlmSettings(settings) : settings, ...rest);
}

export function sendVisionLlmPrompt(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendVisionLlmPrompt>
): ReturnType<typeof coreSendVisionLlmPrompt> {
  return coreSendVisionLlmPrompt(isPcServerLlm(settings) ? buildServerLlmSettings(settings) : settings, ...rest);
}

export function resolveLocalExecutionModelLabel(
  settings: Pick<
    EngineSettings,
    'activeLlmRuntime' | 'llmModelName' | 'pcServerLlmActive' | 'pcServerLlmModelLabel' | 'pcServerLlmModelId'
  >,
  serverModel?: string,
  explicitLocalName?: string
): string {
  if (isPcServerLlm(settings)) {
    return (
      (serverModel || '').trim() ||
      (settings.pcServerLlmModelLabel || '').trim() ||
      (settings.pcServerLlmModelId || '').trim() ||
      'PC 서버'
    );
  }
  return coreResolveLocalExecutionModelLabel(settings, serverModel, explicitLocalName);
}

export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  ...rest: Rest<typeof coreEnsureLocalLlmLoaded>
): Promise<void> {
  if (isPcServerLlm(settings)) return;
  await coreEnsureLocalLlmLoaded(settings, ...rest);
}

export function runWithLocalLlmLifecycle<T>(
  settings: EngineSettings,
  models: Parameters<typeof coreRunWithLocalLlmLifecycle>[1],
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithLocalLlmLifecycle>[3]
): Promise<T> {
  if (isPcServerLlm(settings)) return task();
  return coreRunWithLocalLlmLifecycle(settings, models, task, options);
}

export const runWithAuxiliaryRouting: typeof coreRunWithAuxiliaryRouting = (options) => {
  if (!isPcServerLlm(options.baseSettings as EngineSettings)) return coreRunWithAuxiliaryRouting(options);
  // Server 모드에서는 보조 작업도 항상 같은 서버 모델(main)로 실행합니다.
  const prev = options.baseSettings.auxiliaryModelRouting;
  return coreRunWithAuxiliaryRouting({
    ...options,
    baseSettings: {
      ...options.baseSettings,
      auxiliaryModelRouting: {
        autoRamGuard: false,
        ramThresholdGB: 3.5,
        auxIdleUnloadSec: 0,
        allowAiCoreCoexistWhenRamHigh: true,
        ...(prev || {}),
        ltm: { engine: 'main' },
        scenePrompt: { engine: 'main' },
        utility: { engine: 'main' },
      },
    },
  });
};

// ───────────── 이미지 ─────────────

export function isOnDeviceLocalImageBackend(settings: EngineSettings): boolean {
  if (isPcServerImage(settings)) return false;
  return coreIsOnDeviceLocalImageBackend(settings);
}

export function runWithImageBackendLifecycle<T>(
  settings: EngineSettings,
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithImageBackendLifecycle>[2]
): Promise<T> {
  if (isPcServerImage(settings)) return task();
  return coreRunWithImageBackendLifecycle(settings, task, options);
}

export function generateStudioImage(settings: EngineSettings, params: GenerateImageParams): Promise<GenerateImageResult> {
  if (isPcServerImage(settings)) return generatePcServerImage(settings, params);
  return coreGenerateStudioImage(settings, params);
}

export async function testImageBackendConnection(
  settings: EngineSettings,
  overrideBackend?: ImageBackendMode | 'server'
): Promise<ImageBackendProbeResult> {
  if (overrideBackend === 'server' || (overrideBackend === undefined && isPcServerImage(settings))) {
    const res = await testPcServerConnection(settings);
    return { ok: res.ok, latencyMs: res.latencyMs, message: res.message, models: res.models };
  }
  return coreTestImageBackendConnection(settings, overrideBackend);
}

export function cancelSdStudioGeneration(): void {
  cancelActivePcServerImageJob();
  coreCancelSdStudioGeneration();
}
