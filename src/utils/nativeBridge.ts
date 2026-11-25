import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface OnDeviceEngineStatus {
  hasSdBinary: boolean;
  hasLlamaBinary: boolean;
  sdBinaryPath: string;
  llamaBinaryPath: string;
  nativeLibDir: string;
  hasAllFilesAccess: boolean;
  llamaRunning: boolean;
  llamaLoadedModel: string;
  llamaBaseUrl: string;
  sdRunning: boolean;
  freeStorageGB: number;
  totalStorageGB: number;
  freeRamGB: number;
  totalRamGB: number;
  cpuCores: number;
}

export interface ScannedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
  folder: string;
}

export interface PickedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
  copied?: boolean;
}

export interface SdGenerateParams {
  modelPath: string;
  useDiffusionModel?: boolean;
  vaePath?: string;
  clipLPath?: string;
  clipGPath?: string;
  t5xxlPath?: string;
  loraDir?: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  seed: number;
  sampler?: string;
  vaeTiling?: boolean;
  clipOnCpu?: boolean;
  offloadToCpu?: boolean;
  initImageDataUrl?: string;
  strength?: number;
  threads?: number;
}

export interface SdGenerateResult {
  ok: boolean;
  imageDataUrl: string;
  outputPath: string;
  logTail?: string;
}

export interface SdConvertParams {
  inputPath: string;
  quantType: string;
  outputName?: string;
}

export interface SdConvertResult {
  ok: boolean;
  outputPath: string;
  outputName: string;
  sizeBytes: number;
  originalSizeBytes: number;
  quantType: string;
}

export interface StartLlamaParams {
  modelPath: string;
  port?: number;
  contextSize?: number;
  threads?: number;
}

export interface StartLlamaResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
}

export interface KoraOnDevicePlugin {
  getEngineStatus(): Promise<OnDeviceEngineStatus>;
  requestStoragePermission(): Promise<{ granted: boolean; openedSettings?: boolean }>;
  scanLocalModels(): Promise<{
    files: ScannedLocalFile[];
    scannedRoots: string[];
    hasAllFilesAccess: boolean;
  }>;
  pickModelFile(): Promise<PickedLocalFile>;
  startLlamaServer(options: StartLlamaParams): Promise<StartLlamaResult>;
  stopLlamaServer(): Promise<{ ok: boolean }>;
  runSdGenerate(options: SdGenerateParams): Promise<SdGenerateResult>;
  runSdConvert(options: SdConvertParams): Promise<SdConvertResult>;
  cancelSdGenerate(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'sdProgress',
    listenerFunc: (data: { step?: number; totalSteps?: number; line: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'sdConvertProgress',
    listenerFunc: (data: { line: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const KoraOnDevice = registerPlugin<KoraOnDevicePlugin>('KoraOnDevice');

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function detectRuntimeEnvironment(): {
  isAndroidApk: boolean;
  hasNativeJni: boolean;
  label: string;
} {
  const isCapNative = isNativeAndroidApp();
  return {
    isAndroidApk: isCapNative,
    hasNativeJni: isCapNative,
    label: isCapNative
      ? 'Android 온디바이스 앱 (내장 llama.cpp · sd.cpp)'
      : '웹 미리보기 모드',
  };
}
