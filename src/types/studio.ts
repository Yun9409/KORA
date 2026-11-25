export type AppTab = 'chat' | 'image' | 'video' | 'models' | 'settings';

export type ModelFormat = 'safetensors' | 'gguf' | 'litert' | 'qnn';
export type ModelCategory = 'llm' | 'image' | 'video' | 'lora' | 'adapter';
export type ModelEngine = 'llama.cpp' | 'sd.cpp' | 'litert' | 'qnn' | 'forge' | 'comfyui';
export type QuantType =
  | 'FP16'
  | 'BF16'
  | 'Q8_0'
  | 'Q5_K_M'
  | 'Q4_K_M'
  | 'Q4_0'
  | 'IQ4_XS'
  | 'INT4'
  | 'W4A16';

export type ImageBaseArch =
  | 'SD1.5'
  | 'SDXL'
  | 'MOSS'
  | 'Qwen Image 2.1'
  | 'Flux 2 Klein 4B'
  | 'Flux 2 Klein 9B'
  | 'Krea 2'
  | 'Z-Image Turbo'
  | 'Wan 2.2 Turbo'
  | 'Wan 2.2 14B'
  | 'MiniMax H3'
  | 'LTX-2'
  | 'Neodragon'
  | 'LLM';

export interface ModelAdapters {
  vae?: string;
  clipL?: string;
  clipG?: string;
  t5xxl?: string;
  llmTextEncoder?: string;
  controlNet?: string;
  ipAdapter?: string;
  photoMaker?: string;
  pulidWeights?: string;
  motionModule?: string;
  audioModule?: string;
}

export interface DitComponentsConfig {
  vae: string;
  clipL: string;
  clipG: string;
  t5xxl: string;
  clipOnCpu: boolean;
  useSharedPool: boolean;
}

export interface LocalModel {
  id: string;
  name: string;
  fileName: string;
  filePath?: string;
  category: ModelCategory;
  format: ModelFormat;
  baseArch: ImageBaseArch;
  engine: ModelEngine;
  quantization: QuantType;
  sizeMB: number;
  originalSizeMB?: number;
  reusesSharedBase: boolean;
  sharedBaseGroup?: string;
  turboLora?: {
    name: string;
    steps: 4 | 8;
    strength: number;
  };
  adapters?: ModelAdapters;
  tensorCount?: number;
  ggufVersion?: number;
  sourceHub?: 'local' | 'huggingface' | 'civitai' | 'forge' | 'comfyui';
  downloadUrl?: string;
  thumbnail?: string;
  addedAt: string;
}

export interface LorebookEntry {
  id: string;
  name: string;
  keys: string[];
  content: string;
  enabled: boolean;
  insertionOrder: number;
  alwaysActive?: boolean;
}

export interface UserPersona {
  id: string;
  name: string;
  memo: string;
  description: string;
  updatedAt: string;
}

export interface CustomTagEntry {
  ko: string;
  en: string;
}

export interface RegexScript {
  id: string;
  name: string;
  phase: 'editinput' | 'editoutput' | 'editdisplay' | 'editprocess';
  pattern: string;
  flags: string;
  replacement: string;
  enabled: boolean;
}

export interface CharxAsset {
  name: string;
  alias?: string;
  uri?: string;
  type: string;
  dataUrl: string;
}

export interface CharacterCard {
  id: string;
  spec: 'chara_card_v2' | 'chara_card_v3' | 'charx';
  name: string;
  subtitle: string;
  creator: string;
  version: string;
  avatar: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  alternateGreetings: string[];
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  tags: string[];
  lorebook: LorebookEntry[];
  regexScripts: RegexScript[];
  assets: CharxAsset[];
  backgroundHTML?: string;
  risuVars?: Record<string, string>;
  customModuleToggle?: string;
  moduleToggles?: PresetToggle[];
  moduleToggleValues?: Record<string, string>;
  responseLang?: '한국어' | 'English' | '日本語' | '简体中文';
  auxStatusMode?: 'main' | 'aux';
}

export type PresetToggleKind =
  | 'boolean'
  | 'select'
  | 'text'
  | 'number'
  | 'divider'
  | 'group'
  | 'caption';

export interface PresetToggle {
  id: string;
  key: string;
  label: string;
  group: string;
  enabled: boolean;
  promptSnippet: string;
  kind?: PresetToggleKind;
  options?: string[];
  value?: string;
  multiSelect?: boolean;
  hasPlusOption?: boolean;
}

export interface RisuPromptBlock {
  id: string;
  name: string;
  role: string;
  type?: string;
  content: string;
  enabled: boolean;
}

export interface RisuPreset {
  id: string;
  name: string;
  sourceFormat: 'risup' | 'risupreset' | 'json';
  description: string;
  systemTemplate: string;
  postHistory: string;
  toggles: PresetToggle[];
  customToggleSpec?: string;
  toggleValues?: Record<string, string>;
  promptBlocks?: RisuPromptBlock[];
  regexScripts: RegexScript[];
  samplingOverrides?: {
    temperature?: number;
    topP?: number;
    repeatPenalty?: number;
  };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  modelUsed?: string;
  greetingIndex?: number;
  attachedImage?: string;
  statusCard?: {
    location: string;
    time: string;
    mood: string;
    note: string;
    affinity: number;
  };
}

export interface LoraStackItem {
  id: string;
  name: string;
  fileName: string;
  weight: number;
  enabled: boolean;
  isTurbo?: boolean;
  targetSteps?: 4 | 8;
}

export interface ImageGenConfig {
  modelId: string;
  promptPrefix: string;
  negativePrefix: string;
  prompt: string;
  negativePrompt: string;
  comfyWorkflowPresetId: string;
  customComfyWorkflowJson: string | null;
  selectedServerModel: string;
  tagStyle: 'danbooru' | 'natural' | 'cinematic';
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  seed: number;
  seedLocked: boolean;
  img2imgDataUrl: string | null;
  denoisingStrength: number;
  livePreview: boolean;
  autoUpscale: boolean;
  upscaler: string;
  loras: LoraStackItem[];
  sampler: string;
  scheduler: string;
  hiresFix: {
    enabled: boolean;
    scale: number;
    steps: number;
    denoise: number;
  };
  advancedSampling: {
    imageCfgScale: string;
    distilledGuidance: string;
    eta: string;
    flowShift: string;
    timestepShift: string;
    customSigmas: string;
    extraArgs: string;
  };
  skipLayerGuidance: {
    enabled: boolean;
    scale: number;
    layers: string;
    start: number;
    end: number;
  };
  controlNet: {
    enabled: boolean;
    preprocessor: string;
    weight: number;
    imageDataUrl: string | null;
  };
  pulid: {
    idEmbedding: string;
    weight: string;
  };
  ditComponents: DitComponentsConfig;
  vaeTiling: {
    enabled: 'default' | 'on' | 'off';
    temporalTiling: 'default' | 'on' | 'off';
    overlap: string;
    relativeTileWidth: string;
    relativeTileHeight: string;
    extraArgs: string;
  };
}

export interface VideoGenConfig {
  modelId: string;
  mode: 't2v' | 'i2v';
  promptPrefix: string;
  prompt: string;
  negativePrompt: string;
  comfyWorkflowPresetId: string;
  selectedServerModel: string;
  sourceImageDataUrl: string | null;
  width: number;
  height: number;
  lengthFrames: number;
  fps: number;
  steps: number;
  cfgScale: number;
  seed: number;
  seedLocked: boolean;
  withAudio: boolean;
  sampler: string;
  scheduler: string;
  loras: LoraStackItem[];
  ditComponents: DitComponentsConfig;
}

export interface MediaQueueJob {
  id: string;
  type: 'image' | 'video';
  prompt: string;
  modelName: string;
  backend: 'forge' | 'comfyui' | 'sd.cpp' | 'local_preview';
  status: 'running' | 'waiting' | 'completed' | 'error';
  currentStep: number;
  totalSteps: number;
  errorMessage?: string;
  resultUrl?: string;
  width: number;
  height: number;
  seed: number;
  createdAt: string;
}

export interface GalleryItem {
  id: string;
  type: 'image' | 'video';
  mediaUrl: string;
  prompt: string;
  negativePrompt?: string;
  modelName: string;
  backend: 'forge' | 'comfyui' | 'sd.cpp' | 'local_preview' | 'imported';
  width: number;
  height: number;
  steps?: number;
  cfgScale?: number;
  seed: number;
  sampler?: string;
  loras?: Array<{ name: string; fileName: string; weight: number }>;
  favorite?: boolean;
  createdAt: string;
  timestamp: number;
}

export interface WorkflowNode {
  id: string;
  type: 'prompt' | 'loader' | 'lora' | 'sampler' | 'vae_tiling' | 'output';
  title: string;
  subtitle: string;
  x: number;
  y: number;
  accent: string;
  inputs: string[];
  outputs: string[];
  params: Record<string, string | number | boolean>;
}

export interface WorkflowEdge {
  id: string;
  fromNode: string;
  fromPort: string;
  toNode: string;
  toPort: string;
}

export type KvQuantType =
  | 'f32'
  | 'f16'
  | 'bf16'
  | 'q8_0'
  | 'q5_0'
  | 'q5_1'
  | 'q4_0'
  | 'q4_1'
  | 'iq4_nl';

export type HardwareBackend = 'none' | 'opencl' | 'vulkan' | 'qnn' | 'litert';

export interface BigMoeSettings {
  enabled: boolean;
  mode: 'auto' | 'manual';
  ramBudgetGB: number;
  ioMode: 'mmap' | 'direct_io';
  prefetchThreads: number;
  expertCacheLayers: number;
  tensorOverridePattern: string;
}

export interface EngineSettings {
  theme: 'dark' | 'light';
  // Unified Endpoint Connections (Local & Remote OpenAI-compatible such as OpenRouter)
  llmProvider: 'llama_cpp' | 'ollama' | 'openai_local' | 'gemini_free';
  useBuiltInFreeChat: boolean;
  llmBaseUrl: string;
  llmAccessToken: string;
  llmModelName: string;
  llmFetchedModels: string[];
  auxModelName: string;
  auxStatusEnabled: boolean;
  mediaBackend: 'forge' | 'comfyui' | 'sdcpp_lan';
  forgeUrl: string;
  forgeAccessToken: string;
  forgeFetchedModels: string[];
  forgeFetchedLoras: string[];
  comfyUrl: string;
  comfyAccessToken: string;
  comfyFetchedModels: string[];
  comfyFetchedLoras: string[];
  comfyFetchedVaes: string[];
  comfyFetchedClips: string[];
  comfyInstalledNodes: string[];
  comfyManagerAvailable: boolean;
  sdcppLanUrl: string;
  // RisuAI Card Persona & Custom UI Display
  userPersonaName: string;
  renderRisuCustomUi: boolean;
  // Model Hub & API Token Persistence (on-device encrypted IndexedDB vault, excluded from JSON backup exports)
  rememberTokens: boolean;
  hfToken: string;
  civitaiToken: string;
  // BigMoeOnEdge & LTM / Omni detailed engine controls
  bigMoe: BigMoeSettings;
  ltmRagEnabled: boolean;
  omniAudioEnabled: boolean;
  // LLM Sampling
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  typicalP: number;
  tfsZ: number;
  xtcProbability: number;
  xtcThreshold: number;
  // Repetition Control (DRY + Repeat Penalty)
  repeatPenalty: number;
  dryMultiplier: number;
  dryBase: number;
  dryAllowedLength: number;
  repeatPenaltyRange: number;
  dryPenaltyRange: number;
  // CPU & Memory
  contextSize: number;
  maxTokens: number;
  nThreads: number;
  nBatch: number;
  nUBatch: number;
  noMmap: boolean;
  cpuRepack: boolean;
  flashAttention: boolean;
  kvCacheQuant: KvQuantType;
  // Hardware Acceleration
  hardwareBackend: HardwareBackend;
  gpuOffloadLayers: number;
  visionBackend: 'none' | 'gpu' | 'npu';
  // Mobile 8-10GB Budget Optimization
  mobileStorageBudgetGB: number;
  sharedBaseReuse: boolean;
  aggressiveModelUnload: boolean;
  lowVramMode: boolean;
  // Prompt Formatting
  keepThinking: boolean;
  systemPromptStart: string;
  systemPromptEnd: string;
  stopStrings: string;
  inputPrefix: string;
  inputSuffix: string;
  contextPrefix: string;
  // Storage & Hub
  storageLocation: 'private' | 'shared_download';
  downloadSource: 'huggingface' | 'hf-mirror' | 'custom';
  customMirrorUrl: string;
  tagAutocomplete: boolean;
  showMatureHub: boolean;
  // Local Network Server (Nightmare style)
  lanApiEnabled: boolean;
  lanApiPort: number;
  lanApiToken: string;
  lanAllowBrowserCors: boolean;
}

export interface HubModelResult {
  id: string;
  source: 'huggingface' | 'civitai';
  name: string;
  author: string;
  downloads: number;
  likes: number;
  pipelineTag?: string;
  modelType?: string;
  baseModel?: string;
  versionName?: string;
  trainedWords?: string[];
  detectedFormat?: ModelFormat;
  tags: string[];
  previewUrl?: string | null;
  repoUrl: string;
  files: Array<{
    filename: string;
    sizeBytes: number | null;
    downloadUrl: string;
    format?: string;
    fp?: string;
  }>;
}
