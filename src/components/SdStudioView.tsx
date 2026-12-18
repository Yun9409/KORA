import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Dices,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  GripVertical,
  Image as ImageIcon,
  Images,
  Layers,
  Loader2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  BookOpen,
} from 'lucide-react';
import { searchKoreanTags } from '../data/koreanTagCsv';
import {
  PromptTagAutocompleteDropdown,
  TagDictionarySelector,
  TagSuggestionItem,
  useKoreanTagDictionary,
  useTagInputFocus,
} from './TagAutocompletePanel';
import type {
  ActiveLoraItem,
  CharacterCard,
  EngineSettings,
  GeneratedImageItem,
  LocalModel,
  LoraMetadataEntry,
  SdModelConfig,
  SdModelVariantTag,
  SdStudioSettings,
  SdTriState,
} from '../types/studio';
import {
  cancelSdStudioGeneration,
  fetchSdBackendCatalog,
  setSdStudioGenerationError,
  setSdStudioTransientImages,
  startSdStudioGeneration,
  testImageBackendConnection,
  useSdStudioLifecycle,
  useSdStudioProgress,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import {
  loadRecentGalleryImagesFromIdb,
} from '../utils/imageGalleryIdb';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type SdServerRuntimeStatus,
  type SdVaultFileEntry,
} from '../utils/nativeBridge';
import {
  applyModelSwitchCleanSet,
  buildHubComponentCandidates,
  buildModelLatestImageMap,
  buildSettingsPatchForSdModelSwitch,
  cleanupUnusedSdVaultFiles,
  collectSdModelVaultPaths,
  createSdModelConfig,
  extractSdModelWorkStateFromSettings,
  findLatestGalleryImageForModel,
  getLoraMetadata,
  getMissingRequiredSdComponents,
  getSdModelDisplayBadges,
  getSelectedSdModelConfig,
  insertAllPromptTriggers,
  isDitModelCandidate,
  isPromptTriggerIncluded,
  loadLoraMetadataMap,
  normalizeLoraTriggerWords,
  normalizeModelMatchKey,
  resolveSdStudioSettings,
  saveLoraMetadata,
  SD_ASPECT_RATIO_PRESETS,
  SD_DIM_STEP,
  SD_HIRES_UPSCALERS,
  SD_PULID_MODES,
  SD_SAMPLER_PILLS,
  SD_SCHEDULER_PILLS,
  SD_STEP_CACHE_MODES,
  applySdAspectRatioPreset,
  computeLinkedSdDimensions,
  detectSdAspectRatioPreset,
  stripModelFileExtension,
  type SdAspectRatioPresetId,
  loadVaultAssetDisplayNames,
  resolveLoraDisplayName,
  resolveLoraVariantTag,
  resolveSdModelDisplayName,
  syncSdModelsRegistry,
  togglePromptTrigger,
} from '../utils/sdStudioHelpers';
import { ImagePromptRefineControl } from './ImagePromptRefineControl';
import {
  normalizeNumericDraftInput,
  NumericInput,
  OptionalNumericInput,
} from './NumericInput';
import { PromptPrefixPresetBar } from './PromptPrefixPresetBar';
import { SdModelConfigModal } from './SdModelConfigModal';
import { SdModelPickerSheet } from './SdModelPickerSheet';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { ViewportComboInput } from './ViewportDropdown';
import { useLongPressReorder } from '../utils/useLongPressReorder';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';

interface SdStudioViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  activeCharacter?: CharacterCard | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
  onOpenGallery: () => void;
  onOpenSettings: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
}

const TRI_OPTIONS: Array<{ id: SdTriState; label: string }> = [
  { id: 'default', label: '기본값' },
  { id: 'on', label: '켬' },
  { id: 'off', label: '끔' },
];

function summarizeSdBackendBadge(raw?: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  const head = clean.split('·')[0]?.trim() || clean;
  if (/^hexagon|htp/i.test(head)) {
    const htpMatch = head.match(/\((HTP[^)]+)\)/i);
    if (htpMatch?.[1]) return `Hexagon NPU · ${htpMatch[1]}`;
    return 'Hexagon NPU (HTP)';
  }
  if (/^opencl/i.test(head)) {
    const adrenoMatch = head.match(/Adreno(?:\(TM\))?\s*([0-9A-Za-z]+)/i);
    if (adrenoMatch?.[1]) return `OpenCL · Adreno ${adrenoMatch[1]}`;
    if (/adreno/i.test(head)) return 'OpenCL · Adreno';
    return 'OpenCL GPU';
  }
  if (/^vulkan/i.test(head)) {
    if (/호환/.test(head)) return 'Vulkan · 호환';
    if (/안전/.test(head)) return 'Vulkan · 안전';
    return 'Vulkan GPU';
  }
  if (/^cpu$/i.test(head)) return 'CPU';
  return head.length > 26 ? `${head.slice(0, 24)}…` : head;
}

function buildLanaSliderProgressStyle(value: number, min: number, max: number): React.CSSProperties {
  const span = max - min;
  const clamped = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const pct = span > 0 ? ((clamped - min) / span) * 100 : 0;
  return {
    '--lana-slider-progress': `${pct.toFixed(2)}%`,
  } as React.CSSProperties;
}

const LanaElapsedBadge: React.FC<{
  generating: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  totalElapsedSec: number | null;
  className: string;
}> = React.memo(({ generating, startedAt, finishedAt, totalElapsedSec, className }) => {
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!generating || startedAt === null) return;
    setNowTickMs(Date.now());
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [generating, startedAt]);

  const activeElapsedSec =
    generating && startedAt !== null
      ? Math.max(0, ((nowTickMs >= startedAt ? nowTickMs : Date.now()) - startedAt) / 1000)
      : totalElapsedSec !== null
        ? totalElapsedSec
        : startedAt !== null && finishedAt !== null
          ? Math.max(0, (finishedAt - startedAt) / 1000)
          : null;

  if (activeElapsedSec === null || !Number.isFinite(activeElapsedSec)) return null;
  return <span className={className}>{`총 ${activeElapsedSec.toFixed(1)}초`}</span>;
});

const MODEL_POSTER_THUMB_MAX_CHARS = 65_536;
const MODEL_POSTER_THUMB_MAX_DIM = 320;
const modelPosterThumbCache = new Map<string, string>();

const EMPTY_GALLERY_HINTS: GeneratedImageItem[] = [];
const GALLERY_POSTER_PRESENCE_HINT: GeneratedImageItem[] = [
  {
    id: '__poster_presence__',
    dataUrl: '',
    prompt: '',
    negativePrompt: '',
    width: 0,
    height: 0,
    steps: 0,
    cfgScale: 0,
    sampler: '',
    seed: 0,
    model: '',
    backend: 'sd',
    createdAt: '',
  },
];

function downscalePosterDataUrl(rawUrl: string): Promise<string> {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    !rawUrl.startsWith('data:image/') ||
    rawUrl.length <= MODEL_POSTER_THUMB_MAX_CHARS
  ) {
    return Promise.resolve(rawUrl);
  }
  const cacheKey = `${rawUrl.length}:${rawUrl.slice(0, 64)}:${rawUrl.slice(-64)}`;
  const cached = modelPosterThumbCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const w = img.naturalWidth || MODEL_POSTER_THUMB_MAX_DIM;
        const h = img.naturalHeight || MODEL_POSTER_THUMB_MAX_DIM;
        const scale = Math.min(1, MODEL_POSTER_THUMB_MAX_DIM / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, tw, th);
        let thumb = canvas.toDataURL('image/webp', 0.82);
        if (!thumb.startsWith('data:image/webp')) {
          thumb = canvas.toDataURL('image/jpeg', 0.82);
        }
        const compact = thumb && thumb.length < rawUrl.length ? thumb : rawUrl;
        if (modelPosterThumbCache.size >= 32) {
          const oldest = modelPosterThumbCache.keys().next().value;
          if (oldest) modelPosterThumbCache.delete(oldest);
        }
        modelPosterThumbCache.set(cacheKey, compact);
        resolve(compact);
      } catch {
        resolve(rawUrl);
      }
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

async function compactModelPosterMap(rawMap: Map<string, string>): Promise<Map<string, string>> {
  if (rawMap.size === 0) return rawMap;
  const entries = await Promise.all(
    Array.from(rawMap.entries()).map(async ([k, url]) => [k, await downscalePosterDataUrl(url)] as const)
  );
  return new Map(entries);
}

function formatSdLogSnapshotText(
  snap: SdServerRuntimeStatus | null,
  lastRun: { path: string; content: string } | null,
  mode: 'live' | 'last'
): string {
  const lines: string[] = [];
  if (snap) {
    lines.push(
      `backend=${snap.backendKind || ''} ${snap.backend || ''}`.trim(),
      `cli=${snap.cliArgsSummary || ''}`,
      `alive=${snap.alive ?? snap.running} exit=${snap.exitCode} stage=${snap.stage} stageElapsedMs=${snap.stageElapsedMs ?? 0}`,
      `lastLogAgeMs=${snap.lastLogAgeMs ?? -1} poll=HTTP ${snap.lastPollHttpStatus ?? 0} ${snap.lastPollError || ''}`.trim(),
      `timing=${snap.timingSummary || ''}`
    );
    if (snap.fallbackReason) lines.push(`fallback=${snap.fallbackReason}`);
    if (snap.crashReason) lines.push(`crash=${snap.crashReason}`);
  }
  if (mode === 'last' && lastRun) {
    lines.push(`--- ${lastRun.path} ---`, lastRun.content);
  } else if (snap) {
    lines.push('--- logs ---', snap.fullLogs || snap.recentLogs || snap.logTail || '');
  }
  return lines.join('\n');
}

const SdProgressScope: React.FC<{
  children: (progress: ImageGenerationProgress | null) => React.ReactNode;
}> = ({ children }) => {
  const progress = useSdStudioProgress();
  return <>{children(progress)}</>;
};

const SdDockStepLabel: React.FC<{ safeSteps: number }> = React.memo(({ safeSteps }) => {
  const progress = useSdStudioProgress();
  const currentStep = progress?.step ?? 0;
  const totalSteps = progress?.totalSteps ?? Math.max(1, safeSteps);
  return <>중단 ({currentStep}/{totalSteps})</>;
});

function deriveSdProgressView(
  genProgress: ImageGenerationProgress | null,
  generating: boolean,
  safeSteps: number,
  showDiffusionProcess: boolean,
  nativeActiveBackend?: string
) {
  const currentStep = genProgress?.step ?? 0;
  const totalSteps = genProgress?.totalSteps ?? Math.max(1, safeSteps);
  const rawProgressPercent =
    typeof genProgress?.percent === 'number'
      ? genProgress.percent
      : totalSteps > 0 && currentStep > 0
        ? Math.min(85, 25 + Math.round((currentStep / totalSteps) * 60))
        : 3;
  const progressPercent = generating ? Math.min(99, Math.max(2, rawProgressPercent)) : rawProgressPercent;
  const progressPhaseText = (genProgress?.phase || '').trim();
  const isTePhase =
    /TE 인코딩|텍스트 인코더|프롬프트 인코딩|참조 이미지 조건|conditioning/i.test(progressPhaseText);
  const isVaePhase =
    !isTePhase && /vae|타일|PNG 인코딩|이미지 복원|업스케일/i.test(progressPhaseText);
  const isDitPhase =
    !isTePhase &&
    !isVaePhase &&
    (/샘플링|sampling/i.test(progressPhaseText) || currentStep > 0);
  const stageStepBadge = isVaePhase
    ? 'VAE 디코딩'
    : isDitPhase
      ? `DiT ${currentStep}/${totalSteps}`
      : isTePhase
        ? 'TE 인코딩'
        : '엔진 준비';
  const livePreviewUrl =
    generating && showDiffusionProcess ? genProgress?.previewDataUrl : undefined;
  const fullBackendLabel = (genProgress?.accelerator || nativeActiveBackend || '').trim();
  const compactBackendBadge = summarizeSdBackendBadge(fullBackendLabel);
  return {
    currentStep,
    totalSteps,
    progressPercent,
    isTePhase,
    isVaePhase,
    isDitPhase,
    stageStepBadge,
    livePreviewUrl,
    fullBackendLabel,
    compactBackendBadge,
  };
}

const SdLogPanel: React.FC<{ progress: ImageGenerationProgress | null; generating: boolean }> = React.memo(
  ({ progress, generating }) => {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<'live' | 'last'>('live');
    const [snap, setSnap] = useState<SdServerRuntimeStatus | null>(null);
    const [lastRun, setLastRun] = useState<{ path: string; content: string; exists: boolean } | null>(null);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
      if (!open || mode !== 'live' || !isNativeAndroidApp()) return;
      let active = true;
      const poll = () => {
        KoraOnDevice.getSdServerStatus({ includeLogs: true, maxLogLines: 140 })
          .then((st) => {
            if (active) setSnap(st);
          })
          .catch(() => undefined);
      };
      poll();
      const timer = window.setInterval(poll, 1200);
      return () => {
        active = false;
        window.clearInterval(timer);
      };
    }, [open, mode]);

    useEffect(() => {
      if (!open) {
        setSnap(null);
        setLastRun(null);
      }
    }, [open]);

    const openLast = useCallback(() => {
      setMode('last');
      setOpen(true);
      KoraOnDevice.readLastSdRunLog()
        .then((r) => setLastRun({ path: r.path, content: r.content, exists: r.exists }))
        .catch(() => setLastRun({ path: '', content: '(직전 로그를 불러오지 못했습니다)', exists: false }));
    }, []);

    const handleCopy = useCallback(async () => {
      let cur = snap;
      let lr = lastRun;
      try {
        if (mode === 'live') {
          cur = await KoraOnDevice.getSdServerStatus({ includeLogs: true, maxLogLines: 160 });
        } else if (!lr) {
          const r = await KoraOnDevice.readLastSdRunLog();
          lr = { path: r.path, content: r.content, exists: r.exists };
        }
      } catch {
        // use cached snapshot
      }
      const text = formatSdLogSnapshotText(cur, lr, mode);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
        } catch {
          // ignore
        }
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }, [snap, lastRun, mode]);

    if (!isNativeAndroidApp()) return null;

    const alive = snap?.alive ?? progress?.alive;
    const exitCode = snap?.exitCode ?? progress?.exitCode;
    const ageMs = snap?.lastLogAgeMs ?? progress?.lastLogAgeMs;
    const stageName = snap?.stage || progress?.stage || '';
    const stageMs = snap?.stageElapsedMs ?? progress?.stageElapsedMs ?? 0;
    const stageLabel =
      stageName === 'conditioning' ? 'TE' : stageName === 'sampling' ? 'DiT' : stageName === 'vae_decode' || stageName === 'tiling' ? 'VAE' : stageName;
    const http = snap?.lastPollHttpStatus ?? progress?.httpStatus;
    const statusLine = [
      alive === undefined ? '' : alive ? 'sd-server 생존' : `sd-server 종료(exit=${exitCode ?? '?'})`,
      typeof ageMs === 'number' && ageMs >= 0 ? `마지막 로그 ${(ageMs / 1000).toFixed(1)}s 전` : '',
      stageLabel ? `${stageLabel} ${(stageMs / 1000).toFixed(1)}s` : '',
      http ? `HTTP ${http}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <details
        className="kora-surface rounded-2xl px-3 py-2 text-[10.5px] font-mono text-slate-600 dark:text-slate-300"
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="cursor-pointer select-none font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2 min-w-0">
          <span className="shrink-0">엔진 · SD 로그 진단{generating ? ' · 생성 중' : ''}</span>
          <span className="min-w-0 truncate text-[10px] opacity-80">{statusLine}</span>
        </summary>
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode('live');
                setOpen(true);
              }}
              className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold"
            >
              실시간 로그 보기
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold"
            >
              {copied ? '복사됨' : '로그 복사'}
            </button>
            <button
              type="button"
              onClick={openLast}
              className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold"
            >
              직전 로그 보기
            </button>
          </div>
          {open && (
            <div className="space-y-1.5">
              {mode === 'live' && snap && (
                <div className="space-y-0.5 break-words">
                  <div className="font-semibold text-[var(--kora-accent-text)]">
                    {snap.backendKind || ''} {snap.backend}
                  </div>
                  {snap.cliArgsSummary && <div>{snap.cliArgsSummary}</div>}
                  <div>
                    TE {((snap.stageTeMs ?? 0) / 1000).toFixed(1)}s · DiT {((snap.stageDitMs ?? 0) / 1000).toFixed(1)}s · VAE{' '}
                    {((snap.stageVaeMs ?? 0) / 1000).toFixed(1)}s
                  </div>
                  {(snap.fallbackReason || snap.crashReason || snap.lastPollError) && (
                    <div className="text-amber-600 dark:text-amber-300">
                      {snap.crashReason || snap.fallbackReason || snap.lastPollError}
                    </div>
                  )}
                </div>
              )}
              {mode === 'last' && lastRun?.path && (
                <div className="opacity-70 break-all">{lastRun.path}</div>
              )}
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-slate-900/[0.05] dark:bg-black/30 p-2 text-[10px] leading-snug">
                {mode === 'live'
                  ? snap?.fullLogs || snap?.recentLogs || '(로그 대기 중...)'
                  : lastRun
                    ? lastRun.exists
                      ? lastRun.content
                      : '(저장된 직전 로그가 없습니다)'
                    : '(불러오는 중...)'}
              </pre>
            </div>
          )}
        </div>
      </details>
    );
  }
);

const TriTogglePills: React.FC<{
  label: string;
  value?: SdTriState;
  onChange: (next: SdTriState) => void;
}> = ({ label, value = 'default', onChange }) => (
  <div className="flex items-center justify-between gap-2 py-0.5">
    <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{label}</span>
    <div className="inline-flex rounded-xl p-0.5 bg-slate-900/[0.06] dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08]">
      {TRI_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
            value === opt.id
              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  </div>
);

export const SdStudioView: React.FC<SdStudioViewProps> = ({
  settings,
  models,
  activeCharacter,
  onUpdateSettings,
  onOpenGallery,
  onOpenSettings,
  onOpenModelHub,
}) => {
  const studio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const selectedModel = useMemo(() => getSelectedSdModelConfig(settings), [settings]);
  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;

  const commitSettings = useCallback(
    (patch: Partial<EngineSettings>) => {
      const base = latestSettingsRef.current;
      const baseStudio = resolveSdStudioSettings(base.sdStudio);
      const mergedStudio = patch.sdStudio
        ? resolveSdStudioSettings({ ...baseStudio, ...patch.sdStudio })
        : baseStudio;
      const mergedSettings: EngineSettings = {
        ...base,
        ...patch,
        sdStudio: mergedStudio,
      };
      const activeId =
        mergedStudio.selectedModelId || getSelectedSdModelConfig(mergedSettings)?.id || '';
      if (activeId) {
        mergedSettings.sdStudio = {
          ...mergedStudio,
          sdPerModelSettings: {
            ...(mergedStudio.sdPerModelSettings || {}),
            [activeId]: extractSdModelWorkStateFromSettings(mergedSettings),
          },
        };
      }
      latestSettingsRef.current = mergedSettings;
      onUpdateSettings({
        ...patch,
        sdStudio: mergedSettings.sdStudio,
      });
    },
    [onUpdateSettings]
  );

  const patchStudio = useCallback(
    (patch: Partial<SdStudioSettings>) => {
      const curStudio = resolveSdStudioSettings(latestSettingsRef.current.sdStudio);
      commitSettings({
        sdStudio: {
          ...curStudio,
          ...patch,
        },
      });
    },
    [commitSettings]
  );

  // Seed per-model profile for active model on first upgrade without overwriting current settings
  useEffect(() => {
    const cur = latestSettingsRef.current;
    const curStudio = resolveSdStudioSettings(cur.sdStudio);
    const activeId = curStudio.selectedModelId || getSelectedSdModelConfig(cur)?.id || '';
    if (activeId && !curStudio.sdPerModelSettings?.[activeId]) {
      onUpdateSettings({
        sdStudio: {
          ...curStudio,
          sdPerModelSettings: {
            ...(curStudio.sdPerModelSettings || {}),
            [activeId]: extractSdModelWorkStateFromSettings(cur),
          },
        },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [workbenchTab, setWorkbenchTab] = useState<'prompt' | 'lora' | 'params'>('prompt');
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({
    prompt: true,
    loras: true,
    sampling: true,
    hires: false,
    advanced: false,
    genOpts: false,
    advSampling: false,
    slg: false,
    controlNet: false,
    photoMaker: false,
    pulid: false,
    vaeTiling: false,
    stepCache: false,
  });

  const toggleCard = (id: string) =>
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));

  // Live catalog, per-model lightweight poster thumbnail map, KORA vault discovery
  const [galleryLatestByModel, setGalleryLatestByModel] = useState<Map<string, string>>(
    () => new Map()
  );
  const [serverModels, setServerModels] = useState<string[]>([]);
  const [serverLoras, setServerLoras] = useState<string[]>([]);
  const [serverUpscalers, setServerUpscalers] = useState<string[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [vaultFiles, setVaultFiles] = useState<SdVaultFileEntry[]>([]);
  const [nativeSdState, setNativeSdState] = useState<{
    hasBinary: boolean;
    running: boolean;
    activeBackend?: string;
    fallbackReason?: string;
    diagSummary?: string;
  } | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);

  // Modals / Pickers
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerOpenAdd, setPickerOpenAdd] = useState(false);
  const [editingModel, setEditingModel] = useState<SdModelConfig | null>(null);
  const [editingIsNew, setEditingIsNew] = useState(false);
  const [tagDictOpen, setTagDictOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const deferredTagSearch = useDeferredValue(tagSearch);
  const {
    focusedField: promptFocusField,
    setFocusedField: setPromptFocusField,
    cursorPos: promptCursorPos,
    setCursorPos: setPromptCursorPos,
    syncCursor: syncPromptCursor,
    handleFocus: handlePromptFocus,
    handleBlur: handlePromptBlur,
    markDropdownInteraction: markPromptDropdownInteraction,
  } = useTagInputFocus<'positive' | 'negative'>();
  const {
    entries: modalDictEntries,
    meta: modalDictMeta,
    presetId: modalDictPresetId,
    loading: modalDictLoading,
    hasCustomCsv: modalHasCustomCsv,
    switchPreset: switchModalDictPreset,
  } = useKoreanTagDictionary(tagDictOpen);
  const [loraPickerOpen, setLoraPickerOpen] = useState(false);
  const [newLoraInput, setNewLoraInput] = useState('');
  const [newLoraFilePath, setNewLoraFilePath] = useState('');
  const [newLoraWeightInput, setNewLoraWeightInput] = useState('1.0');
  const [loraMetaMap, setLoraMetaMap] = useState<Record<string, LoraMetadataEntry>>(() =>
    loadLoraMetadataMap()
  );
  const [editingLoraMetaId, setEditingLoraMetaId] = useState<string | null>(null);
  const [editLoraTriggersText, setEditLoraTriggersText] = useState('');
  const [editLoraRecStrength, setEditLoraRecStrength] = useState('');
  const [editLoraBaseModel, setEditLoraBaseModel] = useState('');
  const [editLoraVariant, setEditLoraVariant] = useState<'' | SdModelVariantTag>('');
  const [editLoraNotes, setEditLoraNotes] = useState('');
  const [advancedSearch, setAdvancedSearch] = useState('');
  const [galleryPickerTarget, setGalleryPickerTarget] = useState<
    null | 'img2img' | 'controlnet' | 'ipadapter' | 'photomaker'
  >(null);

  // Global background-persistent generation & transient runtime image state
  const sdGenState = useSdStudioLifecycle();
  const {
    generating,
    startedAt,
    finishedAt,
    totalElapsedSec,
    error: genError,
    resultImageUrl,
    resultSeed,
    resultModelName,
    resultTimingSummary,
    initImageDataUrl,
    controlNetImageDataUrl,
    ipAdapterImageDataUrl,
    photoMakerPreviewDataUrl,
  } = sdGenState;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (generating) {
      document.documentElement.dataset.sdGenerating = 'true';
    } else {
      delete document.documentElement.dataset.sdGenerating;
    }
    return () => {
      if (!sdGenState.generating) {
        delete document.documentElement.dataset.sdGenerating;
      }
    };
  }, [generating, sdGenState.generating]);

  const settledElapsedSec = !generating
    ? totalElapsedSec !== null
      ? totalElapsedSec
      : startedAt !== null && finishedAt !== null
        ? Math.max(0, (finishedAt - startedAt) / 1000)
        : null
    : null;

  const settledElapsedLabel =
    settledElapsedSec !== null && Number.isFinite(settledElapsedSec)
      ? `총 ${settledElapsedSec.toFixed(1)}초`
      : '';

  const setInitImageDataUrl = useCallback(
    (value: string) => setSdStudioTransientImages({ initImageDataUrl: value }),
    []
  );
  const setControlNetImageDataUrl = useCallback(
    (value: string) => setSdStudioTransientImages({ controlNetImageDataUrl: value }),
    []
  );
  const setIpAdapterImageDataUrl = useCallback(
    (value: string) => setSdStudioTransientImages({ ipAdapterImageDataUrl: value }),
    []
  );
  const setPhotoMakerPreviewDataUrl = useCallback(
    (value: string) => setSdStudioTransientImages({ photoMakerPreviewDataUrl: value }),
    []
  );

  const galleryLoadSeqRef = useRef(0);
  const loadGallery = useCallback(async () => {
    const seq = ++galleryLoadSeqRef.current;
    try {
      const list = await loadRecentGalleryImagesFromIdb(48);
      const rawMap = buildModelLatestImageMap(list);
      const compactMap = await compactModelPosterMap(rawMap);
      if (seq === galleryLoadSeqRef.current) {
        setGalleryLatestByModel(compactMap);
      }
    } catch {
      // Ignore IDB errors
    }
  }, []);

  useEffect(() => {
    void loadGallery();
    const onUpdated = () => void loadGallery();
    const onTrimThumbCache = () => {
      modelPosterThumbCache.clear();
    };
    window.addEventListener('kora:gallery-updated', onUpdated);
    window.addEventListener('kora:memory-cleanup', onTrimThumbCache);
    window.addEventListener('kora:engine-memory-trim', onTrimThumbCache);
    return () => {
      galleryLoadSeqRef.current += 1;
      window.removeEventListener('kora:gallery-updated', onUpdated);
      window.removeEventListener('kora:memory-cleanup', onTrimThumbCache);
      window.removeEventListener('kora:engine-memory-trim', onTrimThumbCache);
    };
  }, [loadGallery]);

  const galleryPosterHints =
    galleryLatestByModel.size > 0 ? GALLERY_POSTER_PRESENCE_HINT : EMPTY_GALLERY_HINTS;

  // Discover KORA private vault files + native sd-server state
  const refreshVaultFiles = useCallback(() => {
    if (!isNativeAndroidApp()) return;
    KoraOnDevice.listSdVaultFiles()
      .then((res) => {
        if (!res) return;
        setVaultFiles(Array.isArray(res.files) ? res.files : []);
      })
      .catch(() => undefined);
  }, []);

  const refreshNativeSdState = useCallback(() => {
    if (!isNativeAndroidApp()) return;
    KoraOnDevice.getEngineStatus({ light: false })
      .then((st) => {
        if (!st) return;
        setNativeSdState({
          hasBinary: Boolean(st.hasSdBinary),
          running: Boolean(st.sdRunning),
          activeBackend: st.sdActiveBackend || undefined,
          fallbackReason: st.sdFallbackReason || undefined,
          diagSummary: st.sdDiagSummary || undefined,
        });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    refreshVaultFiles();
    refreshNativeSdState();
    const onVaultUpdated = () => refreshVaultFiles();
    const onGenSettled = () => refreshNativeSdState();
    window.addEventListener('kora:sd-vault-updated', onVaultUpdated);
    window.addEventListener('kora:sd-generation-settled', onGenSettled);
    return () => {
      window.removeEventListener('kora:sd-vault-updated', onVaultUpdated);
      window.removeEventListener('kora:sd-generation-settled', onGenSettled);
    };
  }, [refreshVaultFiles, refreshNativeSdState]);

  const [assetNameMap, setAssetNameMap] = useState<Record<string, string>>(() =>
    loadVaultAssetDisplayNames()
  );
  const [loraPickerSearch, setLoraPickerSearch] = useState('');
  useEffect(() => {
    const syncMeta = () => setLoraMetaMap(loadLoraMetadataMap());
    const syncNames = () => setAssetNameMap(loadVaultAssetDisplayNames());
    window.addEventListener('kora:lora-metadata-updated', syncMeta);
    window.addEventListener('kora:vault-asset-names-updated', syncNames);
    return () => {
      window.removeEventListener('kora:lora-metadata-updated', syncMeta);
      window.removeEventListener('kora:vault-asset-names-updated', syncNames);
    };
  }, []);

  useEffect(() => {
    if (pickerOpen && isNativeAndroidApp()) {
      refreshVaultFiles();
    }
  }, [pickerOpen, refreshVaultFiles]);

  const refreshServerCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const cat = await fetchSdBackendCatalog(settings);
      setServerModels(cat.models);
      setServerLoras(cat.loras);
      setServerUpscalers(cat.upscalers);
    } finally {
      setLoadingCatalog(false);
    }
  }, [settings]);

  useEffect(() => {
    void refreshServerCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.sdBaseUrl]);

  const handleProbeConnection = async () => {
    setProbeMsg('연결 확인 중...');
    const res = await testImageBackendConnection(settings, 'sd');
    setProbeMsg(res.message);
    if (res.models && res.models.length > 0) {
      setServerModels(res.models);
    }
    refreshNativeSdState();
  };

  const safeSdModelName = settings.sdModelName || '';
  const safePositivePrompt = settings.imgPositivePrompt || '';
  const safeNegativePrompt = settings.imgNegativePrompt || '';
  const safePromptPrefix = settings.imgPromptPrefix || '';
  const safeWidth = typeof settings.imgWidth === 'number' && Number.isFinite(settings.imgWidth) ? settings.imgWidth : 1024;
  const safeHeight = typeof settings.imgHeight === 'number' && Number.isFinite(settings.imgHeight) ? settings.imgHeight : 1024;
  const safeSteps = typeof settings.imgSteps === 'number' && Number.isFinite(settings.imgSteps) ? settings.imgSteps : 28;
  const safeCfgScale = typeof settings.imgCfgScale === 'number' && Number.isFinite(settings.imgCfgScale) ? settings.imgCfgScale : 6.5;
  const safeSeed = typeof settings.imgSeed === 'number' && Number.isFinite(settings.imgSeed) ? settings.imgSeed : -1;
  const safeDistilledCfg = typeof settings.imgDistilledCfg === 'number' && Number.isFinite(settings.imgDistilledCfg) ? settings.imgDistilledCfg : 3.5;
  const safeDenoising = typeof settings.imgDenoisingStrength === 'number' && Number.isFinite(settings.imgDenoisingStrength) ? settings.imgDenoisingStrength : 0.65;

  const activeModelPoster = useMemo(() => {
    if (selectedModel) {
      return findLatestGalleryImageForModel(selectedModel, galleryLatestByModel, galleryPosterHints);
    }
    if (safeSdModelName.trim()) {
      return findLatestGalleryImageForModel(
        { id: safeSdModelName, name: safeSdModelName },
        galleryLatestByModel,
        galleryPosterHints
      );
    }
    return null;
  }, [selectedModel, safeSdModelName, galleryLatestByModel, galleryPosterHints]);

  const tagDictEntries = useMemo(() => {
    if (!tagDictOpen) return [];
    const q = deferredTagSearch.trim();
    if (!q) return modalDictEntries.slice(0, 80);
    return searchKoreanTags(modalDictEntries, q, 80);
  }, [tagDictOpen, deferredTagSearch, modalDictEntries]);

  const appendTagToPrompt = (tag: string) => {
    const cur = safePositivePrompt.trim();
    const next = cur ? `${cur}, ${tag}` : tag;
    commitSettings({ imgPositivePrompt: next });
  };

  const [aspectRatio, setAspectRatio] = useState<SdAspectRatioPresetId>(() =>
    detectSdAspectRatioPreset(safeWidth, safeHeight)
  );
  const lastModelIdForRatioRef = useRef<string | undefined>(selectedModel?.id);
  useEffect(() => {
    if (lastModelIdForRatioRef.current !== selectedModel?.id) {
      lastModelIdForRatioRef.current = selectedModel?.id;
      setAspectRatio(detectSdAspectRatioPreset(safeWidth, safeHeight));
    }
  }, [selectedModel?.id, safeWidth, safeHeight]);

  const handleSelectAspectRatio = useCallback(
    (nextRatio: SdAspectRatioPresetId) => {
      setAspectRatio(nextRatio);
      if (nextRatio === 'free') return;
      const curW = widthCommitRef.current ? widthCommitRef.current() : safeWidth;
      const curH = heightCommitRef.current ? heightCommitRef.current() : safeHeight;
      const { width: nextW, height: nextH } = applySdAspectRatioPreset(
        nextRatio,
        curW,
        curH,
        512,
        2048,
        SD_DIM_STEP
      );
      commitSettings({ imgWidth: nextW, imgHeight: nextH });
    },
    [commitSettings, safeHeight, safeWidth]
  );

  const commitLinkedWidth = useCallback(
    (nextW: number) => {
      const { width: w, height: h } = computeLinkedSdDimensions(
        'width',
        nextW,
        aspectRatio,
        safeWidth,
        safeHeight,
        512,
        2048,
        SD_DIM_STEP
      );
      commitSettings({ imgWidth: w, imgHeight: h });
    },
    [aspectRatio, commitSettings, safeHeight, safeWidth]
  );

  const commitLinkedHeight = useCallback(
    (nextH: number) => {
      const { width: w, height: h } = computeLinkedSdDimensions(
        'height',
        nextH,
        aspectRatio,
        safeWidth,
        safeHeight,
        512,
        2048,
        SD_DIM_STEP
      );
      commitSettings({ imgWidth: w, imgHeight: h });
    },
    [aspectRatio, commitSettings, safeHeight, safeWidth]
  );

  const adjustDimension = (field: 'imgWidth' | 'imgHeight', delta: number) => {
    const cur = field === 'imgWidth' ? safeWidth : safeHeight;
    const target = Math.min(2048, Math.max(512, Math.round((cur + delta) / SD_DIM_STEP) * SD_DIM_STEP));
    if (field === 'imgWidth') {
      commitLinkedWidth(target);
    } else {
      commitLinkedHeight(target);
    }
  };

  const handleFileToDataUrl = async (
    file: File | undefined,
    setter: (val: string) => void
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setter(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const combinedCandidateFiles = useMemo(
    () => buildHubComponentCandidates({ vaultFiles, localModels: models }),
    [models, vaultFiles]
  );

  const handleSelectModel = (model: SdModelConfig) => {
    const cur = latestSettingsRef.current;
    const curStudio = resolveSdStudioSettings(cur.sdStudio);
    const cleanedModel = applyModelSwitchCleanSet(model, combinedCandidateFiles, curStudio.models);
    const existing = curStudio.models.some((m) => m.id === cleanedModel.id);
    const nextModels = existing
      ? curStudio.models.map((m) => (m.id === cleanedModel.id ? cleanedModel : m))
      : [cleanedModel, ...curStudio.models];
    const switchPatch = buildSettingsPatchForSdModelSwitch(cur, cleanedModel, { nextModels });
    latestSettingsRef.current = { ...cur, ...switchPatch } as EngineSettings;
    onUpdateSettings(switchPatch);
    syncSdModelsRegistry(nextModels, switchPatch.activeLoras || []);
  };

  const handleSaveModelConfig = (updated: SdModelConfig) => {
    const cur = latestSettingsRef.current;
    const curStudio = resolveSdStudioSettings(cur.sdStudio);
    const prevModel = curStudio.models.find((m) => m.id === updated.id);
    const exists = Boolean(prevModel);
    const nextModels = exists
      ? curStudio.models.map((m) => (m.id === updated.id ? updated : m))
      : [updated, ...curStudio.models];
    const shouldSyncName =
      curStudio.selectedModelId === updated.id || !curStudio.selectedModelId;
    if (!curStudio.selectedModelId) {
      const switchPatch = buildSettingsPatchForSdModelSwitch(cur, updated, { nextModels });
      latestSettingsRef.current = { ...cur, ...switchPatch } as EngineSettings;
      onUpdateSettings(switchPatch);
      syncSdModelsRegistry(nextModels, switchPatch.activeLoras || []);
    } else {
      onUpdateSettings({
        ...(shouldSyncName
          ? {
              sdModelName:
                updated.apiModelName ||
                updated.checkpointPath ||
                updated.diffusionModelPath ||
                updated.name,
            }
          : {}),
        sdStudio: {
          ...curStudio,
          models: nextModels,
          selectedModelId: shouldSyncName ? updated.id : curStudio.selectedModelId,
        },
      });
      syncSdModelsRegistry(nextModels, cur.activeLoras || []);
    }
    refreshVaultFiles();
    if (prevModel) {
      void cleanupUnusedSdVaultFiles(
        collectSdModelVaultPaths(prevModel),
        nextModels,
        cur.activeLoras || []
      );
    }
  };

  const handleDeleteModel = (id: string) => {
    const cur = latestSettingsRef.current;
    const curStudio = resolveSdStudioSettings(cur.sdStudio);
    const removedModel = curStudio.models.find((m) => m.id === id);
    const nextModels = curStudio.models.filter((m) => m.id !== id);
    const clearedSelection = curStudio.selectedModelId === id;
    const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
    delete nextPerModel[id];
    onUpdateSettings({
      ...(clearedSelection ? { sdModelName: '' } : {}),
      sdStudio: {
        ...curStudio,
        models: nextModels,
        selectedModelId: clearedSelection ? '' : curStudio.selectedModelId,
        sdPerModelSettings: nextPerModel,
      },
    });
    syncSdModelsRegistry(nextModels, cur.activeLoras || []);
    if (removedModel) {
      void cleanupUnusedSdVaultFiles(
        collectSdModelVaultPaths(removedModel),
        nextModels,
        cur.activeLoras || []
      );
    }
  };

  const [loraWeightDrafts, setLoraWeightDrafts] = useState<Record<string, number>>({});
  const loraWeightDraftsRef = useRef<Record<string, number>>({});
  loraWeightDraftsRef.current = loraWeightDrafts;
  const widthCommitRef = useRef<(() => number) | null>(null);
  const heightCommitRef = useRef<(() => number) | null>(null);

  const updateActiveLoras = useCallback(
    (nextLoras: ActiveLoraItem[]) => {
      commitSettings({ activeLoras: nextLoras });
      syncSdModelsRegistry(resolveSdStudioSettings(latestSettingsRef.current.sdStudio).models, nextLoras);
    },
    [commitSettings]
  );

  const flushLoraWeightDraft = useCallback(
    (loraId?: string) => {
      const drafts = loraWeightDraftsRef.current;
      const keys = loraId ? (loraId in drafts ? [loraId] : []) : Object.keys(drafts);
      if (keys.length === 0) return;
      const curLoras = latestSettingsRef.current.activeLoras || [];
      let changed = false;
      const nextLoras = curLoras.map((item) => {
        if (keys.includes(item.id) && typeof drafts[item.id] === 'number' && drafts[item.id] !== item.weight) {
          changed = true;
          return { ...item, weight: drafts[item.id] };
        }
        return item;
      });
      setLoraWeightDrafts((prev) => {
        const copy = { ...prev };
        for (const k of keys) delete copy[k];
        return copy;
      });
      if (changed) {
        updateActiveLoras(nextLoras);
      }
    },
    [updateActiveLoras]
  );

  const studioLoraDrag = useLongPressReorder(settings.activeLoras || [], updateActiveLoras);

  const handleAddLora = (
    nameOrPath: string,
    weightVal?: number,
    explicitPath?: string,
    options?: { useRecommendedIfDefault?: boolean }
  ) => {
    const clean = nameOrPath.trim();
    const resolvedPath = (explicitPath || clean).trim();
    if (!clean && !resolvedPath) return;
    const displayName = clean
      ? stripModelFileExtension(clean)
      : stripModelFileExtension(resolvedPath);
    const meta = getLoraMetadata(
      { name: displayName, filePath: resolvedPath },
      loraMetaMap
    );
    const useRec =
      (weightVal === undefined || options?.useRecommendedIfDefault) &&
      typeof meta?.recommendedStrength === 'number' &&
      Number.isFinite(meta.recommendedStrength);
    const w = useRec
      ? meta!.recommendedStrength!
      : typeof weightVal === 'number' && Number.isFinite(weightVal)
        ? weightVal
        : 1;
    const item: ActiveLoraItem = {
      id: `sd-lora-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: meta?.displayName || displayName,
      filePath: resolvedPath || clean,
      weight: w,
      enabled: true,
    };
    const nextLoras = [...(settings.activeLoras || []), item];
    updateActiveLoras(nextLoras);
  };

  const handleGenerate = async () => {
    if (generating) {
      cancelSdStudioGeneration();
      return;
    }
    const rawPositive = safePositivePrompt.trim();
    if (!rawPositive) {
      setSdStudioGenerationError('생성할 Positive 프롬프트를 입력해 주세요.');
      return;
    }

    // Flush any in-flight resolution/LoRA drafts & persist active model settings before generation
    const committedW = widthCommitRef.current?.();
    const committedH = heightCommitRef.current?.();
    const dimPatch: Partial<EngineSettings> = {};
    if (aspectRatio !== 'free') {
      if (typeof committedW === 'number' && Number.isFinite(committedW) && committedW !== safeWidth) {
        const linked = computeLinkedSdDimensions(
          'width',
          committedW,
          aspectRatio,
          safeWidth,
          safeHeight,
          512,
          2048,
          SD_DIM_STEP
        );
        dimPatch.imgWidth = linked.width;
        dimPatch.imgHeight = linked.height;
      } else if (typeof committedH === 'number' && Number.isFinite(committedH) && committedH !== safeHeight) {
        const linked = computeLinkedSdDimensions(
          'height',
          committedH,
          aspectRatio,
          safeWidth,
          safeHeight,
          512,
          2048,
          SD_DIM_STEP
        );
        dimPatch.imgWidth = linked.width;
        dimPatch.imgHeight = linked.height;
      }
    } else {
      if (typeof committedW === 'number' && Number.isFinite(committedW)) {
        dimPatch.imgWidth = committedW;
      }
      if (typeof committedH === 'number' && Number.isFinite(committedH)) {
        dimPatch.imgHeight = committedH;
      }
    }
    flushLoraWeightDraft();
    commitSettings(dimPatch);

    await startSdStudioGeneration({
      settings: latestSettingsRef.current,
      prompt: rawPositive,
      negativePrompt: safeNegativePrompt,
      steps: safeSteps,
      cfgScale: safeCfgScale,
      sampler: settings.imgSampler,
      selectedModelId: selectedModel?.id,
      selectedModelName: selectedModel?.name,
      showDiffusionProcess: studio.showDiffusionProcess,
      initialDiagSummary: nativeSdState?.diagSummary,
    });
  };

  const vaultLoraSuggestions = useMemo(
    () =>
      vaultFiles
        .filter((f) => f.category === 'loras' && f.path)
        .map((f) => ({ name: f.name, path: f.path })),
    [vaultFiles]
  );

  const advQuery = advancedSearch.trim().toLowerCase();
  const matchesAdvanced = (keywords: string) =>
    !advQuery || keywords.toLowerCase().includes(advQuery);

  const activeLoraCount = (settings.activeLoras || []).filter((l) => l.enabled !== false).length;

  const inputCls =
    'kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none';

  return (
    <div className="kora-studio-canvas flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Compact Studio Status & Quick Actions Bar (global header in App.tsx handles ← Lana) */}
      <div className="shrink-0 px-3 sm:px-5 py-1.5 flex items-center justify-between gap-2 border-b border-[var(--kora-border)] bg-[var(--kora-header)]">
        <div className="min-w-0 flex items-center gap-2">
          <SdProgressScope>
            {(genProgress) => {
              const { fullBackendLabel, compactBackendBadge } = deriveSdProgressView(
                genProgress,
                generating,
                safeSteps,
                studio.showDiffusionProcess,
                nativeSdState?.activeBackend
              );
              return (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold max-w-[240px] sm:max-w-sm truncate ${
              selectedModel?.kind === 'api' && selectedModel.apiEndpoint
                ? 'kora-badge-accent'
                : (genProgress?.fallbackReason || nativeSdState?.fallbackReason)
                  ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                  : nativeSdState?.running || serverModels.length > 0
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    : nativeSdState?.hasBinary
                      ? 'kora-badge-accent'
                      : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
            }`}
            title={fullBackendLabel || undefined}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                selectedModel?.kind === 'api' && selectedModel.apiEndpoint
                  ? 'bg-[var(--kora-accent)]'
                  : (genProgress?.fallbackReason || nativeSdState?.fallbackReason)
                    ? 'bg-amber-500'
                    : nativeSdState?.running || serverModels.length > 0
                      ? 'bg-emerald-500'
                      : 'bg-[var(--kora-accent)]'
              }`}
            />
            <span className="truncate">
              {selectedModel?.kind === 'api' && selectedModel.apiEndpoint
                ? '원격 API'
                : nativeSdState?.running || generating
                  ? (compactBackendBadge || '내장 SD 실행 중')
                  : serverModels.length > 0
                    ? '연결됨'
                    : nativeSdState?.hasBinary
                      ? '내장 SD 준비'
                      : '로컬 대기'}
            </span>
          </span>
              );
            }}
          </SdProgressScope>
        </div>

        {!generating && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenGallery}
              className="kora-btn-glass h-8 w-8 sm:w-auto sm:px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
              title="통합 갤러리"
              aria-label="통합 갤러리"
            >
              <Images className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
              <span className="hidden sm:inline">갤러리</span>
            </button>
            {onOpenModelHub && (
              <button
                type="button"
                onClick={() =>
                  onOpenModelHub({
                    tab: 'civitai',
                    mode: 'image',
                    civitaiType: 'Checkpoint',
                    hfFilter: 'sd_dit',
                  })
                }
                className="kora-btn-tonal h-8 px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">허브</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleProbeConnection()}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200"
              title="연결 테스트"
              aria-label="연결 테스트"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200"
              title="엔진 설정"
              aria-label="엔진 설정"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Scroll Area */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto px-3.5 sm:px-5 pt-3.5 pb-8 space-y-3.5">
          {/* Global backend notice (non-destructive) */}
          {settings.imageBackend !== 'sd' && (
            <div className="kora-glass-tile rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border border-amber-500/35 bg-amber-500/10">
              <span className="text-[11px] text-amber-700 dark:text-amber-300">
                현재 KORA 전역 백엔드는 <strong className="font-mono">{settings.imageBackend}</strong>입니다. (여기서 생성 시 Lana 엔진으로 실행됩니다)
              </span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ imageBackend: 'sd' })}
                className="kora-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
              >
                기본 백엔드로 설정
              </button>
            </div>
          )}

          {probeMsg && (
            <div className="kora-glass-tile rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-[var(--kora-accent-text)]">
              <span className="truncate">{probeMsg}</span>
              <button type="button" onClick={() => setProbeMsg(null)} aria-label="알림 닫기">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Stage-First Header Bar: Active Model & Backend Pill + Model Settings */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  if (generating) return;
                  setPickerOpenAdd(false);
                  setPickerOpen(true);
                }}
                className={`kora-surface-interactive flex-1 min-w-0 rounded-2xl px-3 py-2 flex items-center gap-2.5 text-left ${
                  generating ? 'opacity-90 cursor-default' : ''
                }`}
              >
                {activeModelPoster ? (
                  <img
                    src={activeModelPoster}
                    alt={selectedModel ? resolveSdModelDisplayName(selectedModel, assetNameMap) : safeSdModelName || 'Lana Model'}
                    className="w-9 h-9 rounded-xl object-cover shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-[var(--kora-accent-soft)] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4 text-[var(--kora-accent-text)]" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {selectedModel ? resolveSdModelDisplayName(selectedModel, assetNameMap) : safeSdModelName || '모델을 선택하세요'}
                    </p>
                    {selectedModel && getMissingRequiredSdComponents(selectedModel).missingLabels.length > 0 && (
                      <span
                        className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                        title="인코더/VAE 미등록 — 모델 설정 필요"
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1 mt-0.5 overflow-hidden">
                    {selectedModel ? (
                      getSdModelDisplayBadges(selectedModel, {
                        activeSdBackend: nativeSdState?.activeBackend,
                      })
                        .slice(0, 4)
                        .map((t, idx) => (
                          <span
                            key={t}
                            className={`px-1.5 py-0.2 rounded-md text-[9.5px] font-mono truncate ${
                              t === 'sft'
                                ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-bold uppercase'
                                : t === 'base'
                                  ? 'bg-sky-500/18 text-sky-700 dark:text-sky-300 font-bold uppercase'
                                  : idx === 0
                                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                                    : 'bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {t}
                          </span>
                        ))
                    ) : (
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                        탭하여 모델 선택 또는 추가
                      </span>
                    )}
                  </div>
                </div>
                {!generating && <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
              </button>

              {!generating && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setPickerOpenAdd(true);
                      setPickerOpen(true);
                    }}
                    className="kora-btn-tonal h-[54px] px-3 rounded-2xl text-xs font-semibold flex items-center gap-1 shrink-0"
                    title="모델 추가"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">추가</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      refreshVaultFiles();
                      if (selectedModel) {
                        setEditingIsNew(false);
                        setEditingModel(selectedModel);
                      } else {
                        setEditingIsNew(true);
                        const isDit = isDitModelCandidate({ name: safeSdModelName });
                        setEditingModel(
                          createSdModelConfig({
                            id: `sd-model-${Date.now()}`,
                            name: safeSdModelName || 'Custom Lana Model',
                            kind: isDit ? 'dit' : 'checkpoint',
                            checkpointPath: isDit ? undefined : safeSdModelName || undefined,
                            diffusionModelPath: isDit ? safeSdModelName || undefined : undefined,
                            weightType: isDit ? 'q4_0' : 'default',
                            downloaded: true,
                          })
                        );
                      }
                    }}
                    className="kora-btn-glass h-[54px] px-3 rounded-2xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shrink-0"
                    title="모델 설정"
                  >
                    <Sliders className="w-4 h-4 text-[var(--kora-accent)]" />
                    <span className="hidden sm:inline">모델 설정</span>
                  </button>
                </>
              )}
            </div>

            {selectedModel && getMissingRequiredSdComponents(selectedModel).missingLabels.length > 0 && (
              <div className="rounded-xl bg-amber-500/12 px-3 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
                <span>필수 인코더/VAE 미등록 — [모델 설정]에서 연결해 주세요.</span>
              </div>
            )}

            <SdProgressScope>
              {(genProgress) => {
                const {
                  currentStep,
                  totalSteps,
                  progressPercent,
                  isVaePhase,
                  isDitPhase,
                  stageStepBadge,
                  livePreviewUrl,
                  fullBackendLabel,
                } = deriveSdProgressView(
                  genProgress,
                  generating,
                  safeSteps,
                  studio.showDiffusionProcess,
                  nativeSdState?.activeBackend
                );
                const previewInteractive = !livePreviewUrl && !generating;
                return (
                  <>
            {(genProgress?.fallbackReason || nativeSdState?.fallbackReason) && (
              <div className="rounded-xl bg-amber-500/12 px-3 py-1.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 break-all">
                백엔드 폴백: {genProgress?.fallbackReason || nativeSdState?.fallbackReason}
              </div>
            )}

            {/* Stage-First Lana Canvas */}
            <SdLogPanel progress={genProgress ?? null} generating={generating} />
            {livePreviewUrl || resultImageUrl ? (
              <div className="kora-surface rounded-3xl p-2.5 sm:p-3 space-y-2.5">
                <div
                  role={previewInteractive ? 'button' : undefined}
                  tabIndex={previewInteractive ? 0 : undefined}
                  onClick={previewInteractive ? onOpenGallery : undefined}
                  onKeyDown={(e) => {
                    if (previewInteractive && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onOpenGallery();
                    }
                  }}
                  className={`group relative rounded-2xl overflow-hidden flex items-center justify-center ${
                    previewInteractive ? 'cursor-pointer' : ''
                  }`}
                  title={previewInteractive ? '탭하여 통합 갤러리로 이동' : undefined}
                >
                  <img
                    src={livePreviewUrl || resultImageUrl}
                    alt="Lana generated preview"
                    decoding="async"
                    className={`w-full h-auto max-h-[70vh] object-contain rounded-2xl mx-auto block ${
                      generating && !livePreviewUrl ? 'opacity-75' : ''
                    }`}
                  />
                  {livePreviewUrl || generating ? (
                    <span className="kora-glass-dark absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[10.5px] font-mono font-bold text-white">
                      {livePreviewUrl
                        ? `LIVE · ${isVaePhase ? 'VAE 디코딩' : `${currentStep}/${totalSteps}`}`
                        : stageStepBadge}
                    </span>
                  ) : (
                    <span className="kora-glass-dark absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full text-[11px] font-semibold text-white opacity-85 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                      <Images className="w-3 h-3 text-[var(--kora-accent)]" />
                      갤러리 열기
                    </span>
                  )}
                </div>

                {generating && (
                  <div className="space-y-1.5 px-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono min-w-0">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="text-[var(--kora-accent-text)] font-semibold truncate">
                          {genProgress?.phase || '생성 중...'}
                        </span>
                        <LanaElapsedBadge
                          generating={generating}
                          startedAt={startedAt}
                          finishedAt={finishedAt}
                          totalElapsedSec={totalElapsedSec}
                          className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[10.5px]"
                        />
                      </div>
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                        {progressPercent}% · {stageStepBadge}
                        {isDitPhase && typeof genProgress?.etaSeconds === 'number'
                          ? ` (~${genProgress.etaSeconds}s)`
                          : ''}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[var(--kora-accent)] transition-[width] duration-200"
                        style={{ width: `${Math.min(100, Math.max(2, progressPercent))}%` }}
                      />
                    </div>
                    {(fullBackendLabel ||
                      genProgress?.timingSummary ||
                      genProgress?.lastLog ||
                      genProgress?.diagSummary ||
                      nativeSdState?.diagSummary) && (
                      <details className="group pt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        <summary className="cursor-pointer select-none inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)]">
                          <span>상세 타이밍 · 엔진 로그</span>
                        </summary>
                        <div className="mt-1.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 px-2.5 py-2 space-y-1 text-slate-600 dark:text-slate-300">
                          {fullBackendLabel && (
                            <div className="font-semibold text-[var(--kora-accent-text)] break-words">
                              {fullBackendLabel}
                            </div>
                          )}
                          {genProgress?.timingSummary && (
                            <div className="break-words">⏱ {genProgress.timingSummary}</div>
                          )}
                          {(genProgress?.diagSummary || nativeSdState?.diagSummary || genProgress?.lastLog) && (
                            <div className="whitespace-pre-wrap break-all opacity-90">
                              {genProgress?.diagSummary || nativeSdState?.diagSummary}
                              {genProgress?.lastLog ? `\n${genProgress.lastLog}` : ''}
                            </div>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                )}

                {!generating && !livePreviewUrl && resultImageUrl && (
                  <div className="space-y-2 px-0.5">
                    <div className="space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <div
                        role="status"
                        aria-live="polite"
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono min-w-0"
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                            생성 완료
                          </span>
                          {settledElapsedLabel && (
                            <span className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10.5px]">
                              {settledElapsedLabel}
                            </span>
                          )}
                        </div>
                        <span className="truncate text-[10.5px]">
                          {resultModelName} {resultSeed !== null ? `· seed ${resultSeed}` : ''}
                        </span>
                      </div>
                      {(resultTimingSummary || fullBackendLabel || nativeSdState?.diagSummary) && (
                        <details className="group pt-0.5 text-[10.5px] font-mono">
                          <summary className="cursor-pointer select-none inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)]">
                            <span>상세 타이밍 · 엔진 정보</span>
                          </summary>
                          <div className="mt-1.5 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] px-2.5 py-2 space-y-1 text-slate-600 dark:text-slate-300">
                            {fullBackendLabel && (
                              <p className="font-semibold text-[var(--kora-accent-text)] break-words">
                                {fullBackendLabel}
                              </p>
                            )}
                            {resultTimingSummary && (
                              <p className="leading-relaxed break-words">⏱ {resultTimingSummary}</p>
                            )}
                            {nativeSdState?.diagSummary && (
                              <p className="text-[10px] leading-relaxed whitespace-pre-wrap break-all opacity-85">
                                {nativeSdState.diagSummary}
                              </p>
                            )}
                          </div>
                        </details>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={onOpenGallery}
                        className="kora-btn-primary h-8 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        갤러리에서 보기
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInitImageDataUrl(resultImageUrl);
                          setWorkbenchTab('prompt');
                        }}
                        className="kora-btn-glass h-8 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        img2img 소스로 사용
                      </button>
                      {resultSeed !== null && (
                        <button
                          type="button"
                          onClick={() => commitSettings({ imgSeed: resultSeed })}
                          className="kora-btn-glass h-8 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                        >
                          <Lock className="w-3 h-3 text-[var(--kora-accent)]" />
                          시드 고정 ({resultSeed})
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5 py-1">
                <button
                  type="button"
                  disabled={generating}
                  onClick={generating ? undefined : onOpenGallery}
                  aria-label="통합 갤러리 열기"
                  title={generating ? undefined : '탭하여 RONA 통합 갤러리로 이동'}
                  className={`kora-press aspect-square w-full max-w-[232px] sm:max-w-[256px] mx-auto bg-transparent border-0 p-2 flex items-center justify-center rounded-3xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] ${
                    generating ? 'cursor-default opacity-90' : ''
                  }`}
                >
                  <img
                    src="/icons/lana-ribbon-arona.png"
                    alt="Lana Studio"
                    className="block dark:hidden w-full h-full object-contain select-none drop-shadow-sm"
                  />
                  <img
                    src="/icons/lana-ribbon-plana.png"
                    alt="Lana Studio"
                    className="hidden dark:block w-full h-full object-contain select-none drop-shadow-sm"
                  />
                </button>

                {generating && (
                  <div className="w-full kora-surface rounded-2xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--kora-accent-text)] shrink-0" />
                        <span className="font-semibold text-[var(--kora-accent-text)] truncate">
                          {genProgress?.phase || '생성 준비 중...'}
                        </span>
                        <LanaElapsedBadge
                          generating={generating}
                          startedAt={startedAt}
                          finishedAt={finishedAt}
                          totalElapsedSec={totalElapsedSec}
                          className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[11px]"
                        />
                      </div>
                      <span className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 text-slate-800 dark:text-slate-100">
                        {progressPercent}% · {stageStepBadge}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[var(--kora-accent)] transition-[width] duration-200"
                        style={{ width: `${Math.min(100, Math.max(3, progressPercent))}%` }}
                      />
                    </div>
                    {(fullBackendLabel ||
                      genProgress?.timingSummary ||
                      genProgress?.lastLog ||
                      genProgress?.diagSummary ||
                      nativeSdState?.diagSummary) && (
                      <details className="group pt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        <summary className="cursor-pointer select-none inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)]">
                          <span>상세 타이밍 · 엔진 로그</span>
                        </summary>
                        <div className="mt-1.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 px-2.5 py-2 space-y-1 text-slate-600 dark:text-slate-300">
                          {fullBackendLabel && (
                            <div className="font-semibold text-[var(--kora-accent-text)] break-words">
                              {fullBackendLabel}
                            </div>
                          )}
                          {genProgress?.timingSummary && (
                            <div className="break-words">⏱ {genProgress.timingSummary}</div>
                          )}
                          {(genProgress?.diagSummary || nativeSdState?.diagSummary || genProgress?.lastLog) && (
                            <div className="whitespace-pre-wrap break-all opacity-90">
                              {genProgress?.diagSummary || nativeSdState?.diagSummary}
                              {genProgress?.lastLog ? `\n${genProgress.lastLog}` : ''}
                            </div>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </div>
            )}
                  </>
                );
              }}
            </SdProgressScope>

            {genError && (
              <div className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300 space-y-1">
                {!generating && settledElapsedLabel && (
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono min-w-0">
                    <span className="font-semibold truncate">생성 중단/오류</span>
                    <span className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md bg-rose-500/20 text-rose-700 dark:text-rose-200 text-[10.5px]">
                      {settledElapsedLabel}
                    </span>
                  </div>
                )}
                <div className="whitespace-pre-wrap break-words">{genError}</div>
              </div>
            )}
          </section>

          {/* 3-Tab Compact Liquid Glass Workbench */}
          <div
            role="tablist"
            aria-label="Lana 워크벤치 탭"
            className="kora-surface grid grid-cols-3 gap-1 p-1 rounded-2xl"
          >
            {(
              [
                { id: 'prompt', label: '프롬프트' },
                {
                  id: 'lora',
                  label: activeLoraCount > 0 ? `LoRA · ${activeLoraCount}` : 'LoRA · 스타일',
                },
                { id: 'params', label: '세부 설정' },
              ] as const
            ).map((tabItem) => {
              const active = workbenchTab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setWorkbenchTab(tabItem.id)}
                  className={`relative z-0 h-9 px-2 rounded-xl text-xs font-bold flex items-center justify-center whitespace-nowrap transition-colors ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="lana-workbench-tab"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="kora-glass-pill absolute inset-0 rounded-xl -z-10 border border-[var(--kora-accent)]/40"
                    />
                  )}
                  <span className="truncate">{tabItem.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: 프롬프트 */}
          {workbenchTab === 'prompt' && (
            <section className="kora-surface rounded-2xl p-3.5 sm:p-4 space-y-3.5">
                {/* Prompt Prefix Multi-Presets */}
                <PromptPrefixPresetBar
                  prefix={safePromptPrefix}
                  presets={settings.imgPromptPrefixPresets}
                  onChangePrefix={(nextPrefix) => commitSettings({ imgPromptPrefix: nextPrefix })}
                  onChangePresets={(nextPresets) =>
                    onUpdateSettings({ imgPromptPrefixPresets: nextPresets })
                  }
                  compact
                />

                {/* Positive Prompt + AI Refine & Tag Dictionary */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      긍정 프롬프트
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ImagePromptRefineControl
                        value={safePositivePrompt}
                        onChange={(next) => commitSettings({ imgPositivePrompt: next })}
                        settings={settings}
                        models={models}
                        stylePrefix={safePromptPrefix}
                        fixedAppearance={activeCharacter?.visualAppearance}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => setTagDictOpen(true)}
                        className="kora-btn-glass h-7 px-2.5 rounded-lg text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                      >
                        <BookOpen className="w-3 h-3 text-[var(--kora-accent)]" />
                        태그 사전
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={safePositivePrompt}
                    onFocus={(e) => handlePromptFocus('positive', e.currentTarget)}
                    onBlur={() => handlePromptBlur('positive')}
                    onClick={(e) => syncPromptCursor(e.currentTarget)}
                    onKeyUp={(e) => syncPromptCursor(e.currentTarget)}
                    onSelect={(e) => syncPromptCursor(e.currentTarget)}
                    onChange={(e) => {
                      syncPromptCursor(e.currentTarget);
                      commitSettings({ imgPositivePrompt: e.target.value });
                    }}
                    placeholder="한글로 대충 입력한 뒤 [AI 다듬기 & 영문 번역]을 누르거나 영문 태그를 직접 입력하세요..."
                    className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                  />
                  <PromptTagAutocompleteDropdown
                    value={safePositivePrompt}
                    onChange={(next) => commitSettings({ imgPositivePrompt: next })}
                    active={promptFocusField === 'positive'}
                    cursorPos={promptCursorPos}
                    onCursorAdvance={setPromptCursorPos}
                    onInteract={markPromptDropdownInteraction}
                    onClose={() => setPromptFocusField(null)}
                  />
                </div>

                {/* Negative Prompt */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    부정 프롬프트
                  </label>
                  <textarea
                    rows={2}
                    value={safeNegativePrompt}
                    onFocus={(e) => handlePromptFocus('negative', e.currentTarget)}
                    onBlur={() => handlePromptBlur('negative')}
                    onClick={(e) => syncPromptCursor(e.currentTarget)}
                    onKeyUp={(e) => syncPromptCursor(e.currentTarget)}
                    onSelect={(e) => syncPromptCursor(e.currentTarget)}
                    onChange={(e) => {
                      syncPromptCursor(e.currentTarget);
                      commitSettings({ imgNegativePrompt: e.target.value });
                    }}
                    placeholder="제외할 요소 (lowres, worst quality...)"
                    className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 leading-relaxed"
                  />
                  <PromptTagAutocompleteDropdown
                    value={safeNegativePrompt}
                    onChange={(next) => commitSettings({ imgNegativePrompt: next })}
                    active={promptFocusField === 'negative'}
                    cursorPos={promptCursorPos}
                    onCursorAdvance={setPromptCursorPos}
                    onInteract={markPromptDropdownInteraction}
                    onClose={() => setPromptFocusField(null)}
                  />
                </div>

                {/* Source Image (img2img) */}
                <div className="rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] p-3 space-y-2 border border-slate-200/60 dark:border-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      참조 이미지
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer">
                        <Upload className="w-3 h-3 text-[var(--kora-accent)]" />
                        이미지 선택
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleFileToDataUrl(e.target.files?.[0], setInitImageDataUrl);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setGalleryPickerTarget('img2img')}
                        className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                      >
                        <Images className="w-3 h-3 text-[var(--kora-accent)]" />
                        KORA 갤러리에서 선택
                      </button>
                      {initImageDataUrl && (
                        <button
                          type="button"
                          onClick={() => setInitImageDataUrl('')}
                          className="h-7 px-2 rounded-lg bg-rose-500/15 text-rose-500 text-[11px] font-semibold"
                        >
                          제거
                        </button>
                      )}
                    </div>
                  </div>
                  {initImageDataUrl && (
                    <div className="flex items-center gap-3">
                      <img
                        src={initImageDataUrl}
                        alt="img2img source"
                        className="w-14 h-14 rounded-lg object-cover border border-white/10"
                      />
                      <div className="flex-1 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400">
                            디노이즈 강도
                          </span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {safeDenoising.toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={safeDenoising}
                          style={buildLanaSliderProgressStyle(safeDenoising, 0.05, 1)}
                          onChange={(e) =>
                            commitSettings({ imgDenoisingStrength: Number(e.target.value) })
                          }
                          className="lana-range-slider w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
            </section>
          )}

          {/* TAB 2: LoRA · 스타일 */}
          {workbenchTab === 'lora' && (
            <div className="space-y-3">
              <section className="kora-surface rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    보관 목록 영구 고정 · ON/OFF 토글 · `-15 ~ +15` 이상 자유 입력 · 길게 눌러 순서 변경
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {onOpenModelHub && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenModelHub({
                            tab: 'manage',
                            manageCategory: 'lora',
                          })
                        }
                        className="kora-btn-glass h-8 px-2.5 rounded-xl text-[11px] font-semibold text-[var(--kora-accent-text)] flex items-center gap-1 whitespace-nowrap"
                      >
                        <Layers className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                        모델 허브
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLoraPickerOpen((v) => !v)}
                      className="kora-btn-primary h-8 px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      추가
                    </button>
                  </div>
                </div>

                {loraPickerOpen && (
                  <div className="rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] p-2.5 space-y-2 border border-[var(--kora-accent)]/35">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        보관함 LoRA에서 선택하여 추가
                      </span>
                      {onOpenModelHub && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenModelHub({
                              tab: 'manage',
                              manageCategory: 'lora',
                            })
                          }
                          className="text-[10.5px] font-semibold text-[var(--kora-accent-text)] hover:underline"
                        >
                          새 LoRA 파일 등록/다운로드 →
                        </button>
                      )}
                    </div>

                    {vaultLoraSuggestions.length > 0 ? (
                      <div className="space-y-1.5">
                      <input
                        type="text"
                        value={loraPickerSearch}
                        onChange={(e) => setLoraPickerSearch(e.target.value)}
                        placeholder="표시명 · 원본 파일명 · 베이스 모델 검색..."
                        className="kora-input w-full h-8 px-2.5 rounded-lg text-[11px] text-slate-900 dark:text-white"
                      />
                      <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                        {vaultLoraSuggestions.filter((f) => {
                          const q = loraPickerSearch.trim().toLowerCase();
                          if (!q) return true;
                          const m = getLoraMetadata(
                            { name: stripModelFileExtension(f.name), filePath: f.path, fileName: f.name },
                            loraMetaMap
                          );
                          const dn = resolveLoraDisplayName(
                            { name: stripModelFileExtension(f.name), filePath: f.path, fileName: f.name },
                            loraMetaMap,
                            assetNameMap
                          );
                          const vt = resolveLoraVariantTag(
                            { name: stripModelFileExtension(f.name), filePath: f.path, fileName: f.name },
                            m
                          );
                          return `${dn} ${f.name} ${f.path} ${m?.baseModel || ''} ${vt || ''}`.toLowerCase().includes(q);
                        }).map((f) => {
                          const fallbackName = stripModelFileExtension(f.name);
                          const fMeta = getLoraMetadata(
                            { name: fallbackName, filePath: f.path, fileName: f.name },
                            loraMetaMap
                          );
                          const displayName = resolveLoraDisplayName(
                            { name: fallbackName, filePath: f.path, fileName: f.name },
                            loraMetaMap,
                            assetNameMap
                          );
                          const fVariant = resolveLoraVariantTag(
                            { name: fallbackName, filePath: f.path, fileName: f.name },
                            fMeta
                          );
                          const alreadyAdded = (settings.activeLoras || []).some(
                            (l) =>
                              (l.filePath || '').trim().toLowerCase() ===
                                f.path.trim().toLowerCase() ||
                              normalizeModelMatchKey(l.name) ===
                                normalizeModelMatchKey(displayName) ||
                              normalizeModelMatchKey(l.name) ===
                                normalizeModelMatchKey(fallbackName)
                          );
                          return (
                            <button
                              key={f.path}
                              type="button"
                              disabled={alreadyAdded}
                              onClick={() =>
                                handleAddLora(displayName, undefined, f.path, {
                                  useRecommendedIfDefault: true,
                                })
                              }
                              className={`w-full text-left rounded-xl px-2.5 py-2 border flex items-center justify-between gap-2 transition-colors ${
                                alreadyAdded
                                  ? 'bg-emerald-500/10 border-emerald-500/30 opacity-70 cursor-default'
                                  : 'kora-glass-tile hover:border-[var(--kora-accent)]/60'
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {displayName}
                                </p>
                                {normalizeModelMatchKey(displayName) !== normalizeModelMatchKey(f.name) && (
                                  <p className="text-[9.5px] font-mono text-slate-400 truncate">{f.name}</p>
                                )}
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9.5px] font-semibold ${
                                      fMeta?.baseModel
                                        ? 'bg-violet-500/18 text-violet-700 dark:text-violet-300'
                                        : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {fMeta?.baseModel || '베이스 모델 미지정'}
                                  </span>
                                  {fVariant && (
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold uppercase ${
                                        fVariant === 'sft'
                                          ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                          : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                      }`}
                                    >
                                      {fVariant}
                                    </span>
                                  )}
                                  {typeof fMeta?.recommendedStrength === 'number' && (
                                    <span className="text-[9.5px] font-mono text-amber-600 dark:text-amber-300">
                                      추천 {fMeta.recommendedStrength}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span
                                className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold shrink-0 ${
                                  alreadyAdded
                                    ? 'text-emerald-600 dark:text-emerald-300'
                                    : 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                }`}
                              >
                                {alreadyAdded ? '추가됨' : '+ 추가'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
                        모델 허브 보관함에 등록된 LoRA가 없습니다. [모델 허브]에서 LoRA를 다운로드하거나 직접 등록해 주세요.
                      </p>
                    )}

                    {/* Optional manual/remote server LoRA input */}
                    <div className="pt-1.5 border-t border-slate-200/60 dark:border-white/[0.06] space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <ViewportComboInput
                          value={newLoraInput}
                          onChange={(val) => {
                            setNewLoraInput(val);
                            setNewLoraFilePath(val);
                          }}
                          suggestions={[
                            ...vaultLoraSuggestions.map((f) => f.path),
                            ...serverLoras,
                          ]}
                          placeholder="서버 LoRA 이름 또는 경로 직접 입력"
                          ariaLabel="LoRA 이름 또는 파일 경로"
                          className={`${inputCls} flex-1 min-w-0`}
                        />
                        <input
                          type="text"
                          inputMode="text"
                          value={newLoraWeightInput}
                          onChange={(e) => {
                            const clean = normalizeNumericDraftInput(e.target.value, true);
                            if (
                              clean === '' ||
                              clean === '-' ||
                              clean === '.' ||
                              clean === '-.' ||
                              /^-?\d*\.?\d*$/.test(clean)
                            ) {
                              setNewLoraWeightInput(clean);
                            }
                          }}
                          placeholder="1.0"
                          aria-label="새 LoRA 강도"
                          className="kora-input w-16 h-9 px-2 rounded-xl text-xs font-mono text-right text-slate-900 dark:text-white shrink-0"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const trimmedW = newLoraWeightInput.trim();
                            const parsedW = Number(trimmedW);
                            const useRec =
                              trimmedW === '' || trimmedW === '1' || trimmedW === '1.0';
                            handleAddLora(
                              newLoraInput,
                              Number.isFinite(parsedW) ? parsedW : 1,
                              newLoraFilePath || newLoraInput,
                              { useRecommendedIfDefault: useRec }
                            );
                            setNewLoraInput('');
                            setNewLoraFilePath('');
                            setNewLoraWeightInput('1.0');
                          }}
                          className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          추가
                        </button>
                      </div>
                      {serverLoras.length > 0 && (
                        <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                          {serverLoras.map((l) => (
                            <button
                              key={l}
                              type="button"
                              onClick={() =>
                                handleAddLora(l, undefined, undefined, {
                                  useRecommendedIfDefault: true,
                                })
                              }
                              className="kora-btn-glass px-2 py-0.5 rounded-lg text-[10px] font-mono text-slate-700 dark:text-slate-200"
                            >
                              + {l}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {(settings.activeLoras || []).length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
                    목록에 추가된 LoRA가 없습니다. [+ 추가]로 보관함 LoRA를 선택하거나 [모델 허브]에서 새 LoRA를 등록해 주세요.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(settings.activeLoras || []).map((lora, idx) => {
                      const enabled = lora.enabled !== false;
                      const isDragging = studioLoraDrag.draggingIndex === idx;
                      const dropPos = studioLoraDrag.getDropIndicatorPosition(idx);
                      const loraMeta = getLoraMetadata(lora, loraMetaMap);
                      const displayName = resolveLoraDisplayName(lora, loraMetaMap, assetNameMap);
                      const loraVariant = resolveLoraVariantTag(lora, loraMeta);
                      const triggers = loraMeta?.triggerWords || [];
                      const isEditingMeta = editingLoraMetaId === lora.id;
                      const effectiveWeight =
                        typeof loraWeightDrafts[lora.id] === 'number'
                          ? loraWeightDrafts[lora.id]
                          : lora.weight;
                      return (
                        <div key={lora.id} className="space-y-1">
                          {dropPos === 'top' && (
                            <div className="h-1 rounded-full bg-[var(--kora-accent)] shadow-sm" />
                          )}
                          <div
                            ref={(el) => studioLoraDrag.registerItemRef(idx, el)}
                            {...studioLoraDrag.getItemDragProps(idx)}
                            style={
                              isDragging
                                ? {
                                    transform: `translate3d(0, ${studioLoraDrag.dragOffsetY}px, 0)`,
                                    transition: 'none',
                                  }
                                : undefined
                            }
                            className={`rounded-xl p-2.5 space-y-2 border transition-colors ${
                              isDragging
                                ? 'relative z-30 scale-[1.02] shadow-xl ring-2 ring-[var(--kora-accent)]/75 border-[var(--kora-accent)] bg-white dark:bg-[#1B2230] select-none'
                                : enabled
                                  ? 'bg-slate-900/[0.04] dark:bg-white/[0.05] border-[var(--kora-border-hover)]'
                                  : 'bg-slate-900/[0.02] dark:bg-white/[0.02] border-slate-200/50 dark:border-white/[0.05] opacity-75'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <GripVertical
                                className="w-3.5 h-3.5 text-slate-400 shrink-0 touch-none"
                                aria-hidden="true"
                              />
                              <button
                                type="button"
                                role="switch"
                                aria-checked={enabled}
                                aria-label={`${displayName} ON/OFF`}
                                onClick={() => {
                                  const next = [...(settings.activeLoras || [])];
                                  next[idx] = { ...lora, enabled: !enabled };
                                  updateActiveLoras(next);
                                }}
                                className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                                  enabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/40'
                                }`}
                              >
                                <div
                                  className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                                    enabled ? 'translate-x-4' : 'translate-x-0'
                                  }`}
                                />
                              </button>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-mono font-bold shrink-0 ${
                                  enabled
                                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                                    : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {enabled ? 'ON' : 'OFF'}
                              </span>
                              <div className="flex-1 min-w-0 space-y-0.5">
                                <span
                                  className={`block text-xs font-mono truncate ${
                                    enabled
                                      ? 'text-slate-900 dark:text-white'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                  title={lora.filePath || displayName}
                                >
                                  {displayName}
                                </span>
                                {lora.filePath &&
                                  normalizeModelMatchKey(displayName) !== normalizeModelMatchKey(lora.filePath) && (
                                    <span className="block text-[9.5px] font-mono text-slate-400 truncate">
                                      {lora.filePath.split(/[\\/]/).pop()}
                                    </span>
                                  )}
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span
                                    className={`inline-block px-1.5 py-0.2 rounded text-[9.5px] font-semibold ${
                                      loraMeta?.baseModel
                                        ? 'bg-violet-500/18 text-violet-700 dark:text-violet-300'
                                        : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {loraMeta?.baseModel || '베이스 모델 미지정'}
                                  </span>
                                  {loraVariant && (
                                    <span
                                      className={`inline-block px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold uppercase ${
                                        loraVariant === 'sft'
                                          ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                          : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                      }`}
                                    >
                                      {loraVariant}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextLoras = (settings.activeLoras || []).filter(
                                    (_, i) => i !== idx
                                  );
                                  updateActiveLoras(nextLoras);
                                }}
                                className="text-slate-400 hover:text-rose-500 p-1 shrink-0"
                                aria-label={`${displayName} 목록에서 제거 (보관함 원본 유지)`}
                                title="목록에서 제거 (보관함 원본 유지)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextVal = Number((effectiveWeight - 0.5).toFixed(2));
                                  setLoraWeightDrafts((prev) => {
                                    if (!(lora.id in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[lora.id];
                                    return copy;
                                  });
                                  const next = [...(settings.activeLoras || [])];
                                  next[idx] = {
                                    ...lora,
                                    weight: nextVal,
                                  };
                                  updateActiveLoras(next);
                                }}
                                className="kora-btn-glass w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                              >
                                -
                              </button>
                              <input
                                type="range"
                                min={-15}
                                max={15}
                                step={0.1}
                                value={Math.min(15, Math.max(-15, effectiveWeight))}
                                style={buildLanaSliderProgressStyle(effectiveWeight, -15, 15)}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  setLoraWeightDrafts((prev) => ({ ...prev, [lora.id]: v }));
                                }}
                                onPointerUp={() => flushLoraWeightDraft(lora.id)}
                                onTouchEnd={() => flushLoraWeightDraft(lora.id)}
                                onKeyUp={() => flushLoraWeightDraft(lora.id)}
                                onBlur={() => flushLoraWeightDraft(lora.id)}
                                className="lana-range-slider flex-1"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextVal = Number((effectiveWeight + 0.5).toFixed(2));
                                  setLoraWeightDrafts((prev) => {
                                    if (!(lora.id in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[lora.id];
                                    return copy;
                                  });
                                  const next = [...(settings.activeLoras || [])];
                                  next[idx] = {
                                    ...lora,
                                    weight: nextVal,
                                  };
                                  updateActiveLoras(next);
                                }}
                                className="kora-btn-glass w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                              >
                                +
                              </button>
                              <NumericInput
                                value={effectiveWeight}
                                allowFloat
                                allowNegative
                                fallbackOnEmpty={1}
                                onChange={(v) => {
                                  setLoraWeightDrafts((prev) => {
                                    if (!(lora.id in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[lora.id];
                                    return copy;
                                  });
                                  const next = [...(settings.activeLoras || [])];
                                  next[idx] = {
                                    ...lora,
                                    weight: v,
                                  };
                                  updateActiveLoras(next);
                                }}
                                className="kora-input w-20 h-8 px-2 rounded-lg text-xs font-mono text-right text-slate-900 dark:text-white"
                                ariaLabel={`${lora.name} 강도`}
                              />
                            </div>

                            {/* LoRA Trigger Words & Metadata Bar */}
                            <div
                              className="pt-1.5 border-t border-slate-200/50 dark:border-white/[0.06] space-y-1.5"
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                    트리거워드
                                  </span>
                                  {typeof loraMeta?.recommendedStrength === 'number' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = [...(settings.activeLoras || [])];
                                        next[idx] = {
                                          ...lora,
                                          weight: loraMeta.recommendedStrength!,
                                        };
                                        updateActiveLoras(next);
                                      }}
                                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold border transition-colors ${
                                        Math.abs(lora.weight - loraMeta.recommendedStrength) < 0.001
                                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                          : 'kora-btn-glass text-amber-600 dark:text-amber-300'
                                      }`}
                                      title="탭하여 추천 강도 적용"
                                    >
                                      추천 강도 {loraMeta.recommendedStrength}
                                    </button>
                                  )}
                                  {loraMeta?.sourceUrl && (
                                    <a
                                      href={loraMeta.sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-0.5 text-[10px] text-[var(--kora-accent-text)] hover:underline"
                                      title="원본 모델 페이지 열기"
                                    >
                                      <ExternalLink className="w-2.5 h-2.5" />
                                      출처
                                    </a>
                                  )}
                                </div>
                                <div className="flex items-center gap-1">
                                  {triggers.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        commitSettings({
                                          imgPositivePrompt: insertAllPromptTriggers(
                                            safePositivePrompt,
                                            triggers
                                          ),
                                        })
                                      }
                                      className="kora-btn-glass h-6 px-2 rounded-lg text-[10px] font-semibold text-[var(--kora-accent-text)]"
                                    >
                                      전체 삽입
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditingMeta) {
                                        setEditingLoraMetaId(null);
                                        return;
                                      }
                                      setEditingLoraMetaId(lora.id);
                                      setEditLoraTriggersText(triggers.join(', '));
                                      setEditLoraRecStrength(
                                        typeof loraMeta?.recommendedStrength === 'number'
                                          ? String(loraMeta.recommendedStrength)
                                          : ''
                                      );
                                      setEditLoraBaseModel(loraMeta?.baseModel || '');
                                      setEditLoraVariant(loraMeta?.modelVariant || '');
                                      setEditLoraNotes(loraMeta?.notes || '');
                                    }}
                                    className="kora-btn-glass h-6 px-2 rounded-lg text-[10px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1"
                                  >
                                    <Edit3 className="w-2.5 h-2.5" />
                                    트리거/정보 편집
                                  </button>
                                </div>
                              </div>

                              {triggers.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {triggers.map((tw) => {
                                    const active = isPromptTriggerIncluded(safePositivePrompt, tw);
                                    return (
                                      <button
                                        key={tw}
                                        type="button"
                                        onClick={() =>
                                          commitSettings({
                                            imgPositivePrompt: togglePromptTrigger(
                                              safePositivePrompt,
                                              tw
                                            ),
                                          })
                                        }
                                        className={`px-2 py-0.5 rounded-lg text-[10.5px] font-mono border transition-colors ${
                                          active
                                            ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)] font-semibold'
                                            : 'bg-white/60 dark:bg-white/[0.06] border-slate-300/60 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:border-[var(--kora-accent)]/60'
                                        }`}
                                        title={
                                          active
                                            ? '탭하여 Positive 프롬프트에서 제거'
                                            : '탭하여 Positive 프롬프트에 삽입'
                                        }
                                      >
                                        {active ? '✓ ' : '+ '}
                                        {tw}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                !isEditingMeta && (
                                  <p className="text-[10px] text-slate-400 dark:text-slate-500">
                                    저장된 트리거워드가 없습니다. [트리거 편집]으로 직접 등록할 수 있습니다.
                                  </p>
                                )
                              )}

                              {loraMeta?.notes && !isEditingMeta && (
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                                  {loraMeta.notes}
                                </p>
                              )}

                              {isEditingMeta && (
                                <div className="rounded-xl bg-white/75 dark:bg-black/30 border border-[var(--kora-accent)]/35 p-2.5 space-y-2">
                                  <div>
                                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                      트리거워드 (쉼표 구분)
                                    </label>
                                    <input
                                      type="text"
                                      value={editLoraTriggersText}
                                      onChange={(e) => setEditLoraTriggersText(e.target.value)}
                                      placeholder="예: trigger_word, character_name, outfit"
                                      className="kora-input w-full h-8 px-2 rounded-lg text-[11px] font-mono text-slate-900 dark:text-white"
                                    />
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div>
                                      <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                        기본 추천 강도 (선택)
                                      </label>
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        value={editLoraRecStrength}
                                        onChange={(e) => {
                                          const clean = normalizeNumericDraftInput(
                                            e.target.value,
                                            true
                                          );
                                          if (
                                            clean === '' ||
                                            clean === '-' ||
                                            clean === '.' ||
                                            clean === '-.' ||
                                            /^-?\d*\.?\d*$/.test(clean)
                                          ) {
                                            setEditLoraRecStrength(clean);
                                          }
                                        }}
                                        placeholder="예: 0.8"
                                        className="kora-input w-full h-8 px-2 rounded-lg text-[11px] font-mono text-slate-900 dark:text-white"
                                      />
                                    </div>
                                      <div>
                                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                          베이스 모델 태그 (예: Illustrious, Pony, Flux.1 D)
                                        </label>
                                        <input
                                          type="text"
                                          value={editLoraBaseModel}
                                          onChange={(e) => setEditLoraBaseModel(e.target.value)}
                                          placeholder="예: Illustrious, NoobAI, Pony, SDXL 1.0"
                                          className="kora-input w-full h-8 px-2 rounded-lg text-[11px] font-mono text-slate-900 dark:text-white"
                                        />
                                        <div className="grid grid-cols-3 gap-1 mt-1">
                                          {(
                                            [
                                              { id: '', label: '자동' },
                                              { id: 'base', label: 'base' },
                                              { id: 'sft', label: 'sft' },
                                            ] as const
                                          ).map((opt) => (
                                            <button
                                              key={opt.id || 'auto'}
                                              type="button"
                                              onClick={() => setEditLoraVariant(opt.id)}
                                              className={`h-6 rounded-md text-[10px] font-mono font-semibold border transition-colors ${
                                                editLoraVariant === opt.id
                                                  ? opt.id === 'sft'
                                                    ? 'bg-amber-500 border-amber-500 text-white'
                                                    : opt.id === 'base'
                                                      ? 'bg-sky-500 border-sky-500 text-white'
                                                      : 'bg-slate-700 border-slate-700 text-white dark:bg-white/20 dark:border-white/30'
                                                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                                              }`}
                                            >
                                              {opt.label}
                                            </button>
                                          ))}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                          메모 (선택)
                                        </label>
                                        <input
                                          type="text"
                                          value={editLoraNotes}
                                          onChange={(e) => setEditLoraNotes(e.target.value)}
                                          placeholder="권장 스텝/사용 팁"
                                          className="kora-input w-full h-8 px-2 rounded-lg text-[11px] text-slate-900 dark:text-white"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setEditingLoraMetaId(null)}
                                        className="kora-btn-glass h-7 px-2.5 rounded-lg text-[10.5px] font-semibold"
                                      >
                                        취소
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const parsedStrength = editLoraRecStrength.trim()
                                            ? Number(editLoraRecStrength.trim())
                                            : NaN;
                                          const validStrength = Number.isFinite(parsedStrength)
                                            ? parsedStrength
                                            : undefined;
                                          saveLoraMetadata(
                                            lora,
                                            {
                                              triggerWords:
                                                normalizeLoraTriggerWords(editLoraTriggersText),
                                              recommendedStrength: validStrength,
                                              baseModel: editLoraBaseModel.trim(),
                                              modelVariant: editLoraVariant || undefined,
                                              displayName: loraMeta?.displayName,
                                              notes: editLoraNotes.trim() || undefined,
                                              sourceUrl: loraMeta?.sourceUrl,
                                            },
                                            { overwriteExisting: true }
                                          );
                                        if (validStrength !== undefined) {
                                          const next = [...(settings.activeLoras || [])];
                                          next[idx] = { ...lora, weight: validStrength };
                                          updateActiveLoras(next);
                                        }
                                        setEditingLoraMetaId(null);
                                      }}
                                      className="kora-btn-primary h-7 px-3 rounded-lg text-[10.5px] font-semibold"
                                    >
                                      저장
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                          {dropPos === 'bottom' && (
                            <div className="h-1 rounded-full bg-[var(--kora-accent)] shadow-sm" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedModel?.pinnedLoras && selectedModel.pinnedLoras.length > 0 && (
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    + 모델 고정 LoRA {selectedModel.pinnedLoras.length}개가 함께 적용됩니다 (모델 설정에서 편집).
                  </p>
                )}
              </section>

              <section className="kora-surface rounded-2xl p-3.5 sm:p-4 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  프롬프트 접두사
                </label>
                <textarea
                  rows={2}
                  value={safePromptPrefix}
                  onChange={(e) => commitSettings({ imgPromptPrefix: e.target.value })}
                  placeholder="모든 Positive 프롬프트 맨 앞에 자동 결합됩니다."
                  className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </section>
            </div>
          )}

          {/* TAB 3: 세부 설정 */}
          {workbenchTab === 'params' && (
            <div className="space-y-3">
              {/* Resolution & Core Sampling Parameters */}
              <section className="kora-surface rounded-2xl p-3.5 sm:p-4 space-y-3.5">
                <div className="space-y-2.5">
                  <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    해상도 비율
                  </span>
                  <div className="grid grid-cols-5 gap-1.5">
                    {SD_ASPECT_RATIO_PRESETS.map((p) => {
                      const active = aspectRatio === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectAspectRatio(p.id)}
                          className={`h-8 w-full rounded-xl text-[11px] font-mono font-semibold flex items-center justify-center transition-colors ${
                            active
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Width Slider + -/+ buttons + direct number input */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">가로</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {safeWidth} px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => adjustDimension('imgWidth', -64)}
                        className="kora-btn-glass w-8 h-8 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                        aria-label="가로 감소"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        min={512}
                        max={2048}
                        step={SD_DIM_STEP}
                        value={Math.min(2048, Math.max(512, safeWidth))}
                        style={buildLanaSliderProgressStyle(safeWidth, 512, 2048)}
                        onChange={(e) => commitLinkedWidth(Number(e.target.value))}
                        className="lana-range-slider flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => adjustDimension('imgWidth', 64)}
                        className="kora-btn-glass w-8 h-8 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                        aria-label="가로 증가"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <NumericInput
                        value={safeWidth}
                        min={512}
                        max={2048}
                        roundMultiple={SD_DIM_STEP}
                        fallbackOnEmpty={512}
                        commitOnBlurOnly
                        commitRef={widthCommitRef}
                        onChange={commitLinkedWidth}
                        ariaLabel="가로 직접 입력"
                        className="kora-input w-[68px] h-8 px-2 rounded-xl text-xs font-mono text-right text-slate-900 dark:text-white shrink-0"
                      />
                    </div>
                  </div>

                  {/* Height Slider + -/+ buttons + direct number input */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">세로</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {safeHeight} px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => adjustDimension('imgHeight', -64)}
                        className="kora-btn-glass w-8 h-8 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                        aria-label="세로 감소"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        min={512}
                        max={2048}
                        step={SD_DIM_STEP}
                        value={Math.min(2048, Math.max(512, safeHeight))}
                        style={buildLanaSliderProgressStyle(safeHeight, 512, 2048)}
                        onChange={(e) => commitLinkedHeight(Number(e.target.value))}
                        className="lana-range-slider flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => adjustDimension('imgHeight', 64)}
                        className="kora-btn-glass w-8 h-8 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                        aria-label="세로 증가"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <NumericInput
                        value={safeHeight}
                        min={512}
                        max={2048}
                        roundMultiple={SD_DIM_STEP}
                        fallbackOnEmpty={512}
                        commitOnBlurOnly
                        commitRef={heightCommitRef}
                        onChange={commitLinkedHeight}
                        ariaLabel="세로 직접 입력"
                        className="kora-input w-[68px] h-8 px-2 rounded-xl text-xs font-mono text-right text-slate-900 dark:text-white shrink-0"
                      />
                    </div>
                  </div>
                </div>

                {/* Steps, CFG, Seed */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      스텝
                    </label>
                    <NumericInput
                      value={safeSteps}
                      min={1}
                      max={150}
                      fallbackOnEmpty={20}
                      onChange={(imgSteps) => commitSettings({ imgSteps })}
                      ariaLabel="스텝"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      CFG Scale
                    </label>
                    <NumericInput
                      value={safeCfgScale}
                      allowFloat
                      min={0}
                      max={30}
                      fallbackOnEmpty={6.5}
                      onChange={(imgCfgScale) => commitSettings({ imgCfgScale })}
                      ariaLabel="CFG Scale"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      시드
                    </label>
                    <div className="flex items-center gap-1">
                      <NumericInput
                        value={safeSeed}
                        allowMinusOne
                        fallbackOnEmpty={-1}
                        placeholder="-1 랜덤"
                        onChange={(imgSeed) => commitSettings({ imgSeed })}
                        ariaLabel="시드"
                        className={`${inputCls} flex-1 min-w-0`}
                      />
                      <button
                        type="button"
                        onClick={() => commitSettings({ imgSeed: -1 })}
                        className="kora-btn-glass h-9 w-9 rounded-xl flex items-center justify-center shrink-0 text-[var(--kora-accent)]"
                        title="랜덤 시드"
                      >
                        <Dices className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Auto Upscale + Live Step-by-Step Preview Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="kora-glass-tile rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        자동 업스케일
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        생성 완료 후 자동 확대
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {studio.autoUpscale && (
                        <div className="inline-flex rounded-lg overflow-hidden border border-slate-300/60 dark:border-white/15">
                          {[2, 4].map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              onClick={() => patchStudio({ autoUpscaleScale: sc })}
                              className={`px-2 py-0.5 text-[10px] font-mono font-bold ${
                                studio.autoUpscaleScale === sc
                                  ? 'kora-btn-primary'
                                  : 'text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              {sc}x
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => patchStudio({ autoUpscale: !studio.autoUpscale })}
                        className={`w-10 h-6 rounded-full transition-colors p-0.5 ${
                          studio.autoUpscale ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/40'
                        }`}
                        aria-label="자동 업스케일 토글"
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            studio.autoUpscale ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="kora-glass-tile rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1">
                        <Eye className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                        생성 중 이미지 표시
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        매 스텝 중간 미리보기 실시간 표시
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {studio.showDiffusionProcess && (
                        <div className="inline-flex rounded-lg overflow-hidden border border-slate-300/60 dark:border-white/15">
                          {[1, 2, 4].map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => patchStudio({ previewStride: st })}
                              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                                studio.previewStride === st
                                  ? 'kora-btn-primary'
                                  : 'text-slate-500 dark:text-slate-300'
                              }`}
                              title={`${st} 스텝마다 미리보기`}
                            >
                              {st}s
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          patchStudio({ showDiffusionProcess: !studio.showDiffusionProcess })
                        }
                        className={`w-10 h-6 rounded-full transition-colors p-0.5 ${
                          studio.showDiffusionProcess ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/40'
                        }`}
                        aria-label="생성 중 이미지 표시 토글"
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            studio.showDiffusionProcess ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              {/* 3. 샘플링 Accordion */}
              <section className="kora-surface rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => toggleCard('sampling')}
              className="w-full px-4 py-3 flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold tracking-wider uppercase text-slate-700 dark:text-slate-200">
                  샘플링
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 truncate">
                  {settings.imgSampler} · {settings.imgScheduler}
                </span>
              </div>
              {openCards.sampling ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {openCards.sampling && (
              <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    샘플러
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SD_SAMPLER_PILLS.map((sp) => {
                      const active = settings.imgSampler === sp;
                      return (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => commitSettings({ imgSampler: sp })}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {sp === 'default' ? '기본값' : sp}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    스케줄러
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SD_SCHEDULER_PILLS.map((sc) => {
                      const active = settings.imgScheduler === sc;
                      return (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => commitSettings({ imgScheduler: sc })}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {sc === 'default' ? '기본값' : sc}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 4. HIRES FIX Accordion */}
          <section className="kora-surface rounded-2xl border border-slate-200/75 dark:border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onClick={() => toggleCard('hires')}
              className="w-full px-4 py-3 flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold tracking-wider uppercase text-slate-700 dark:text-slate-200">
                  HIRES FIX
                </span>
                {studio.hiresFix.enabled === 'on' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-500">
                    켬
                  </span>
                )}
              </div>
              {openCards.hires ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {openCards.hires && (
              <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <TriTogglePills
                  label="Enabled"
                  value={studio.hiresFix.enabled}
                  onChange={(enabled) =>
                    patchStudio({ hiresFix: { ...studio.hiresFix, enabled } })
                  }
                />

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    Upscaler
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SD_HIRES_UPSCALERS.map((up) => {
                      const active = (studio.hiresFix.upscaler || 'default') === up;
                      return (
                        <button
                          key={up}
                          type="button"
                          onClick={() =>
                            patchStudio({ hiresFix: { ...studio.hiresFix, upscaler: up } })
                          }
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {up === 'default' ? '기본값' : up}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Upscaler model
                  </label>
                  <ViewportComboInput
                    value={studio.hiresFix.upscalerModel || ''}
                    onChange={(val) =>
                      patchStudio({
                        hiresFix: { ...studio.hiresFix, upscalerModel: val },
                      })
                    }
                    suggestions={serverUpscalers}
                    placeholder="기본값"
                    ariaLabel="Upscaler model"
                    className={inputCls}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Scale
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.scale}
                      allowFloat
                      min={1}
                      onChange={(scale) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, scale },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires Scale"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      가로
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.width}
                      min={64}
                      onChange={(width) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, width },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires 가로"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      세로
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.height}
                      min={64}
                      onChange={(height) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, height },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires 세로"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      스텝
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.steps}
                      min={1}
                      onChange={(steps) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, steps },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires Steps"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      디노이즈 강도
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.denoisingStrength}
                      allowFloat
                      min={0}
                      max={1}
                      onChange={(denoisingStrength) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, denoisingStrength },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires Denoising Strength"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      타일 크기
                    </label>
                    <OptionalNumericInput
                      value={studio.hiresFix.tileSize}
                      min={0}
                      onChange={(tileSize) =>
                        patchStudio({
                          hiresFix: { ...studio.hiresFix, tileSize },
                        })
                      }
                      placeholder="기본값"
                      ariaLabel="Hires Tile Size"
                      className={inputCls}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Custom sigmas
                  </label>
                  <input
                    type="text"
                    value={studio.hiresFix.customSigmas || ''}
                    onChange={(e) =>
                      patchStudio({
                        hiresFix: { ...studio.hiresFix, customSigmas: e.target.value },
                      })
                    }
                    placeholder="쉼표로 구분된 시그마 값"
                    className={inputCls}
                  />
                </div>
              </div>
            )}
          </section>

          {/* 5. 고급 설정 Master Accordion */}
          <section className="kora-surface rounded-2xl border border-slate-200/75 dark:border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onClick={() => toggleCard('advanced')}
              className="w-full px-4 py-3 flex items-center justify-between text-left"
            >
              <span className="text-xs font-bold tracking-wider text-slate-700 dark:text-slate-200">
                고급 설정
              </span>
              {openCards.advanced ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {openCards.advanced && (
              <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                {/* Search generation settings */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={advancedSearch}
                    onChange={(e) => setAdvancedSearch(e.target.value)}
                    placeholder="설정 검색"
                    className="kora-input w-full h-9 pl-8 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                </div>

                {/* 5.1 GENERATION OPTIONS */}
                {matchesAdvanced('generation options clip skip seamless batch count') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('genOpts')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        GENERATION OPTIONS
                      </span>
                      {openCards.genOpts ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.genOpts && (
                      <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              CLIP skip
                            </label>
                            <OptionalNumericInput
                              value={studio.generationOptions.clipSkip}
                              min={1}
                              onChange={(clipSkip) =>
                                patchStudio({
                                  generationOptions: {
                                    ...studio.generationOptions,
                                    clipSkip,
                                  },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="CLIP skip"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Batch count
                            </label>
                            <OptionalNumericInput
                              value={studio.generationOptions.batchCount}
                              min={1}
                              onChange={(batchCount) =>
                                patchStudio({
                                  generationOptions: {
                                    ...studio.generationOptions,
                                    batchCount,
                                  },
                                })
                              }
                              placeholder="1"
                              ariaLabel="Batch count"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <TriTogglePills
                          label="Seamless H"
                          value={studio.generationOptions.seamlessH}
                          onChange={(seamlessH) =>
                            patchStudio({
                              generationOptions: { ...studio.generationOptions, seamlessH },
                            })
                          }
                        />
                        <TriTogglePills
                          label="Seamless V"
                          value={studio.generationOptions.seamlessV}
                          onChange={(seamlessV) =>
                            patchStudio({
                              generationOptions: { ...studio.generationOptions, seamlessV },
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* 5.2 ADVANCED SAMPLING */}
                {matchesAdvanced('advanced sampling image cfg distilled guidance eta flow shift timestep sigmas extra args') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('advSampling')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        ADVANCED SAMPLING
                      </span>
                      {openCards.advSampling ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.advSampling && (
                      <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Image CFG
                            </label>
                            <OptionalNumericInput
                              value={studio.advancedSampling.imageCfgScale}
                              allowFloat
                              min={0}
                              onChange={(imageCfgScale) =>
                                patchStudio({
                                  advancedSampling: {
                                    ...studio.advancedSampling,
                                    imageCfgScale,
                                  },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Image CFG"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Distilled guidance
                            </label>
                            <NumericInput
                              value={safeDistilledCfg}
                              allowFloat
                              min={0}
                              fallbackOnEmpty={3.5}
                              onChange={(imgDistilledCfg) =>
                                commitSettings({ imgDistilledCfg })
                              }
                              ariaLabel="Distilled guidance"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Eta
                            </label>
                            <OptionalNumericInput
                              value={studio.advancedSampling.eta}
                              allowFloat
                              onChange={(eta) =>
                                patchStudio({
                                  advancedSampling: {
                                    ...studio.advancedSampling,
                                    eta,
                                  },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Eta"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Flow shift
                            </label>
                            <OptionalNumericInput
                              value={studio.advancedSampling.flowShift}
                              allowFloat
                              onChange={(flowShift) =>
                                patchStudio({
                                  advancedSampling: {
                                    ...studio.advancedSampling,
                                    flowShift,
                                  },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Flow shift"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Timestep shift
                            </label>
                            <OptionalNumericInput
                              value={studio.advancedSampling.timestepShift}
                              allowFloat
                              onChange={(timestepShift) =>
                                patchStudio({
                                  advancedSampling: {
                                    ...studio.advancedSampling,
                                    timestepShift,
                                  },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Timestep shift"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Custom sigmas
                          </label>
                          <input
                            type="text"
                            value={studio.advancedSampling.customSigmas || ''}
                            onChange={(e) =>
                              patchStudio({
                                advancedSampling: {
                                  ...studio.advancedSampling,
                                  customSigmas: e.target.value,
                                },
                              })
                            }
                            placeholder="선택 사항"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Extra args (JSON 또는 CLI 인자)
                          </label>
                          <input
                            type="text"
                            value={studio.advancedSampling.extraArgs || ''}
                            onChange={(e) =>
                              patchStudio({
                                advancedSampling: {
                                  ...studio.advancedSampling,
                                  extraArgs: e.target.value,
                                },
                              })
                            }
                            placeholder="선택 사항"
                            className={inputCls}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5.3 SKIP LAYER GUIDANCE */}
                {matchesAdvanced('skip layer guidance slg scale layers start end') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('slg')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        SKIP LAYER GUIDANCE
                      </span>
                      {openCards.slg ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.slg && (
                      <div className="px-3 pb-3 pt-1 grid grid-cols-2 gap-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            SLG Scale
                          </label>
                          <OptionalNumericInput
                            value={studio.slg.scale}
                            allowFloat
                            onChange={(scale) =>
                              patchStudio({
                                slg: { ...studio.slg, scale },
                              })
                            }
                            placeholder="기본값"
                            ariaLabel="SLG Scale"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Skip layers
                          </label>
                          <input
                            type="text"
                            value={studio.slg.skipLayers || ''}
                            onChange={(e) =>
                              patchStudio({ slg: { ...studio.slg, skipLayers: e.target.value } })
                            }
                            placeholder="예: 7,8,9"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Layer start
                          </label>
                          <OptionalNumericInput
                            value={studio.slg.layerStart}
                            allowFloat
                            onChange={(layerStart) =>
                              patchStudio({
                                slg: { ...studio.slg, layerStart },
                              })
                            }
                            placeholder="0.01"
                            ariaLabel="Layer start"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Layer end
                          </label>
                          <OptionalNumericInput
                            value={studio.slg.layerEnd}
                            allowFloat
                            onChange={(layerEnd) =>
                              patchStudio({
                                slg: { ...studio.slg, layerEnd },
                              })
                            }
                            placeholder="0.2"
                            ariaLabel="Layer end"
                            className={inputCls}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5.4 CONTROLNET & IP-ADAPTER */}
                {matchesAdvanced('controlnet ip-adapter canny strength scale') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('controlNet')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        CONTROLNET &amp; IP-ADAPTER
                      </span>
                      {openCards.controlNet ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.controlNet && (
                      <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              ControlNet strength
                            </label>
                            <OptionalNumericInput
                              value={studio.controlNet.strength}
                              allowFloat
                              onChange={(strength) =>
                                patchStudio({
                                  controlNet: { ...studio.controlNet, strength },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="ControlNet strength"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              IP-Adapter scale
                            </label>
                            <OptionalNumericInput
                              value={studio.controlNet.ipAdapterScale}
                              allowFloat
                              onChange={(ipAdapterScale) =>
                                patchStudio({
                                  controlNet: { ...studio.controlNet, ipAdapterScale },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="IP-Adapter scale"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <TriTogglePills
                          label="ControlNet canny"
                          value={studio.controlNet.canny}
                          onChange={(canny) =>
                            patchStudio({ controlNet: { ...studio.controlNet, canny } })
                          }
                        />
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="flex flex-col gap-1">
                              <label className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer">
                                <Upload className="w-3 h-3 text-[var(--kora-accent)]" />
                                {controlNetImageDataUrl ? 'ControlNet 교체' : 'ControlNet 이미지'}
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    void handleFileToDataUrl(
                                      e.target.files?.[0],
                                      setControlNetImageDataUrl
                                    );
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => setGalleryPickerTarget('controlnet')}
                                className="kora-btn-glass h-8 px-2 rounded-lg text-[10.5px] font-semibold flex items-center justify-center gap-1 text-slate-700 dark:text-slate-200"
                              >
                                <Images className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
                                KORA 갤러리에서 선택
                              </button>
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer">
                                <Upload className="w-3 h-3 text-[var(--kora-accent)]" />
                                {ipAdapterImageDataUrl ? 'IP-Adapter 교체' : 'IP-Adapter 이미지'}
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    void handleFileToDataUrl(
                                      e.target.files?.[0],
                                      setIpAdapterImageDataUrl
                                    );
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => setGalleryPickerTarget('ipadapter')}
                                className="kora-btn-glass h-8 px-2 rounded-lg text-[10.5px] font-semibold flex items-center justify-center gap-1 text-slate-700 dark:text-slate-200"
                              >
                                <Images className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
                                KORA 갤러리에서 선택
                              </button>
                            </div>
                          </div>
                          {(controlNetImageDataUrl || ipAdapterImageDataUrl) && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {controlNetImageDataUrl && (
                                <div className="flex items-center gap-1.5 rounded-lg bg-black/20 px-2 py-1">
                                  <img
                                    src={controlNetImageDataUrl}
                                    alt="ControlNet"
                                    className="w-8 h-8 rounded object-cover"
                                  />
                                  <span className="text-[10px] text-slate-400">ControlNet</span>
                                  <button
                                    type="button"
                                    onClick={() => setControlNetImageDataUrl('')}
                                    className="text-rose-400 text-[10px] font-semibold"
                                  >
                                    제거
                                  </button>
                                </div>
                              )}
                              {ipAdapterImageDataUrl && (
                                <div className="flex items-center gap-1.5 rounded-lg bg-black/20 px-2 py-1">
                                  <img
                                    src={ipAdapterImageDataUrl}
                                    alt="IP-Adapter"
                                    className="w-8 h-8 rounded object-cover"
                                  />
                                  <span className="text-[10px] text-slate-400">IP-Adapter</span>
                                  <button
                                    type="button"
                                    onClick={() => setIpAdapterImageDataUrl('')}
                                    className="text-rose-400 text-[10px] font-semibold"
                                  >
                                    제거
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5.5 PHOTOMAKER */}
                {matchesAdvanced('photomaker id images style strength ratio normalize') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('photoMaker')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        PHOTOMAKER
                      </span>
                      {openCards.photoMaker ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.photoMaker && (
                      <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div className="space-y-1.5">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                            ID images path
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={studio.photoMaker.idImagesPath || ''}
                              onChange={(e) =>
                                patchStudio({
                                  photoMaker: { ...studio.photoMaker, idImagesPath: e.target.value },
                                })
                              }
                              placeholder="폴더 경로 또는 이미지 선택"
                              className={`${inputCls} flex-1 min-w-[140px]`}
                            />
                            <label className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0">
                              <Upload className="w-3 h-3 text-[var(--kora-accent)]" />
                              이미지 파일
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    void handleFileToDataUrl(f, (url) => {
                                      setPhotoMakerPreviewDataUrl(url);
                                      patchStudio({
                                        photoMaker: { ...studio.photoMaker, idImagesPath: url },
                                      });
                                    });
                                  }
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setGalleryPickerTarget('photomaker')}
                              className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 shrink-0"
                            >
                              <Images className="w-3 h-3 text-[var(--kora-accent)]" />
                              KORA 갤러리에서 선택
                            </button>
                          </div>
                          {photoMakerPreviewDataUrl && (
                            <div className="flex items-center gap-2 pt-1">
                              <img
                                src={photoMakerPreviewDataUrl}
                                alt="PhotoMaker ID"
                                className="w-10 h-10 rounded-lg object-cover border border-white/10"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setPhotoMakerPreviewDataUrl('');
                                  patchStudio({
                                    photoMaker: { ...studio.photoMaker, idImagesPath: '' },
                                  });
                                }}
                                className="text-[11px] text-rose-400 font-semibold"
                              >
                                제거
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Style strength
                            </label>
                            <OptionalNumericInput
                              value={studio.photoMaker.styleStrength}
                              allowFloat
                              onChange={(styleStrength) =>
                                patchStudio({
                                  photoMaker: { ...studio.photoMaker, styleStrength },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Style strength"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Style ratio
                            </label>
                            <OptionalNumericInput
                              value={studio.photoMaker.styleRatio}
                              allowFloat
                              onChange={(styleRatio) =>
                                patchStudio({
                                  photoMaker: { ...studio.photoMaker, styleRatio },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="Style ratio"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <TriTogglePills
                          label="Normalize input"
                          value={studio.photoMaker.normalizeInput}
                          onChange={(normalizeInput) =>
                            patchStudio({
                              photoMaker: { ...studio.photoMaker, normalizeInput },
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* 5.6 PULID */}
                {matchesAdvanced('pulid id weight start end mode fidelity') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('pulid')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        PULID
                      </span>
                      {openCards.pulid ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.pulid && (
                      <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              ID weight
                            </label>
                            <OptionalNumericInput
                              value={studio.pulid.weight}
                              allowFloat
                              onChange={(weight) =>
                                patchStudio({
                                  pulid: { ...studio.pulid, weight },
                                })
                              }
                              placeholder="기본값"
                              ariaLabel="PuLID ID weight"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Start at
                            </label>
                            <OptionalNumericInput
                              value={studio.pulid.startAt}
                              allowFloat
                              onChange={(startAt) =>
                                patchStudio({
                                  pulid: { ...studio.pulid, startAt },
                                })
                              }
                              placeholder="0.0"
                              ariaLabel="PuLID Start at"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              End at
                            </label>
                            <OptionalNumericInput
                              value={studio.pulid.endAt}
                              allowFloat
                              onChange={(endAt) =>
                                patchStudio({
                                  pulid: { ...studio.pulid, endAt },
                                })
                              }
                              placeholder="1.0"
                              ariaLabel="PuLID End at"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {SD_PULID_MODES.map((pm) => {
                            const active = (studio.pulid.mode || 'default') === pm;
                            return (
                              <button
                                key={pm}
                                type="button"
                                onClick={() =>
                                  patchStudio({ pulid: { ...studio.pulid, mode: pm } })
                                }
                                className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border ${
                                  active
                                    ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                    : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {pm === 'default' ? '기본값' : pm}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5.7 VAE TILING */}
                {matchesAdvanced('vae tiling tile size overlap rel size') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('vaeTiling')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        VAE TILING
                      </span>
                      {openCards.vaeTiling ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.vaeTiling && (
                      <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <TriTogglePills
                          label="Enabled"
                          value={studio.vaeTiling.enabled}
                          onChange={(enabled) =>
                            patchStudio({ vaeTiling: { ...studio.vaeTiling, enabled } })
                          }
                        />
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {(
                            [
                              ['tileSizeX', 'Tile size X'],
                              ['tileSizeY', 'Tile size Y'],
                              ['targetOverlap', 'Target overlap'],
                              ['relSizeX', 'Rel size X'],
                              ['relSizeY', 'Rel size Y'],
                            ] as const
                          ).map(([field, lbl]) => (
                            <div key={field}>
                              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                {lbl}
                              </label>
                              <OptionalNumericInput
                                value={studio.vaeTiling[field]}
                                allowFloat={field === 'targetOverlap' || field.startsWith('rel')}
                                onChange={(val) =>
                                  patchStudio({
                                    vaeTiling: {
                                      ...studio.vaeTiling,
                                      [field]: val,
                                    },
                                  })
                                }
                                placeholder="기본값"
                                ariaLabel={lbl}
                                className={inputCls}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5.8 STEP CACHE */}
                {matchesAdvanced('step cache easycache ucache dbcache taylorseer cache_dit threshold') && (
                  <div className="kora-glass-tile rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleCard('stepCache')}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-left"
                    >
                      <span className="text-[11px] font-bold uppercase text-slate-700 dark:text-slate-200">
                        STEP CACHE
                      </span>
                      {openCards.stepCache ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {openCards.stepCache && (
                      <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-slate-200/50 dark:border-white/[0.05]">
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Mode
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {SD_STEP_CACHE_MODES.map((m) => {
                              const active = (studio.stepCache.mode || 'default') === m;
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    patchStudio({
                                      stepCache: { ...studio.stepCache, mode: m },
                                    })
                                  }
                                  className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border ${
                                    active
                                      ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {m === 'default' ? '기본값' : m}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {(
                            [
                              ['reuseThreshold', 'Reuse threshold'],
                              ['startPercent', 'Start percent'],
                              ['endPercent', 'End percent'],
                              ['errorDecayRate', 'Error decay rate'],
                              ['relativeL1Threshold', 'Relative L1 threshold'],
                              ['maxCachedSteps', 'Max cached steps'],
                              ['fnComputeBlocks', 'Fn compute blocks'],
                              ['bnComputeBlocks', 'Bn compute blocks'],
                              ['residualDiffThreshold', 'Residual diff threshold'],
                              ['maxWarmupSteps', 'Max warmup steps'],
                              ['maxContinuousCachedSteps', 'Max continuous steps'],
                            ] as const
                          ).map(([field, lbl]) => (
                            <div key={field}>
                              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                {lbl}
                              </label>
                              <OptionalNumericInput
                                value={studio.stepCache[field]}
                                allowFloat={
                                  ![
                                    'maxCachedSteps',
                                    'fnComputeBlocks',
                                    'bnComputeBlocks',
                                    'maxWarmupSteps',
                                    'maxContinuousCachedSteps',
                                  ].includes(field)
                                }
                                onChange={(val) =>
                                  patchStudio({
                                    stepCache: {
                                      ...studio.stepCache,
                                      [field]: val,
                                    },
                                  })
                                }
                                placeholder="기본값"
                                ariaLabel={lbl}
                                className={inputCls}
                              />
                            </div>
                          ))}
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              SCM mask
                            </label>
                            <input
                              type="text"
                              value={studio.stepCache.scmMask || ''}
                              onChange={(e) =>
                                patchStudio({
                                  stepCache: { ...studio.stepCache, scmMask: e.target.value },
                                })
                              }
                              placeholder="기본값"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              SCM policy
                            </label>
                            <input
                              type="text"
                              value={studio.stepCache.scmPolicy || ''}
                              onChange={(e) =>
                                patchStudio({
                                  stepCache: { ...studio.stepCache, scmPolicy: e.target.value },
                                })
                              }
                              placeholder="기본값"
                              className={inputCls}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Liquid Glass Action Dock */}
      <div className="shrink-0 px-3 sm:px-5 pb-[max(0.65rem,var(--safe-bottom))] pt-1.5">
        <div className="max-w-2xl mx-auto kora-composer-bar rounded-2xl px-3 py-2 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setWorkbenchTab('params')}
              className="kora-btn-glass h-8 px-2.5 rounded-xl text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              title="세부 설정에서 해상도 변경"
            >
              {safeWidth}×{safeHeight}
            </button>
            <button
              type="button"
              onClick={() => setWorkbenchTab('params')}
              className="kora-btn-glass h-8 px-2.5 rounded-xl text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              title="세부 설정에서 스텝 · CFG 변경"
            >
              {safeSteps}st · CFG {safeCfgScale}
            </button>
            {activeLoraCount > 0 && (
              <button
                type="button"
                onClick={() => setWorkbenchTab('lora')}
                className="kora-btn-tonal h-8 px-2.5 rounded-xl text-[11px] font-mono font-semibold whitespace-nowrap shrink-0"
                title="LoRA · 스타일 탭으로 이동"
              >
                LoRA {activeLoraCount}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleGenerate()}
            className={`h-10 px-4 sm:px-5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
              generating
                ? 'bg-rose-500 hover:bg-rose-600 text-white'
                : 'kora-btn-primary'
            }`}
          >
            {generating ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <SdDockStepLabel safeSteps={safeSteps} />
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                생성
              </>
            )}
          </button>
        </div>
      </div>

      {/* Model Picker Bottom Sheet */}
      <SdModelPickerSheet
        open={pickerOpen}
        initialShowAddModal={pickerOpenAdd}
        models={studio.models}
        serverModels={serverModels}
        vaultFiles={vaultFiles}
        apiBodyTemplatePresets={studio.apiBodyTemplatePresets}
        onUpdateApiBodyTemplatePresets={(nextPresets) =>
          patchStudio({ apiBodyTemplatePresets: nextPresets })
        }
        selectedModelId={studio.selectedModelId}
        selectedModelName={safeSdModelName}
        activeSdBackend={nativeSdState?.activeBackend}
        galleryLatestByModel={galleryLatestByModel}
        galleryItems={galleryPosterHints}
        loadingServer={loadingCatalog}
        onRefreshServer={() => void refreshServerCatalog()}
        onVaultFilesUpdated={refreshVaultFiles}
        onSelectModel={handleSelectModel}
        onOpenModelConfig={(m) => {
          refreshVaultFiles();
          setPickerOpen(false);
          setEditingIsNew(false);
          setEditingModel(m);
        }}
        onAddModel={(created) => {
          const cur = latestSettingsRef.current;
          const curStudio = resolveSdStudioSettings(cur.sdStudio);
          const exists = curStudio.models.some(
            (x) => normalizeModelMatchKey(x.name) === normalizeModelMatchKey(created.name)
          );
          const nextModels = exists ? curStudio.models : [created, ...curStudio.models];
          const switchPatch = buildSettingsPatchForSdModelSwitch(cur, created, { nextModels });
          latestSettingsRef.current = { ...cur, ...switchPatch } as EngineSettings;
          onUpdateSettings(switchPatch);
          syncSdModelsRegistry(nextModels, switchPatch.activeLoras || []);
        }}
        onClose={() => {
          setPickerOpen(false);
          setPickerOpenAdd(false);
        }}
        onOpenModelHub={onOpenModelHub}
      />

      {/* Unified Gallery Picker Modal for img2img / ControlNet / IP-Adapter / PhotoMaker */}
      <UnifiedGalleryPickerModal
        isOpen={galleryPickerTarget !== null}
        onClose={() => setGalleryPickerTarget(null)}
        onSelect={(item) => {
          if (!item?.dataUrl) {
            setGalleryPickerTarget(null);
            return;
          }
          if (galleryPickerTarget === 'img2img') {
            setInitImageDataUrl(item.dataUrl);
          } else if (galleryPickerTarget === 'controlnet') {
            setControlNetImageDataUrl(item.dataUrl);
          } else if (galleryPickerTarget === 'ipadapter') {
            setIpAdapterImageDataUrl(item.dataUrl);
          } else if (galleryPickerTarget === 'photomaker') {
            setPhotoMakerPreviewDataUrl(item.dataUrl);
            patchStudio({
              photoMaker: {
                ...studio.photoMaker,
                idImagesPath: item.nativePath || item.dataUrl,
              },
            });
          }
          setGalleryPickerTarget(null);
        }}
        title={
          galleryPickerTarget === 'controlnet'
            ? 'ControlNet 이미지 선택'
            : galleryPickerTarget === 'ipadapter'
              ? 'IP-Adapter 이미지 선택'
              : galleryPickerTarget === 'photomaker'
                ? 'PhotoMaker ID 이미지 선택'
                : 'img2img 소스 이미지 선택'
        }
        subtitle="KORA 통합 갤러리에서 이미지를 선택해 바로 적용합니다"
        settings={settings}
      />

      {/* Model Settings Modal */}
      <SdModelConfigModal
        open={Boolean(editingModel)}
        model={editingModel}
        isNew={editingIsNew}
        sharedPaths={studio.sharedPaths}
        existingModels={studio.models}
        localModels={models}
        vaultFiles={vaultFiles}
        onVaultFilesUpdated={refreshVaultFiles}
        onOpenModelHub={onOpenModelHub}
        onClose={() => setEditingModel(null)}
        onSave={handleSaveModelConfig}
        onDelete={handleDeleteModel}
      />

      {/* Danbooru Tag Dictionary Modal */}
      {tagDictOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md overscroll-contain p-0 sm:p-4"
          onClick={() => setTagDictOpen(false)}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-lg max-h-[80vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 flex items-center justify-between border-b border-slate-200/70 dark:border-white/[0.08]">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[var(--kora-accent)]" />
                한/영 Danbooru 태그 사전
              </h3>
              <button
                type="button"
                onClick={() => setTagDictOpen(false)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200/60 dark:border-white/[0.06] space-y-2">
              <TagDictionarySelector
                presetId={modalDictPresetId}
                onChange={switchModalDictPreset}
                loading={modalDictLoading}
                count={modalDictMeta.count}
                hasCustomCsv={modalHasCustomCsv}
              />
              <input
                type="text"
                value={tagSearch}
                onChange={(e) => setTagSearch(e.target.value)}
                placeholder="한국어 키워드·부연설명 또는 영문 태그 검색 (예: 긴머리, 감상자, backlight)"
                className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {modalDictLoading && tagDictEntries.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--kora-accent)]" />
                  <span>태그 사전 불러오는 중...</span>
                </div>
              ) : tagDictEntries.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  검색 결과가 없습니다.
                </p>
              ) : (
                tagDictEntries.map((entry) => (
                  <TagSuggestionItem
                    key={entry.rawTag || entry.tag}
                    entry={entry}
                    onSelect={(selected) => appendTagToPrompt(selected.tag)}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
