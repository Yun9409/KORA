import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  MessageSquare,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { EngineSettings, LocalModel } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
  type RisuOtaStatus,
} from '../utils/nativeBridge';
import { registerGlobalFlushHook } from '../utils/studioPersistenceIdb';

interface RisuFullMiniAppProps {
  isActive?: boolean;
  settings: EngineSettings;
  models: LocalModel[];
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenModelsApp: () => void;
  onOpenLiteChat: () => void;
}

interface RisuMeta {
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
}

const LOCAL_OPENAI_ENDPOINT = 'http://127.0.0.1:8080/v1/chat/completions';
const DEFAULT_NIGHTMARE_ENDPOINT = 'http://127.0.0.1:8820';
const DEFAULT_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/KORA/releases/download/risu-latest/risu-version.json';

export const RisuFullMiniApp: React.FC<RisuFullMiniAppProps> = ({
  isActive = true,
  settings,
  models,
  onUpdateSettings,
  onOpenModelsApp,
  onOpenLiteChat,
}) => {
  const isNative = isNativeAndroidApp();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prevActiveRef = useRef<boolean>(isActive);
  const prevLanguageRef = useRef<string | undefined>(settings.language);
  const [bundleStatus, setBundleStatus] = useState<'checking' | 'ready' | 'missing'>(
    isNative ? 'ready' : 'checking'
  );
  const [barExpanded, setBarExpanded] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'url' | 'sd_url' | 'model' | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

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
    } else if (!wasActive && isActive && isNative) {
      void KoraOnDevice.getEngineStatus()
        .then((s) => setEngineStatus(s))
        .catch(() => undefined);
    }
  }, [flushRisuIframe, isActive, isNative]);

  // RisuAI version & auto-update state
  const [installedMeta, setInstalledMeta] = useState<RisuMeta | null>(null);
  const [otaStatus, setOtaStatus] = useState<RisuOtaStatus | null>(null);
  const [upstreamMeta, setUpstreamMeta] = useState<{
    sha: string;
    shortSha: string;
    commitDate: string;
    commitMessage: string;
  } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [updatePendingReload, setUpdatePendingReload] = useState(false);

  const loadLocalRisuMeta = useCallback(async (): Promise<{
    meta: RisuMeta | null;
    ota: RisuOtaStatus | null;
  }> => {
    let ota: RisuOtaStatus | null = null;
    if (isNative) {
      try {
        ota = await KoraOnDevice.getRisuOtaStatus();
        setOtaStatus(ota);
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

    if (!meta && ota?.hasOtaOverride && ota.sha) {
      meta = {
        sha: ota.sha,
        shortSha: ota.shortSha || ota.sha.slice(0, 7),
        commitDate: ota.commitDate,
        commitMessage: ota.commitMessage,
        builtAt: ota.builtAt,
      };
    }

    setInstalledMeta(meta);
    return { meta, ota };
  }, [isNative]);

  const checkAndUpdateRisu = useCallback(
    async (silentAuto: boolean) => {
      if (checkingUpdate) return;
      setCheckingUpdate(true);
      if (!silentAuto) setUpdateNotice(null);

      try {
        const { meta } = await loadLocalRisuMeta();
        const currentSha = meta?.sha || '';

        // 1. Check public upstream kwaroran/RisuAI main branch HEAD
        let latestSha = '';
        let latestShort = '';
        let latestMsg = '';
        try {
          const ghRes = await fetch(
            'https://api.github.com/repos/kwaroran/RisuAI/commits/main',
            {
              method: 'GET',
              headers: { Accept: 'application/vnd.github+json' },
            }
          );
          if (ghRes.ok) {
            const ghData = (await ghRes.json()) as {
              sha?: string;
              commit?: {
                message?: string;
                committer?: { date?: string };
              };
            };
            if (ghData?.sha) {
              latestSha = ghData.sha;
              latestShort = ghData.sha.slice(0, 7);
              latestMsg = (ghData.commit?.message || '').split('\n')[0];
              setUpstreamMeta({
                sha: latestSha,
                shortSha: latestShort,
                commitDate: ghData.commit?.committer?.date || '',
                commitMessage: latestMsg,
              });
            }
          }
        } catch {
          // Offline or GitHub API rate-limited
        }

        const hasUpstreamNewer =
          Boolean(latestSha && currentSha) &&
          latestSha.toLowerCase() !== currentSha.toLowerCase();

        // 2. On Android native, attempt same-origin OTA bundle update from manifest URL
        if (isNative) {
          const manifestUrl = (
            settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL
          ).trim();

          if (manifestUrl && (!silentAuto || hasUpstreamNewer || !currentSha)) {
            try {
              const otaRes = await KoraOnDevice.installRisuOtaFromUrl({
                manifestUrl,
                currentSha,
                force: false,
              });
              if (otaRes.updated) {
                await loadLocalRisuMeta();
                setUpdatePendingReload(true);
                setUpdateNotice(
                  `RisuAI 최신 버전(${otaRes.shortSha}) 자동 적용 완료 · 새로고침을 누르면 반영됩니다.`
                );
                return;
              }
              if (!silentAuto) {
                setUpdateNotice(
                  hasUpstreamNewer
                    ? `공식 RisuAI 새 커밋(${latestShort})이 있습니다. 다음 일일 자동 빌드 완료 후 자동 적용됩니다.`
                    : `이미 최신 RisuAI 버전입니다 (${otaRes.shortSha || currentSha.slice(0, 7)}).`
                );
              }
              return;
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              if (!silentAuto) {
                if (errMsg.includes('HTTP 404') || errMsg.includes('HTTP 401')) {
                  setUpdateNotice(
                    hasUpstreamNewer
                      ? `공식 RisuAI 새 커밋(${latestShort}) 감지 · 저장소가 비공개(Private)라 앱 내 자동 다운로드는 제한됩니다. 저장소를 공개(Public)로 전환하거나 GitHub Actions 일일 자동 빌드 APK를 이용해 주세요.`
                      : '저장소가 비공개(Private) 상태여서 OTA 자동 배포 주소에 접근할 수 없습니다. 저장소를 공개(Public)로 전환하거나 공개 OTA 매니페스트 URL을 지정하면 앱 내에서 자동 업데이트됩니다.'
                  );
                } else {
                  setUpdateNotice(errMsg);
                }
              }
              return;
            }
          }
        }

        if (!silentAuto) {
          if (hasUpstreamNewer) {
            setUpdateNotice(
              `공식 RisuAI 최신 커밋(${latestShort}: ${latestMsg})이 있습니다.`
            );
          } else if (latestShort) {
            setUpdateNotice(`최신 공식 RisuAI(${latestShort})와 일치합니다.`);
          } else {
            setUpdateNotice('네트워크 상태를 확인한 뒤 다시 시도해 주세요.');
          }
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [checkingUpdate, isNative, loadLocalRisuMeta, settings.risuOtaManifestUrl]
  );

  const handleResetRisuOta = async () => {
    if (!isNative) return;
    try {
      await KoraOnDevice.resetRisuOta();
      await loadLocalRisuMeta();
      setUpdatePendingReload(false);
      setUpdateNotice('APK 내장 RisuAI 버전으로 복원했습니다.');
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setUpdateNotice(
        err instanceof Error ? err.message : '내장 버전 복원에 실패했습니다.'
      );
    }
  };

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
    } else {
      KoraOnDevice.getEngineStatus()
        .then((s) => {
          if (active) setEngineStatus(s);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [isNative, reloadNonce]);

  // Load installed RisuAI metadata and run silent auto-update check on mount
  useEffect(() => {
    if (bundleStatus !== 'ready') return;
    void loadLocalRisuMeta().then(() => {
      if (settings.risuAutoUpdate) {
        void checkAndUpdateRisu(true);
      }
    });
    // Run only when bundle transitions to ready or reloadNonce changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleStatus, reloadNonce]);

  const activeLocalModel = models.find((m) => m.id === settings.activeLocalModelId);
  const localEngineRunning = Boolean(
    engineStatus?.llamaRunning || engineStatus?.liteRtLoaded
  );
  const localEngineSelected = Boolean(
    settings.activeLlmRuntime === 'llama_native' ||
      settings.activeLlmRuntime === 'litert_native'
  );
  const activeModelName =
    engineStatus?.llamaRunning && engineStatus.llamaLoadedModel
      ? engineStatus.llamaLoadedModel
      : engineStatus?.liteRtLoaded && engineStatus.liteRtLoadedModel
        ? engineStatus.liteRtLoadedModel
        : activeLocalModel?.fileName || settings.llmModelName || 'local-model';

  const copyText = async (value: string, target: 'url' | 'sd_url' | 'model') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget((cur) => (cur === target ? null : cur)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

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
            <button
              type="button"
              onClick={onOpenModelsApp}
              className="kora-btn-glass min-h-[42px] px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
              로컬 모델 관리
            </button>
          </div>
        </div>
      </div>
    );
  }

  const hasNewUpstream =
    Boolean(upstreamMeta?.sha && installedMeta?.sha) &&
    upstreamMeta!.sha.toLowerCase() !== installedMeta!.sha.toLowerCase();

  return (
    <div className="kora-studio-canvas flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {/* Slim Collapsible Kora Local Engine & RisuAI Auto-Update Bar */}
      <div className="kora-header shrink-0 px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setBarExpanded((v) => !v)}
            className="flex items-center gap-2 min-w-0 text-left text-xs text-slate-700 dark:text-slate-200"
          >
            <Cpu className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="font-medium truncate">
              {updatePendingReload
                ? 'RisuAI 새 버전 적용됨 · 새로고침 필요'
                : localEngineRunning
                  ? `로컬 실행 중 · ${activeModelName}`
                  : localEngineSelected
                    ? `로컬 자동 대기 · ${activeModelName}`
                    : '로컬 연결 · 업데이트'}
            </span>
            {barExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {updatePendingReload ? (
              <button
                type="button"
                onClick={() => {
                  setUpdatePendingReload(false);
                  setReloadNonce((n) => n + 1);
                }}
                className="kora-btn-primary h-8 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                새 버전 적용
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void copyText(LOCAL_OPENAI_ENDPOINT, 'url')}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
              >
                {copiedTarget === 'url' ? (
                  <Check className="w-3 h-3 text-emerald-500" />
                ) : (
                  <Copy className="w-3 h-3 text-[#3B9EFF]" />
                )}
                {copiedTarget === 'url' ? '복사됨' : '로컬 URL'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenModelsApp}
              className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              모델 로드
            </button>
          </div>
        </div>

        {barExpanded && (
          <div className="mt-2 pt-2.5 border-t border-slate-900/10 dark:border-white/10 space-y-2.5 text-[11px] text-slate-600 dark:text-slate-300">
            <p className="leading-relaxed">
              RisuAI 설정 → 봇/모델 → <strong className="text-slate-900 dark:text-white">Reverse Proxy (커스텀 OpenAI 호환 주소)</strong>에 아래 로컬 주소를 넣으면 기기 내 <span className="font-mono">llama.cpp (.gguf)</span> · <span className="font-mono">LiteRT-LM (.litertlm)</span> 또는 원하는 외부 API 주소를 자유롭게 연결할 수 있습니다.
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="kora-glass-tile px-2.5 py-1 rounded-lg text-slate-800 dark:text-slate-100 font-mono text-[11px] select-all">
                {LOCAL_OPENAI_ENDPOINT}
              </code>
              <button
                type="button"
                onClick={() => void copyText(activeModelName, 'model')}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
              >
                {copiedTarget === 'model' ? (
                  <Check className="w-3 h-3 text-emerald-500" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                모델명 복사
              </button>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                새로고침
              </button>
              <button
                type="button"
                onClick={onOpenLiteChat}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                Lite Chat
              </button>
            </div>

            {/* Local Nightmare / Forge SD WebUI Image Generation Bridge */}
            {(() => {
              const activeSdApiEndpoint =
                settings.imageBackend === 'forge' && settings.forgeBaseUrl.trim()
                  ? settings.forgeBaseUrl.trim().replace(/\/+$/, '')
                  : (settings.nightmareBaseUrl.trim() || DEFAULT_NIGHTMARE_ENDPOINT).replace(
                      /\/+$/,
                      ''
                    );
              const bridgeLabel =
                settings.imageBackend === 'forge' && settings.forgeBaseUrl.trim()
                  ? 'Forge WebUI'
                  : 'Nightmare SDAPI';
              return (
                <div className="pt-2 border-t border-slate-900/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-700 dark:text-slate-300">
                    RisuAI 이미지 생성 ({bridgeLabel} 주소):
                  </span>
                  <div className="flex items-center gap-1.5">
                    <code className="kora-glass-tile px-2.5 py-1 rounded-lg text-slate-800 dark:text-slate-100 font-mono text-[11px] select-all">
                      {activeSdApiEndpoint}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyText(activeSdApiEndpoint, 'sd_url')}
                      className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      {copiedTarget === 'sd_url' ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3 text-[#3B9EFF]" />
                      )}
                      {copiedTarget === 'sd_url' ? '복사됨' : 'SD 주소 복사'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* RisuAI Same-Origin Auto-Update Section */}
            <div className="pt-2 border-t border-slate-900/10 dark:border-white/10 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    RisuAI 버전:
                  </span>
                  <span className="font-mono text-slate-800 dark:text-slate-100">
                    {installedMeta?.shortSha || '내장 번들'}
                    {otaStatus?.hasOtaOverride ? ' (OTA 적용)' : ' (APK 내장)'}
                  </span>
                  {hasNewUpstream && upstreamMeta && (
                    <span className="font-mono text-[#3B9EFF]">
                      → 최신 {upstreamMeta.shortSha}
                    </span>
                  )}
                </div>

                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.risuAutoUpdate}
                    onChange={(e) =>
                      onUpdateSettings({ risuAutoUpdate: e.target.checked })
                    }
                    className="accent-[#3B9EFF]"
                  />
                  자동 업데이트
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={() => void checkAndUpdateRisu(false)}
                  className="kora-btn-primary h-8 px-3 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                >
                  <Download
                    className={`w-3 h-3 ${checkingUpdate ? 'animate-pulse' : ''}`}
                  />
                  {checkingUpdate ? '업데이트 확인 중...' : '업데이트 확인 · 적용'}
                </button>
                {otaStatus?.hasOtaOverride && (
                  <button
                    type="button"
                    onClick={() => void handleResetRisuOta()}
                    className="kora-btn-glass h-8 px-3 rounded-lg text-[11px] text-slate-700 dark:text-slate-200 hover:!border-rose-500 hover:text-rose-500 flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    내장 버전으로 복원
                  </button>
                )}
              </div>

              {isNative && (
                <div className="space-y-1">
                  <label className="block text-[10px] text-slate-500 dark:text-slate-400">
                    OTA 매니페스트 URL (동일 오리진 적용 · 대화/캐릭터 데이터 100% 유지)
                  </label>
                  <input
                    type="text"
                    inputMode="url"
                    value={settings.risuOtaManifestUrl}
                    onChange={(e) =>
                      onUpdateSettings({ risuOtaManifestUrl: e.target.value })
                    }
                    placeholder={DEFAULT_OTA_MANIFEST_URL}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="kora-input w-full h-9 px-2.5 rounded-lg text-[11px] font-mono text-slate-800 dark:text-slate-100"
                  />
                </div>
              )}

              {updateNotice && (
                <p className="text-[11px] text-[#3B9EFF] leading-relaxed">
                  {updateNotice}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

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
