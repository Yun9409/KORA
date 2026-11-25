import { Capacitor, registerPlugin } from '@capacitor/core';

export interface OnDeviceEngineStatus {
  hasLlamaBinary: boolean;
  hasLiteRtEngine: boolean;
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
}

export interface ChatLiteRtResult {
  ok: boolean;
  text: string;
  model: string;
  backend: string;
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
  loadLiteRtModel(options: LoadLiteRtParams): Promise<LoadLiteRtResult>;
  unloadLiteRtModel(): Promise<{ ok: boolean }>;
  chatLiteRt(options: ChatLiteRtParams): Promise<ChatLiteRtResult>;
  cancelLiteRtChat(): Promise<{ ok: boolean }>;
}

export const KoraOnDevice = registerPlugin<KoraOnDevicePlugin>('KoraOnDevice');

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}
