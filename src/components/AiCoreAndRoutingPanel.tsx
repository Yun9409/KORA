import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AuxiliaryEngineChoice,
  AuxiliaryModelRouting,
  AuxiliaryRouteSlot,
  EngineSettings,
  LocalModel,
} from '../types/studio';
import { DEFAULT_AUXILIARY_MODEL_ROUTING } from '../data/defaults';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type AiCoreAvailabilityStatus,
  type AiCoreDownloadEvent,
} from '../utils/nativeBridge';
import {
  type ActiveAiCoreRuntimeInfo,
  refreshAiCoreStatus,
  subscribeAiCoreRuntimeInfo,
} from '../utils/onDeviceLifecycle';

interface AiCoreStatusCardProps {
  settings: EngineSettings;
  onSelectAiCore: () => void;
  onStatusChange?: (msg: string) => void;
  compact?: boolean;
}

function getStatusBadgeInfo(
  status: AiCoreAvailabilityStatus | undefined,
  isAndroid: boolean
): { label: string; badgeClass: string } {
  if (!isAndroid) {
    return {
      label: 'Android APK 전용',
      badgeClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300',
    };
  }
  switch (status) {
    case 'available':
      return {
        label: '사용 가능',
        badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
      };
    case 'downloadable':
      return {
        label: '다운로드 필요',
        badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
      };
    case 'downloading':
      return {
        label: '다운로드 중',
        badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
      };
    default:
      return {
        label: '미지원 기기',
        badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
      };
  }
}

export const AiCoreStatusCard: React.FC<AiCoreStatusCardProps> = ({
  settings,
  onSelectAiCore,
  onStatusChange,
  compact = false,
}) => {
  const isAndroid = isNativeAndroidApp();
  const [info, setInfo] = useState<ActiveAiCoreRuntimeInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [unloading, setUnloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{
    downloadedBytes: number;
    totalBytes: number;
    percent?: number;
  } | null>(null);

  useEffect(() => {
    const unsub = subscribeAiCoreRuntimeInfo((next) => {
      setInfo(next);
      if (next?.status === 'downloading') {
        setDownloading(true);
      } else if (next?.status === 'available' || next?.status === 'unavailable') {
        setDownloading(false);
      }
    });

    if (isAndroid) {
      void refreshAiCoreStatus();
    }

    let handlePromise: Promise<{ remove: () => Promise<void> }> | null = null;
    if (isAndroid && typeof KoraOnDevice.addListener === 'function') {
      handlePromise = KoraOnDevice.addListener('aiCoreDownload', (ev: AiCoreDownloadEvent) => {
        if (ev.status === 'downloading') {
          setDownloading(true);
          setDownloadProgress({
            downloadedBytes: ev.downloadedBytes || 0,
            totalBytes: ev.totalBytes || 0,
            percent: ev.percent,
          });
        } else if (ev.status === 'available') {
          setDownloading(false);
          setDownloadProgress(null);
          void refreshAiCoreStatus();
          onStatusChange?.('Gemini Nano (Android AICore) 모델이 준비되었습니다.');
        } else if (ev.status === 'error') {
          setDownloading(false);
          setDownloadProgress(null);
          void refreshAiCoreStatus();
          onStatusChange?.(ev.message || 'Gemini Nano 모델 다운로드에 실패했습니다.');
        }
      });
    }

    return () => {
      unsub();
      if (handlePromise) {
        void handlePromise.then((h) => h.remove()).catch(() => {});
      }
    };
  }, [isAndroid, onStatusChange]);

  const handleCheckStatus = async () => {
    if (!isAndroid || checking) return;
    setChecking(true);
    try {
      const res = await refreshAiCoreStatus();
      if (res) {
        const baseName =
          typeof res.baseModelName === 'string' && res.baseModelName.trim()
            ? res.baseModelName.trim()
            : null;
        const tokenLimit =
          typeof res.tokenLimit === 'number' && Number.isFinite(res.tokenLimit) && res.tokenLimit > 0
            ? Math.round(res.tokenLimit)
            : null;
        const metaParts = [
          baseName ? `모델 ${baseName}` : null,
          tokenLimit !== null ? `토큰 한도 ${tokenLimit.toLocaleString()}` : null,
        ].filter(Boolean);
        const metaSuffix = metaParts.length > 0 ? ` · ${metaParts.join(' / ')}` : '';
        const baseMsg =
          res.status === 'available'
            ? 'Android AICore (Gemini Nano) 사용 가능'
            : res.reason || `AICore 상태: ${res.status}`;
        onStatusChange?.(`${baseMsg}${metaSuffix}`);
      }
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    if (!isAndroid || downloading) return;
    setDownloading(true);
    setDownloadProgress(null);
    try {
      await KoraOnDevice.downloadAiCoreModel();
      await refreshAiCoreStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '다운로드 실패');
      onStatusChange?.(msg);
      await refreshAiCoreStatus();
    } finally {
      setDownloading(false);
    }
  };

  const handleUnload = async () => {
    if (!isAndroid || unloading) return;
    setUnloading(true);
    try {
      await KoraOnDevice.unloadAiCoreModel();
      await refreshAiCoreStatus();
      onStatusChange?.('Android AICore 세션 리소스를 해제했습니다.');
    } catch (err) {
      onStatusChange?.(err instanceof Error ? err.message : 'AICore 해제 실패');
    } finally {
      setUnloading(false);
    }
  };

  const statusBadge = getStatusBadgeInfo(info?.status, isAndroid);
  const isSelectedAsMain = settings.activeLlmRuntime === 'aicore';
  const progressPct =
    downloadProgress && typeof downloadProgress.percent === 'number'
      ? Math.min(100, Math.max(0, Math.round(downloadProgress.percent)))
      : downloadProgress && downloadProgress.totalBytes > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round((downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100)
            )
          )
        : null;

  return (
    <div
      className={`rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-zinc-900/50 backdrop-blur-md ${
        compact ? 'p-3.5' : 'p-4'
      } space-y-3`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500/20 to-indigo-500/20 border border-sky-500/20 flex items-center justify-center shrink-0">
            <Sparkles className="w-4.5 h-4.5 text-sky-600 dark:text-sky-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                Android AICore (Gemini Nano)
              </span>
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${statusBadge.badgeClass}`}
              >
                {statusBadge.label}
              </span>
              {info?.loaded && (
                <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                  활성화됨
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
              별도 모델 파일(.gguf / .litertlm) 선택 없이 기기 시스템 AICore(Gemini Nano)로 동작합니다.
            </p>
            <p className="text-[10.5px] text-zinc-500/90 dark:text-zinc-400/90 mt-0.5 leading-relaxed">
              기기 시스템 AICore가 단말기 사양에 맞춰 모델을 자동 배정하므로 앱 내 수동 체급(Mini/Full) 변경은 불가합니다.
            </p>
            {isAndroid &&
              (info?.baseModelName ||
                (typeof info?.tokenLimit === 'number' && info.tokenLimit > 0)) && (
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  {info?.baseModelName && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/15">
                      모델: {info.baseModelName}
                    </span>
                  )}
                  {typeof info?.tokenLimit === 'number' && info.tokenLimit > 0 && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-black/[0.04] dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-300 border border-black/[0.05] dark:border-white/[0.08]">
                      토큰 한도: {info.tokenLimit.toLocaleString()}
                    </span>
                  )}
                </div>
              )}
          </div>
        </div>
      </div>

      {info?.reason && info.status !== 'available' && isAndroid && (
        <div className="text-[11px] text-zinc-600 dark:text-zinc-300 bg-black/[0.03] dark:bg-white/[0.04] rounded-xl px-3 py-2 leading-relaxed">
          {info.reason}
        </div>
      )}

      {(downloading || info?.status === 'downloading') && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-sky-600 dark:text-sky-300">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              시스템 Gemini Nano 모델 다운로드 중…
            </span>
            {progressPct !== null && <span>{progressPct}%</span>}
          </div>
          <div className="w-full h-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all duration-200"
              style={{ width: `${progressPct ?? 35}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {isAndroid && (
          <button
            type="button"
            onClick={() => void handleCheckStatus()}
            disabled={checking}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium bg-black/[0.05] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            상태 확인
          </button>
        )}

        {isAndroid && info?.status === 'downloadable' && (
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-sky-500 hover:bg-sky-600 text-white transition disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            모델 다운로드
          </button>
        )}

        {isSelectedAsMain ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5" />
            메인 모델로 선택됨
          </span>
        ) : (
          <button
            type="button"
            onClick={onSelectAiCore}
            disabled={isAndroid && info?.status !== 'available'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-indigo-500 hover:bg-indigo-600 text-white transition disabled:opacity-40"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            메인 모델로 선택
          </button>
        )}

        {isAndroid && info?.loaded && (
          <button
            type="button"
            onClick={() => void handleUnload()}
            disabled={unloading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 transition disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            세션 해제
          </button>
        )}
      </div>
    </div>
  );
};

interface AuxiliaryRoutingSettingsCardProps {
  settings: EngineSettings;
  models: LocalModel[];
  onUpdateRouting: (next: AuxiliaryModelRouting) => void;
}

const ENGINE_CHOICE_OPTIONS: Array<{ value: AuxiliaryEngineChoice; label: string }> = [
  { value: 'main', label: '메인 엔진 그대로' },
  { value: 'aicore', label: 'Android AICore (Gemini Nano)' },
  { value: 'local_model', label: '지정 로컬 모델 (GGUF/LiteRT-LM)' },
  { value: 'api', label: '원격 API' },
];

export const AuxiliaryRoutingSettingsCard: React.FC<AuxiliaryRoutingSettingsCardProps> = ({
  settings,
  models,
  onUpdateRouting,
}) => {
  const routing: AuxiliaryModelRouting =
    settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const localLlms = models.filter((m) => m.category === 'llm' && Boolean(m.filePath));

  const updateSlot = (
    key: 'ltm' | 'scenePrompt' | 'utility',
    patch: Partial<AuxiliaryRouteSlot>
  ) => {
    const current = routing[key] || { engine: 'main' as const };
    const nextEngine = patch.engine ?? current.engine;
    const fallbackModelId = localLlms[0]?.id || '';
    const nextSlot: AuxiliaryRouteSlot = {
      engine: nextEngine,
      localModelId:
        nextEngine === 'local_model'
          ? patch.localModelId !== undefined
            ? patch.localModelId
            : current.localModelId || fallbackModelId
          : undefined,
    };
    onUpdateRouting({
      ...routing,
      [key]: nextSlot,
    });
  };

  const renderSlotRow = (
    key: 'ltm' | 'scenePrompt' | 'utility',
    title: string,
    hint: string
  ) => {
    const slot = routing[key] || { engine: 'main' as const };
    return (
      <div className="rounded-xl bg-black/[0.025] dark:bg-white/[0.03] border border-black/[0.04] dark:border-white/[0.06] p-3 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-100">
              {title}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</div>
          </div>
          <select
            value={slot.engine}
            onChange={(e) =>
              updateSlot(key, { engine: e.target.value as AuxiliaryEngineChoice })
            }
            className="text-[12px] font-medium rounded-xl px-2.5 py-1.5 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100 outline-none"
          >
            {ENGINE_CHOICE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {slot.engine === 'local_model' && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
              사용할 로컬 모델:
            </span>
            {localLlms.length > 0 ? (
              <select
                value={slot.localModelId || localLlms[0]?.id || ''}
                onChange={(e) => updateSlot(key, { localModelId: e.target.value })}
                className="min-w-0 flex-1 max-w-[260px] text-[11.5px] rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
              >
                {localLlms.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fileName} ({m.format === 'LITERT' ? 'LiteRT' : 'GGUF'})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[11px] text-amber-600 dark:text-amber-300">
                스캔된 로컬 LLM 없음 (자동 폴백됨)
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-zinc-900/50 backdrop-blur-md p-4 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/20 flex items-center justify-center shrink-0">
          <Cpu className="w-4 h-4 text-amber-600 dark:text-amber-300" />
        </div>
        <div>
          <h4 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
            용도별 보조 모델 &amp; RAM 자동 전환
          </h4>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
            LTM 요약·이미지 장면 프롬프트·번역 등 보조 작업에 가벼운 모델(Gemini Nano 등)을 배정합니다. 모바일 RAM 부족 시 메인 모델을 안전하게 내린 뒤 보조 작업을 실행하고 자동 복귀합니다.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        {renderSlotRow('ltm', '장기기억(LTM) 자동 요약', '3~5턴 누적 시 백그라운드 기억 그래프 추출')}
        {renderSlotRow('scenePrompt', '이미지 프롬프트 작성', '장면 설명 → 영문 이미지 생성 태그 변환')}
        {renderSlotRow('utility', '일반 번역 / 보조 작업', '메시지 번역 및 경량 보조 작업')}
      </div>

      <div className="pt-1 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[12px] font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              자동 로드/언로드 (RAM 보호)
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              여유 RAM이 임계치 미만이거나 로컬 모델 교체 시 메인 모델을 먼저 안전 해제해 OOM을 방지합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={routing.autoRamGuard !== false}
            onChange={(e) =>
              onUpdateRouting({
                ...routing,
                autoRamGuard: e.target.checked,
              })
            }
            className="w-4 h-4 accent-indigo-500 rounded shrink-0"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
              여유 RAM 충분 시 AICore 동시 유지
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              여유 RAM이 안전 임계치 이상일 때만 메인 모델을 내리지 않고 시스템 AICore를 즉시 호출합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={routing.allowAiCoreCoexistWhenRamHigh !== false}
            onChange={(e) =>
              onUpdateRouting({
                ...routing,
                allowAiCoreCoexistWhenRamHigh: e.target.checked,
              })
            }
            className="w-4 h-4 accent-indigo-500 rounded shrink-0"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 py-2">
            <span className="text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
              여유 RAM 임계치
            </span>
            <select
              value={String(routing.ramThresholdGB ?? 3.5)}
              onChange={(e) =>
                onUpdateRouting({
                  ...routing,
                  ramThresholdGB: Number(e.target.value) || 3.5,
                })
              }
              className="text-[11.5px] font-semibold rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
            >
              <option value="2.5">2.5 GB</option>
              <option value="3">3.0 GB</option>
              <option value="3.5">3.5 GB (권장)</option>
              <option value="4">4.0 GB</option>
              <option value="5">5.0 GB</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 py-2">
            <span className="text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
              보조 모델 유휴 해제
            </span>
            <select
              value={String(routing.auxIdleUnloadSec ?? 15)}
              onChange={(e) =>
                onUpdateRouting({
                  ...routing,
                  auxIdleUnloadSec: Number(e.target.value),
                })
              }
              className="text-[11.5px] font-semibold rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
            >
              <option value="0">완료 즉시 (0초)</option>
              <option value="10">10초 후</option>
              <option value="15">15초 후 (권장)</option>
              <option value="30">30초 후</option>
              <option value="60">60초 후</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};
