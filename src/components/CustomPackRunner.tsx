import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, Images, RefreshCw, Square } from 'lucide-react';
import { buildRonaBootstrapScript } from '../sdk/ronaBridgeBootstrap';
import {
  buildRonaSandboxedSrcDoc,
  loadRonaExtensionFromIdb,
  type RonaExtensionBundle,
} from '../sdk/ronaExtensionStore';
import {
  createRonaHostBridge,
  type RonaHostBridgeController,
} from '../sdk/ronaHostBridge';
import type { RonaGalleryItem, RonaNavigationTarget } from '../sdk/ronaSdkTypes';
import type { KoraCartridge } from '../types/cartridge';
import type {
  CharacterCard,
  EngineSettings,
  LocalModel,
  LtmMemoryNode,
  UserPersona,
} from '../types/studio';
import { loadWebAppBundleFromIdb } from '../utils/cartridgeStore';
import { isSafeHttpUrl, normalizeUrl } from '../utils/localBackends';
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
  sessionsByChar?: Record<
    string,
    Array<{
      id: string;
      messages: Array<{
        id: string;
        role: 'user' | 'assistant' | 'system';
        content: string;
        createdAt: string;
        disabled?: boolean;
      }>;
    }>
  >;
  activeSessionByChar?: Record<string, string>;
  personas?: UserPersona[];
  activePersonaId?: string;
  ltmMemories?: LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  onNavigate?: (target: RonaNavigationTarget) => void;
  onOpenMiniApp?: (extensionId: string) => boolean;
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
  onNavigate,
  onOpenMiniApp,
}) => {
  const isNative = isNativeAndroidApp();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bundleRef = useRef<RonaExtensionBundle | null>(null);
  const bridgeRef = useRef<RonaHostBridgeController | null>(null);
  const galleryPickerResolveRef = useRef<((item: RonaGalleryItem | null) => void) | null>(null);

  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);
  const [loading, setLoading] = useState(pack.kind === 'custom_webapp');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [contextCharId, setContextCharId] = useState<string>('');
  const [bridgeActivity, setBridgeActivity] = useState<{ active: boolean; label: string }>({
    active: false,
    label: '',
  });
  const [galleryPickerReq, setGalleryPickerReq] = useState<{
    title?: string;
    subtitle?: string;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<{
    message: string;
    tone: 'info' | 'success' | 'warning' | 'error';
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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
    setGalleryPickerReq(null);
    if (galleryPickerResolveRef.current) {
      galleryPickerResolveRef.current(null);
      galleryPickerResolveRef.current = null;
    }
  }, [pack.id]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (pack.kind !== 'custom_webapp') {
      bundleRef.current = null;
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    const loadApp = async () => {
      let extBundle = await loadRonaExtensionFromIdb(pack.id);
      if (!extBundle) {
        const legacyWebBundle = await loadWebAppBundleFromIdb(pack.id);
        if (legacyWebBundle?.entryHtml) {
          extBundle = {
            packId: pack.id,
            slug: pack.id,
            manifest: {
              schemaVersion: '1.0',
              id: pack.id,
              name: pack.name,
              tagline: pack.subtitle,
              description: pack.description,
              version: pack.version,
              author: pack.author,
            },
            entryType: 'html',
            entryPath: pack.entryPath || 'index.html',
            entryHtml: legacyWebBundle.entryHtml,
            files: {},
            updatedAt: legacyWebBundle.updatedAt,
          };
        }
      }
      if (!active) return;
      if (!extBundle?.entryHtml) {
        setErrorMsg('확장 팩 데이터를 찾을 수 없습니다. 앱 관리에서 다시 불러와 주세요.');
        return;
      }
      bundleRef.current = extBundle;
      const bootstrap = buildRonaBootstrapScript({
        extensionId: pack.id,
        bundledPaths: extBundle.bundledPaths || Object.keys(extBundle.files || {}),
      });
      setHtmlDoc(buildRonaSandboxedSrcDoc(extBundle, bootstrap));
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
  }, [pack.id, pack.kind, pack.name, pack.subtitle, pack.description, pack.version, pack.author, pack.entryPath, reloadNonce]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const activeCharIdRef = useRef(activeCharId);
  activeCharIdRef.current = activeCharId;
  const contextCharIdRef = useRef(contextCharId);
  contextCharIdRef.current = contextCharId;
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
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  const onOpenMiniAppRef = useRef(onOpenMiniApp);
  onOpenMiniAppRef.current = onOpenMiniApp;

  // RONA SDK (`window.rona`) Host Bridge
  useEffect(() => {
    if (pack.kind !== 'custom_webapp') return;
    const controller = createRonaHostBridge({
      packId: pack.id,
      getIframeWindow: () => iframeRef.current?.contentWindow || null,
      getBundle: () => bundleRef.current,
      getSettings: () => settingsRef.current,
      getModels: () => modelsRef.current,
      getCharacters: () => charactersRef.current,
      getActiveCharId: () => activeCharIdRef.current,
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
      onPickGalleryImage: (opts) =>
        new Promise<RonaGalleryItem | null>((resolve) => {
          if (galleryPickerResolveRef.current) {
            galleryPickerResolveRef.current(null);
          }
          galleryPickerResolveRef.current = resolve;
          setGalleryPickerReq({
            title: opts?.title,
            subtitle: opts?.subtitle,
          });
        }),
      onToast: (message, opts) => {
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        setToastMsg({ message, tone: opts?.tone || 'info' });
        toastTimerRef.current = window.setTimeout(() => {
          toastTimerRef.current = null;
          setToastMsg(null);
        }, Math.max(1500, Math.min(8000, opts?.durationMs || 3200)));
      },
      onNavigate: (target) => onNavigateRef.current?.(target),
      onOpenMiniApp: (extensionId) => onOpenMiniAppRef.current?.(extensionId) ?? false,
      onActivityChange: (act) => setBridgeActivity(act),
    });
    bridgeRef.current = controller;
    window.addEventListener('message', controller.handleMessage);
    return () => {
      window.removeEventListener('message', controller.handleMessage);
      controller.dispose();
      if (bridgeRef.current === controller) {
        bridgeRef.current = null;
      }
      setBridgeActivity({ active: false, label: '' });
    };
  }, [pack.id, pack.kind, reloadNonce]);

  const effectiveTheme = resolveEffectiveTheme(settings.theme);
  useEffect(() => {
    bridgeRef.current?.notifyThemeChanged(effectiveTheme);
  }, [effectiveTheme]);

  const handleOpenNativeBrowser = async () => {
    if (!normalizedUrl || !isNative) return;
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
        <RefreshCw className="w-5 h-5 text-[var(--kora-accent)] animate-spin" />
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
    <div className="kora-studio-canvas relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {/* Slim Utility Bar */}
      <div className="kora-header shrink-0 flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
          <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
            {pack.kind === 'custom_endpoint' ? normalizedUrl : pack.subtitle}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {pack.kind === 'custom_webapp' && (
            <button
              type="button"
              onClick={() => setGalleryPickerReq({})}
              className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
              title="RONA 통합 갤러리 열기"
            >
              <Images className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
              <span className="hidden sm:inline">갤러리</span>
            </button>
          )}
          {pack.kind === 'custom_webapp' && bridgeActivity.active && (
            <button
              type="button"
              onClick={() => bridgeRef.current?.abortAll()}
              className="kora-press h-8 px-2.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              title="진행 중인 RONA SDK 요청 중단"
            >
              <Square className="w-3 h-3 fill-current" />
              <span className="max-w-[120px] truncate">{bridgeActivity.label || '중단'}</span>
            </button>
          )}
          {pack.kind === 'custom_webapp' && characters.length > 0 && (
            <select
              aria-label="미니앱 실행 컨텍스트"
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

      {pack.kind === 'custom_webapp' && htmlDoc ? (
        <iframe
          ref={iframeRef}
          key={`${pack.id}-${reloadNonce}`}
          srcDoc={htmlDoc}
          title={pack.name}
          sandbox="allow-scripts allow-forms allow-downloads allow-modals allow-popups"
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

      {toastMsg && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4">
          <div className="kora-composer-bar px-4 py-2 rounded-full text-xs font-semibold text-slate-900 dark:text-white shadow-lg">
            {toastMsg.message}
          </div>
        </div>
      )}

      {pack.kind === 'custom_webapp' && (
        <UnifiedGalleryPickerModal
          isOpen={Boolean(galleryPickerReq)}
          onClose={() => {
            if (galleryPickerResolveRef.current) {
              galleryPickerResolveRef.current(null);
              galleryPickerResolveRef.current = null;
            }
            setGalleryPickerReq(null);
          }}
          onSelect={(item) => {
            const resolver = galleryPickerResolveRef.current;
            galleryPickerResolveRef.current = null;
            if (resolver) {
              resolver(
                item
                  ? {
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
                    }
                  : null
              );
            }
            setGalleryPickerReq(null);
          }}
          title={galleryPickerReq?.title || 'RONA 갤러리에서 이미지 선택'}
          subtitle={
            galleryPickerReq?.subtitle || `${pack.name} 미니앱으로 선택한 이미지를 전달합니다`
          }
          settings={settings}
        />
      )}
    </div>
  );
};
