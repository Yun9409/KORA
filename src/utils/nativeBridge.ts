import { Capacitor, registerPlugin } from '@capacitor/core';
import type { EngineSettings } from '../types/studio';

export interface ThermalSensorReading {
  name: string;
  label: string;
  category: 'chip' | 'skin' | 'battery' | 'other';
  tempC: number;
}

export interface DeviceHardwareMetrics {
  totalRamGB: number;
  usedRamGB: number;
  freeRamGB: number;
  kernelAvailGB?: number;
  amAvailGB?: number;
  reclaimableCacheGB?: number;
  ramUsagePercent: number;
  appRamMB?: number;
  lowMemory?: boolean;
  androidSdkInt?: number;
  cpuCores: number;
  primaryTempC: number;
  primaryTempLabel: string;
  primaryTempSource: 'chip' | 'skin' | 'battery' | 'other' | 'none';
  chipTempC: number;
  chipTempLabel?: string;
  batteryTempC: number;
  thermalStatus: number;
  thermalHeadroom: number;
  thermalSensors: ThermalSensorReading[];
  llamaRunning?: boolean;
  llamaLoadedModel?: string;
  liteRtLoaded?: boolean;
  liteRtLoadedModel?: string;
  sdRunning?: boolean;
  sdLoadedModel?: string;
}

export interface CleanupMemoryResult extends DeviceHardwareMetrics {
  ok: boolean;
  freedMB: number;
  beforeUsedGB: number;
  afterUsedGB: number;
  sweptAppsCount?: number;
  osRestrictedOtherApps?: boolean;
  usedRootKill?: boolean;
  stoppedEngines: string[];
}

export interface OnDeviceEngineStatus {
  hasLlamaBinary: boolean;
  hasLiteRtEngine: boolean;
  hasSdBinary?: boolean;
  hasSdCliBinary?: boolean;
  hasNightmareEmbedded?: boolean;
  llamaBinaryPath: string;
  nativeLibDir: string;
  hasAllFilesAccess: boolean;
  llamaRunning: boolean;
  llamaLoadedModel: string;
  llamaLoadedPath: string;
  llamaLoadedMmprojPath?: string;
  llamaHasVision?: boolean;
  llamaActiveBackend?: string;
  llamaBaseUrl: string;
  liteRtLoaded: boolean;
  liteRtLoadedModel: string;
  liteRtLoadedPath: string;
  liteRtBackend: string;
  sdRunning?: boolean;
  sdLoadedModel?: string;
  sdLoadedPath?: string;
  sdActiveBackend?: string;
  sdBaseUrl?: string;
  freeStorageGB: number;
  totalStorageGB: number;
  freeRamGB: number;
  usedRamGB?: number;
  totalRamGB: number;
  kernelAvailGB?: number;
  amAvailGB?: number;
  reclaimableCacheGB?: number;
  ramUsagePercent?: number;
  appRamMB?: number;
  lowMemory?: boolean;
  androidSdkInt?: number;
  cpuCores: number;
  primaryTempC?: number;
  primaryTempLabel?: string;
  primaryTempSource?: 'chip' | 'skin' | 'battery' | 'other' | 'none';
  chipTempC?: number;
  chipTempLabel?: string;
  batteryTempC?: number;
  thermalStatus?: number;
  thermalHeadroom?: number;
  thermalSensors?: ThermalSensorReading[];
}

export interface OnDeviceSdProgress {
  running: boolean;
  exitCode?: number;
  firstError?: string;
  backend: string;
  phase: string;
  step: number;
  totalSteps: number;
  secPerStep: number;
  lastLog: string;
  logTail: string;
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
  accelerator?: 'auto' | 'vulkan' | 'hexagon' | 'cpu';
  mmprojPath?: string;
  maxMemoryMode?: boolean;
}

export interface StartLlamaResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
  backend?: string;
  mmprojPath?: string;
  hasVision?: boolean;
  memoryRescueMode?: boolean;
}

export interface StartSdParams {
  modelPath: string;
  port?: number;
  useDiffusionModelFlag?: boolean;
  vaePath?: string;
  taesdPath?: string;
  llmPath?: string;
  t5xxlPath?: string;
  clipLPath?: string;
  clipGPath?: string;
  tokenizerPath?: string;
  controlNetPath?: string;
  embdDir?: string;
  loraDir?: string;
  threads?: number;
  flashAttn?: 'auto' | 'on' | 'off';
  flowShift?: number;
  clipSkip?: number;
  eta?: number;
  customSigmas?: string;
  vaeTiling?: boolean;
  vaeTileOverlap?: number;
  offloadToCpu?: boolean;
  clipOnCpu?: boolean;
  vaeOnCpu?: boolean;
  diffusionFlashAttn?: boolean;
  diffusionConvDirect?: boolean;
  vaeConvDirect?: boolean;
  weightType?: EngineSettings['sdNativeWeightType'];
  tensorTypeRules?: string;
  prediction?: EngineSettings['sdNativePrediction'];
  rng?: EngineSettings['sdNativeRng'];
  samplerRng?: EngineSettings['sdNativeSamplerRng'];
  stepCacheMode?: EngineSettings['sdNativeStepCacheMode'];
  stepCacheThreshold?: number;
  stepCacheStart?: number;
  stepCacheEnd?: number;
  slgLayers?: string;
  slgScale?: number;
  slgStart?: number;
  slgEnd?: number;
  extraModelArgs?: string;
  loraApplyMode?: 'auto' | 'immediately' | 'at_runtime';
  useMmap?: boolean;
  accelerator?: 'auto' | 'vulkan' | 'hexagon' | 'cpu';
  vulkanSafeMode?: boolean;
}

export interface NativeDownloadStatus {
  active: boolean;
  downloadId: string;
  fileName: string;
  targetPath: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  status: 'idle' | 'downloading' | 'completed' | 'error' | 'cancelled';
  error?: string;
}

export interface ConvertGgufParams {
  sourcePath: string;
  quantType: 'q4_0' | 'q8_0' | 'mxfp4' | 'q4_k' | 'q5_k' | 'q6_k' | 'f16';
  vaePath?: string;
  tensorTypeRules?: string;
  outputFileName?: string;
}

export interface NativeConvertStatus {
  active: boolean;
  status: 'idle' | 'converting' | 'completed' | 'error' | 'cancelled';
  outputPath: string;
  outputName: string;
  quantType: string;
  outputBytes: number;
  error?: string;
  logTail?: string;
}

export interface StartSdResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
  backend?: string;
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

export interface InstalledAppVersionInfo {
  versionName: string;
  versionCode: number;
  hasWebOtaOverride: boolean;
  webOtaSha: string;
  webOtaShortSha: string;
  webOtaBuiltAt: string;
  hasRisuOtaOverride: boolean;
  risuOtaSha: string;
  risuOtaShortSha: string;
}

export interface ComponentUpdateProgress {
  active: boolean;
  stage: string;
  component: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}

export interface WebOtaUpdateResult {
  ok: boolean;
  updated: boolean;
  upToDate?: boolean;
  sha: string;
  shortSha: string;
  builtAt: string;
  message?: string;
}

export interface EmbeddedNightmareModelInfo {
  id: string;
  label: string;
  family: string;
}

export interface EmbeddedNightmareStatus {
  embedded: boolean;
  version: string;
  running: boolean;
  baseUrl: string;
  token: string;
  activeModelId: string;
  installedCount: number;
  installedModels: EmbeddedNightmareModelInfo[];
  koreanTagCount: number;
}

export interface RpgMakerNativeGame {
  id: string;
  title: string;
  engine: 'MV' | 'MZ' | 'TYRANO' | 'HTML5';
  locale?: string;
  rootPath: string;
  managedCopy: boolean;
  managedDirPath?: string;
  coverDataUrl?: string;
  launchUrl: string;
  addedAt: number;
  exists?: boolean;
}

export interface KoraOnDevicePlugin {
  getEngineStatus(): Promise<OnDeviceEngineStatus>;
  getHardwareMetrics(): Promise<DeviceHardwareMetrics>;
  cleanupDeviceMemory(): Promise<CleanupMemoryResult>;
  openSystemMemoryCleaner(): Promise<{ ok: boolean; target?: string }>;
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
  getSdProgress(): Promise<OnDeviceSdProgress>;
  stopSdServer(): Promise<{ ok: boolean }>;
  downloadModelFile(options: {
    url: string;
    fileName: string;
    subdir?: string;
    authToken?: string;
  }): Promise<{ ok: boolean; downloadId: string; targetPath: string }>;
  getDownloadStatus(): Promise<NativeDownloadStatus>;
  cancelDownload(): Promise<{ ok: boolean }>;
  convertModelToGguf(options: ConvertGgufParams): Promise<{
    ok: boolean;
    outputPath: string;
    outputName: string;
  }>;
  getConvertStatus(): Promise<NativeConvertStatus>;
  cancelConvert(): Promise<{ ok: boolean }>;
  loadLiteRtModel(options: LoadLiteRtParams): Promise<LoadLiteRtResult>;
  unloadLiteRtModel(): Promise<{ ok: boolean }>;
  chatLiteRt(options: ChatLiteRtParams): Promise<ChatLiteRtResult>;
  cancelLiteRtChat(): Promise<{ ok: boolean }>;
  clearAppCache(): Promise<{ ok: boolean; freedBytes: number; freedMB: number }>;
  getInstalledAppVersion(): Promise<InstalledAppVersionInfo>;
  getComponentUpdateProgress(): Promise<ComponentUpdateProgress>;
  installWebOtaFromUrl(options: {
    manifestUrl: string;
    currentSha?: string;
    force?: boolean;
  }): Promise<WebOtaUpdateResult>;
  resetWebOta(): Promise<{ ok: boolean }>;
  downloadAndInstallApkUpdate(options: {
    apkUrl: string;
    fileName?: string;
  }): Promise<{ ok: boolean; needsInstallPermission?: boolean; apkPath?: string }>;
  getRisuOtaStatus(): Promise<RisuOtaStatus>;
  installRisuOtaFromUrl(options: {
    manifestUrl: string;
    currentSha?: string;
    force?: boolean;
  }): Promise<RisuOtaUpdateResult>;
  resetRisuOta(): Promise<{ ok: boolean }>;
  openNightmareStudio(): Promise<{ ok: boolean }>;
  ensureNightmareApi(): Promise<EmbeddedNightmareStatus>;
  getNightmareStatus(): Promise<EmbeddedNightmareStatus>;
  openWebUiBrowser(options: {
    url: string;
    title?: string;
    desktopMode?: boolean;
    autoCapture?: boolean;
    comfyUrl?: string;
    forgeUrl?: string;
    customUrl?: string;
    koreanCsv?: string;
  }): Promise<{ ok: boolean }>;
  drainCapturedWebUiImages(): Promise<{
    images: Array<{
      id: string;
      dataUrl: string;
      prompt: string;
      width: number;
      height: number;
      model: string;
      sourceUrl?: string;
      createdAt?: string;
    }>;
  }>;
  pickRpgMakerFolder(): Promise<RpgMakerNativeGame>;
  importRpgMakerZip(options?: { charset?: string }): Promise<RpgMakerNativeGame>;
  registerRpgMakerGamePath(options: { path: string }): Promise<RpgMakerNativeGame>;
  scanRpgMakerGames(): Promise<{
    games: RpgMakerNativeGame[];
    scannedRoots: string[];
    hasAllFilesAccess: boolean;
    addedCount: number;
  }>;
  listRpgMakerGames(): Promise<{ games: RpgMakerNativeGame[] }>;
  deleteRpgMakerGame(options: { id: string }): Promise<{ ok: boolean; removed: boolean }>;
  saveLocaleConfig(options: { configJson: string }): Promise<{ ok: boolean }>;
  pickAndRepairMojibakeFolder(options: {
    sourceCharset: string;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    folderPath: string;
    scannedCount: number;
    repairedCount: number;
    samples: Array<{ before: string; after: string }>;
  }>;
  repairMojibakeFolder(options: {
    path: string;
    sourceCharset: string;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    folderPath: string;
    scannedCount: number;
    repairedCount: number;
    samples: Array<{ before: string; after: string }>;
  }>;
  setScreenOrientation(options: {
    orientation: 'landscape' | 'portrait' | 'auto';
  }): Promise<{ ok: boolean; orientation: string }>;
  setImmersiveMode(options: {
    enabled: boolean;
  }): Promise<{ ok: boolean; enabled: boolean }>;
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
  settings: EngineSettings,
  options?: { mmprojPath?: string }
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
    accelerator: settings.llamaAccelerator || 'auto',
    mmprojPath: options?.mmprojPath || undefined,
    maxMemoryMode: settings.llamaMaxMemoryMode !== false,
  };
}
