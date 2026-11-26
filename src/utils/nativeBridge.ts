import { Capacitor, registerPlugin } from '@capacitor/core';
import type { EngineSettings } from '../types/studio';

export interface OnDeviceEngineStatus {
  hasLlamaBinary: boolean;
  hasLiteRtEngine: boolean;
  hasSdBinary?: boolean;
  llamaBinaryPath: string;
  nativeLibDir: string;
  hasAllFilesAccess: boolean;
  llamaRunning: boolean;
  llamaLoadedModel: string;
  llamaLoadedPath: string;
  llamaBaseUrl: string;
  liteRtLoaded: boolean;
  liteRtLoadedModel: string;
  liteRtLoadedPath: string;
  liteRtBackend: string;
  sdRunning?: boolean;
  sdLoadedModel?: string;
  sdLoadedPath?: string;
  sdBaseUrl?: string;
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
  category?: 'llm' | 'image' | 'lora' | 'vae' | 'encoder';
}

export interface PickedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
  copied?: boolean;
}

export interface StartLlamaParams {
  modelPath: string;
  port?: number;
  contextSize?: number;
  threads?: number;
  threadsBatch?: number;
  batchSize?: number;
  ubatchSize?: number;
  nGpuLayers?: number;
  kvCacheTypeK?: string;
  kvCacheTypeV?: string;
  flashAttn?: 'auto' | 'on' | 'off';
  useMmap?: boolean;
  useMlock?: boolean;
  contextShift?: boolean;
  useJinja?: boolean;
  chatTemplateMode?: string;
  customChatTemplate?: string;
  ropeFreqBase?: number;
  ropeFreqScale?: number;
}

export interface StartLlamaResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
}

export interface StartSdParams {
  modelPath: string;
  port?: number;
  useDiffusionModelFlag?: boolean;
  vaePath?: string;
  llmPath?: string;
  t5xxlPath?: string;
  clipLPath?: string;
  loraDir?: string;
  threads?: number;
  flashAttn?: 'auto' | 'on' | 'off';
  vaeTiling?: boolean;
  offloadToCpu?: boolean;
  useMmap?: boolean;
}

export interface StartSdResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
}

export interface LoadLiteRtParams {
  modelPath: string;
  backend?: 'gpu' | 'cpu';
  maxTokens?: number;
  threads?: number;
}

export interface LoadLiteRtResult {
  ok: boolean;
  modelName: string;
  modelPath: string;
  backend: string;
  fallbackNote?: string;
}

export interface ChatLiteRtParams {
  systemInstruction?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  temperature?: number;
  topP?: number;
  topK?: number;
  seed?: number;
}

export interface ChatLiteRtResult {
  ok: boolean;
  text: string;
  model: string;
  backend: string;
}

export interface RisuOtaStatus {
  hasOtaOverride: boolean;
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
}

export interface RisuOtaUpdateResult {
  ok: boolean;
  updated: boolean;
  upToDate?: boolean;
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
  message?: string;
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
  startSdServer(options: StartSdParams): Promise<StartSdResult>;
  stopSdServer(): Promise<{ ok: boolean }>;
  loadLiteRtModel(options: LoadLiteRtParams): Promise<LoadLiteRtResult>;
  unloadLiteRtModel(): Promise<{ ok: boolean }>;
  chatLiteRt(options: ChatLiteRtParams): Promise<ChatLiteRtResult>;
  cancelLiteRtChat(): Promise<{ ok: boolean }>;
  clearAppCache(): Promise<{ ok: boolean; freedBytes: number; freedMB: number }>;
  getRisuOtaStatus(): Promise<RisuOtaStatus>;
  installRisuOtaFromUrl(options: {
    manifestUrl: string;
    currentSha?: string;
    force?: boolean;
  }): Promise<RisuOtaUpdateResult>;
  resetRisuOta(): Promise<{ ok: boolean }>;
}

export const KoraOnDevice = registerPlugin<KoraOnDevicePlugin>('KoraOnDevice');

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Builds complete StartLlamaParams from EngineSettings so Home, LocalModels, ChatWorkspace,
 * and EngineSettings all launch llama-server with identical KV cache, Flash Attention, and Chat Template flags.
 */
export function buildStartLlamaParams(
  modelPath: string,
  settings: EngineSettings
): StartLlamaParams {
  return {
    modelPath,
    port: 8080,
    contextSize: settings.contextSize,
    threads: settings.nThreads,
    threadsBatch: settings.nThreadsBatch,
    batchSize: settings.batchSize,
    ubatchSize: settings.ubatchSize,
    nGpuLayers: settings.nGpuLayers,
    kvCacheTypeK: settings.kvCacheTypeK,
    kvCacheTypeV: settings.kvCacheTypeV,
    flashAttn: settings.flashAttn,
    useMmap: settings.useMmap,
    useMlock: settings.useMlock,
    contextShift: settings.contextShift,
    useJinja: settings.useJinja,
    chatTemplateMode: settings.chatTemplateMode,
    customChatTemplate: settings.customChatTemplate,
    ropeFreqBase: settings.ropeFreqBase,
    ropeFreqScale: settings.ropeFreqScale,
  };
}
