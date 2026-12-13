import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FileUp,
  FolderOpen,
  FolderSearch,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuxiliaryEngineChoice,
  AuxiliaryModelRouting,
  AuxiliaryRouteSlot,
  EngineSettings,
  LocalModel,
  MlKitCustomSlotModel,
  MlKitFeatureAvailabilityStatus,
  MlKitGenAiFeatureId,
  MlKitGenAiSettings,
} from '../types/studio';
import {
  DEFAULT_AUXILIARY_MODEL_ROUTING,
  DEFAULT_MLKIT_GENAI_SETTINGS,
} from '../data/defaults';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type AiCoreAvailabilityStatus,
  type AiCoreDownloadEvent,
  type ScannedLocalFile,
} from '../utils/nativeBridge';
import {
  type ActiveAiCoreRuntimeInfo,
  refreshAiCoreStatus,
  subscribeAiCoreRuntimeInfo,
} from '../utils/onDeviceLifecycle';
import {
  cancelMlKitFeatureDownload,
  clearMlKitFeatureDownloadError,
  downloadMlKitFeature,
  formatMlKitError,
  refreshMlKitCapabilities,
  releaseMlKitFeature,
  subscribeMlKitCapabilities,
  subscribeMlKitDownloadStates,
  type MlKitCapabilitiesSnapshot,
  type MlKitFeatureDownloadState,
} from '../utils/mlKitGenAiService';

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
      className={`kora-surface rounded-2xl ${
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
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-medium leading-none whitespace-nowrap shrink-0 bg-black/[0.05] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${checking ? 'animate-spin' : ''}`} />
            <span>상태 확인</span>
          </button>
        )}

        {isAndroid && info?.status === 'downloadable' && (
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 bg-sky-500 hover:bg-sky-600 text-white transition disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>모델 다운로드</span>
          </button>
        )}

        {isSelectedAsMain ? (
          <span className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>메인 모델로 선택됨</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onSelectAiCore}
            disabled={isAndroid && info?.status !== 'available'}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 bg-indigo-500 hover:bg-indigo-600 text-white transition disabled:opacity-40"
          >
            <HardDriveDownload className="w-3.5 h-3.5 shrink-0" />
            <span>메인 모델로 선택</span>
          </button>
        )}

        {isAndroid && info?.loaded && (
          <button
            type="button"
            onClick={() => void handleUnload()}
            disabled={unloading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-medium leading-none whitespace-nowrap shrink-0 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 transition disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>세션 해제</span>
          </button>
        )}
      </div>
    </div>
  );
};

interface MlKitGenAiHubCardProps {
  settings: EngineSettings;
  onUpdateMlKitSettings: (next: MlKitGenAiSettings) => void;
  onStatusChange?: (msg: string) => void;
  onOpenAiCoreHub?: () => void;
  compact?: boolean;
}

const MLKIT_HUB_GROUPS: Array<{
  id: 'generation' | 'audio' | 'vision_text';
  title: string;
  items: MlKitGenAiFeatureId[];
}> = [
  {
    id: 'generation',
    title: '커스텀 생성 · 에이전트',
    items: ['prompt', 'agent'],
  },
  {
    id: 'audio',
    title: '음성 · 오디오',
    items: ['speech_recognition', 'speech_translation', 'text_to_speech'],
  },
  {
    id: 'vision_text',
    title: '텍스트 · 이미지 · 시맨틱 검색',
    items: ['image_description', 'summarization', 'proofreading', 'rewriting', 'embedding'],
  },
];

function getMlKitHubBadge(
  status: MlKitFeatureAvailabilityStatus | undefined,
  isAndroid: boolean,
  dlState?: MlKitFeatureDownloadState,
  engineMode?: string,
  hasCustomModel?: boolean
): { label: string; badgeClass: string } {
  if (!isAndroid) {
    if (hasCustomModel) {
      return {
        label: '로컬 모델 등록됨',
        badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
      };
    }
    return {
      label: 'Android APK 전용',
      badgeClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300',
    };
  }
  if (status === 'available') {
    if (engineMode === 'device_ondevice') {
      return {
        label: '사용 가능 (기기 온디바이스)',
        badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
      };
    }
    if (engineMode === 'hybrid') {
      return {
        label: '사용 가능 (하이브리드)',
        badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
      };
    }
    return {
      label: '사용 가능',
      badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    };
  }
  if (hasCustomModel) {
    return {
      label: '사용 가능 (로컬 등록)',
      badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
    };
  }
  if (status === 'unavailable') {
    return {
      label: '사용할 수 없음',
      badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
    };
  }
  if (status === 'sdk_unavailable') {
    return {
      label: 'SDK 호환 대기',
      badgeClass: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
    };
  }
  if (dlState?.status === 'downloading') {
    return {
      label: dlState.percent !== null ? `다운로드 중 ${dlState.percent}%` : '다운로드 중',
      badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    };
  }
  if (dlState?.status === 'error') {
    return {
      label: '다운로드 실패',
      badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
    };
  }
  if (status === 'downloading') {
    return {
      label: '시스템 다운로드 중',
      badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    };
  }
  if (status === 'downloadable') {
    return {
      label: '다운로드 필요',
      badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    };
  }
  return {
    label: '사용할 수 없음',
    badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  };
}

export const MLKIT_SLOT_MODEL_EXTENSIONS = ['.task', '.tflite', '.litertlm', '.gguf', '.onnx'] as const;

export function extractModelExt(fileName: string): string {
  const lower = (fileName || '').trim().toLowerCase();
  for (const ext of MLKIT_SLOT_MODEL_EXTENSIONS) {
    if (lower.endsWith(ext)) return ext;
  }
  return '';
}

function formatSlotFileSize(sizeBytes?: number): string {
  if (!sizeBytes || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return '';
  if (sizeBytes >= 1024 * 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (sizeBytes >= 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

export interface MlKitSlotModelPickerModalProps {
  featureId: MlKitGenAiFeatureId | null;
  featureLabel: string;
  currentModel?: MlKitCustomSlotModel | null;
  onRegister: (featureId: MlKitGenAiFeatureId, model: MlKitCustomSlotModel) => void;
  onClear: (featureId: MlKitGenAiFeatureId) => void;
  onClose: () => void;
  onNotice?: (msg: string) => void;
}

export const MlKitSlotModelPickerModal: React.FC<MlKitSlotModelPickerModalProps> = ({
  featureId,
  featureLabel,
  currentModel,
  onRegister,
  onClear,
  onClose,
  onNotice,
}) => {
  const isAndroid = isNativeAndroidApp();
  const webFileInputRef = useRef<HTMLInputElement | null>(null);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scannedFiles, setScannedFiles] = useState<ScannedLocalFile[] | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    setScannedFiles(null);
    setModalError(null);
  }, [featureId]);

  if (!featureId) return null;

  const commitSlotModel = async (model: MlKitCustomSlotModel) => {
    if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
      await KoraOnDevice.setMlKitFeatureModelSlot({
        feature: featureId,
        path: model.path,
        name: model.name,
        sizeBytes: model.sizeBytes,
      }).catch(() => undefined);
    }
    onRegister(featureId, model);
    onNotice?.(`[${featureLabel}] 슬롯에 로컬 모델(${model.name})을 등록했습니다.`);
    onClose();
  };

  const handleClearSlot = async () => {
    if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
      await KoraOnDevice.setMlKitFeatureModelSlot({
        feature: featureId,
        path: '',
      }).catch(() => undefined);
    }
    onClear(featureId);
    onNotice?.(`[${featureLabel}] 슬롯의 로컬 모델 연결을 해제했습니다.`);
    onClose();
  };

  const handlePickFromDevice = async () => {
    setModalError(null);
    if (!isAndroid) {
      webFileInputRef.current?.click();
      return;
    }
    setPicking(true);
    try {
      const picked = await KoraOnDevice.pickModelFile({ strictModelExt: true });
      const ext = extractModelExt(picked.name || picked.path);
      if (!ext) {
        setModalError('지원하는 모델 형식(.task, .tflite, .litertlm, .gguf, .onnx)만 등록할 수 있습니다.');
        return;
      }
      await commitSlotModel({
        name: picked.name || picked.path.split(/[/\\]/).pop() || 'custom_model',
        path: picked.path,
        sizeBytes: picked.sizeBytes,
        format: ext,
        registeredAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '파일 선택에 실패했습니다.');
      if (!msg.includes('취소')) {
        setModalError(msg);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleWebFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ext = extractModelExt(file.name);
    if (!ext) {
      setModalError('지원하는 모델 형식(.task, .tflite, .litertlm, .gguf, .onnx)만 등록할 수 있습니다.');
      return;
    }
    await commitSlotModel({
      name: file.name,
      path: `local://${file.name}`,
      sizeBytes: file.size,
      format: ext,
      registeredAt: Date.now(),
    });
  };

  const handleScanKoraModels = async () => {
    setModalError(null);
    if (!isAndroid) {
      setScannedFiles([]);
      setModalError('Download/KoraModels/ 폴더 스캔은 Android APK에서 지원됩니다. 웹에서는 [기기 파일 선택기]를 사용해 주세요.');
      return;
    }
    setScanning(true);
    try {
      const res = await KoraOnDevice.scanLocalModels();
      const filtered = (res.files || [])
        .filter((f) => Boolean(extractModelExt(f.name || f.path)))
        .sort((a, b) => {
          const aInKora = (a.folder || a.path || '').toLowerCase().includes('koramodels') ? 0 : 1;
          const bInKora = (b.folder || b.path || '').toLowerCase().includes('koramodels') ? 0 : 1;
          if (aInKora !== bInKora) return aInKora - bInKora;
          return (a.name || '').localeCompare(b.name || '');
        });
      setScannedFiles(filtered);
      if (filtered.length === 0) {
        setModalError('Download/KoraModels/ 및 공용 폴더에서 등록 가능한 모델 파일을 찾지 못했습니다.');
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '공용 폴더 스캔에 실패했습니다.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${featureLabel} 로컬 모델 등록`}
    >
      <div
        className="kora-sheet w-full max-w-md rounded-3xl p-4 sm:p-5 space-y-3.5 max-h-[82vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={webFileInputRef}
          type="file"
          accept=".task,.tflite,.litertlm,.gguf,.onnx"
          className="hidden"
          onChange={(e) => void handleWebFileSelected(e)}
        />

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              로컬 모델 등록 · {featureLabel}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] leading-snug">
              직접 준비한 <span className="font-mono">.task · .tflite · .litertlm · .gguf · .onnx</span> 파일을 이 기능 슬롯에 영구 연결합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {currentModel && (
          <div className="rounded-2xl border border-teal-500/30 bg-teal-500/10 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                  현재 등록된 로컬 모델
                </div>
                <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                  {currentModel.name}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {currentModel.path}
                  {currentModel.sizeBytes ? ` · ${formatSlotFileSize(currentModel.sizeBytes)}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleClearSlot()}
                className="min-h-[34px] px-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[11px] font-semibold leading-none whitespace-nowrap inline-flex items-center justify-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>연결 해제</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handlePickFromDevice()}
            disabled={picking}
            className="kora-btn-primary kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {picking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <FileUp className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>기기 파일 선택</span>
          </button>

          <button
            type="button"
            onClick={() => void handleScanKoraModels()}
            disabled={scanning}
            className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <FolderSearch className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            )}
            <span>KoraModels 스캔</span>
          </button>
        </div>

        {modalError && (
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-600 dark:text-rose-300 leading-snug">
            {modalError}
          </div>
        )}

        {scannedFiles && scannedFiles.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              발견된 로컬 모델 ({scannedFiles.length}개) · 탭하여 연결
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
              {scannedFiles.map((file) => {
                const ext = extractModelExt(file.name || file.path);
                const isSelected = currentModel?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() =>
                      void commitSlotModel({
                        name: file.name,
                        path: file.path,
                        sizeBytes: file.sizeBytes,
                        format: ext,
                        registeredAt: Date.now(),
                      })
                    }
                    className={`w-full rounded-xl border px-3 py-2 text-left flex items-center justify-between gap-2 transition ${
                      isSelected
                        ? 'border-teal-500/45 bg-teal-500/12'
                        : 'border-black/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.04] hover:border-sky-500/40'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {file.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {file.folder || file.path}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-sky-500/12 text-sky-700 dark:text-sky-300 whitespace-nowrap shrink-0">
                      {formatSlotFileSize(file.sizeBytes) || ext}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const MlKitGenAiHubCard: React.FC<MlKitGenAiHubCardProps> = ({
  settings,
  onUpdateMlKitSettings,
  onStatusChange,
  onOpenAiCoreHub,
  compact = false,
}) => {
  const isAndroid = isNativeAndroidApp();
  const cfg: MlKitGenAiSettings = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  const [snap, setSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
  const [downloadStates, setDownloadStates] = useState<
    Partial<Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>>
  >({});
  const [releasingAll, setReleasingAll] = useState(false);
  const [slotModalTarget, setSlotModalTarget] = useState<{
    id: MlKitGenAiFeatureId;
    label: string;
  } | null>(null);

  useEffect(() => {
    const unsubCap = subscribeMlKitCapabilities(setSnap);
    const unsubDl = subscribeMlKitDownloadStates(setDownloadStates);
    if (isAndroid) {
      void refreshMlKitCapabilities();
    }
    return () => {
      unsubCap();
      unsubDl();
    };
  }, [isAndroid]);

  const anyActiveDownload = Object.values(downloadStates).some((s) => s?.status === 'downloading');

  const toggleFeatureEnabled = (featureId: MlKitGenAiFeatureId) => {
    const disabled = new Set(cfg.disabledFeatures || []);
    if (disabled.has(featureId)) {
      disabled.delete(featureId);
    } else {
      disabled.add(featureId);
    }
    onUpdateMlKitSettings({
      ...cfg,
      disabledFeatures: Array.from(disabled),
    });
  };

  const handleDownloadFeature = async (featureId: MlKitGenAiFeatureId) => {
    if (!isAndroid || anyActiveDownload) return;
    clearMlKitFeatureDownloadError(featureId);
    try {
      await downloadMlKitFeature(featureId);
      onStatusChange?.(`ML Kit 기능(${featureId}) 모델이 준비되었습니다.`);
    } catch (err) {
      onStatusChange?.(formatMlKitError(err));
    }
  };

  const handleCancelDownload = async (featureId: MlKitGenAiFeatureId) => {
    await cancelMlKitFeatureDownload(featureId);
    onStatusChange?.('모델 다운로드를 취소하고 상태를 재확인했습니다.');
  };

  const handleReleaseAll = async () => {
    if (!isAndroid || releasingAll) return;
    setReleasingAll(true);
    try {
      const released = await releaseMlKitFeature('all');
      onStatusChange?.(
        released.length > 0
          ? `ML Kit 세션 리소스 해제 완료 (${released.join(', ')})`
          : '해제할 활성 ML Kit 세션이 없습니다.'
      );
    } finally {
      setReleasingAll(false);
    }
  };

  return (
    <div
      className={`kora-surface rounded-2xl ${
        compact ? 'p-3.5' : 'p-4'
      } space-y-3.5`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-sky-500 shrink-0" />
            <h4 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
              ML Kit GenAI 기능 허브
            </h4>
            <span
              className={`inline-flex items-center text-[10px] font-semibold leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full ${
                cfg.enabled !== false
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-zinc-500/15 text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {cfg.enabled !== false ? '전역 활성' : '전역 비활성'}
            </span>
          </div>
          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
            시스템 AICore가 기기 사양에 맞춰 모델을 자동 배정하며(수동 Mini/Full 변경 불가), 각 온디바이스 기능은 여유 RAM을 확인한 뒤 안전하게 실행·해제됩니다.
          </p>
          {isAndroid && snap && (
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              {(snap.baseModelName || snap.modelName) && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/15">
                  베이스 모델: {snap.baseModelName || snap.modelName}
                </span>
              )}
              {typeof snap.tokenLimit === 'number' && snap.tokenLimit > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-black/[0.04] dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-300 border border-black/[0.05] dark:border-white/[0.08]">
                  토큰 한도: {snap.tokenLimit.toLocaleString()}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenAiCoreHub && (
            <button
              type="button"
              onClick={onOpenAiCoreHub}
              className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 bg-sky-500/12 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/20 transition"
            >
              <Cpu className="w-3 h-3 shrink-0" />
              <span>AI Core 허브</span>
            </button>
          )}
          {isAndroid && (
            <button
              type="button"
              onClick={() => void refreshMlKitCapabilities(true)}
              disabled={snap?.loading}
              className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-xl text-[11px] font-medium leading-none whitespace-nowrap shrink-0 bg-black/[0.05] dark:bg-white/[0.07] hover:bg-black/[0.09] text-zinc-700 dark:text-zinc-200 transition"
            >
              <RefreshCw className={`w-3 h-3 shrink-0 ${snap?.loading ? 'animate-spin' : ''}`} />
              <span>스캔</span>
            </button>
          )}
          <label className="inline-flex items-center gap-1.5 min-h-[32px] px-1 cursor-pointer text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 text-zinc-800 dark:text-zinc-200">
            <input
              type="checkbox"
              checked={cfg.enabled !== false}
              onChange={(e) =>
                onUpdateMlKitSettings({
                  ...cfg,
                  enabled: e.target.checked,
                })
              }
              className="w-4 h-4 accent-sky-500 rounded shrink-0"
            />
            <span>사용</span>
          </label>
        </div>
      </div>

      <div className="space-y-2.5">
        {MLKIT_HUB_GROUPS.map((grp) => (
          <div
            key={grp.id}
            className="rounded-xl border border-black/[0.05] dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.025] p-2.5 space-y-2"
          >
            <div className="text-[11px] font-bold text-zinc-600 dark:text-zinc-300">
              {grp.title}
            </div>
            <div className="space-y-1.5">
              {grp.items.map((fid) => {
                const cap = snap?.features?.[fid];
                const dlState = downloadStates[fid];
                const customModel = cfg.customFeatureModels?.[fid];
                const badge = getMlKitHubBadge(
                  cap?.status,
                  isAndroid,
                  dlState,
                  cap?.engineMode,
                  Boolean(customModel)
                );
                const enabledItem = !(cfg.disabledFeatures || []).includes(fid);
                const isDlThis = dlState?.status === 'downloading';
                const canRetryOrDownload =
                  isAndroid &&
                  (cap?.status === 'downloadable' ||
                    cap?.status === 'downloading' ||
                    dlState?.status === 'error');
                const detailReason =
                  dlState?.status === 'error' && dlState.errorMessage
                    ? dlState.errorMessage
                    : cap?.reason;
                const featureLabel = cap?.label || fid;
                return (
                  <div
                    key={fid}
                    className="rounded-lg px-2.5 py-2.5 bg-white/70 dark:bg-zinc-900/60 border border-black/[0.04] dark:border-white/[0.05] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11.5px] font-semibold text-zinc-800 dark:text-zinc-100 leading-snug">
                            {featureLabel}
                          </span>
                          <span
                            className={`inline-flex items-center text-[10px] font-semibold leading-none px-2 py-1 rounded-full whitespace-nowrap shrink-0 ${badge.badgeClass}`}
                          >
                            {badge.label}
                          </span>
                          {cap?.loaded && (
                            <span className="inline-flex items-center text-[9.5px] leading-none px-1.5 py-1 rounded-full whitespace-nowrap shrink-0 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                              로드됨
                            </span>
                          )}
                        </div>
                        {customModel && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-md text-[10px] font-mono font-medium bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/20 truncate">
                              <FolderOpen className="w-3 h-3 shrink-0" />
                              <span className="truncate">{customModel.name}</span>
                            </span>
                          </div>
                        )}
                        {detailReason && (
                          <div
                            className={`text-[10px] leading-snug line-clamp-2 ${
                              dlState?.status === 'error'
                                ? 'text-rose-600 dark:text-rose-300'
                                : 'text-zinc-500 dark:text-zinc-400'
                            }`}
                          >
                            {detailReason}
                          </div>
                        )}
                      </div>

                      {cap?.status !== 'sdk_unavailable' && (
                        <label className="inline-flex items-center justify-center min-h-[28px] px-0.5 shrink-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfg.enabled !== false && enabledItem}
                            disabled={cfg.enabled === false}
                            onChange={() => toggleFeatureEnabled(fid)}
                            title="이 기능 UI/연동 활성화"
                            className="w-4 h-4 accent-sky-500 rounded cursor-pointer"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isDlThis ? (
                        <button
                          type="button"
                          onClick={() => void handleCancelDownload(fid)}
                          className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-lg text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300"
                        >
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          <span>
                            {dlState?.percent !== null && dlState?.percent !== undefined
                              ? `${dlState.percent}% · 취소`
                              : '취소'}
                          </span>
                        </button>
                      ) : (
                        canRetryOrDownload && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadFeature(fid)}
                            disabled={anyActiveDownload}
                            className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-lg text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 bg-sky-500 hover:bg-sky-600 text-white disabled:opacity-50"
                          >
                            <Download className="w-3 h-3 shrink-0" />
                            <span>
                              {dlState?.status === 'error'
                                ? '재시도'
                                : cap?.status === 'downloading'
                                  ? '재확인'
                                  : '다운로드'}
                            </span>
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => setSlotModalTarget({ id: fid, label: featureLabel })}
                        className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-lg text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-zinc-700 dark:text-zinc-200 border border-black/[0.06] dark:border-white/[0.09] transition"
                      >
                        <FolderOpen className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span>{customModel ? '모델 교체' : '모델 등록'}</span>
                      </button>

                      {customModel && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextMap = { ...(cfg.customFeatureModels || {}) };
                            delete nextMap[fid];
                            onUpdateMlKitSettings({
                              ...cfg,
                              customFeatureModels: nextMap,
                            });
                            if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
                              void KoraOnDevice.setMlKitFeatureModelSlot({ feature: fid, path: '' }).catch(() => {});
                            }
                            onStatusChange?.(`[${featureLabel}] 로컬 모델 연결을 해제했습니다.`);
                          }}
                          className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2 rounded-lg text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 transition"
                        >
                          <X className="w-3 h-3 shrink-0" />
                          <span>해제</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="pt-1 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-700 dark:text-zinc-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enableAgentToolsInChat !== false}
              onChange={(e) =>
                onUpdateMlKitSettings({
                  ...cfg,
                  enableAgentToolsInChat: e.target.checked,
                })
              }
              className="w-3.5 h-3.5 accent-sky-500 rounded"
            />
            <span>채팅 Agent 도구 호출</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enableSemanticGallerySearch !== false}
              onChange={(e) =>
                onUpdateMlKitSettings({
                  ...cfg,
                  enableSemanticGallerySearch: e.target.checked,
                })
              }
              className="w-3.5 h-3.5 accent-sky-500 rounded"
            />
            <span>시맨틱 갤러리 검색</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enableSemanticRagRerank !== false}
              onChange={(e) =>
                onUpdateMlKitSettings({
                  ...cfg,
                  enableSemanticRagRerank: e.target.checked,
                })
              }
              className="w-3.5 h-3.5 accent-sky-500 rounded"
            />
            <span>RAG 임베딩 리랭킹</span>
          </label>
        </div>

        {isAndroid && (
          <button
            type="button"
            onClick={() => void handleReleaseAll()}
            disabled={releasingAll}
            className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 rounded-xl text-[11px] font-medium leading-none whitespace-nowrap shrink-0 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 transition disabled:opacity-50"
          >
            <Trash2 className="w-3 h-3 shrink-0" />
            <span>전체 세션 해제</span>
          </button>
        )}
      </div>

      <MlKitSlotModelPickerModal
        featureId={slotModalTarget?.id ?? null}
        featureLabel={slotModalTarget?.label ?? ''}
        currentModel={
          slotModalTarget ? cfg.customFeatureModels?.[slotModalTarget.id] ?? null : null
        }
        onRegister={(fid, model) =>
          onUpdateMlKitSettings({
            ...cfg,
            customFeatureModels: {
              ...(cfg.customFeatureModels || {}),
              [fid]: model,
            },
          })
        }
        onClear={(fid) => {
          const nextMap = { ...(cfg.customFeatureModels || {}) };
          delete nextMap[fid];
          onUpdateMlKitSettings({
            ...cfg,
            customFeatureModels: nextMap,
          });
        }}
        onClose={() => setSlotModalTarget(null)}
        onNotice={onStatusChange}
      />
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

const LTM_ENGINE_CHOICE_OPTIONS: Array<{ value: AuxiliaryEngineChoice; label: string }> = [
  ...ENGINE_CHOICE_OPTIONS,
  { value: 'mlkit_summarization', label: 'ML Kit 요약 전용 API (Summarization)' },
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
            {(key === 'ltm' ? LTM_ENGINE_CHOICE_OPTIONS : ENGINE_CHOICE_OPTIONS).map((opt) => (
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
