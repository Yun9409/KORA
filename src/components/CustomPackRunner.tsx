import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, Images, RefreshCw, Square, X } from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type {
  CharacterCard,
  ChatMessage,
  ChatSession,
  EngineSettings,
  LocalModel,
  LtmMemoryNode,
  UserPersona,
} from '../types/studio';
import { loadWebAppBundleFromIdb } from '../utils/cartridgeStore';
import { buildLaylaBootstrapScript } from '../utils/laylaBridgeBootstrap';
import {
  BUILTIN_MANIFEST_VERSION,
  isVerifiedBuiltinLaylaApp,
  loadBuiltinLaylaBundle,
} from '../utils/laylaBuiltinApps';
import {
  createLaylaHostBridge,
  type LaylaHostBridgeController,
} from '../utils/laylaHostBridge';
import {
  buildLaylaSandboxedSrcDoc,
  loadLaylaBundleFromIdb,
  type LaylaMiniAppBundle,
} from '../utils/laylaMiniAppStore';
import { isSafeHttpUrl, normalizeUrl, sendLocalLlmChat } from '../utils/localBackends';
import { runWithLocalLlmLifecycle } from '../utils/onDeviceLifecycle';
import {
  exportActiveKoreanTagCsv,
  loadActiveKoreanTagDictionary,
} from '../data/koreanTagCsv';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { resolveEffectiveTheme } from '../utils/i18n';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';

interface CustomPackRunnerProps {
  pack: KoraCartridge;
  settings: EngineSettings;
  models?: LocalModel[];
  characters?: CharacterCard[];
  activeCharId?: string;
  sessionsByChar?: Record<string, ChatSession[]>;
  activeSessionByChar?: Record<string, string>;
  personas?: UserPersona[];
  activePersonaId?: string;
  ltmMemories?: LtmMemoryNode[];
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
  onOpenModelsApp: () => void;
  onOpenSettingsApp: () => void;
}

export const CustomPackRunner: React.FC<CustomPackRunnerProps> = ({
  pack,
  settings,
  models = [],
  characters = [],
  activeCharId = '',
  sessionsByChar = {},
  activeSessionByChar = {},
  personas = [],
  activePersonaId = '',
  ltmMemories = [],
  onUpsertLtmMemories,
  onDeleteLtmMemories,
  onUpdateCharacter,
  onAddCharacter,
  onSaveChatMessage,
  onUpdateSettings,
  onOpenModelsApp,
  onOpenSettingsApp,
}) => {
  const isNative = isNativeAndroidApp();
  const isLaylaMiniApp =
    pack.kind === 'custom_webapp' && pack.miniAppFormat === 'layla';
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const laylaBundleRef = useRef<LaylaMiniAppBundle | null>(null);
  const laylaBridgeRef = useRef<LaylaHostBridgeController | null>(null);
  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);
  const [laylaAllowSameOrigin, setLaylaAllowSameOrigin] = useState(false);
  const [loading, setLoading] = useState(pack.kind === 'custom_webapp');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [contextCharId, setContextCharId] = useState<string>('');
  const [laylaActivity, setLaylaActivity] = useState<{ active: boolean; label: string }>({
    active: false,
    label: '',
  });
  const [workerDiagError, setWorkerDiagError] = useState<string | null>(null);
  const [laylaGalleryPickerReq, setLaylaGalleryPickerReq] = useState<{
    requestId: string;
  } | null>(null);

  const rawNormalizedUrl = pack.endpointUrl ? normalizeUrl(pack.endpointUrl) : '';
  const normalizedUrl = (() => {
    if (!rawNormalizedUrl || !isSafeHttpUrl(rawNormalizedUrl)) return '';
    try {
      if (typeof window !== 'undefined' && new URL(rawNormalizedUrl).origin === window.location.origin) {
        return '';
      }
      return rawNormalizedUrl;
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    setContextCharId('');
    setWorkerDiagError(null);
    setLaylaGalleryPickerReq(null);
  }, [pack.id]);

  useEffect(() => {
    if (pack.kind !== 'custom_webapp') {
      laylaBundleRef.current = null;
      setLaylaAllowSameOrigin(false);
      setLoading(false);
      return;
    }
    let active = true;
    setLaylaAllowSameOrigin(false);
    setLoading(true);
    setErrorMsg(null);
    const loadApp = async () => {
      if (isLaylaMiniApp) {
        const isBuiltin = isVerifiedBuiltinLaylaApp(pack.id);
        let laylaBundle = await loadLaylaBundleFromIdb(pack.id);
        if (
          isBuiltin &&
          (!laylaBundle ||
            laylaBundle.manifestVersion !== BUILTIN_MANIFEST_VERSION ||
            !laylaBundle.staticBasePath)
        ) {
          laylaBundle = await loadBuiltinLaylaBundle(pack.id);
        } else if (!laylaBundle && isBuiltin) {
          laylaBundle = await loadBuiltinLaylaBundle(pack.id);
        }
        if (!laylaBundle) {
          const fallback = await loadWebAppBundleFromIdb(pack.id);
          if (fallback?.entryHtml) {
            laylaBundle = {
              packId: pack.id,
              slug: pack.id,
              metadata: { title: pack.name, tagline: pack.subtitle, description: pack.description },
              entryType: 'html',
              entryPath: pack.entryPath || 'index.html',
              entryHtml: fallback.entryHtml,
              files: {},
              updatedAt: fallback.updatedAt,
            };
          }
        }
        if (!active) return;
        if (!laylaBundle?.entryHtml) {
          setErrorMsg('Layla 미니앱 데이터를 찾을 수 없습니다. 앱 관리에서 다시 불러와 주세요.');
          return;
        }
        laylaBundleRef.current = laylaBundle;
        const isTrustedStaticBuiltin = isBuiltin && Boolean(laylaBundle.staticBasePath);
        const staticBaseUrl =
          isTrustedStaticBuiltin && laylaBundle.staticBasePath
            ? new URL(
                laylaBundle.staticBasePath.replace(/\/?$/, '/'),
                window.location.href
              ).href
            : undefined;
        setLaylaAllowSameOrigin(Boolean(staticBaseUrl));
        const bootstrap = buildLaylaBootstrapScript({
          bundledPaths: laylaBundle.bundledPaths || Object.keys(laylaBundle.files || {}),
          packId: pack.id,
          staticBaseUrl,
        });
        setHtmlDoc(buildLaylaSandboxedSrcDoc(laylaBundle, bootstrap, { staticBaseUrl }));
        return;
      }

      laylaBundleRef.current = null;
      setLaylaAllowSameOrigin(false);
      const bundle = await loadWebAppBundleFromIdb(pack.id);
      if (!active) return;
      if (!bundle?.entryHtml) {
        setErrorMsg('모듈 데이터를 찾을 수 없습니다. 모듈 관리에서 다시 불러와 주세요.');
      } else {
        setHtmlDoc(bundle.entryHtml);
      }
    };
    loadApp()
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : '팩 로드 중 오류가 발생했습니다.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pack.id, pack.kind, pack.name, pack.subtitle, pack.description, pack.entryPath, isLaylaMiniApp, reloadNonce]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const contextCharIdRef = useRef(contextCharId);
  contextCharIdRef.current = contextCharId || (activeCharId ? '' : '');
  const sessionsByCharRef = useRef(sessionsByChar);
  sessionsByCharRef.current = sessionsByChar;
  const activeSessionByCharRef = useRef(activeSessionByChar);
  activeSessionByCharRef.current = activeSessionByChar;
  const personasRef = useRef(personas);
  personasRef.current = personas;
  const activePersonaIdRef = useRef(activePersonaId);
  activePersonaIdRef.current = activePersonaId;
  const ltmMemoriesRef = useRef(ltmMemories);
  ltmMemoriesRef.current = ltmMemories;
  const onUpsertLtmRef = useRef(onUpsertLtmMemories);
  onUpsertLtmRef.current = onUpsertLtmMemories;
  const onDeleteLtmRef = useRef(onDeleteLtmMemories);
  onDeleteLtmRef.current = onDeleteLtmMemories;
  const onUpdateCharacterRef = useRef(onUpdateCharacter);
  onUpdateCharacterRef.current = onUpdateCharacter;
  const onAddCharacterRef = useRef(onAddCharacter);
  onAddCharacterRef.current = onAddCharacter;
  const onSaveChatMessageRef = useRef(onSaveChatMessage);
  onSaveChatMessageRef.current = onSaveChatMessage;
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;
  const onOpenModelsAppRef = useRef(onOpenModelsApp);
  onOpenModelsAppRef.current = onOpenModelsApp;
  const onOpenSettingsAppRef = useRef(onOpenSettingsApp);
  onOpenSettingsAppRef.current = onOpenSettingsApp;
  const llmConsentRef = useRef<'unknown' | 'granted' | 'denied'>('unknown');

  useEffect(() => {
    llmConsentRef.current = 'unknown';
  }, [pack.id]);

  // Layla SDK (`window.layla` / `ReactNativeWebView`) Host Bridge
  useEffect(() => {
    if (!isLaylaMiniApp) return;
    const controller = createLaylaHostBridge({
      packId: pack.id,
      getIframeWindow: () => iframeRef.current?.contentWindow || null,
      getBundle: () => laylaBundleRef.current,
      getSettings: () => settingsRef.current,
      getModels: () => modelsRef.current,
      getCharacters: () => charactersRef.current,
      getContextualSelection: () => {
        const cid = contextCharIdRef.current || null;
        if (!cid) return { characterId: null, sessionId: null };
        const sessions = sessionsByCharRef.current[cid] || [];
        const sid = activeSessionByCharRef.current[cid] || sessions[0]?.id || null;
        return { characterId: cid, sessionId: sid };
      },
      getSessionsByChar: () => sessionsByCharRef.current,
      getPersonas: () => personasRef.current,
      getActivePersonaId: () => activePersonaIdRef.current,
      getLtmMemories: () => ltmMemoriesRef.current,
      onUpsertLtmMemories: (nodes) => onUpsertLtmRef.current?.(nodes),
      onDeleteLtmMemories: (ids) => onDeleteLtmRef.current?.(ids),
      onUpdateCharacter: (card) => onUpdateCharacterRef.current?.(card),
      onAddCharacter: (card) => onAddCharacterRef.current?.(card),
      onSaveChatMessage: (charId, sessionId, msg, replaceMsgId) =>
        onSaveChatMessageRef.current?.(charId, sessionId, msg, replaceMsgId),
      onUpdateSettings: (patch) => onUpdateSettingsRef.current?.(patch),
      onActivityChange: (act) => setLaylaActivity(act),
    });
    laylaBridgeRef.current = controller;
    const onIframeDiagAndPicker = (ev: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || ev.source !== expectedWin) return;
      const d = ev.data as
        | {
            __koraLaylaWorkerDiag?: boolean;
            level?: string;
            message?: string;
            stack?: string;
            __koraLaylaPickGalleryImage?: boolean;
            requestId?: string;
          }
        | undefined;
      if (!d || typeof d !== 'object') return;
      if (d.__koraLaylaWorkerDiag) {
        const msg = String(d.message || 'ML worker error');
        console.error('[Layla MiniApp Worker Diag]', msg, d.stack || '');
        if (d.level === 'error') {
          setWorkerDiagError(msg);
        }
        return;
      }
      if (d.__koraLaylaPickGalleryImage) {
        setLaylaGalleryPickerReq({
          requestId: d.requestId || `layla-gal-${Date.now()}`,
        });
      }
    };
    window.addEventListener('message', controller.handleMessage);
    window.addEventListener('message', onIframeDiagAndPicker);
    return () => {
      window.removeEventListener('message', controller.handleMessage);
      window.removeEventListener('message', onIframeDiagAndPicker);
      controller.dispose();
      if (laylaBridgeRef.current === controller) {
        laylaBridgeRef.current = null;
      }
      setLaylaActivity({ active: false, label: '' });
    };
  }, [pack.id, isLaylaMiniApp, reloadNonce]);

  // Lightweight offline Kora Pack Bridge (`window.postMessage`) for local .zip / .kpack.json mini-apps
  useEffect(() => {
    if (pack.kind !== 'custom_webapp' || isLaylaMiniApp) return;
    const activeControllers = new Set<AbortController>();
    const recentCallTimestamps: number[] = [];
    const safeReply = (target: Window, payload: unknown) => {
      try {
        target.postMessage(payload, '*');
      } catch {
        // Ignore detached frame errors
      }
    };
    const onMessage = async (event: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || event.source !== expectedWin) return;
      const data = event.data as
        | {
            type?: string;
            requestId?: string;
            system?: string;
            messages?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
          }
        | undefined;
      if (!data?.type || !data.type.startsWith('kora:')) return;
      const source = expectedWin;
      const curSettings = settingsRef.current;

      if (data.type === 'kora:open-models') {
        onOpenModelsAppRef.current();
        return;
      }
      if (data.type === 'kora:open-settings') {
        onOpenSettingsAppRef.current();
        return;
      }
      if (data.type === 'kora:info') {
        safeReply(source, {
          type: 'kora:info:result',
          requestId: data.requestId,
          theme: resolveEffectiveTheme(curSettings.theme),
          themeMode: curSettings.theme,
          language: curSettings.language,
          runtime: curSettings.activeLlmRuntime,
          model: curSettings.llmModelName,
        });
        return;
      }
      if (data.type === 'kora:chat' && Array.isArray(data.messages)) {
        if (llmConsentRef.current === 'unknown') {
          const allowed = window.confirm(
            `커스텀 웹앱 모듈 "${pack.name}"이(가) Kora AI 모델 호출을 요청했습니다. 이 세션 동안 허용할까요?`
          );
          llmConsentRef.current = allowed ? 'granted' : 'denied';
        }
        if (llmConsentRef.current !== 'granted') {
          safeReply(source, {
            type: 'kora:chat:result',
            requestId: data.requestId,
            ok: false,
            error: '사용자가 커스텀 웹앱의 AI 모델 호출을 거부했습니다.',
          });
          return;
        }
        if (activeControllers.size >= 2) {
          safeReply(source, {
            type: 'kora:chat:result',
            requestId: data.requestId,
            ok: false,
            error: '동시 AI 요청 상한(2건)을 초과했습니다. 잠시 후 다시 시도해 주세요.',
          });
          return;
        }
        const now = Date.now();
        while (recentCallTimestamps.length > 0 && now - recentCallTimestamps[0] > 60_000) {
          recentCallTimestamps.shift();
        }
        if (recentCallTimestamps.length >= 20) {
          safeReply(source, {
            type: 'kora:chat:result',
            requestId: data.requestId,
            ok: false,
            error: '분당 AI 요청 횟수 제한(20회)을 초과했습니다.',
          });
          return;
        }
        recentCallTimestamps.push(now);

        const msgs = data.messages;
        const controller = new AbortController();
        activeControllers.add(controller);
        try {
          const latestSettings = settingsRef.current;
          const reply = await runWithLocalLlmLifecycle(latestSettings, modelsRef.current, () =>
            sendLocalLlmChat(latestSettings, data.system || '', msgs, controller.signal)
          );
          if (controller.signal.aborted) return;
          safeReply(source, {
            type: 'kora:chat:result',
            requestId: data.requestId,
            ok: true,
            text: reply.text,
            model: reply.model,
          });
        } catch (err) {
          if (controller.signal.aborted) return;
          safeReply(source, {
            type: 'kora:chat:result',
            requestId: data.requestId,
            ok: false,
            error: err instanceof Error ? err.message : '응답 생성 실패',
          });
        } finally {
          activeControllers.delete(controller);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      for (const c of activeControllers) {
        c.abort();
      }
      activeControllers.clear();
    };
  }, [pack.id, pack.kind, pack.name, isLaylaMiniApp]);

  const handleOpenNativeBrowser = async () => {
    if (!normalizedUrl) return;
    if (!isNative) return;
    try {
      const csvText = exportActiveKoreanTagCsv(loadActiveKoreanTagDictionary().entries);
      await KoraOnDevice.openWebUiBrowser({
        url: normalizedUrl,
        title: pack.name,
        desktopMode: pack.desktopMode ?? true,
        autoCapture: true,
        comfyUrl: settings.comfyBaseUrl || 'http://127.0.0.1:8188',
        forgeUrl: settings.forgeBaseUrl || 'http://127.0.0.1:7860',
        customUrl: normalizedUrl,
        koreanCsv: csvText,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '전용 브라우저 실행 실패');
    }
  };

  if (loading) {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
        <RefreshCw className="w-5 h-5 text-[#3B9EFF] animate-spin" />
        <p className="text-sm">{pack.name} 불러오는 중...</p>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="kora-studio-canvas flex-1 flex items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">{pack.name}</h2>
          <p className="text-xs text-rose-500 leading-relaxed">{errorMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {/* Slim Utility Bar */}
      <div className="kora-header shrink-0 flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
          <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
            {pack.kind === 'custom_endpoint' ? normalizedUrl : pack.subtitle}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isLaylaMiniApp && (
            <button
              type="button"
              onClick={() =>
                setLaylaGalleryPickerReq({ requestId: `quick-gal-${Date.now()}` })
              }
              className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
              title="KORA 통합 갤러리 이미지를 이 미니앱에 바로 전달합니다"
            >
              <Images className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              <span className="hidden sm:inline">KORA 갤러리</span>
            </button>
          )}
          {isLaylaMiniApp && laylaActivity.active && (
            <button
              type="button"
              onClick={() => laylaBridgeRef.current?.abortAll()}
              className="kora-press h-8 px-2.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              title="진행 중인 Layla 브릿지 요청 중단"
            >
              <Square className="w-3 h-3 fill-current" />
              <span className="max-w-[120px] truncate">{laylaActivity.label || '중단'}</span>
            </button>
          )}
          {isLaylaMiniApp && characters.length > 0 && (
            <select
              aria-label="Layla 실행 컨텍스트"
              value={contextCharId}
              onChange={(e) => {
                setContextCharId(e.target.value);
                setReloadNonce((n) => n + 1);
              }}
              className="kora-input h-8 max-w-[140px] px-2 rounded-lg text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="">독립 실행</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {pack.kind === 'custom_endpoint' && isNative && normalizedUrl && (
            <button
              type="button"
              onClick={() => void handleOpenNativeBrowser()}
              className="kora-btn-primary h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              전용 브라우저
            </button>
          )}
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="kora-btn-glass h-8 w-8 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center"
            aria-label="새로고침"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {workerDiagError && (
        <div className="shrink-0 px-3 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span className="truncate font-mono">ML Worker 진단: {workerDiagError}</span>
          <button
            type="button"
            onClick={() => setWorkerDiagError(null)}
            className="shrink-0 p-0.5 hover:opacity-75"
            aria-label="진단 닫기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {pack.kind === 'custom_webapp' && htmlDoc ? (
        <iframe
          ref={iframeRef}
          key={`${pack.id}-${reloadNonce}`}
          srcDoc={htmlDoc}
          title={pack.name}
          sandbox={
            isLaylaMiniApp && laylaAllowSameOrigin
              ? 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups'
              : 'allow-scripts allow-forms allow-downloads allow-modals allow-popups'
          }
          className="flex-1 w-full h-full border-0 bg-white dark:bg-[#0B0C0F]"
        />
      ) : normalizedUrl ? (
        <iframe
          key={`${pack.id}-${normalizedUrl}-${reloadNonce}`}
          src={normalizedUrl}
          title={pack.name}
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups"
          allow="clipboard-read; clipboard-write; fullscreen"
          className="flex-1 w-full h-full border-0 bg-[#0B0C0F]"
        />
      ) : (
        <div className="flex-1 flex items-center justify-center p-6 text-xs text-rose-500">
          허용되지 않는 엔드포인트 URL입니다. (http:// 또는 https:// 외부 주소만 지원)
        </div>
      )}

      {isLaylaMiniApp && (
        <UnifiedGalleryPickerModal
          isOpen={Boolean(laylaGalleryPickerReq)}
          onClose={() => setLaylaGalleryPickerReq(null)}
          onSelect={(item) => {
            const win = iframeRef.current?.contentWindow;
            if (win && item?.dataUrl) {
              win.postMessage(
                {
                  __koraLaylaGalleryImageSelected: true,
                  requestId: laylaGalleryPickerReq?.requestId,
                  dataUrl: item.dataUrl,
                  fileName: item.fileName || 'kora_gallery.png',
                  mimeType: item.mimeType || 'image/png',
                },
                '*'
              );
            }
            setLaylaGalleryPickerReq(null);
          }}
          title="KORA 갤러리에서 이미지 선택"
          subtitle={`${pack.name} 미니앱으로 선택한 이미지를 바로 전달합니다`}
          settings={settings}
        />
      )}
    </div>
  );
};
