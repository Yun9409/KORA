import type {
  ActiveLlmRuntime,
  CharacterCard,
  ChatMessage,
  ChatSession,
  EngineSettings,
  ImageBackendMode,
  LocalModel,
  LtmMemoryNode,
  UserPersona,
} from '../types/studio';
import {
  generateStudioImage,
  type ImageGenerationProgress,
} from './imageBackends';
import {
  probeImageDimensions,
  saveGalleryImageToIdb,
} from './imageGalleryIdb';
import { executeLaylaMiniAppSql } from './laylaMiniAppDb';
import {
  bytesToBase64,
  deleteMiniAppPrivateFileOrDir,
  guessLaylaAssetMime,
  listMiniAppPrivateDir,
  loadLaylaBundleAssetFromIdb,
  normalizeMiniAppRelativePath,
  readMiniAppPrivateFile,
  readMiniAppPrivateFileBlob,
  saveMiniAppPrivateFile,
  type LaylaMiniAppBundle,
} from './laylaMiniAppStore';
import {
  deleteTag as deleteDictionaryTag,
  ensureLaylaTagDictionaryLoaded,
  getTag as getDictionaryTag,
  getTagDictionaries,
  getTags as getDictionaryTags,
  searchTags as searchDictionaryTags,
  suggestTags as suggestDictionaryTags,
  upsertTag as upsertDictionaryTag,
  type LaylaImageGenTag,
} from './laylaTagDictionaryBridge';
import {
  sendLocalLlmChat,
  type LlmChatMessage,
  type SendLlmChatOptions,
} from './localBackends';
import { isNativeAndroidApp } from './nativeBridge';
import {
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  unloadAllLocalLlm,
} from './onDeviceLifecycle';

export interface LaylaHostBridgeOptions {
  packId: string;
  getIframeWindow: () => Window | null;
  getBundle: () => LaylaMiniAppBundle | null;
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  getCharacters: () => CharacterCard[];
  getContextualSelection: () => { characterId: string | null; sessionId: string | null };
  getSessionsByChar: () => Record<string, ChatSession[]>;
  getPersonas: () => UserPersona[];
  getActivePersonaId: () => string;
  getLtmMemories: () => LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  onUpdateCharacter?: (card: CharacterCard) => void;
  onAddCharacter?: (card: CharacterCard) => void;
  onSaveChatMessage?: (
    charId: string,
    sessionId: string,
    msg: ChatMessage,
    replaceMsgId?: string
  ) => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onActivityChange?: (activity: { active: boolean; label: string }) => void;
}

export interface LaylaHostBridgeController {
  handleMessage: (event: MessageEvent) => void;
  abortAll: () => void;
  dispose: () => void;
}

const ENGINE_LABELS = {
  DEFAULT: 'kora-default',
  LLAMA: 'llama.cpp (GGUF)',
  LITERT: 'LiteRT-LM',
  AICORE: 'AICore (Gemini Nano)',
  API: 'Remote API',
} as const;

function hashPositiveInt(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 2_000_000_000) + 1;
}

function stripReasoningAndToolCalls(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .trim();
}

function toLaylaCharacter(card: CharacterCard) {
  return {
    id: card.id,
    data: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: card.name || 'Character',
        description: card.description || '',
        personality: card.personality || '',
        scenario: card.scenario || '',
        first_mes: card.firstMessage || '',
        mes_example: card.mesExample || '',
        creator_notes: card.creatorNotes || '',
        system_prompt: card.systemPrompt || '',
        post_history_instructions: card.postHistoryInstructions || '',
        alternate_greetings: Array.isArray(card.alternateGreetings) ? card.alternateGreetings : [],
        tags: Array.isArray(card.tags) ? card.tags : [],
        creator: card.creator || 'KORA',
        character_version: card.version || '1.0',
        extensions: {
          ...(card.avatar ? { image: card.avatar } : {}),
        },
      },
    },
  };
}

function normalizeOpenAiContent(
  content: unknown,
  legacyImageBase64?: unknown
): { text: string; images: string[] } {
  const images: string[] = [];
  if (typeof legacyImageBase64 === 'string' && legacyImageBase64.startsWith('data:image/')) {
    images.push(legacyImageBase64);
  }
  if (typeof content === 'string') {
    return { text: content, images };
  }
  if (!Array.isArray(content)) {
    return { text: content === null || content === undefined ? '' : String(content), images };
  }
  const textParts: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const p = part as Record<string, unknown>;
    if (p.type === 'text' && typeof p.text === 'string') {
      textParts.push(p.text);
    } else if (p.type === 'image_url' && p.image_url && typeof p.image_url === 'object') {
      const url = (p.image_url as Record<string, unknown>).url;
      if (typeof url === 'string' && url.startsWith('data:image/')) {
        images.push(url);
      }
    }
  }
  return { text: textParts.join('\n'), images };
}

function buildToolSystemGuidance(tools: unknown): string {
  if (!Array.isArray(tools) || tools.length === 0) return '';
  const serialized = JSON.stringify(tools);
  return (
    `\n\n[Available Tools]\n` +
    `You may call functions by outputting one or more <tool_call>{"name":"...","arguments":{...},"tool_call_id":"call_1"}</tool_call> blocks.\n` +
    `Tool schemas:\n${serialized}`
  );
}

function buildNormalizedChatPayload(
  rawMessages: unknown[],
  tools?: unknown
): { systemInstruction: string; messages: LlmChatMessage[] } {
  const systemParts: string[] = [];
  const chatMessages: LlmChatMessage[] = [];

  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Record<string, unknown>;
    const role = String(msg.role || 'user').toLowerCase();
    const { text, images } = normalizeOpenAiContent(msg.content, msg.image_base64);

    if (role === 'system' || role === 'developer') {
      if (text.trim()) systemParts.push(text.trim());
      continue;
    }

    if (role === 'tool' || role === 'function') {
      const callId = typeof msg.tool_call_id === 'string' ? msg.tool_call_id : '';
      const header = callId ? `[Tool Result (${callId})]` : '[Tool Result]';
      chatMessages.push({
        role: 'user',
        content: `${header}\n${text}`,
        ...(images.length > 0 ? { images } : {}),
      });
      continue;
    }

    if (role === 'assistant') {
      let assistantText = text;
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        const blocks = msg.tool_calls
          .map((tc) => {
            if (!tc || typeof tc !== 'object') return '';
            const call = tc as Record<string, unknown>;
            const fn = (call.function || {}) as Record<string, unknown>;
            return `<tool_call>${JSON.stringify({
              name: fn.name || '',
              arguments: fn.arguments ?? '{}',
              tool_call_id: call.id || '',
            })}</tool_call>`;
          })
          .filter(Boolean)
          .join('\n');
        assistantText = assistantText ? `${assistantText}\n${blocks}` : blocks;
      }
      chatMessages.push({
        role: 'assistant',
        content: assistantText,
      });
      continue;
    }

    chatMessages.push({
      role: 'user',
      content: text,
      ...(images.length > 0 ? { images } : {}),
    });
  }

  const toolGuidance = buildToolSystemGuidance(tools);
  const systemInstruction = `${systemParts.join('\n\n')}${toolGuidance}`.trim();
  return { systemInstruction, messages: chatMessages };
}

function mapProgressPhase(
  rawPhase?: string
): 'preparing' | 'sampling' | 'upscaling' | 'refining' | 'decoding' | null {
  if (!rawPhase) return null;
  const lower = rawPhase.toLowerCase();
  if (lower.includes('준비') || lower.includes('전송') || lower.includes('요청') || lower.includes('loading')) {
    return 'preparing';
  }
  if (lower.includes('업스케일') || lower.includes('upscal')) return 'upscaling';
  if (lower.includes('디코') || lower.includes('decod')) return 'decoding';
  if (lower.includes('리파인') || lower.includes('refin')) return 'refining';
  return 'sampling';
}

export function createLaylaHostBridge(
  options: LaylaHostBridgeOptions
): LaylaHostBridgeController {
  let disposed = false;
  let engineOverride: string | null = null;
  let lastBridgeConversation: { systemInstruction: string; messages: LlmChatMessage[] } = {
    systemInstruction: '',
    messages: [],
  };

  const activeJobs = new Map<string, { controller: AbortController; kind: 'chat' | 'oob' | 'image' }>();
  const numericToLtmId = new Map<number, string>();
  const ltmIdToNumeric = new Map<string, number>();
  const numericToChatMsgKey = new Map<number, { charId: string; sessionId: string; msgId: string }>();
  const chatMsgIdToNumeric = new Map<string, number>();

  const postEvent = (event: string, data: unknown, id?: string) => {
    if (disposed) return;
    const win = options.getIframeWindow();
    if (!win) return;
    const envelope: Record<string, unknown> = { event, data };
    if (id) envelope.id = id;
    try {
      win.postMessage(JSON.stringify(envelope), '*');
    } catch {
      // Ignore detached iframe
    }
  };

  const postError = (message: string, id?: string) => {
    postEvent('on_error', { message }, id);
  };

  const updateActivity = () => {
    if (!options.onActivityChange) return;
    if (activeJobs.size === 0) {
      options.onActivityChange({ active: false, label: '' });
      return;
    }
    const first = Array.from(activeJobs.values())[0];
    const label =
      first.kind === 'image'
        ? '이미지 생성 중…'
        : first.kind === 'oob'
          ? '컨텍스트 분석 중…'
          : 'AI 응답 생성 중…';
    options.onActivityChange({ active: true, label });
  };

  const getAvailableInferenceEngines = (): string[] => {
    const settings = options.getSettings();
    const models = options.getModels();
    const isNative = isNativeAndroidApp();
    const engines: string[] = [ENGINE_LABELS.DEFAULT];
    if (
      isNative &&
      models.some((m) => m.category === 'llm' && Boolean(m.filePath) && (m.format === 'GGUF' || /\.gguf$/i.test(m.fileName)))
    ) {
      engines.push(ENGINE_LABELS.LLAMA);
    }
    if (
      isNative &&
      models.some((m) => m.category === 'llm' && Boolean(m.filePath) && (m.format === 'LITERT' || /\.(litertlm|task)$/i.test(m.fileName)))
    ) {
      engines.push(ENGINE_LABELS.LITERT);
    }
    if (isNative) {
      engines.push(ENGINE_LABELS.AICORE);
    }
    if (settings.llmBaseUrl.trim()) {
      engines.push(ENGINE_LABELS.API);
    }
    return engines;
  };

  const resolveEffectiveLlmSettings = (): EngineSettings => {
    const base = options.getSettings();
    if (!engineOverride || engineOverride === ENGINE_LABELS.DEFAULT) return base;
    let activeLlmRuntime: ActiveLlmRuntime = base.activeLlmRuntime;
    if (engineOverride === ENGINE_LABELS.LLAMA) activeLlmRuntime = 'llama_native';
    else if (engineOverride === ENGINE_LABELS.LITERT) activeLlmRuntime = 'litert_native';
    else if (engineOverride === ENGINE_LABELS.AICORE) activeLlmRuntime = 'aicore';
    else if (engineOverride === ENGINE_LABELS.API) activeLlmRuntime = 'api';
    return { ...base, activeLlmRuntime };
  };

  const resolvePersona = (characterId?: string | null): UserPersona => {
    const personas = options.getPersonas();
    const activeId = options.getActivePersonaId();
    const settings = options.getSettings();
    if (characterId) {
      const sessions = options.getSessionsByChar()[characterId] || [];
      const bindedId = sessions[0]?.bindedPersonaId;
      if (bindedId) {
        const bound = personas.find((p) => p.id === bindedId);
        if (bound) return bound;
      }
    }
    return (
      personas.find((p) => p.id === activeId) ||
      personas[0] || {
        id: 'persona-default',
        name: settings.userPersonaName || '사용자',
        memo: '',
        description: '',
        updatedAt: '',
      }
    );
  };

  const syncLtmMappings = (nodes: LtmMemoryNode[]): void => {
    const used = new Set<number>(numericToLtmId.keys());
    for (const node of nodes) {
      if (ltmIdToNumeric.has(node.id)) continue;
      const explicit = /^layla-mem-(\d+)$/.exec(node.id);
      let numId = explicit ? Number(explicit[1]) : hashPositiveInt(node.id);
      while (used.has(numId)) numId += 1;
      used.add(numId);
      numericToLtmId.set(numId, node.id);
      ltmIdToNumeric.set(node.id, numId);
    }
  };

  const toLaylaMemory = (node: LtmMemoryNode) => {
    syncLtmMappings([node]);
    const numericId = ltmIdToNumeric.get(node.id) ?? hashPositiveInt(node.id);
    const parsedTs = Date.parse(node.createdAt);
    const ts = Number.isFinite(parsedTs) ? parsedTs : Date.now();
    const charId =
      node.primaryCharId ||
      node.participants.find((p) => p.kind === 'char')?.id ||
      '';
    return {
      id: numericId,
      character_id: charId,
      session_id: node.sessionId || '',
      rawText: node.detail || node.sourceExcerpt || node.summary || '',
      timestamp: ts,
      summary: node.summary || node.title || null,
      knowledgeGraphJSON:
        node.interactions.length > 0 || node.keywords.length > 0
          ? JSON.stringify({
              interactions: node.interactions,
              participants: node.participants,
              keywords: node.keywords,
              emotion: node.emotion,
              importance: node.importance,
            })
          : null,
    };
  };

  const buildImageModelsList = () => {
    const s = options.getSettings();
    const isNative = isNativeAndroidApp();
    const makeEntry = (backend: ImageBackendMode, name: string, description: string) => ({
      id: `kora:${backend}`,
      name,
      description,
      capabilities: {
        negative_prompt: true,
        negative_prompt_needs_cfg: false,
        cfg: true,
        steps: true,
        scheduler: true,
        img2img:
          backend === 'sd' ||
          backend === 'comfyui' ||
          backend === 'forge' ||
          backend === 'nightmare',
        reference_images: false,
        use_gpu: backend === 'nightmare' || backend === 'sd',
        preview:
          backend === 'sd' ||
          backend === 'comfyui' ||
          backend === 'forge' ||
          backend === 'nightmare',
        transparent_output: false,
        size_range: { min: 256, max: 2048, step: 64 },
        size_presets: [
          { width: 512, height: 512 },
          { width: 768, height: 1024 },
          { width: 1024, height: 768 },
          { width: 1024, height: 1024 },
        ],
      },
      settings: {
        negative_prompt: s.imgNegativePrompt || null,
        width: s.imgWidth || 832,
        height: s.imgHeight || 1216,
        steps: s.imgSteps || 24,
        cfg: s.imgCfgScale ?? 5,
        seed: Number.isFinite(s.imgSeed) ? s.imgSeed : -1,
        scheduler: null,
        denoise_strength: s.imgDenoisingStrength ?? 0.65,
        use_gpu: true,
        show_preview: true,
        upscale: false,
      },
    });

    const candidates: Array<{ backend: ImageBackendMode; name: string; desc: string; enabled: boolean }> = [
      {
        backend: 'sd',
        name: s.sdModelName || 'Layla SD (Local Dream)',
        desc: 'KORA 기본 이미지 백엔드 (Local Dream / SDAPI)',
        enabled: isNative || Boolean(s.sdBaseUrl.trim()),
      },
      {
        backend: 'nightmare',
        name: s.nightmareModelName || 'Nightmare (On-Device)',
        desc: 'KORA Nightmare 로컬 이미지 엔진',
        enabled: isNative || Boolean(s.nightmareBaseUrl.trim()),
      },
      {
        backend: 'comfyui',
        name: s.comfyModelName || 'ComfyUI',
        desc: 'KORA 연결 ComfyUI 워크플로우',
        enabled: Boolean(s.comfyBaseUrl.trim()),
      },
      {
        backend: 'forge',
        name: s.forgeModelName || 'Forge / SD WebUI',
        desc: 'KORA 연결 Forge / A1111 API',
        enabled: Boolean(s.forgeBaseUrl.trim()),
      },
      {
        backend: 'novelai',
        name: s.novelAiModel || 'NovelAI',
        desc: 'KORA 연결 NovelAI 이미지 생성',
        enabled: Boolean(s.novelAiAccessToken.trim()),
      },
      {
        backend: 'openrouter',
        name: s.openRouterImageModel || 'OpenRouter Image',
        desc: 'KORA 연결 OpenRouter 멀티모달 이미지',
        enabled: Boolean(s.imageAccessToken.trim()),
      },
      {
        backend: 'custom_api',
        name: s.customImageApiModel || 'Custom Image API',
        desc: 'KORA 커스텀 이미지 엔드포인트',
        enabled: Boolean(s.customImageApiUrl.trim()),
      },
    ];

    const sorted = [...candidates].sort((a, b) =>
      a.backend === s.imageBackend ? -1 : b.backend === s.imageBackend ? 1 : 0
    );
    const baseEntries = sorted
      .filter((c) => c.enabled || c.backend === s.imageBackend)
      .map((c) => makeEntry(c.backend, c.name, c.desc));

    const sdModels = s.sdStudio?.models || [];
    for (const m of sdModels) {
      if (!m?.name) continue;
      if (m.name === s.sdModelName) continue;
      baseEntries.push(
        makeEntry('sd', m.name, `Local Dream 등록 모델 (${m.kind === 'dit' ? 'DiT' : m.kind})`)
      );
    }
    return baseEntries;
  };

  const handleChatCompletion = async (
    rawMessages: unknown[],
    tools: unknown,
    jobId: string | undefined
  ) => {
    const trackKey = jobId || `chat-${Date.now()}`;
    const controller = new AbortController();
    activeJobs.set(trackKey, { controller, kind: 'chat' });
    updateActivity();

    const normalized = buildNormalizedChatPayload(rawMessages, tools);
    lastBridgeConversation = normalized;

    let lastSentMsg = '';
    const emitRawSnapshot = (raw: string) => {
      if (!raw || raw === lastSentMsg) return;
      const delta = raw.startsWith(lastSentMsg) ? raw.slice(lastSentMsg.length) : raw;
      lastSentMsg = raw;
      if (delta) {
        postEvent('on_message', { msg: lastSentMsg, delta }, jobId);
      }
    };

    try {
      const effectiveSettings = resolveEffectiveLlmSettings();
      const persona = resolvePersona(options.getContextualSelection().characterId);
      const result = await runWithLocalLlmLifecycle(
        effectiveSettings,
        options.getModels(),
        () =>
          sendLocalLlmChat(
            effectiveSettings,
            normalized.systemInstruction,
            normalized.messages,
            controller.signal,
            persona.name,
            (update) => {
              const thinkBlock = update.thinking
                ? `<think>${update.thinking}${update.isThinking ? '' : '</think>'}`
                : '';
              emitRawSnapshot(`${thinkBlock}${update.content || ''}`);
            }
          ),
        { activityKind: 'llm', activityLabel: 'Layla 미니앱 LLM 추론 중…' }
      );

      const finalThink = result.thinking ? `<think>${result.thinking}</think>` : '';
      const finalRaw = `${finalThink}${result.text || ''}`;
      if (finalRaw && finalRaw !== lastSentMsg) {
        emitRawSnapshot(finalRaw);
      }
      lastBridgeConversation = {
        ...normalized,
        messages: [
          ...normalized.messages,
          { role: 'assistant', content: result.text || '' },
        ],
      };
      postEvent('on_message_end', { msg: lastSentMsg }, jobId);
    } catch (err) {
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAbort) {
        postEvent('on_message_end', { msg: lastSentMsg }, jobId);
      } else {
        postError(err instanceof Error ? err.message : 'LLM inference failed', jobId);
      }
    } finally {
      activeJobs.delete(trackKey);
      updateActivity();
    }
  };

  const handleOutOfBandMessage = async (
    data: Record<string, unknown>,
    jobId: string | undefined
  ) => {
    const message = typeof data.message === 'string' ? data.message : '';
    if (!message.trim()) {
      postError('send_out_of_band_message requires a non-empty message.', jobId);
      return;
    }

    const trackKey = jobId || `oob-${Date.now()}`;
    const controller = new AbortController();
    activeJobs.set(trackKey, { controller, kind: 'oob' });
    updateActivity();

    try {
      const imageBase64 =
        typeof data.image_base64 === 'string' && data.image_base64.startsWith('data:image/')
          ? data.image_base64
          : undefined;
      const jsonSchema =
        data.json_schema && typeof data.json_schema === 'object'
          ? (data.json_schema as Record<string, unknown>)
          : undefined;

      let baseSystem = lastBridgeConversation.systemInstruction;
      let baseMessages = [...lastBridgeConversation.messages];

      if (baseMessages.length === 0) {
        const ctx = options.getContextualSelection();
        if (ctx.characterId) {
          const char = options.getCharacters().find((c) => c.id === ctx.characterId);
          const sessions = options.getSessionsByChar()[ctx.characterId] || [];
          const sess =
            sessions.find((s) => s.id === ctx.sessionId) || sessions[0];
          if (char) {
            baseSystem = [char.systemPrompt, char.description, char.scenario]
              .filter(Boolean)
              .join('\n\n');
          }
          if (sess) {
            baseMessages = sess.messages
              .filter((m) => !m.disabled)
              .slice(-12)
              .map((m) => ({
                role: m.role,
                content: m.content,
              }));
          }
        }
      }

      const oobUserMsg: LlmChatMessage = {
        role: 'user',
        content: message,
        ...(imageBase64 ? { images: [imageBase64] } : {}),
      };

      const chatOpts: SendLlmChatOptions | undefined = jsonSchema
        ? { jsonMode: true, responseJsonSchema: JSON.stringify(jsonSchema) }
        : undefined;

      const effectiveSettings = resolveEffectiveLlmSettings();
      const persona = resolvePersona(options.getContextualSelection().characterId);

      const res = await runWithLocalLlmLifecycle(
        effectiveSettings,
        options.getModels(),
        () =>
          sendLocalLlmChat(
            effectiveSettings,
            baseSystem,
            [...baseMessages, oobUserMsg],
            controller.signal,
            persona.name,
            undefined,
            chatOpts
          ),
        { activityKind: 'llm', activityLabel: 'Layla 미니앱 보조 질의 중…' }
      );

      const cleaned = stripReasoningAndToolCalls(res.text || '');
      if (!cleaned) {
        postError('Empty out-of-band reply from model.', jobId);
        return;
      }
      postEvent('on_send_out_of_band_message_response', { msg: cleaned }, jobId);
    } catch (err) {
      postError(
        err instanceof Error ? err.message : 'Out-of-band generation failed',
        jobId
      );
    } finally {
      activeJobs.delete(trackKey);
      updateActivity();
    }
  };

  const handleGenerateImage = async (
    data: Record<string, unknown>,
    jobId: string | undefined
  ) => {
    const prompt = typeof data.prompt === 'string' ? data.prompt : '';
    if (!prompt.trim()) {
      postError('Image prompt must not be empty.', jobId);
      return;
    }
    if (Array.isArray(data.reference_images) && data.reference_images.length > 0) {
      postError(
        'reference_images is not supported by the active KORA image backend.',
        jobId
      );
      return;
    }

    const trackKey = jobId || `img-${Date.now()}`;
    const controller = new AbortController();
    activeJobs.set(trackKey, { controller, kind: 'image' });
    updateActivity();

    try {
      const base = options.getSettings();
      const requestedModelId = typeof data.model_id === 'string' ? data.model_id : '';
      let targetBackend: ImageBackendMode = base.imageBackend;
      if (requestedModelId.startsWith('kora:')) {
        const candidate = requestedModelId.slice(5) as ImageBackendMode;
        if (['sd', 'nightmare', 'comfyui', 'forge', 'novelai', 'openrouter', 'custom_api'].includes(candidate)) {
          targetBackend = candidate;
        }
      }

      const nextWidth =
        typeof data.width === 'number' && Number.isInteger(data.width) && data.width >= 256 && data.width <= 2048
          ? data.width
          : base.imgWidth;
      const nextHeight =
        typeof data.height === 'number' && Number.isInteger(data.height) && data.height >= 256 && data.height <= 2048
          ? data.height
          : base.imgHeight;
      const nextSteps =
        typeof data.steps === 'number' && Number.isInteger(data.steps) && data.steps > 0 && data.steps <= 150
          ? data.steps
          : base.imgSteps;
      const nextCfg =
        typeof data.cfg === 'number' && Number.isFinite(data.cfg) && data.cfg >= 0
          ? data.cfg
          : base.imgCfgScale;
      const nextSeed =
        typeof data.seed === 'number' && Number.isInteger(data.seed) && (data.seed === -1 || data.seed > 0)
          ? data.seed
          : base.imgSeed;
      const rawPrefix = typeof data.promptPrefix === 'string' ? data.promptPrefix.trim() : '';
      const effectivePrompt = rawPrefix ? `${rawPrefix}, ${prompt}` : prompt;
      const rawDenoise =
        typeof data.denoise_strength === 'number'
          ? data.denoise_strength
          : typeof data.denoiseStrength === 'number'
            ? data.denoiseStrength
            : undefined;
      const nextDenoise =
        typeof rawDenoise === 'number' && rawDenoise >= 0 && rawDenoise <= 1
          ? rawDenoise
          : base.imgDenoisingStrength;
      const nextNeg =
        typeof data.negative_prompt === 'string'
          ? data.negative_prompt
          : typeof data.negativePrompt === 'string'
            ? data.negativePrompt
            : base.imgNegativePrompt;
      const rawSampler = typeof data.sampler === 'string' && data.sampler.trim() ? data.sampler.trim() : '';
      const rawScheduler =
        typeof data.scheduler === 'string' && data.scheduler.trim() ? data.scheduler.trim() : '';
      const schedulerIsSamplerAlias =
        !rawSampler &&
        (rawScheduler.toLowerCase() === 'dpm' || rawScheduler.toLowerCase() === 'euler');
      const nextSampler = schedulerIsSamplerAlias
        ? rawScheduler.toLowerCase() === 'dpm'
          ? 'dpm++2m'
          : 'euler'
        : rawSampler || base.imgSampler;
      const nextScheduler = schedulerIsSamplerAlias
        ? base.imgScheduler
        : rawScheduler || base.imgScheduler;

      const effectiveSettings: EngineSettings = {
        ...base,
        imageBackend: targetBackend,
        imgWidth: nextWidth,
        imgHeight: nextHeight,
        imgSteps: nextSteps,
        imgCfgScale: nextCfg,
        imgSeed: nextSeed,
        imgSampler: nextSampler,
        imgScheduler: nextScheduler,
        imgDenoisingStrength: nextDenoise,
        imgNegativePrompt: nextNeg,
      };

      const initImage =
        typeof data.img2img_base64 === 'string' && data.img2img_base64.startsWith('data:image/')
          ? data.img2img_base64
          : undefined;

      const result = await runWithImageBackendLifecycle(
        effectiveSettings,
        () =>
          generateStudioImage(effectiveSettings, {
            prompt: effectivePrompt,
            negativePrompt: nextNeg,
            initImageDataUrl: initImage,
            comfyApplyGenerationParams: true,
            signal: controller.signal,
            onProgress: (p: ImageGenerationProgress) => {
              postEvent(
                'on_generate_image_progress',
                {
                  status: p.phase || 'Generating...',
                  steps: p.step ?? 0,
                  total_steps: p.totalSteps ?? nextSteps,
                  phase: mapProgressPhase(p.phase),
                  phase_step: p.step ?? 0,
                  phase_total: p.totalSteps ?? 0,
                  preview: data.show_preview ? (p.previewDataUrl ?? null) : null,
                },
                jobId
              );
            },
          }),
        {
          signal: controller.signal,
          activityLabel: 'Layla 미니앱 이미지 생성 중…',
        }
      );

      postEvent(
        'on_generate_image_response',
        {
          image_data_base64: result.dataUrl || null,
          model_id: `kora:${result.backend}`,
          settings: {
            negative_prompt: nextNeg || null,
            width: nextWidth,
            height: nextHeight,
            steps: nextSteps,
            cfg: nextCfg,
            seed: result.seed,
            scheduler: null,
            denoise_strength: nextDenoise,
            use_gpu: targetBackend === 'nightmare',
            show_preview: Boolean(data.show_preview),
            upscale: false,
          },
        },
        jobId
      );
    } catch (err) {
      postError(
        err instanceof Error ? err.message : 'Image generation failed',
        jobId
      );
    } finally {
      activeJobs.delete(trackKey);
      updateActivity();
    }
  };

  const dispatchBridgeCommand = async (rawPayload: string) => {
    let parsed: { cmd?: string; data?: unknown; id?: string };
    try {
      parsed = JSON.parse(rawPayload) as { cmd?: string; data?: unknown; id?: string };
    } catch {
      return;
    }
    const cmd = parsed?.cmd;
    const jobId = typeof parsed?.id === 'string' ? parsed.id : undefined;
    const dataObj =
      parsed?.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
        ? (parsed.data as Record<string, unknown>)
        : {};

    if (!cmd) return;

    try {
      switch (cmd) {
        case 'get_execution_context': {
          const ctx = options.getContextualSelection();
          const char = ctx.characterId
            ? options.getCharacters().find((c) => c.id === ctx.characterId) || null
            : null;
          postEvent(
            'on_get_execution_context_response',
            {
              app_version: '7.5.0-kora',
              character: char ? toLaylaCharacter(char) : null,
              session_id: char ? ctx.sessionId : null,
            },
            jobId
          );
          return;
        }

        case 'get_inference_engines': {
          postEvent(
            'on_get_inference_engines_response',
            { engines: getAvailableInferenceEngines() },
            jobId
          );
          return;
        }

        case 'set_inference_engine': {
          const requested =
            dataObj.engineName === null || dataObj.engineName === undefined
              ? null
              : String(dataObj.engineName);
          if (requested === null) {
            engineOverride = null;
            postEvent(
              'on_set_inference_engine_response',
              { success: true, engineName: null },
              jobId
            );
            return;
          }
          const available = getAvailableInferenceEngines();
          if (!available.includes(requested)) {
            engineOverride = null;
            postEvent(
              'on_set_inference_engine_response',
              { success: false, engineName: null },
              jobId
            );
            return;
          }
          engineOverride = requested;
          postEvent(
            'on_set_inference_engine_response',
            { success: true, engineName: requested },
            jobId
          );
          return;
        }

        case 'send_message': {
          const msgs = Array.isArray(parsed.data) ? parsed.data : [];
          await handleChatCompletion(msgs, undefined, jobId);
          return;
        }

        case 'send_message_v2': {
          let body: Record<string, unknown> = {};
          if (typeof parsed.data === 'string') {
            body = JSON.parse(parsed.data) as Record<string, unknown>;
          } else if (parsed.data && typeof parsed.data === 'object') {
            body = parsed.data as Record<string, unknown>;
          }
          const msgs = Array.isArray(body.messages) ? body.messages : [];
          await handleChatCompletion(msgs, body.tools, jobId);
          return;
        }

        case 'send_out_of_band_message': {
          await handleOutOfBandMessage(dataObj, jobId);
          return;
        }

        case 'cancel': {
          if (jobId && activeJobs.has(jobId)) {
            activeJobs.get(jobId)!.controller.abort();
          } else {
            for (const job of activeJobs.values()) {
              job.controller.abort();
            }
          }
          return;
        }

        case 'unload_model': {
          await unloadAllLocalLlm({ includeNightmare: true });
          postEvent('on_unload_model_response', null, jobId);
          return;
        }

        case 'get_image_generation_models': {
          postEvent(
            'on_get_image_generation_models_response',
            buildImageModelsList(),
            jobId
          );
          return;
        }

        case 'generate_image': {
          await handleGenerateImage(dataObj, jobId);
          return;
        }

        case 'get_memories': {
          const charId = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const offset = Math.max(0, Number(dataObj.offset) || 0);
          const limit = Math.max(0, dataObj.limit === undefined ? 10 : Number(dataObj.limit) || 0);
          const minTs = typeof dataObj.min_timestamp === 'number' ? dataObj.min_timestamp : null;
          const maxTs = typeof dataObj.max_timestamp === 'number' ? dataObj.max_timestamp : null;

          const allNodes = options.getLtmMemories();
          syncLtmMappings(allNodes);

          const filtered = allNodes
            .filter((node) => {
              if (!charId) return true;
              return (
                node.primaryCharId === charId ||
                node.participants.some((p) => p.id === charId)
              );
            })
            .map(toLaylaMemory)
            .filter((m) => {
              if (minTs !== null && m.timestamp < minTs) return false;
              if (maxTs !== null && m.timestamp > maxTs) return false;
              return true;
            })
            .sort((a, b) => b.timestamp - a.timestamp);

          postEvent(
            'on_get_memories_response',
            {
              character_id: charId,
              memories: filtered.slice(offset, offset + limit),
            },
            jobId
          );
          return;
        }

        case 'get_top_memories': {
          const charId = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const limit = Math.max(0, dataObj.limit === undefined ? 10 : Number(dataObj.limit) || 0);
          const allNodes = options.getLtmMemories();
          syncLtmMappings(allNodes);

          const ranked = allNodes
            .filter(
              (node) =>
                !charId ||
                node.primaryCharId === charId ||
                node.participants.some((p) => p.id === charId)
            )
            .map((node) => ({
              node,
              mem: toLaylaMemory(node),
              score: (node.pinned ? 1000 : 0) + (node.importance || 3) * 100,
            }))
            .sort((a, b) => b.score - a.score || b.mem.timestamp - a.mem.timestamp)
            .slice(0, limit)
            .sort((a, b) => b.mem.timestamp - a.mem.timestamp)
            .map((x) => x.mem);

          postEvent(
            'on_get_top_memories_response',
            { character_id: charId, memories: ranked },
            jobId
          );
          return;
        }

        case 'create_or_update_memories': {
          const inputMemories = Array.isArray(parsed.data) ? parsed.data : [];
          const existingNodes = options.getLtmMemories();
          syncLtmMappings(existingNodes);
          const existingById = new Map(existingNodes.map((n) => [n.id, n]));
          let nextNumId =
            Array.from(numericToLtmId.keys()).reduce((mx, v) => Math.max(mx, v), 0) + 1;

          const upsertedNodes: LtmMemoryNode[] = [];
          const returnedMemories: ReturnType<typeof toLaylaMemory>[] = [];
          let responseCharId = '';

          for (const raw of inputMemories) {
            if (!raw || typeof raw !== 'object') continue;
            const m = raw as Record<string, unknown>;
            const rawId = Number(m.id) || 0;
            const charId = typeof m.character_id === 'string' ? m.character_id : '';
            if (!responseCharId && charId) responseCharId = charId;
            const sessionId = typeof m.session_id === 'string' ? m.session_id : 'layla-miniapp';
            const rawText = typeof m.rawText === 'string' ? m.rawText : '';
            const summary = typeof m.summary === 'string' && m.summary.trim() ? m.summary.trim() : rawText.slice(0, 120);
            const ts = typeof m.timestamp === 'number' && m.timestamp > 0 ? m.timestamp : Date.now();
            const createdIso = new Date(ts).toISOString();

            let assignedNumId: number;
            let nodeId: string;
            if (rawId > 0 && numericToLtmId.has(rawId)) {
              assignedNumId = rawId;
              nodeId = numericToLtmId.get(rawId)!;
            } else {
              assignedNumId = rawId > 0 ? Math.floor(rawId) : nextNumId++;
              while (numericToLtmId.has(assignedNumId)) assignedNumId = nextNumId++;
              nodeId = `layla-mem-${assignedNumId}`;
              numericToLtmId.set(assignedNumId, nodeId);
              ltmIdToNumeric.set(nodeId, assignedNumId);
            }

            const prevNode = existingById.get(nodeId);
            const charObj = options.getCharacters().find((c) => c.id === charId);
            const safeSessionId =
              prevNode && (prevNode.sessionId === 'manual-solo' || prevNode.sessionId === 'imported')
                ? prevNode.sessionId
                : sessionId.trim() || 'imported';

            let parsedKg: {
              keywords?: string[];
              emotion?: string;
              importance?: 1 | 2 | 3 | 4 | 5;
              interactions?: LtmMemoryNode['interactions'];
            } = {};
            if (typeof m.knowledgeGraphJSON === 'string' && m.knowledgeGraphJSON.trim()) {
              try {
                const kg = JSON.parse(m.knowledgeGraphJSON) as Record<string, unknown>;
                if (kg && typeof kg === 'object') {
                  if (Array.isArray(kg.keywords)) {
                    parsedKg.keywords = kg.keywords.map(String).filter(Boolean).slice(0, 12);
                  }
                  if (typeof kg.emotion === 'string' && kg.emotion.trim()) {
                    parsedKg.emotion = kg.emotion.trim().slice(0, 24);
                  }
                  if (typeof kg.importance === 'number' && kg.importance >= 1 && kg.importance <= 5) {
                    parsedKg.importance = Math.round(kg.importance) as 1 | 2 | 3 | 4 | 5;
                  }
                  if (Array.isArray(kg.interactions)) {
                    parsedKg.interactions = kg.interactions as LtmMemoryNode['interactions'];
                  }
                }
              } catch {
                // Ignore malformed knowledgeGraphJSON
              }
            }

            const node: LtmMemoryNode = {
              id: nodeId,
              scope: prevNode?.scope ?? 'solo',
              sessionId: safeSessionId,
              sessionName: prevNode?.sessionName ?? 'Layla 미니앱 기억',
              ...(charId ? { primaryCharId: charId } : {}),
              turnRange: prevNode?.turnRange ?? [1, 1],
              title: summary.slice(0, 64) || '미니앱 기억',
              summary: summary || rawText || '기억',
              detail: rawText || summary || '',
              keywords: parsedKg.keywords ?? prevNode?.keywords ?? [],
              emotion: parsedKg.emotion ?? prevNode?.emotion ?? '담담함',
              importance: parsedKg.importance ?? prevNode?.importance ?? 3,
              participants:
                prevNode?.participants ??
                (charObj
                  ? [{ id: charObj.id, name: charObj.name, kind: 'char' }]
                  : charId
                    ? [{ id: charId, name: charId, kind: 'char' }]
                    : []),
              interactions: parsedKg.interactions ?? prevNode?.interactions ?? [],
              sourceExcerpt: rawText || summary || '',
              pinned: prevNode?.pinned ?? false,
              createdAt: createdIso,
            };

            upsertedNodes.push(node);
            returnedMemories.push({
              id: assignedNumId,
              character_id: charId,
              session_id: sessionId,
              rawText,
              timestamp: ts,
              summary: typeof m.summary === 'string' ? m.summary : null,
              knowledgeGraphJSON:
                typeof m.knowledgeGraphJSON === 'string' ? m.knowledgeGraphJSON : null,
            });
          }

          if (upsertedNodes.length > 0) {
            options.onUpsertLtmMemories?.(upsertedNodes);
          }

          postEvent(
            'on_create_or_update_memories_response',
            {
              character_id: responseCharId,
              memories: returnedMemories,
            },
            jobId
          );
          return;
        }

        case 'delete_memories': {
          const ids = dataObj.ids;
          if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'number' && Number.isInteger(x) && x > 0)) {
            postError('delete_memories expects an array of positive integer ids.', jobId);
            return;
          }
          const allNodes = options.getLtmMemories();
          syncLtmMappings(allNodes);
          const nodeById = new Map(allNodes.map((n) => [n.id, n]));
          const deletedNumericIds: number[] = [];
          const deletedNodeIds: string[] = [];
          const seen = new Set<number>();

          for (const numId of ids) {
            if (seen.has(numId)) continue;
            seen.add(numId);
            const nodeId = numericToLtmId.get(numId);
            const node = nodeId ? nodeById.get(nodeId) : undefined;
            if (!nodeId || !node) continue;
            // Protect KORA native pinned/manual-solo/imported memories from accidental deletion
            if (
              !nodeId.startsWith('layla-mem-') &&
              (node.pinned || node.sessionId === 'manual-solo' || node.sessionId === 'imported')
            ) {
              continue;
            }
            deletedNumericIds.push(numId);
            deletedNodeIds.push(nodeId);
            numericToLtmId.delete(numId);
            ltmIdToNumeric.delete(nodeId);
          }

          if (deletedNodeIds.length > 0) {
            options.onDeleteLtmMemories?.(deletedNodeIds);
          }

          postEvent(
            'on_delete_memories_response',
            { ids: deletedNumericIds },
            jobId
          );
          return;
        }

        case 'execute_sql': {
          const query = typeof dataObj.query === 'string' ? dataObj.query : '';
          const params = Array.isArray(dataObj.params) ? dataObj.params : [];
          const res = await executeLaylaMiniAppSql(options.packId, query, params);
          postEvent('on_execute_sql_response', res, jobId);
          return;
        }

        case 'save_file': {
          const filename = typeof dataObj.filename === 'string' ? dataObj.filename : '';
          const contentBase64 =
            typeof dataObj.content_base64 === 'string' ? dataObj.content_base64 : '';
          const share = Boolean(dataObj.share);
          const append = Boolean(dataObj.append);
          const res = await saveMiniAppPrivateFile(options.packId, filename, contentBase64, {
            share,
            append,
          });
          postEvent('on_save_file_response', res, jobId);
          return;
        }

        case 'read_file': {
          const filename = typeof dataObj.filename === 'string' ? dataObj.filename : '';
          let res = await readMiniAppPrivateFile(options.packId, filename);
          if (!res.content_base64) {
            const cleanPath = normalizeMiniAppRelativePath(filename, false);
            const bundle = options.getBundle();
            const inlineFile =
              bundle?.files[cleanPath] ||
              Object.entries(bundle?.files || {}).find(
                ([k]) => k.toLowerCase() === cleanPath.toLowerCase()
              )?.[1];
            const assetFile =
              inlineFile ||
              (await loadLaylaBundleAssetFromIdb(options.packId, cleanPath).catch(() => null)) ||
              (await fetchStaticBundleAsset(bundle, cleanPath));
            if (assetFile) {
              res = {
                filename: cleanPath,
                content_base64: `data:${assetFile.mime || 'application/octet-stream'};base64,${bytesToBase64(assetFile.bytes)}`,
              };
            }
          }
          postEvent('on_read_file_response', res, jobId);
          return;
        }

        case 'list_dir': {
          const dirPath = typeof dataObj.path === 'string' ? dataObj.path : '';
          const entries = await listMiniAppPrivateDir(options.packId, dirPath);
          postEvent('on_list_dir_response', entries, jobId);
          return;
        }

        case 'delete_file_or_dir': {
          const targetPath = typeof dataObj.path === 'string' ? dataObj.path : '';
          await deleteMiniAppPrivateFileOrDir(options.packId, targetPath);
          postEvent('on_delete_file_or_dir_response', null, jobId);
          return;
        }

        case 'get_characters': {
          const offset = Math.max(0, Number(dataObj.offset) || 0);
          const limit = Math.max(0, dataObj.limit === undefined ? 10 : Number(dataObj.limit) || 0);
          const chars = options.getCharacters().slice(offset, offset + limit).map(toLaylaCharacter);
          postEvent('on_get_characters_response', chars, jobId);
          return;
        }

        case 'get_character_image': {
          const charId = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const found = options.getCharacters().find((c) => c.id === charId);
          postEvent(
            'on_get_character_image_response',
            {
              character_id: charId,
              image_data_base64: found?.avatar || null,
            },
            jobId
          );
          return;
        }

        case 'update_character': {
          const charId = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const charData = (dataObj.character_data || {}) as Record<string, unknown>;
          const inner = (charData.data || charData) as Record<string, unknown>;
          const extensions = (inner.extensions || {}) as Record<string, unknown>;
          const existing = options.getCharacters().find((c) => c.id === charId);
          const portrait =
            typeof extensions.image === 'string' && extensions.image.startsWith('data:image/')
              ? extensions.image
              : existing?.avatar || '';

          if (existing) {
            const updated: CharacterCard = {
              ...existing,
              name: typeof inner.name === 'string' ? inner.name : existing.name,
              description:
                typeof inner.description === 'string' ? inner.description : existing.description,
              personality:
                typeof inner.personality === 'string' ? inner.personality : existing.personality,
              scenario: typeof inner.scenario === 'string' ? inner.scenario : existing.scenario,
              firstMessage:
                typeof inner.first_mes === 'string' ? inner.first_mes : existing.firstMessage,
              mesExample:
                typeof inner.mes_example === 'string' ? inner.mes_example : existing.mesExample,
              systemPrompt:
                typeof inner.system_prompt === 'string' ? inner.system_prompt : existing.systemPrompt,
              postHistoryInstructions:
                typeof inner.post_history_instructions === 'string'
                  ? inner.post_history_instructions
                  : existing.postHistoryInstructions,
              avatar: portrait,
            };
            options.onUpdateCharacter?.(updated);
            postEvent('on_update_character_response', { character_id: updated.id }, jobId);
            return;
          }

          const newId = charId && charId !== 'new-character' ? charId : `char-layla-${Date.now()}`;
          const created: CharacterCard = {
            id: newId,
            spec: 'chara_card_v2',
            name: typeof inner.name === 'string' && inner.name ? inner.name : '새 캐릭터',
            subtitle: 'Layla 미니앱 생성 캐릭터',
            creator: typeof inner.creator === 'string' ? inner.creator : 'Layla Mini-App',
            creatorNotes: typeof inner.creator_notes === 'string' ? inner.creator_notes : '',
            version: typeof inner.character_version === 'string' ? inner.character_version : '1.0',
            avatar: portrait,
            description: typeof inner.description === 'string' ? inner.description : '',
            personality: typeof inner.personality === 'string' ? inner.personality : '',
            scenario: typeof inner.scenario === 'string' ? inner.scenario : '',
            firstMessage: typeof inner.first_mes === 'string' ? inner.first_mes : '안녕하세요!',
            alternateGreetings: Array.isArray(inner.alternate_greetings)
              ? inner.alternate_greetings.map(String)
              : [],
            mesExample: typeof inner.mes_example === 'string' ? inner.mes_example : '',
            systemPrompt: typeof inner.system_prompt === 'string' ? inner.system_prompt : '',
            postHistoryInstructions:
              typeof inner.post_history_instructions === 'string'
                ? inner.post_history_instructions
                : '',
            tags: Array.isArray(inner.tags) ? inner.tags.map(String) : [],
            lorebook: [],
            regexScripts: [],
            assets: [],
            responseLang: '한국어',
            auxStatusMode: 'aux',
          };
          options.onAddCharacter?.(created);
          postEvent('on_update_character_response', { character_id: created.id }, jobId);
          return;
        }

        case 'get_persona': {
          const charId =
            typeof dataObj.character_id === 'string' ? dataObj.character_id : null;
          const persona = resolvePersona(charId);
          postEvent(
            'on_get_persona_response',
            {
              character_id: charId,
              persona: {
                name: persona.name,
                description: persona.description,
              },
            },
            jobId
          );
          return;
        }

        case 'get_chat_sessions': {
          const charId = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const offset = Math.max(0, Number(dataObj.offset) || 0);
          const limit = Math.max(0, dataObj.limit === undefined ? 10 : Number(dataObj.limit) || 0);
          const list = (options.getSessionsByChar()[charId] || [])
            .map((s) => {
              const last = s.messages[s.messages.length - 1];
              const ts = Date.parse(last?.createdAt || s.updatedAt || '');
              return {
                session_id: s.id,
                last_message_timestamp: Number.isFinite(ts) ? ts : Date.now(),
                last_message_content: last?.content || '',
              };
            })
            .sort((a, b) => b.last_message_timestamp - a.last_message_timestamp)
            .slice(offset, offset + limit);

          postEvent(
            'on_get_chat_sessions_response',
            { character_id: charId, sessions: list },
            jobId
          );
          return;
        }

        case 'get_chat_history': {
          const sessionId = typeof dataObj.session_id === 'string' ? dataObj.session_id : '';
          const offset = Math.max(0, Number(dataObj.offset) || 0);
          const limit = Math.max(0, dataObj.limit === undefined ? 10 : Number(dataObj.limit) || 0);
          let foundCharId = '';
          let foundSess: ChatSession | undefined;
          for (const [cid, list] of Object.entries(options.getSessionsByChar())) {
            const match = list.find((s) => s.id === sessionId);
            if (match) {
              foundCharId = cid;
              foundSess = match;
              break;
            }
          }
          const entries = (foundSess?.messages || [])
            .map((m, idx) => {
              let numId = chatMsgIdToNumeric.get(m.id);
              if (!numId) {
                numId = hashPositiveInt(`${sessionId}:${m.id}:${idx}`);
                chatMsgIdToNumeric.set(m.id, numId);
                numericToChatMsgKey.set(numId, {
                  charId: foundCharId,
                  sessionId,
                  msgId: m.id,
                });
              }
              const ts = Date.parse(m.createdAt || '');
              return {
                id: numId,
                character_id: m.role === 'user' ? 'user' : foundCharId,
                session_id: sessionId,
                timestamp: Number.isFinite(ts) ? ts : Date.now(),
                role: m.role,
                content: m.content,
                display_message: m.content,
                ...(m.attachedImage ? { image_base64: m.attachedImage } : {}),
              };
            })
            .reverse()
            .slice(offset, offset + limit);

          postEvent(
            'on_get_chat_history_response',
            { session_id: sessionId, messages: entries },
            jobId
          );
          return;
        }

        case 'save_chat_message': {
          const rawId = Number(dataObj.id) || 0;
          const sessionId = typeof dataObj.session_id === 'string' ? dataObj.session_id : '';
          const charIdField = typeof dataObj.character_id === 'string' ? dataObj.character_id : '';
          const displayMsg =
            typeof dataObj.display_message === 'string' ? dataObj.display_message : '';
          const llmMsg = typeof dataObj.message === 'string' ? dataObj.message : displayMsg;
          const ts =
            typeof dataObj.timestamp === 'number' && dataObj.timestamp > 0
              ? dataObj.timestamp
              : Date.now();
          const role: 'user' | 'assistant' = charIdField === 'user' ? 'user' : 'assistant';

          let targetCharId = role === 'assistant' ? charIdField : '';
          if (!targetCharId) {
            for (const [cid, list] of Object.entries(options.getSessionsByChar())) {
              if (list.some((s) => s.id === sessionId)) {
                targetCharId = cid;
                break;
              }
            }
          }
          if (!targetCharId) {
            targetCharId = options.getContextualSelection().characterId || '';
          }

          let replaceMsgId: string | undefined;
          let assignedId = rawId;
          if (rawId > 0) {
            const mapped = numericToChatMsgKey.get(rawId);
            if (!mapped) {
              postError(`Chat message ID ${rawId} not found.`, jobId);
              return;
            }
            replaceMsgId = mapped.msgId;
          } else {
            assignedId = hashPositiveInt(`${sessionId}:${Date.now()}:${Math.random()}`);
          }

          const newMsgId = replaceMsgId || `layla-msg-${assignedId}`;
          if (targetCharId && sessionId) {
            numericToChatMsgKey.set(assignedId, {
              charId: targetCharId,
              sessionId,
              msgId: newMsgId,
            });
            chatMsgIdToNumeric.set(newMsgId, assignedId);
            options.onSaveChatMessage?.(
              targetCharId,
              sessionId,
              {
                id: newMsgId,
                role,
                content: llmMsg,
                createdAt: new Date(ts).toISOString(),
              },
              replaceMsgId
            );
          }

          postEvent(
            'on_save_chat_message_response',
            {
              id: assignedId,
              session_id: sessionId,
              character_id: charIdField,
              display_message: displayMsg,
              message: llmMsg,
              timestamp: ts,
              content: llmMsg,
              role,
            },
            jobId
          );
          return;
        }

        case 'image_gen_tag_get_dictionaries': {
          postEvent('on_image_gen_tag_get_dictionaries_response', getTagDictionaries(), jobId);
          return;
        }

        case 'image_gen_tag_get_tags': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          await ensureLaylaTagDictionaryLoaded(fn);
          const res = getDictionaryTags(fn, {
            offset: typeof dataObj.offset === 'number' ? dataObj.offset : 0,
            limit: typeof dataObj.limit === 'number' ? dataObj.limit : 50,
            category: typeof dataObj.category === 'number' ? dataObj.category : null,
          });
          postEvent('on_image_gen_tag_get_tags_response', res, jobId);
          return;
        }

        case 'image_gen_tag_get_tag': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          const english = typeof dataObj.english === 'string' ? dataObj.english : '';
          await ensureLaylaTagDictionaryLoaded(fn);
          postEvent(
            'on_image_gen_tag_get_tag_response',
            { dictionary_filename: fn, tag: getDictionaryTag(fn, english) },
            jobId
          );
          return;
        }

        case 'image_gen_tag_upsert_tag': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          const tag = dataObj.tag as LaylaImageGenTag;
          const replacing = typeof dataObj.replacing === 'string' ? dataObj.replacing : null;
          await ensureLaylaTagDictionaryLoaded(fn);
          const saved = upsertDictionaryTag(fn, tag, replacing);
          postEvent(
            'on_image_gen_tag_upsert_tag_response',
            { dictionary_filename: fn, tag: saved },
            jobId
          );
          return;
        }

        case 'image_gen_tag_delete_tag': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          const english = typeof dataObj.english === 'string' ? dataObj.english : '';
          await ensureLaylaTagDictionaryLoaded(fn);
          const deleted = deleteDictionaryTag(fn, english);
          postEvent(
            'on_image_gen_tag_delete_tag_response',
            { dictionary_filename: fn, english, deleted },
            jobId
          );
          return;
        }

        case 'image_gen_tag_search_tags': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          const query = typeof dataObj.query === 'string' ? dataObj.query : '';
          await ensureLaylaTagDictionaryLoaded(fn);
          const res = searchDictionaryTags(fn, query, {
            mode: dataObj.mode === 'prefix' ? 'prefix' : 'name',
            offset: typeof dataObj.offset === 'number' ? dataObj.offset : 0,
            limit: typeof dataObj.limit === 'number' ? dataObj.limit : 50,
            category: typeof dataObj.category === 'number' ? dataObj.category : null,
          });
          postEvent('on_image_gen_tag_search_tags_response', res, jobId);
          return;
        }

        case 'image_gen_tag_suggest_tags': {
          const fn = typeof dataObj.dictionary_filename === 'string' ? dataObj.dictionary_filename : '';
          const query = typeof dataObj.query === 'string' ? dataObj.query : '';
          const limit = typeof dataObj.limit === 'number' ? dataObj.limit : 40;
          await ensureLaylaTagDictionaryLoaded(fn);
          const suggestions = suggestDictionaryTags(fn, query, { limit });
          postEvent(
            'on_image_gen_tag_suggest_tags_response',
            { dictionary_filename: fn, query, limit, suggestions },
            jobId
          );
          return;
        }

        case 'get_tts_voices': {
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          const rawVoices = synth?.getVoices ? synth.getVoices() : [];
          const voices = rawVoices.map((v) => ({
            id: v.voiceURI || v.name,
            type: 'web-speech',
            tags: v.lang ? [v.lang] : [],
            name: v.name,
          }));
          postEvent('on_get_tts_voices_response', { voices }, jobId);
          return;
        }

        case 'generate_voice': {
          const text = typeof dataObj.text === 'string' ? dataObj.text : '';
          const voiceId = typeof dataObj.ttsVoiceId === 'string' ? dataObj.ttsVoiceId : null;
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || !text.trim()) {
            postEvent('on_finished_speaking', null, jobId);
            return;
          }
          await new Promise<void>((resolve) => {
            try {
              synth.cancel();
              const utt = new SpeechSynthesisUtterance(text);
              if (voiceId) {
                const match = synth
                  .getVoices()
                  .find((v) => v.voiceURI === voiceId || v.name === voiceId);
                if (match) utt.voice = match;
              }
              utt.onend = () => resolve();
              utt.onerror = () => resolve();
              synth.speak(utt);
            } catch {
              resolve();
            }
          });
          postEvent('on_finished_speaking', null, jobId);
          return;
        }

        case 'stop_speaking': {
          if (typeof window !== 'undefined' && window.speechSynthesis) {
            window.speechSynthesis.cancel();
          }
          postEvent('on_finished_speaking', null, jobId);
          return;
        }

        case 'kora_get_sd_settings': {
          const s = options.getSettings();
          postEvent(
            'on_kora_sd_settings_response',
            {
              imageBackend: s.imageBackend,
              sdBaseUrl: s.sdBaseUrl,
              sdModelName: s.sdModelName,
              imgWidth: s.imgWidth,
              imgHeight: s.imgHeight,
              imgSteps: s.imgSteps,
              imgCfgScale: s.imgCfgScale,
              imgSampler: s.imgSampler,
              imgScheduler: s.imgScheduler,
              imgNegativePrompt: s.imgNegativePrompt,
              imgDenoisingStrength: s.imgDenoisingStrength,
            },
            jobId
          );
          return;
        }

        case 'kora_update_sd_settings': {
          const patch: Partial<EngineSettings> = {};
          if (typeof dataObj.sdBaseUrl === 'string') patch.sdBaseUrl = dataObj.sdBaseUrl.trim();
          if (typeof dataObj.sdModelName === 'string') patch.sdModelName = dataObj.sdModelName.trim();
          if (typeof dataObj.imgWidth === 'number' && dataObj.imgWidth >= 256 && dataObj.imgWidth <= 2048) {
            patch.imgWidth = Math.round(dataObj.imgWidth);
          }
          if (typeof dataObj.imgHeight === 'number' && dataObj.imgHeight >= 256 && dataObj.imgHeight <= 2048) {
            patch.imgHeight = Math.round(dataObj.imgHeight);
          }
          if (typeof dataObj.imgSteps === 'number' && dataObj.imgSteps >= 1 && dataObj.imgSteps <= 150) {
            patch.imgSteps = Math.round(dataObj.imgSteps);
          }
          if (typeof dataObj.imgCfgScale === 'number' && Number.isFinite(dataObj.imgCfgScale) && dataObj.imgCfgScale >= 0) {
            patch.imgCfgScale = dataObj.imgCfgScale;
          }
          if (typeof dataObj.imgSampler === 'string' && dataObj.imgSampler.trim()) {
            patch.imgSampler = dataObj.imgSampler.trim();
          }
          if (typeof dataObj.imgScheduler === 'string' && dataObj.imgScheduler.trim()) {
            patch.imgScheduler = dataObj.imgScheduler.trim();
          }
          if (typeof dataObj.imgNegativePrompt === 'string') {
            patch.imgNegativePrompt = dataObj.imgNegativePrompt;
          }
          if (
            typeof dataObj.imgDenoisingStrength === 'number' &&
            dataObj.imgDenoisingStrength >= 0 &&
            dataObj.imgDenoisingStrength <= 1
          ) {
            patch.imgDenoisingStrength = dataObj.imgDenoisingStrength;
          }
          if (
            typeof dataObj.imageBackend === 'string' &&
            ['sd', 'nightmare', 'comfyui', 'forge', 'openrouter', 'novelai', 'custom_api'].includes(
              dataObj.imageBackend
            )
          ) {
            patch.imageBackend = dataObj.imageBackend as ImageBackendMode;
          }
          if (Object.keys(patch).length > 0) {
            options.onUpdateSettings?.(patch);
          }
          const updated = { ...options.getSettings(), ...patch };
          postEvent(
            'on_kora_sd_settings_response',
            {
              imageBackend: updated.imageBackend,
              sdBaseUrl: updated.sdBaseUrl,
              sdModelName: updated.sdModelName,
              imgWidth: updated.imgWidth,
              imgHeight: updated.imgHeight,
              imgSteps: updated.imgSteps,
              imgCfgScale: updated.imgCfgScale,
              imgSampler: updated.imgSampler,
              imgScheduler: updated.imgScheduler,
              imgNegativePrompt: updated.imgNegativePrompt,
              imgDenoisingStrength: updated.imgDenoisingStrength,
            },
            jobId
          );
          return;
        }

        case 'kora_save_gallery_image': {
          const dataUrl = typeof dataObj.dataUrl === 'string' ? dataObj.dataUrl : '';
          if (!dataUrl.startsWith('data:image/')) {
            postError('kora_save_gallery_image requires a valid image dataUrl.', jobId);
            return;
          }
          const s = options.getSettings();
          const dims = await probeImageDimensions(dataUrl);
          const itemId = `layla-gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const rawBackend =
            typeof dataObj.backend === 'string' &&
            ['sd', 'nightmare', 'comfyui', 'forge', 'openrouter', 'novelai', 'custom_api'].includes(
              dataObj.backend
            )
              ? (dataObj.backend as ImageBackendMode)
              : s.imageBackend;
          await saveGalleryImageToIdb(
            {
              id: itemId,
              dataUrl,
              mediaType: 'image',
              prompt: typeof dataObj.prompt === 'string' ? dataObj.prompt : 'Layla 미니앱 이미지',
              negativePrompt:
                typeof dataObj.negativePrompt === 'string'
                  ? dataObj.negativePrompt
                  : s.imgNegativePrompt,
              width: dims.width,
              height: dims.height,
              steps: typeof dataObj.steps === 'number' ? dataObj.steps : s.imgSteps,
              cfgScale: typeof dataObj.cfgScale === 'number' ? dataObj.cfgScale : s.imgCfgScale,
              sampler: typeof dataObj.sampler === 'string' ? dataObj.sampler : s.imgSampler,
              seed: typeof dataObj.seed === 'number' ? dataObj.seed : -1,
              model: typeof dataObj.model === 'string' ? dataObj.model : s.sdModelName || rawBackend,
              backend: rawBackend,
              source: rawBackend === 'nightmare' ? 'nightmare' : 'webui',
              createdAt: new Date().toISOString(),
            },
            { force: true }
          );
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
            );
          }
          postEvent(
            'on_kora_save_gallery_image_response',
            { success: true, id: itemId, width: dims.width, height: dims.height },
            jobId
          );
          return;
        }

        default:
          postError(`Unsupported Layla command in KORA host: ${cmd}`, jobId);
      }
    } catch (err) {
      postError(err instanceof Error ? err.message : 'Host bridge error', jobId);
    }
  };

  const fetchStaticBundleAsset = async (
    bundle: LaylaMiniAppBundle | null,
    cleanPath: string
  ): Promise<{ mime: string; bytes: Uint8Array } | null> => {
    if (!bundle?.staticBasePath) return null;
    try {
      const base = bundle.staticBasePath.replace(/\/+$/, '');
      const res = await fetch(`${base}/${cleanPath}`);
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      const expectsHtml = /\.html?$/i.test(cleanPath);
      if (!expectsHtml && contentType.toLowerCase().includes('text/html')) {
        return null;
      }
      const buf = await res.arrayBuffer();
      return {
        mime: contentType.split(';')[0].trim() || guessLaylaAssetMime(cleanPath),
        bytes: new Uint8Array(buf),
      };
    } catch {
      return null;
    }
  };

  const handleAssetRequest = async (data: Record<string, unknown>) => {
    const win = options.getIframeWindow();
    if (!win) return;
    const requestId = String(data.requestId || '');
    const rawPath = String(data.path || '');
    try {
      const cleanPath = normalizeMiniAppRelativePath(rawPath, false);
      const bundle = options.getBundle();
      const inlineFile =
        bundle?.files[cleanPath] ||
        Object.entries(bundle?.files || {}).find(
          ([k]) => k.toLowerCase() === cleanPath.toLowerCase()
        )?.[1];
      let file: { mime: string; bytes: Uint8Array } | null =
        inlineFile ||
        (await loadLaylaBundleAssetFromIdb(options.packId, cleanPath).catch(() => null));
      if (!file) {
        const privateRec = await readMiniAppPrivateFileBlob(options.packId, cleanPath).catch(() => null);
        if (privateRec) {
          file = {
            mime: privateRec.mime,
            bytes: new Uint8Array(await privateRec.blob.arrayBuffer()),
          };
        }
      }
      if (!file) {
        file = await fetchStaticBundleAsset(bundle, cleanPath);
      }
      if (!file) {
        win.postMessage(
          {
            __koraLaylaAssetResponse: true,
            requestId,
            ok: false,
            error: `Asset not found: ${cleanPath}`,
          },
          '*'
        );
        return;
      }
      const copy = new Uint8Array(file.bytes.byteLength);
      copy.set(file.bytes);
      win.postMessage(
        {
          __koraLaylaAssetResponse: true,
          requestId,
          ok: true,
          mime: file.mime,
          buffer: copy.buffer,
        },
        '*',
        [copy.buffer]
      );
    } catch (err) {
      win.postMessage(
        {
          __koraLaylaAssetResponse: true,
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid asset path',
        },
        '*'
      );
    }
  };

  const handleMessage = (event: MessageEvent) => {
    if (disposed) return;
    const expectedWin = options.getIframeWindow();
    if (!expectedWin || event.source !== expectedWin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    const rec = data as Record<string, unknown>;
    if (rec.__koraLaylaAsset === true) {
      void handleAssetRequest(rec);
      return;
    }
    if (rec.__koraLaylaBridge === true && typeof rec.payload === 'string') {
      void dispatchBridgeCommand(rec.payload);
    }
  };

  const abortAll = () => {
    for (const job of activeJobs.values()) {
      job.controller.abort();
    }
    activeJobs.clear();
    updateActivity();
  };

  const dispose = () => {
    disposed = true;
    abortAll();
  };

  return {
    handleMessage,
    abortAll,
    dispose,
  };
}
