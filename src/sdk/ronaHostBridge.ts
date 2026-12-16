import type {
  ActiveLlmRuntime,
  CharacterCard,
  EngineSettings,
  ImageBackendMode,
  LocalModel,
  LtmMemoryNode,
  UserPersona,
} from '../types/studio';
import { resolveEffectiveTheme } from '../utils/i18n';
import { generateStudioImage } from '../utils/imageBackends';
import {
  loadGalleryImagesFromIdb,
  probeImageDimensions,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import { sendLocalLlmChat, type LlmChatMessage } from '../utils/localBackends';
import {
  isProtectedLtmNode,
  mergeOrInsertLtmNode,
  retrieveRelevantLtmNodes,
} from '../utils/ltmEngine';
import {
  describeImageWithMlKit,
  isMlKitFeatureUsable,
  listMlKitTtsVoices,
  speakWithMlKitTts,
  startMlKitStt,
  stopMlKitStt,
  stopMlKitTts,
} from '../utils/mlKitGenAiService';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import {
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
} from '../utils/onDeviceLifecycle';
import { resolveSdStudioSettings } from '../utils/sdStudioHelpers';
import {
  callIpc,
  consumePendingMiniAppLaunchPayload,
  emitBus,
  invokeServiceProvider,
  listServiceProviders,
  registerIpcEndpoint,
  registerServiceProvider,
  resolvePendingIpcReply,
  setPendingMiniAppLaunchPayload,
  subscribeBus,
  unregisterExtensionEndpoints,
  unregisterServiceProvider,
} from './ronaEventBus';
import {
  bytesToBase64,
  guessRonaAssetMime,
  loadRonaExtensionAssetFromIdb,
  normalizeExtensionRelativePath,
  ronaStorageGet,
  ronaStorageGetBlob,
  ronaStorageKeys,
  ronaStorageRemove,
  ronaStorageSet,
  ronaStorageSetBlob,
  type RonaExtensionBundle,
} from './ronaExtensionStore';
import {
  RONA_SDK_VERSION,
  type RonaGalleryItem,
  type RonaMemoryEntry,
  type RonaNavigationTarget,
  type RonaPermission,
  type RonaServiceDescriptor,
  type RonaWireAssetReq,
  type RonaWireRpcRequest,
} from './ronaSdkTypes';

export interface RonaHostBridgeOptions {
  packId: string;
  getIframeWindow: () => Window | null;
  getBundle: () => RonaExtensionBundle | null;
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  getCharacters: () => CharacterCard[];
  getActiveCharId: () => string;
  getContextualSelection: () => { characterId: string | null; sessionId: string | null };
  getSessionsByChar: () => Record<string, Array<{ id: string; messages: Array<{ id: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string; disabled?: boolean }> }>>;
  getPersonas: () => UserPersona[];
  getActivePersonaId: () => string;
  getLtmMemories: () => LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  onPickGalleryImage?: (opts?: { title?: string; subtitle?: string }) => Promise<RonaGalleryItem | null>;
  onToast?: (message: string, opts?: { tone?: 'info' | 'success' | 'warning' | 'error'; durationMs?: number }) => void;
  onNavigate?: (target: RonaNavigationTarget) => void;
  onOpenMiniApp?: (extensionId: string) => boolean;
  onActivityChange?: (activity: { active: boolean; label: string }) => void;
}

export interface RonaHostBridgeController {
  handleMessage: (event: MessageEvent) => void;
  notifyThemeChanged: (theme: 'light' | 'dark') => void;
  abortAll: () => void;
  dispose: () => void;
}

const ALL_CAPABILITIES: RonaPermission[] = [
  'llm',
  'images',
  'gallery',
  'memories',
  'characters',
  'models',
  'audio',
  'storage.shared',
  'ui',
  'ipc',
];

function toRonaMemory(node: LtmMemoryNode): RonaMemoryEntry {
  return {
    id: node.id,
    scope: node.scope,
    sessionId: node.sessionId,
    sessionName: node.sessionName,
    primaryCharId: node.primaryCharId,
    category: node.category,
    title: node.title,
    summary: node.summary,
    detail: node.detail,
    keywords: Array.isArray(node.keywords) ? node.keywords : [],
    emotion: node.emotion,
    importance: node.importance,
    pinned: node.pinned,
    protected: isProtectedLtmNode(node),
    createdAt: node.createdAt,
  };
}

function resolveRuntimeOverride(
  base: EngineSettings,
  runtime?: unknown
): EngineSettings {
  if (typeof runtime !== 'string' || runtime === 'auto') return base;
  const map: Record<string, ActiveLlmRuntime> = {
    llama: 'llama_native',
    litert: 'litert_native',
    aicore: 'aicore',
    api: 'api',
  };
  const mapped = map[runtime];
  return mapped ? { ...base, activeLlmRuntime: mapped } : base;
}

export function createRonaHostBridge(
  options: RonaHostBridgeOptions
): RonaHostBridgeController {
  let disposed = false;
  const activeControllers = new Map<string, { controller: AbortController; label: string }>();

  const postToIframe = (payload: unknown) => {
    if (disposed) return;
    const win = options.getIframeWindow();
    if (!win) return;
    try {
      win.postMessage(payload, '*');
    } catch {
      // Ignore detached iframe
    }
  };

  const updateActivity = () => {
    if (!options.onActivityChange) return;
    const entries = Array.from(activeControllers.values());
    if (entries.length === 0) {
      options.onActivityChange({ active: false, label: '' });
    } else {
      options.onActivityChange({ active: true, label: entries[0].label });
    }
  };

  const unregisterIpc = registerIpcEndpoint(options.packId, (req) => {
    postToIframe({
      __ronaIpcDeliver: true,
      callId: req.callId,
      senderId: req.senderId,
      mode: req.mode,
      target: req.target,
      params: req.params,
    });
  });

  const unsubscribeWildcardBus = subscribeBus(options.packId, '*', (env) => {
    postToIframe({
      __ronaEvent: true,
      kind: 'bus',
      topic: env.topic,
      senderId: env.senderId,
      payload: env.payload,
    });
  });

  // Register any manifest-declared service descriptors upfront
  const initialManifest = options.getBundle()?.manifest;
  if (Array.isArray(initialManifest?.providers)) {
    for (const p of initialManifest.providers) {
      if (p?.id) registerServiceProvider(options.packId, p);
    }
  }

  const resolvePersonaName = (): string => {
    const personas = options.getPersonas();
    const activeId = options.getActivePersonaId();
    return personas.find((p) => p.id === activeId)?.name || 'User';
  };

  const handleAssetRequest = async (req: RonaWireAssetReq) => {
    const cleanPath = normalizeExtensionRelativePath(req.path);
    const bundle = options.getBundle();
    const textFile = bundle?.files?.[cleanPath];
    if (textFile) {
      const bytes = new TextEncoder().encode(textFile.content);
      postToIframe({
        __ronaAssetRes: true,
        requestId: req.requestId,
        ok: true,
        mime: textFile.mime || guessRonaAssetMime(cleanPath),
        base64: bytesToBase64(bytes),
      });
      return;
    }
    const extAsset = await loadRonaExtensionAssetFromIdb(options.packId, cleanPath).catch(() => null);
    if (extAsset) {
      postToIframe({
        __ronaAssetRes: true,
        requestId: req.requestId,
        ok: true,
        mime: extAsset.mime || guessRonaAssetMime(cleanPath),
        base64: bytesToBase64(extAsset.bytes),
      });
      return;
    }
    postToIframe({
      __ronaAssetRes: true,
      requestId: req.requestId,
      ok: false,
      error: `Bundled asset not found: ${cleanPath}`,
    });
  };

  const executeRpc = async (req: RonaWireRpcRequest) => {
    const params = (req.params && typeof req.params === 'object'
      ? req.params
      : {}) as Record<string, unknown>;
    const sendOk = (result: unknown) => {
      postToIframe({ __ronaRpcRes: true, requestId: req.requestId, ok: true, result });
    };
    const sendErr = (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err || 'RONA SDK error');
      if (req.stream) {
        postToIframe({ __ronaStreamEnd: true, requestId: req.requestId, ok: false, error: message });
      } else {
        postToIframe({ __ronaRpcRes: true, requestId: req.requestId, ok: false, error: message });
      }
    };

    try {
      switch (req.method) {
        case 'info.get': {
          const s = options.getSettings();
          sendOk({
            appName: 'RONA',
            sdkVersion: RONA_SDK_VERSION,
            platform: isNativeAndroidApp() ? 'android' : 'web',
            theme: resolveEffectiveTheme(s.theme),
            themeMode: s.theme,
            language: s.language,
            extensionId: options.packId,
            capabilities: ALL_CAPABILITIES,
            launchPayload: consumePendingMiniAppLaunchPayload(options.packId),
          });
          return;
        }

        case 'llm.abort': {
          const targetId = typeof params.requestId === 'string' ? params.requestId : '';
          if (targetId && activeControllers.has(targetId)) {
            activeControllers.get(targetId)?.controller.abort();
            activeControllers.delete(targetId);
          } else {
            for (const entry of activeControllers.values()) entry.controller.abort();
            activeControllers.clear();
          }
          updateActivity();
          sendOk(null);
          return;
        }

        case 'llm.chat':
        case 'llm.stream': {
          const rawMessages = Array.isArray(params.messages) ? params.messages : [];
          const messages: LlmChatMessage[] = rawMessages
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
            .map((m) => ({
              role:
                m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
              content: typeof m.content === 'string' ? m.content : String(m.content ?? ''),
              ...(Array.isArray(m.images)
                ? { images: m.images.filter((x): x is string => typeof x === 'string') }
                : {}),
            }));
          const system = typeof params.system === 'string' ? params.system : '';
          const effSettings = resolveRuntimeOverride(options.getSettings(), params.runtime);
          const jsonSchema =
            params.jsonSchema && typeof params.jsonSchema === 'object'
              ? JSON.stringify(params.jsonSchema)
              : undefined;
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: 'RONA 미니앱 LLM 추론 중…' });
          updateActivity();

          let prevText = '';
          try {
            const res = await runWithLocalLlmLifecycle(
              effSettings,
              options.getModels(),
              () =>
                sendLocalLlmChat(
                  effSettings,
                  system,
                  messages,
                  controller.signal,
                  resolvePersonaName(),
                  req.stream
                    ? (upd) => {
                        const full = upd.content || '';
                        const delta = full.startsWith(prevText) ? full.slice(prevText.length) : full;
                        prevText = full;
                        postToIframe({
                          __ronaStreamChunk: true,
                          requestId: req.requestId,
                          chunk: {
                            delta,
                            text: full,
                            thinking: upd.thinking,
                            isThinking: upd.isThinking,
                            done: false,
                          },
                        });
                      }
                    : undefined,
                  jsonSchema ? { jsonMode: true, responseJsonSchema: jsonSchema } : undefined
                ),
              { activityKind: 'llm', activityLabel: 'RONA 미니앱 LLM 추론 중…' }
            );
            const finalPayload = {
              text: res.text || '',
              thinking: res.thinking,
              model: res.model,
              runtime: effSettings.activeLlmRuntime,
            };
            if (req.stream) {
              postToIframe({
                __ronaStreamEnd: true,
                requestId: req.requestId,
                ok: true,
                result: finalPayload,
              });
            } else {
              sendOk(finalPayload);
            }
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'llm.vision': {
          const prompt = typeof params.prompt === 'string' ? params.prompt : '';
          const images = Array.isArray(params.images)
            ? params.images.filter((x): x is string => typeof x === 'string')
            : [];
          const system = typeof params.system === 'string' ? params.system : '';
          const effSettings = resolveRuntimeOverride(options.getSettings(), params.runtime);
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: 'RONA 미니앱 비전 분석 중…' });
          updateActivity();

          try {
            if (
              effSettings.activeLlmRuntime === 'aicore' &&
              isNativeAndroidApp() &&
              images[0] &&
              isMlKitFeatureUsable('image_description', effSettings)
            ) {
              const desc = await describeImageWithMlKit({
                settings: effSettings,
                models: options.getModels(),
                imageDataUrl: images[0],
              });
              sendOk({ text: desc, model: 'AICore ImageDescription', runtime: 'aicore' });
              return;
            }
            const res = await runWithLocalLlmLifecycle(
              effSettings,
              options.getModels(),
              () =>
                sendLocalLlmChat(
                  effSettings,
                  system,
                  [{ role: 'user', content: prompt || '이미지를 설명해 주세요.', images }],
                  controller.signal,
                  resolvePersonaName()
                ),
              { activityKind: 'llm', activityLabel: 'RONA 미니앱 비전 분석 중…' }
            );
            sendOk({
              text: res.text || '',
              thinking: res.thinking,
              model: res.model,
              runtime: effSettings.activeLlmRuntime,
            });
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'images.listBackends': {
          const s = options.getSettings();
          const studio = resolveSdStudioSettings(s.sdStudio);
          const backends = [
            {
              id: 'sd',
              name: 'Lana (로컬 SD)',
              active: s.imageBackend === 'sd',
              kind: 'local',
              models: studio.models.map((m) => ({ id: m.id, name: m.name, kind: m.kind })),
            },
            { id: 'comfyui', name: 'ComfyUI', active: s.imageBackend === 'comfyui', kind: 'remote' },
            { id: 'forge', name: 'Forge / WebUI', active: s.imageBackend === 'forge', kind: 'remote' },
            { id: 'novelai', name: 'NovelAI', active: s.imageBackend === 'novelai', kind: 'remote' },
            { id: 'openrouter', name: 'OpenRouter Image', active: s.imageBackend === 'openrouter', kind: 'remote' },
            { id: 'custom_api', name: 'Custom Image API', active: s.imageBackend === 'custom_api', kind: 'remote' },
          ];
          sendOk(backends);
          return;
        }

        case 'images.generate': {
          const prompt = typeof params.prompt === 'string' ? params.prompt : '';
          if (!prompt.trim()) throw new Error('이미지 프롬프트가 비어 있습니다.');
          const base = options.getSettings();
          const validBackends: ImageBackendMode[] = [
            'sd',
            'comfyui',
            'forge',
            'novelai',
            'openrouter',
            'custom_api',
          ];
          const requestedBackend =
            typeof params.backend === 'string' && validBackends.includes(params.backend as ImageBackendMode)
              ? (params.backend as ImageBackendMode)
              : base.imageBackend;
          const effSettings: EngineSettings = {
            ...base,
            imageBackend: requestedBackend,
            ...(typeof params.width === 'number' ? { imgWidth: Math.round(params.width) } : {}),
            ...(typeof params.height === 'number' ? { imgHeight: Math.round(params.height) } : {}),
            ...(typeof params.steps === 'number' ? { imgSteps: Math.round(params.steps) } : {}),
            ...(typeof params.cfgScale === 'number' ? { imgCfgScale: params.cfgScale } : {}),
            ...(typeof params.seed === 'number' ? { imgSeed: Math.round(params.seed) } : {}),
            ...(typeof params.sampler === 'string' ? { imgSampler: params.sampler } : {}),
            ...(typeof params.scheduler === 'string' ? { imgScheduler: params.scheduler } : {}),
            ...(typeof params.negativePrompt === 'string' ? { imgNegativePrompt: params.negativePrompt } : {}),
            ...(typeof params.denoisingStrength === 'number'
              ? { imgDenoisingStrength: params.denoisingStrength }
              : {}),
          };

          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: 'RONA 미니앱 이미지 생성 중…' });
          updateActivity();

          try {
            const result = await runWithImageBackendLifecycle(
              effSettings,
              () =>
                generateStudioImage(effSettings, {
                  prompt,
                  negativePrompt:
                    typeof params.negativePrompt === 'string'
                      ? params.negativePrompt
                      : effSettings.imgNegativePrompt,
                  initImageDataUrl:
                    typeof params.initImageDataUrl === 'string' ? params.initImageDataUrl : undefined,
                  comfyApplyGenerationParams: true,
                  signal: controller.signal,
                  onProgress: (p) => {
                    postToIframe({
                      __ronaStreamChunk: true,
                      requestId: req.requestId,
                      chunk: {
                        phase: p.phase || 'Generating...',
                        step: p.step,
                        totalSteps: p.totalSteps,
                        percent: p.percent,
                        previewDataUrl: p.previewDataUrl,
                      },
                    });
                  },
                }),
              { signal: controller.signal, activityLabel: 'RONA 미니앱 이미지 생성 중…' }
            );

            let galleryItemId: string | undefined;
            if (params.saveToGallery && result.dataUrl) {
              const dims = await probeImageDimensions(result.dataUrl);
              galleryItemId = `rona-gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              await saveGalleryImageToIdb(
                {
                  id: galleryItemId,
                  dataUrl: result.dataUrl,
                  mediaType: 'image',
                  prompt,
                  negativePrompt: effSettings.imgNegativePrompt,
                  width: dims.width,
                  height: dims.height,
                  steps: effSettings.imgSteps,
                  cfgScale: effSettings.imgCfgScale,
                  sampler: effSettings.imgSampler,
                  seed: result.seed,
                  model: result.model,
                  backend: result.backend,
                  source: 'webui',
                  createdAt: new Date().toISOString(),
                },
                { force: true }
              );
              window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
            }

            sendOk({
              dataUrl: result.dataUrl,
              seed: result.seed,
              model: result.model,
              backend: result.backend,
              ...(galleryItemId ? { galleryItemId } : {}),
              ...(result.timingSummary ? { timingSummary: result.timingSummary } : {}),
            });
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'gallery.list': {
          const all = await loadGalleryImagesFromIdb();
          const offset = typeof params.offset === 'number' && params.offset > 0 ? Math.floor(params.offset) : 0;
          const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.floor(params.limit) : 50;
          sendOk(
            all.slice(offset, offset + limit).map((item) => ({
              id: item.id,
              dataUrl: item.dataUrl,
              mediaType: item.mediaType || 'image',
              prompt: item.prompt,
              negativePrompt: item.negativePrompt,
              width: item.width,
              height: item.height,
              model: item.model,
              backend: item.backend,
              seed: item.seed,
              createdAt: item.createdAt,
              fileName: item.fileName,
              mimeType: item.mimeType,
            }))
          );
          return;
        }

        case 'gallery.save': {
          const dataUrl = typeof params.dataUrl === 'string' ? params.dataUrl : '';
          if (!dataUrl.startsWith('data:image/')) {
            throw new Error('gallery.save requires a valid data:image/* dataUrl.');
          }
          const s = options.getSettings();
          const dims = await probeImageDimensions(dataUrl);
          const id = `rona-gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const validBackends: ImageBackendMode[] = [
            'sd',
            'comfyui',
            'forge',
            'novelai',
            'openrouter',
            'custom_api',
          ];
          const backend =
            typeof params.backend === 'string' && validBackends.includes(params.backend as ImageBackendMode)
              ? (params.backend as ImageBackendMode)
              : s.imageBackend;
          await saveGalleryImageToIdb(
            {
              id,
              dataUrl,
              mediaType: 'image',
              prompt: typeof params.prompt === 'string' ? params.prompt : 'RONA 미니앱 이미지',
              negativePrompt:
                typeof params.negativePrompt === 'string' ? params.negativePrompt : s.imgNegativePrompt,
              width: dims.width,
              height: dims.height,
              steps: typeof params.steps === 'number' ? params.steps : s.imgSteps,
              cfgScale: typeof params.cfgScale === 'number' ? params.cfgScale : s.imgCfgScale,
              sampler: typeof params.sampler === 'string' ? params.sampler : s.imgSampler,
              seed: typeof params.seed === 'number' ? params.seed : -1,
              model: typeof params.model === 'string' ? params.model : s.sdModelName || backend,
              backend,
              source: 'webui',
              createdAt: new Date().toISOString(),
            },
            { force: true }
          );
          window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
          sendOk({ id, width: dims.width, height: dims.height });
          return;
        }

        case 'gallery.pick': {
          if (!options.onPickGalleryImage) {
            sendOk(null);
            return;
          }
          const picked = await options.onPickGalleryImage({
            title: typeof params.title === 'string' ? params.title : undefined,
            subtitle: typeof params.subtitle === 'string' ? params.subtitle : undefined,
          });
          sendOk(picked);
          return;
        }

        case 'memories.list': {
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
          const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.floor(params.limit) : 100;
          const all = options.getLtmMemories();
          const filtered = sessionId ? all.filter((m) => m.sessionId === sessionId) : all;
          sendOk(filtered.slice(0, limit).map(toRonaMemory));
          return;
        }

        case 'memories.search': {
          const query = typeof params.query === 'string' ? params.query : '';
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
          const charId = typeof params.charId === 'string' ? params.charId : '';
          const maxHits =
            typeof params.maxHits === 'number' && params.maxHits > 0 ? Math.floor(params.maxHits) : 12;
          const hits = retrieveRelevantLtmNodes({
            memories: options.getLtmMemories(),
            query,
            sessionId,
            participantCharIds: charId ? [charId] : [],
            maxHits,
          });
          sendOk(hits.map(toRonaMemory));
          return;
        }

        case 'memories.add': {
          const title = typeof params.title === 'string' ? params.title.trim() : '';
          const summary = typeof params.summary === 'string' ? params.summary.trim() : '';
          if (!title || !summary) throw new Error('memories.add requires title and summary.');
          const importanceRaw = Number(params.importance ?? 3);
          const importance = (Math.min(5, Math.max(1, Math.round(importanceRaw || 3))) as 1 | 2 | 3 | 4 | 5);
          const newNode: LtmMemoryNode = {
            id: `ltm-ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            scope: params.scope === 'group' ? 'group' : 'solo',
            sessionId:
              typeof params.sessionId === 'string' && params.sessionId.trim()
                ? params.sessionId.trim()
                : `ext:${options.packId}`,
            sessionName:
              typeof params.sessionName === 'string' && params.sessionName.trim()
                ? params.sessionName.trim()
                : options.getBundle()?.manifest?.name || 'RONA 미니앱 기억',
            ...(typeof params.primaryCharId === 'string' && params.primaryCharId.trim()
              ? { primaryCharId: params.primaryCharId.trim() }
              : {}),
            turnRange: [0, 0],
            category:
              params.category === 'emotion' ||
              params.category === 'relationship' ||
              params.category === 'fact'
                ? params.category
                : 'event',
            title,
            summary,
            detail: typeof params.detail === 'string' && params.detail.trim() ? params.detail.trim() : summary,
            keywords: Array.isArray(params.keywords)
              ? params.keywords.filter((k): k is string => typeof k === 'string')
              : [],
            emotion: typeof params.emotion === 'string' ? params.emotion : '중립',
            importance,
            participants: [],
            interactions: [],
            sourceExcerpt: summary,
            pinned: Boolean(params.pinned),
            createdAt: new Date().toISOString(),
          };

          const existing = options.getLtmMemories();
          const { memories: mergedList, mergedWithId } = mergeOrInsertLtmNode(existing, newNode);
          const targetNode = mergedWithId
            ? mergedList.find((m) => m.id === mergedWithId) || newNode
            : newNode;
          options.onUpsertLtmMemories?.([targetNode]);
          sendOk({ memory: toRonaMemory(targetNode), ...(mergedWithId ? { mergedWithId } : {}) });
          return;
        }

        case 'memories.remove': {
          const id = typeof params.id === 'string' ? params.id : '';
          const target = options.getLtmMemories().find((m) => m.id === id);
          if (!target) {
            sendOk({ deleted: false, reason: 'not_found' });
            return;
          }
          if (isProtectedLtmNode(target)) {
            sendOk({ deleted: false, reason: 'protected_memory' });
            return;
          }
          options.onDeleteLtmMemories?.([id]);
          sendOk({ deleted: true });
          return;
        }

        case 'characters.list': {
          sendOk(
            options.getCharacters().map((c) => ({
              id: c.id,
              name: c.name,
              subtitle: c.subtitle,
              description: c.description,
              personality: c.personality,
              scenario: c.scenario,
              firstMessage: c.firstMessage,
              avatar: c.avatar,
              tags: c.tags,
            }))
          );
          return;
        }

        case 'characters.get': {
          const id = typeof params.id === 'string' ? params.id : '';
          const c = options.getCharacters().find((x) => x.id === id);
          sendOk(
            c
              ? {
                  id: c.id,
                  name: c.name,
                  subtitle: c.subtitle,
                  description: c.description,
                  personality: c.personality,
                  scenario: c.scenario,
                  firstMessage: c.firstMessage,
                  avatar: c.avatar,
                  tags: c.tags,
                }
              : null
          );
          return;
        }

        case 'characters.getActiveChat': {
          const ctx = options.getContextualSelection();
          const charId = ctx.characterId || options.getActiveCharId() || null;
          const char = charId ? options.getCharacters().find((c) => c.id === charId) || null : null;
          const sessions = charId ? options.getSessionsByChar()[charId] || [] : [];
          const sess = (ctx.sessionId ? sessions.find((s) => s.id === ctx.sessionId) : null) || sessions[0] || null;
          sendOk({
            characterId: char?.id || null,
            characterName: char?.name || null,
            sessionId: sess?.id || null,
            messages: (sess?.messages || [])
              .filter((m) => !m.disabled)
              .slice(-40)
              .map((m) => ({
                id: m.id,
                role: m.role,
                content: m.content,
                createdAt: m.createdAt,
              })),
          });
          return;
        }

        case 'models.list': {
          const s = options.getSettings();
          const sdStudio = resolveSdStudioSettings(s.sdStudio);
          const llmModels = options.getModels().map((m) => ({
            id: m.id,
            name: m.name,
            category: 'llm' as const,
            runtime: m.engine || s.activeLlmRuntime,
            active: s.llmModelName === m.name || s.llmModelName === m.fileName,
            downloaded: Boolean(m.filePath),
          }));
          const sdModels = sdStudio.models.map((m) => ({
            id: m.id,
            name: m.name,
            category: 'sd' as const,
            runtime: m.kind,
            active: sdStudio.selectedModelId === m.id || s.sdModelName === m.name,
            downloaded: Boolean(m.downloaded),
            tags: m.tags,
          }));
          sendOk([...llmModels, ...sdModels]);
          return;
        }

        case 'models.getStatus': {
          const s = options.getSettings();
          if (isNativeAndroidApp()) {
            const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
            sendOk({
              platform: 'android',
              activeLlmRuntime: s.activeLlmRuntime,
              activeImageBackend: s.imageBackend,
              llmRunning: Boolean(st?.llamaRunning),
              sdRunning: Boolean(st?.sdRunning),
              sdActiveBackend: st?.sdActiveBackend,
              hasLlamaBinary: Boolean(st?.hasLlamaBinary),
              hasSdBinary: Boolean(st?.hasSdBinary),
              hasLiteRt: Boolean(st?.hasLiteRtEngine),
            });
          } else {
            sendOk({
              platform: 'web',
              activeLlmRuntime: s.activeLlmRuntime,
              activeImageBackend: s.imageBackend,
            });
          }
          return;
        }

        case 'audio.listVoices': {
          const locale = typeof params.locale === 'string' ? params.locale : undefined;
          const s = options.getSettings();
          if (isNativeAndroidApp() && isMlKitFeatureUsable('text_to_speech', s)) {
            const voices = await listMlKitTtsVoices(locale);
            sendOk(voices);
            return;
          }
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          const voices = synth
            ? synth.getVoices().map((v) => ({
                voiceId: v.voiceURI || v.name,
                displayName: v.name,
                locale: v.lang,
              }))
            : [];
          sendOk(voices);
          return;
        }

        case 'audio.speak': {
          const text = typeof params.text === 'string' ? params.text : '';
          if (!text.trim()) {
            sendOk(null);
            return;
          }
          const s = options.getSettings();
          if (isNativeAndroidApp() && isMlKitFeatureUsable('text_to_speech', s)) {
            await speakWithMlKitTts({
              itemId: `rona-ext-${options.packId}`,
              text,
              settings: s,
              models: options.getModels(),
              locale: typeof params.locale === 'string' ? params.locale : undefined,
              voiceName: typeof params.voiceId === 'string' ? params.voiceId : undefined,
              speechRate: typeof params.rate === 'number' ? params.rate : undefined,
              pitch: typeof params.pitch === 'number' ? params.pitch : undefined,
            });
            sendOk(null);
            return;
          }
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          if (synth && typeof SpeechSynthesisUtterance !== 'undefined') {
            await new Promise<void>((resolve) => {
              synth.cancel();
              const utt = new SpeechSynthesisUtterance(text);
              if (typeof params.locale === 'string') utt.lang = params.locale;
              if (typeof params.rate === 'number') utt.rate = params.rate;
              if (typeof params.pitch === 'number') utt.pitch = params.pitch;
              if (typeof params.voiceId === 'string') {
                const match = synth
                  .getVoices()
                  .find((v) => v.voiceURI === params.voiceId || v.name === params.voiceId);
                if (match) utt.voice = match;
              }
              utt.onend = () => resolve();
              utt.onerror = () => resolve();
              synth.speak(utt);
            });
          }
          sendOk(null);
          return;
        }

        case 'audio.stopSpeaking': {
          await stopMlKitTts().catch(() => undefined);
          if (typeof window !== 'undefined' && window.speechSynthesis) {
            window.speechSynthesis.cancel();
          }
          sendOk(null);
          return;
        }

        case 'audio.listen': {
          const locale = typeof params.locale === 'string' ? params.locale : 'ko-KR';
          const s = options.getSettings();
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: '음성 인식 중…' });
          updateActivity();
          try {
            if (isNativeAndroidApp() && isMlKitFeatureUsable('speech_recognition', s)) {
              const transcript = await new Promise<string>((resolve, reject) => {
                let latest = '';
                const onAbort = () => {
                  void stopMlKitStt();
                  reject(new DOMException('Aborted', 'AbortError'));
                };
                controller.signal.addEventListener('abort', onAbort, { once: true });
                void startMlKitStt({
                  settings: s,
                  models: options.getModels(),
                  locale,
                  onPartial: (t) => { latest = t; },
                  onFinal: (t) => { latest = t; },
                  onCompleted: () => {
                    controller.signal.removeEventListener('abort', onAbort);
                    resolve(latest);
                  },
                  onError: (msg) => {
                    controller.signal.removeEventListener('abort', onAbort);
                    reject(new Error(msg));
                  },
                }).catch((e) => {
                  controller.signal.removeEventListener('abort', onAbort);
                  reject(e);
                });
              });
              sendOk({ text: transcript });
              return;
            }

            const w = window as unknown as {
              SpeechRecognition?: new () => {
                lang: string;
                interimResults: boolean;
                onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
                onerror: ((e: { error?: string }) => void) | null;
                onend: (() => void) | null;
                start: () => void;
                stop: () => void;
              };
              webkitSpeechRecognition?: new () => {
                lang: string;
                interimResults: boolean;
                onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
                onerror: ((e: { error?: string }) => void) | null;
                onend: (() => void) | null;
                start: () => void;
                stop: () => void;
              };
            };
            const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
            if (!RecCtor) {
              throw new Error('이 환경에서 음성 인식을 사용할 수 없습니다.');
            }
            const transcript = await new Promise<string>((resolve, reject) => {
              const rec = new RecCtor();
              rec.lang = locale;
              rec.interimResults = false;
              let settled = false;
              const onAbort = () => {
                if (settled) return;
                settled = true;
                try { rec.stop(); } catch {}
                reject(new DOMException('Aborted', 'AbortError'));
              };
              controller.signal.addEventListener('abort', onAbort, { once: true });
              rec.onresult = (ev) => {
                if (settled) return;
                settled = true;
                controller.signal.removeEventListener('abort', onAbort);
                const text = ev.results?.[0]?.[0]?.transcript || '';
                resolve(text);
              };
              rec.onerror = (ev) => {
                if (settled) return;
                settled = true;
                controller.signal.removeEventListener('abort', onAbort);
                reject(new Error(ev.error || 'Speech recognition failed'));
              };
              rec.onend = () => {
                if (!settled) {
                  settled = true;
                  controller.signal.removeEventListener('abort', onAbort);
                  resolve('');
                }
              };
              rec.start();
            });
            sendOk({ text: transcript });
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'storage.get': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          sendOk(await ronaStorageGet(options.packId, key, scope));
          return;
        }
        case 'storage.set': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          await ronaStorageSet(options.packId, key, params.value ?? null, scope);
          sendOk(null);
          return;
        }
        case 'storage.remove': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          await ronaStorageRemove(options.packId, key, scope);
          sendOk(null);
          return;
        }
        case 'storage.keys': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          sendOk(await ronaStorageKeys(options.packId, scope));
          return;
        }
        case 'storage.getBlob': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          sendOk(await ronaStorageGetBlob(options.packId, key, scope));
          return;
        }
        case 'storage.setBlob': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          const dataBase64 = typeof params.dataBase64 === 'string' ? params.dataBase64 : '';
          const mimeType = typeof params.mimeType === 'string' ? params.mimeType : 'application/octet-stream';
          await ronaStorageSetBlob(options.packId, key, dataBase64, mimeType, scope);
          sendOk(null);
          return;
        }

        case 'ui.toast': {
          const message = typeof params.message === 'string' ? params.message : '';
          if (message) {
            options.onToast?.(message, {
              tone:
                params.tone === 'success' || params.tone === 'warning' || params.tone === 'error'
                  ? params.tone
                  : 'info',
              durationMs: typeof params.durationMs === 'number' ? params.durationMs : undefined,
            });
          }
          sendOk(null);
          return;
        }

        case 'ui.navigate': {
          const target = typeof params.target === 'string' ? (params.target as RonaNavigationTarget) : null;
          if (target) options.onNavigate?.(target);
          sendOk(null);
          return;
        }

        case 'ui.openMiniApp': {
          const extId = typeof params.extensionId === 'string' ? params.extensionId : '';
          if (!extId) {
            sendOk(false);
            return;
          }
          setPendingMiniAppLaunchPayload(extId, params.launchPayload);
          const opened = options.onOpenMiniApp ? options.onOpenMiniApp(extId) : false;
          sendOk(opened);
          return;
        }

        case 'bus.emit': {
          const topic = typeof params.topic === 'string' ? params.topic : '';
          if (topic) emitBus(options.packId, topic, params.payload);
          sendOk(null);
          return;
        }

        case 'ipc.call': {
          const targetExtensionId =
            typeof params.targetExtensionId === 'string' ? params.targetExtensionId : '';
          const method = typeof params.method === 'string' ? params.method : '';
          const timeoutMs = typeof params.timeoutMs === 'number' ? params.timeoutMs : 15000;
          const res = await callIpc(options.packId, targetExtensionId, method, params.params, timeoutMs);
          sendOk(res);
          return;
        }

        case 'registry.registerProvider': {
          const svc = params as unknown as Omit<RonaServiceDescriptor, 'extensionId'>;
          if (!svc?.id || !svc?.capability || !svc?.name) {
            throw new Error('registry.registerProvider requires id, capability, and name.');
          }
          registerServiceProvider(options.packId, svc);
          sendOk(null);
          return;
        }

        case 'registry.unregisterProvider': {
          const id = typeof params.id === 'string' ? params.id : '';
          if (id) unregisterServiceProvider(options.packId, id);
          sendOk(null);
          return;
        }

        case 'registry.listProviders': {
          const cap = typeof params.capability === 'string' && params.capability ? params.capability : undefined;
          sendOk(listServiceProviders(cap));
          return;
        }

        case 'registry.invokeProvider': {
          const providerId = typeof params.providerId === 'string' ? params.providerId : '';
          const timeoutMs = typeof params.timeoutMs === 'number' ? params.timeoutMs : 15000;
          const res = await invokeServiceProvider(options.packId, providerId, params.params, timeoutMs);
          sendOk(res);
          return;
        }

        default:
          throw new Error(`Unsupported RONA SDK method: ${req.method}`);
      }
    } catch (err) {
      sendErr(err);
    }
  };

  return {
    handleMessage: (event: MessageEvent) => {
      if (disposed) return;
      const expectedWin = options.getIframeWindow();
      if (!expectedWin || event.source !== expectedWin) return;
      const data = event.data as Record<string, unknown> | undefined;
      if (!data || typeof data !== 'object') return;

      if (data.__ronaAbort === true) {
        const reqId = typeof data.requestId === 'string' ? data.requestId : '';
        if (reqId && activeControllers.has(reqId)) {
          activeControllers.get(reqId)?.controller.abort();
          activeControllers.delete(reqId);
        } else if (!reqId) {
          for (const entry of activeControllers.values()) entry.controller.abort();
          activeControllers.clear();
        }
        updateActivity();
        return;
      }

      if (data.__ronaIpcReply === true && typeof data.callId === 'string') {
        resolvePendingIpcReply(
          data.callId,
          Boolean(data.ok),
          data.result,
          typeof data.error === 'string' ? data.error : undefined
        );
        return;
      }

      if (
        data.__ronaAssetReq === true &&
        typeof data.requestId === 'string' &&
        typeof data.path === 'string'
      ) {
        void handleAssetRequest(data as unknown as RonaWireAssetReq);
        return;
      }

      if (
        data.__ronaRpc === true &&
        typeof data.requestId === 'string' &&
        typeof data.method === 'string'
      ) {
        void executeRpc(data as unknown as RonaWireRpcRequest);
      }
    },
    notifyThemeChanged: (theme: 'light' | 'dark') => {
      postToIframe({ __ronaEvent: true, kind: 'theme', payload: theme });
    },
    abortAll: () => {
      for (const entry of activeControllers.values()) {
        entry.controller.abort();
      }
      activeControllers.clear();
      updateActivity();
    },
    dispose: () => {
      disposed = true;
      for (const entry of activeControllers.values()) {
        entry.controller.abort();
      }
      activeControllers.clear();
      unregisterIpc();
      unsubscribeWildcardBus();
      unregisterExtensionEndpoints(options.packId);
      updateActivity();
    },
  };
}
