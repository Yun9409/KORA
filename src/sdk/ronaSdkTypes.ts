export const RONA_SDK_VERSION = '1.0.0' as const;

export type RonaPermission =
  | 'llm'
  | 'images'
  | 'gallery'
  | 'memories'
  | 'characters'
  | 'models'
  | 'audio'
  | 'storage.shared'
  | 'ui'
  | 'ipc';

export interface RonaServiceDescriptor {
  id: string;
  extensionId?: string;
  capability: string;
  name: string;
  description?: string;
  version?: string;
}

export interface RonaExtensionManifest {
  schemaVersion?: '1.0';
  id?: string;
  name: string;
  version?: string;
  tagline?: string;
  description?: string;
  author?: string;
  entry?: string;
  entryUrl?: string;
  icon?: string;
  accent?: string;
  permissions?: RonaPermission[];
  providers?: Array<Omit<RonaServiceDescriptor, 'extensionId'>>;
}

export type RonaThemeMode = 'light' | 'dark';

export interface RonaHostInfo {
  appName: 'RONA';
  sdkVersion: typeof RONA_SDK_VERSION;
  platform: 'android' | 'web';
  theme: RonaThemeMode;
  themeMode: 'system' | 'light' | 'dark';
  language: string;
  extensionId: string;
  capabilities: RonaPermission[];
  launchPayload?: unknown;
}

export interface RonaLlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

export interface RonaLlmChatRequest {
  system?: string;
  messages: RonaLlmMessage[];
  runtime?: 'auto' | 'llama' | 'litert' | 'aicore' | 'api';
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface RonaLlmChatResponse {
  text: string;
  thinking?: string;
  model: string;
  runtime: string;
}

export interface RonaLlmStreamChunk {
  delta: string;
  text: string;
  thinking?: string;
  isThinking?: boolean;
  done?: boolean;
  model?: string;
}

export interface RonaLlmStreamHandle extends AsyncIterable<RonaLlmStreamChunk> {
  requestId: string;
  abort: () => void;
  result: Promise<RonaLlmChatResponse>;
}

export interface RonaLlmVisionRequest {
  prompt: string;
  images: string[];
  system?: string;
  runtime?: 'auto' | 'llama' | 'litert' | 'aicore' | 'api';
  signal?: AbortSignal;
}

export interface RonaImageGenerateRequest {
  prompt: string;
  negativePrompt?: string;
  backend?: 'sd' | 'comfyui' | 'forge' | 'novelai' | 'openrouter' | 'custom_api';
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  seed?: number;
  sampler?: string;
  scheduler?: string;
  initImageDataUrl?: string;
  denoisingStrength?: number;
  saveToGallery?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: RonaImageProgress) => void;
}

export interface RonaImageProgress {
  phase: string;
  step?: number;
  totalSteps?: number;
  percent?: number;
  previewDataUrl?: string;
}

export interface RonaImageGenerateResponse {
  dataUrl: string;
  seed: number;
  model: string;
  backend: string;
  galleryItemId?: string;
  timingSummary?: string;
}

export interface RonaImageBackendInfo {
  id: string;
  name: string;
  active: boolean;
  kind: 'local' | 'remote';
  models?: Array<{ id: string; name: string; kind: string }>;
}

export interface RonaGalleryItem {
  id: string;
  dataUrl: string;
  mediaType: 'image' | 'video';
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  model?: string;
  backend?: string;
  seed?: number;
  createdAt: string;
  fileName?: string;
  mimeType?: string;
}

export interface RonaGallerySaveInput {
  dataUrl: string;
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  backend?: string;
  seed?: number;
  steps?: number;
  cfgScale?: number;
  sampler?: string;
}

export interface RonaMemoryEntry {
  id: string;
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  category?: 'event' | 'emotion' | 'relationship' | 'fact';
  title: string;
  summary: string;
  detail: string;
  keywords: string[];
  emotion: string;
  importance: 1 | 2 | 3 | 4 | 5;
  pinned?: boolean;
  protected: boolean;
  createdAt: string;
}

export interface RonaMemoryAddInput {
  title: string;
  summary: string;
  detail?: string;
  keywords?: string[];
  emotion?: string;
  category?: 'event' | 'emotion' | 'relationship' | 'fact';
  importance?: 1 | 2 | 3 | 4 | 5;
  scope?: 'solo' | 'group';
  sessionId?: string;
  sessionName?: string;
  primaryCharId?: string;
  pinned?: boolean;
}

export interface RonaCharacterSummary {
  id: string;
  name: string;
  subtitle?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  firstMessage?: string;
  avatar?: string;
  tags?: string[];
}

export interface RonaActiveChatContext {
  characterId: string | null;
  characterName: string | null;
  sessionId: string | null;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    createdAt: string;
  }>;
}

export interface RonaModelDescriptor {
  id: string;
  name: string;
  category: 'llm' | 'sd';
  runtime: string;
  active: boolean;
  downloaded?: boolean;
  tags?: string[];
}

export interface RonaEngineStatusSnapshot {
  platform: 'android' | 'web';
  activeLlmRuntime: string;
  activeImageBackend: string;
  llmRunning?: boolean;
  sdRunning?: boolean;
  sdActiveBackend?: string;
  hasLlamaBinary?: boolean;
  hasSdBinary?: boolean;
  hasLiteRt?: boolean;
}

export interface RonaTtsVoice {
  voiceId: string;
  displayName: string;
  locale: string;
  gender?: string;
  quality?: string;
}

export interface RonaStorageOptions {
  scope?: 'app' | 'shared';
}

export type RonaNavigationTarget =
  | 'home'
  | 'chat'
  | 'risu'
  | 'sd_studio'
  | 'image'
  | 'ltm'
  | 'workshop'
  | 'model_hub'
  | 'aicore'
  | 'settings';

export interface RonaSdk {
  readonly version: typeof RONA_SDK_VERSION;
  readonly extensionId: string;
  info: {
    get: () => Promise<RonaHostInfo>;
  };
  llm: {
    chat: (req: RonaLlmChatRequest) => Promise<RonaLlmChatResponse>;
    stream: (req: RonaLlmChatRequest) => RonaLlmStreamHandle;
    vision: (req: RonaLlmVisionRequest) => Promise<RonaLlmChatResponse>;
    abort: (requestId?: string) => Promise<void>;
  };
  images: {
    generate: (req: RonaImageGenerateRequest) => Promise<RonaImageGenerateResponse>;
    listBackends: () => Promise<RonaImageBackendInfo[]>;
  };
  gallery: {
    list: (opts?: { limit?: number; offset?: number }) => Promise<RonaGalleryItem[]>;
    save: (input: RonaGallerySaveInput) => Promise<{ id: string; width: number; height: number }>;
    pick: (opts?: { title?: string; subtitle?: string }) => Promise<RonaGalleryItem | null>;
  };
  memories: {
    list: (opts?: { sessionId?: string; limit?: number }) => Promise<RonaMemoryEntry[]>;
    search: (
      query: string,
      opts?: { sessionId?: string; charId?: string; maxHits?: number }
    ) => Promise<RonaMemoryEntry[]>;
    add: (input: RonaMemoryAddInput) => Promise<{ memory: RonaMemoryEntry; mergedWithId?: string }>;
    remove: (id: string) => Promise<{ deleted: boolean; reason?: string }>;
  };
  characters: {
    list: () => Promise<RonaCharacterSummary[]>;
    get: (id: string) => Promise<RonaCharacterSummary | null>;
    getActiveChat: () => Promise<RonaActiveChatContext>;
  };
  models: {
    list: () => Promise<RonaModelDescriptor[]>;
    getStatus: () => Promise<RonaEngineStatusSnapshot>;
  };
  audio: {
    speak: (
      text: string,
      opts?: { locale?: string; voiceId?: string; rate?: number; pitch?: number }
    ) => Promise<void>;
    stopSpeaking: () => Promise<void>;
    listVoices: (locale?: string) => Promise<RonaTtsVoice[]>;
    listen: (opts?: { locale?: string; signal?: AbortSignal }) => Promise<{ text: string }>;
  };
  storage: {
    get: <T = unknown>(key: string, opts?: RonaStorageOptions) => Promise<T | null>;
    set: (key: string, value: unknown, opts?: RonaStorageOptions) => Promise<void>;
    remove: (key: string, opts?: RonaStorageOptions) => Promise<void>;
    keys: (opts?: RonaStorageOptions) => Promise<string[]>;
    getBlob: (
      key: string,
      opts?: RonaStorageOptions
    ) => Promise<{ dataBase64: string; mimeType: string } | null>;
    setBlob: (
      key: string,
      dataBase64: string,
      mimeType?: string,
      opts?: RonaStorageOptions
    ) => Promise<void>;
  };
  ui: {
    toast: (
      message: string,
      opts?: { tone?: 'info' | 'success' | 'warning' | 'error'; durationMs?: number }
    ) => Promise<void>;
    onThemeChange: (handler: (theme: RonaThemeMode) => void) => () => void;
    navigate: (target: RonaNavigationTarget) => Promise<void>;
    openMiniApp: (extensionId: string, launchPayload?: unknown) => Promise<boolean>;
  };
  bus: {
    emit: (topic: string, payload?: unknown) => Promise<void>;
    on: (
      topic: string,
      handler: (event: { topic: string; senderId: string; payload: unknown }) => void
    ) => () => void;
  };
  ipc: {
    handle: (
      method: string,
      handler: (params: unknown, ctx: { senderId: string; method: string }) => unknown | Promise<unknown>
    ) => () => void;
    call: <T = unknown>(
      targetExtensionId: string,
      method: string,
      params?: unknown,
      opts?: { timeoutMs?: number; signal?: AbortSignal }
    ) => Promise<T>;
  };
  registry: {
    registerProvider: (
      service: Omit<RonaServiceDescriptor, 'extensionId'>,
      handler?: (params: unknown, ctx: { senderId: string; providerId: string }) => unknown | Promise<unknown>
    ) => Promise<() => void>;
    listProviders: (capability?: string) => Promise<RonaServiceDescriptor[]>;
    invokeProvider: <T = unknown>(
      providerId: string,
      params?: unknown,
      opts?: { timeoutMs?: number; signal?: AbortSignal }
    ) => Promise<T>;
  };
}

export interface RonaWireRpcRequest {
  __ronaRpc: true;
  requestId: string;
  method: string;
  params?: unknown;
  stream?: boolean;
}

export interface RonaWireRpcResponse {
  __ronaRpcRes: true;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireStreamChunk {
  __ronaStreamChunk: true;
  requestId: string;
  chunk: unknown;
}

export interface RonaWireStreamEnd {
  __ronaStreamEnd: true;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireAbort {
  __ronaAbort: true;
  requestId?: string;
}

export interface RonaWireEvent {
  __ronaEvent: true;
  kind: 'bus' | 'theme';
  topic?: string;
  senderId?: string;
  payload?: unknown;
}

export interface RonaWireIpcDeliver {
  __ronaIpcDeliver: true;
  callId: string;
  senderId: string;
  mode: 'ipc' | 'provider';
  target: string;
  params?: unknown;
}

export interface RonaWireIpcReply {
  __ronaIpcReply: true;
  callId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireAssetReq {
  __ronaAssetReq: true;
  requestId: string;
  path: string;
}

export interface RonaWireAssetRes {
  __ronaAssetRes: true;
  requestId: string;
  ok: boolean;
  mime?: string;
  base64?: string;
  error?: string;
}
