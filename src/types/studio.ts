export type AppTab = 'home' | 'chat' | 'models' | 'settings';

export type ModelFormat =
  | 'GGUF'
  | 'LITERT'
  | 'SAFETENSORS'
  | 'QNN'
  | 'CKPT'
  | 'BIN'
  | 'gguf'
  | 'litert'
  | 'safetensors'
  | 'qnn';

export type QuantType =
  | 'Q4_K_M'
  | 'Q4_0'
  | 'Q5_K_M'
  | 'Q8_0'
  | 'IQ4_XS'
  | 'W4A16'
  | 'INT4'
  | 'FP16'
  | 'BF16';

export type ImageBaseArch =
  | 'LLM'
  | 'Flux 2 Klein 4B'
  | 'Flux 2 Klein 9B'
  | 'Flux 1 Dev/Schnell'
  | 'Krea 2'
  | 'MOSS'
  | 'Qwen Image'
  | 'Qwen Image 2.1'
  | 'Z-Image Turbo'
  | 'SDXL / Illustrious'
  | 'SDXL'
  | 'SD 1.5'
  | 'SD1.5'
  | 'Wan 2.2 Turbo'
  | 'Wan 2.2 14B'
  | 'LTX-2'
  | 'Neodragon'
  | 'MiniMax H3';

export type LocalLlmEngine = 'llama.cpp' | 'litert';

export interface LocalModel {
  id: string;
  name: string;
  fileName: string;
  /** Real Android filesystem path (e.g. /storage/emulated/0/Download/gemma-4-E2B-it-gpu.litertlm) */
  filePath?: string;
  category: 'llm' | 'image' | 'video' | 'lora';
  format: ModelFormat;
  engine: 'llama.cpp' | 'litert' | 'sd.cpp' | 'qnn' | 'forge' | 'comfyui';
  baseArch: ImageBaseArch;
  quantization: QuantType;
  sizeMB: number;
  originalSizeMB?: number;
  sharedBaseGroup?: string;
  addedAt: string;
  source: 'local' | 'huggingface' | 'civitai' | 'converted';
  thumbnail?: string;
  notes?: string;
  metadata?: {
    tensorCount?: number;
    architecture?: string;
    contextLength?: number;
  };
  turboLora?: {
    name: string;
    steps: 4 | 8;
    strength: number;
  };
}

export interface LorebookEntry {
  id: string;
  name: string;
  keys: string[];
  content: string;
  enabled: boolean;
  insertionOrder: number;
  caseSensitive?: boolean;
  selective?: boolean;
  secondaryKeys?: string[];
  constant?: boolean;
  alwaysActive?: boolean;
}

export interface UserPersona {
  id: string;
  name: string;
  /** Memo shown in UI picker to distinguish same-name personas; NEVER sent to LLM */
  memo: string;
  description: string;
  updatedAt: string;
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
  /** MIME type such as 'image/png', 'image/webp', 'audio/mpeg', 'video/webm' */
  type: string;
  ext?: string;
  dataUrl: string;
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

export interface CharacterCard {
  id: string;
  spec: 'charx' | 'chara_card_v3' | 'chara_card_v2' | 'risum';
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
  customModuleToggleSpec?: string;
  moduleToggles?: PresetToggle[];
  moduleToggleValues?: Record<string, string>;
  responseLang: '한국어' | 'English' | '日本語' | '简体中文';
  auxStatusMode: 'aux' | 'main' | 'off';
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

export type ActiveLlmRuntime = 'api' | 'llama_native' | 'litert_native';

export interface EngineSettings {
  theme: 'dark' | 'light';
  /** Which LLM runtime is currently selected for chat */
  activeLlmRuntime: ActiveLlmRuntime;
  /** Currently active local model id (when using llama_native or litert_native) */
  activeLocalModelId: string;
  /** Preferred LiteRT-LM accelerator backend */
  liteRtBackend: 'gpu' | 'cpu';

  // OpenRouter / Custom OpenAI-compatible API
  llmBaseUrl: string;
  llmModelName: string;
  llmAccessToken: string;
  llmFetchedModels: string[];
  rememberTokens: boolean;
  useBuiltInFreeChat: boolean;

  // RisuAI Chat Display & Persona
  userPersonaName: string;
  renderRisuCustomUi: boolean;

  // Sampling & Context Parameters
  contextSize: number;
  maxTokens: number;
  nThreads: number;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  repeatPenalty: number;
  repeatPenaltyRange: number;
  keepThinking: boolean;
  stopStrings: string;
}
