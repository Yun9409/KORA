import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, RefreshCw } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { registerGlobalFlushHook } from '../utils/studioPersistenceIdb';

interface RisuFullMiniAppProps {
  isActive?: boolean;
  settings: EngineSettings;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onOpenLiteChat: () => void;
}

interface RisuMeta {
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
}

const DEFAULT_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/KORA/releases/download/risu-latest/risu-version.json';

export const RisuFullMiniApp: React.FC<RisuFullMiniAppProps> = ({
  isActive = true,
  settings,
  onOpenLiteChat,
}) => {
  const isNative = isNativeAndroidApp();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prevActiveRef = useRef<boolean>(isActive);
  const prevLanguageRef = useRef<string | undefined>(settings.language);
  const checkingUpdateRef = useRef(false);
  const [bundleStatus, setBundleStatus] = useState<'checking' | 'ready' | 'missing'>(
    isNative ? 'ready' : 'checking'
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [updatePendingReload, setUpdatePendingReload] = useState(false);

  const flushRisuIframe = useCallback(() => {
    try {
      const win = iframeRef.current?.contentWindow as
        | (Window & { __koraFlushRisuDb?: () => void })
        | null
        | undefined;
      if (!win) return;
      if (typeof win.__koraFlushRisuDb === 'function') {
        win.__koraFlushRisuDb();
      }
      win.postMessage({ type: 'kora:flush-risu' }, window.location.origin);
    } catch {
      // Ignore cross-frame timing errors during reload
    }
  }, []);

  const syncRisuLanguage = useCallback(() => {
    const lang = settings.language || 'ko';
    try {
      window.localStorage.setItem('kora_app_language', lang);
    } catch {
      // Ignore
    }
    try {
      const win = iframeRef.current?.contentWindow as
        | (Window & { __koraSetRisuLanguage?: (l: string) => boolean })
        | null
        | undefined;
      if (!win) return;
      if (typeof win.__koraSetRisuLanguage === 'function') {
        win.__koraSetRisuLanguage(lang);
      }
      win.postMessage(
        { type: 'kora:set-language', language: lang },
        window.location.origin
      );
    } catch {
      // Ignore cross-frame timing errors during reload
    }
  }, [settings.language]);

  useEffect(() => {
    const prevLang = prevLanguageRef.current;
    prevLanguageRef.current = settings.language;
    syncRisuLanguage();
    if (prevLang !== undefined && prevLang !== settings.language) {
      flushRisuIframe();
      setReloadNonce((n) => n + 1);
    }
  }, [flushRisuIframe, settings.language, syncRisuLanguage]);

  useEffect(() => {
    return registerGlobalFlushHook(flushRisuIframe);
  }, [flushRisuIframe]);

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = isActive;
    if (wasActive && !isActive) {
      flushRisuIframe();
    }
  }, [flushRisuIframe, isActive]);

  const loadLocalRisuMeta = useCallback(async (): Promise<RisuMeta | null> => {
    let otaSha = '';
    let otaShort = '';
    let otaDate = '';
    let otaMsg = '';
    let otaBuilt = '';
    let hasOta = false;
    if (isNative) {
      try {
        const ota = await KoraOnDevice.getRisuOtaStatus();
        hasOta = Boolean(ota?.hasOtaOverride);
        otaSha = ota?.sha || '';
        otaShort = ota?.shortSha || '';
        otaDate = ota?.commitDate || '';
        otaMsg = ota?.commitMessage || '';
        otaBuilt = ota?.builtAt || '';
      } catch {
        // Ignore
      }
    }

    let meta: RisuMeta | null = null;
    try {
      const res = await fetch(`/risu/kora-risu-meta.json?t=${Date.now()}`, {
        method: 'GET',
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('json') || ct.includes('text')) {
          const parsed = (await res.json()) as Partial<RisuMeta>;
          if (parsed && parsed.sha) {
            meta = {
              sha: parsed.sha,
              shortSha: parsed.shortSha || parsed.sha.slice(0, 7),
              commitDate: parsed.commitDate || '',
              commitMessage: parsed.commitMessage || '',
              builtAt: parsed.builtAt || '',
            };
          }
        }
      }
    } catch {
      // Optional metadata file
    }

    if (!meta && hasOta && otaSha) {
      meta = {
        sha: otaSha,
        shortSha: otaShort || otaSha.slice(0, 7),
        commitDate: otaDate,
        commitMessage: otaMsg,
        builtAt: otaBuilt,
      };
    }

    return meta;
  }, [isNative]);

  const checkSilentRisuOta = useCallback(async () => {
    if (!isNative || checkingUpdateRef.current) return;
    checkingUpdateRef.current = true;

    try {
      const meta = await loadLocalRisuMeta();
      const currentSha = meta?.sha || '';

      let latestSha = '';
      try {
        const ghRes = await fetch(
          'https://api.github.com/repos/kwaroran/RisuAI/commits/main',
          {
            method: 'GET',
            headers: { Accept: 'application/vnd.github+json' },
          }
        );
        if (ghRes.ok) {
          const ghData = (await ghRes.json()) as { sha?: string };
          if (ghData?.sha) {
            latestSha = ghData.sha;
          }
        }
      } catch {
        // Offline or GitHub API rate-limited
      }

      const hasUpstreamNewer =
        Boolean(latestSha && currentSha) &&
        latestSha.toLowerCase() !== currentSha.toLowerCase();

      const manifestUrl = (
        settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL
      ).trim();

      if (manifestUrl && (hasUpstreamNewer || !currentSha)) {
        try {
          const otaRes = await KoraOnDevice.installRisuOtaFromUrl({
            manifestUrl,
            currentSha,
            force: false,
          });
          if (otaRes.updated) {
            setUpdatePendingReload(true);
          }
        } catch {
          // Ignore silent OTA fetch errors
        }
      }
    } finally {
      checkingUpdateRef.current = false;
    }
  }, [isNative, loadLocalRisuMeta, settings.risuOtaManifestUrl]);

  useEffect(() => {
    let active = true;
    if (!isNative) {
      fetch('/risu/index.html', { method: 'GET' })
        .then(async (res) => {
          if (!active) return;
          const ct = res.headers.get('content-type') || '';
          const text = await res.text();
          // Vite SPA dev fallback returns Kora Studio's own index.html; verify RisuAI marker
          const isRealRisu =
            res.ok &&
            ct.includes('text/html') &&
            (text.includes('kora-risu-bridge.js') || text.includes('Loading Risuai'));
          setBundleStatus(isRealRisu ? 'ready' : 'missing');
        })
        .catch(() => {
          if (active) setBundleStatus('missing');
        });
    }
    return () => {
      active = false;
    };
  }, [isNative, reloadNonce]);

  // Run silent OTA update check in the background when enabled
  useEffect(() => {
    if (bundleStatus !== 'ready' || !isNative || !settings.risuAutoUpdate) return;
    void checkSilentRisuOta();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleStatus, reloadNonce]);

  if (bundleStatus === 'checking') {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300 p-6">
        <RefreshCw className="w-5 h-5 text-[#3B9EFF] animate-spin" />
        <p className="text-sm font-medium">RisuAI 불러오는 중...</p>
      </div>
    );
  }

  if (bundleStatus === 'missing') {
    return (
      <div className="kora-studio-canvas flex-1 flex items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-2xl p-6 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              RisuAI
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              RisuAI 번들은 Android APK 빌드 시 <span className="font-mono">/risu/</span> 경로에 포함됩니다. 웹 미리보기에서는 Lite Chat을 바로 사용할 수 있습니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenLiteChat}
              className="kora-btn-primary min-h-[42px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Lite Chat 열기
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {updatePendingReload && (
        <div className="absolute top-2.5 right-3 z-20">
          <button
            type="button"
            onClick={() => {
              flushRisuIframe();
              setUpdatePendingReload(false);
              setReloadNonce((n) => n + 1);
            }}
            className="kora-btn-primary h-8 px-3 rounded-full text-[11px] font-semibold shadow-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" />
            새 버전 적용
          </button>
        </div>
      )}

      {/* Full-Viewport Embedded RisuAI */}
      <iframe
        ref={iframeRef}
        key={reloadNonce}
        src={`/risu/index.html?v=${reloadNonce}`}
        onLoad={syncRisuLanguage}
        title="RisuAI"
        allow="clipboard-read; clipboard-write; microphone"
        className="flex-1 w-full h-full border-0 bg-[#1c1c1e]"
      />
    </div>
  );
};
