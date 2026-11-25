import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
  Zap,
  AlertCircle,
  KeyRound,
  X,
} from 'lucide-react';
import type {
  EngineSettings,
  HubModelResult,
  ImageBaseArch,
  LocalModel,
  ModelAdapters,
  QuantType,
} from '../types/studio';
import { inspectLocalModelFile, estimateKvCacheMB } from '../utils/fileParsers';
import { buildConversionPipelineCommands } from '../utils/localBackends';

interface ModelHubAndQuantizerProps {
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

const IMAGE_ARCH_OPTIONS: ImageBaseArch[] = [
  'Flux 2 Klein 4B',
  'Flux 2 Klein 9B',
  'Krea 2',
  'MOSS',
  'Qwen Image 2.1',
  'Z-Image Turbo',
  'SDXL',
  'SD1.5',
  'Wan 2.2 Turbo',
];

const QUANT_RATIOS: Record<QuantType, { ratio: number; label: string; desc: string }> = {
  Q4_K_M: { ratio: 0.28, label: 'Q4_K_M (권장)', desc: '품질·용량 최적 균형 (sd.cpp / llama.cpp)' },
  Q4_0: { ratio: 0.25, label: 'Q4_0 (초경량)', desc: '최소 메모리 점유 · 빠른 로드' },
  Q5_K_M: { ratio: 0.35, label: 'Q5_K_M', desc: '고화질 유지 · 중간 용량' },
  IQ4_XS: { ratio: 0.23, label: 'IQ4_XS', desc: '초저용량 비선형 4비트' },
  W4A16: { ratio: 0.24, label: 'Qualcomm QNN W4A16', desc: 'Snapdragon NPU (HTP) 하드웨어 가속' },
  INT4: { ratio: 0.26, label: 'LiteRT INT4', desc: 'Google AI Edge 모바일 온디바이스' },
  Q8_0: { ratio: 0.52, label: 'Q8_0', desc: '거의 무손실 (여유공간 주의)' },
  BF16: { ratio: 1.0, label: 'BF16', desc: '원본 정밀도' },
  FP16: { ratio: 1.0, label: 'FP16', desc: '원본 정밀도' },
};

const TURBO_LORA_PRESETS = [
  { name: 'Hyper-FLUX-4step-Turbo.safetensors', steps: 4 as const },
  { name: 'FLUX-Turbo-Alpha-8step.safetensors', steps: 8 as const },
  { name: 'Krea2-Distilled-8step.safetensors', steps: 8 as const },
  { name: 'MOSS-Turbo-4step-v1.safetensors', steps: 4 as const },
  { name: 'DMD2-SDXL-4step.safetensors', steps: 4 as const },
];

export const ModelHubAndQuantizer: React.FC<ModelHubAndQuantizerProps> = ({
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  settings,
  onUpdateSettings,
}) => {
  const [subTab, setSubTab] = useState<'local' | 'convert' | 'hub'>('local');
  const [categoryFilter, setCategoryFilter] = useState<'all' | LocalModel['category']>('all');
  const [adapterModalModel, setAdapterModalModel] = useState<LocalModel | null>(null);
  const [inspectBanner, setInspectBanner] = useState<string | null>(null);

  // Turbo LoRA + Q4_K_M Converter State
  const [convBaseArch, setConvBaseArch] = useState<ImageBaseArch>('Flux 2 Klein 4B');
  const [convFileName, setConvFileName] = useState('flux2_klein_4b_fp16.safetensors');
  const [convOrigSizeGB, setConvOrigSizeGB] = useState(8.4);
  const [convTurboLora, setConvTurboLora] = useState(TURBO_LORA_PRESETS[0].name);
  const [convTurboSteps, setConvTurboSteps] = useState<4 | 8>(4);
  const [convTurboStrength, setConvTurboStrength] = useState(1.0);
  const [convTargetQuant, setConvTargetQuant] = useState<QuantType>('Q4_K_M');
  const [convCopied, setConvCopied] = useState(false);

  // Civitai & HuggingFace Hub State
  const [hubSource, setHubSource] = useState<'huggingface' | 'civitai'>('huggingface');
  const [hubQuery, setHubQuery] = useState('gguf q4_k_m');
  const [hubFormatFilter, setHubFormatFilter] = useState('all');
  const [hubResults, setHubResults] = useState<HubModelResult[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const [hasSearchedHub, setHasSearchedHub] = useState(false);
  const [showHubTokens, setShowHubTokens] = useState(false);

  const localModelFileRef = useRef<HTMLInputElement>(null);
  const convSourceFileRef = useRef<HTMLInputElement>(null);

  // Storage & Memory Budget math (8~10GB Mobile Free Space Optimization)
  const storageStats = useMemo(() => {
    const rawTotalMB = models.reduce((acc, m) => acc + m.sizeMB, 0);
    const sharedReusableCount = models.filter((m) => m.reusesSharedBase).length;
    const savedBySharedBaseMB =
      settings.sharedBaseReuse && sharedReusableCount > 1
        ? (sharedReusableCount - 1) * 920
        : 0;
    const effectiveUsedMB = Math.max(400, rawTotalMB - savedBySharedBaseMB);
    const budgetMB = settings.mobileStorageBudgetGB * 1024;
    const pct = Math.min(100, Math.round((effectiveUsedMB / budgetMB) * 100));
    const kvCacheMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheQuant);

    return {
      effectiveUsedGB: effectiveUsedMB / 1024,
      savedBySharedBaseGB: savedBySharedBaseMB / 1024,
      budgetGB: settings.mobileStorageBudgetGB,
      pct,
      kvCacheMB,
      isTight: pct >= 82,
      isOver: effectiveUsedMB > budgetMB,
    };
  }, [models, settings]);

  const estimatedConvertedGB = useMemo(() => {
    const ratio = QUANT_RATIOS[convTargetQuant]?.ratio ?? 0.28;
    const baseSharingDiscount = settings.sharedBaseReuse ? 0.88 : 1.0;
    return Number((convOrigSizeGB * ratio * baseSharingDiscount).toFixed(2));
  }, [convOrigSizeGB, convTargetQuant, settings.sharedBaseReuse]);

  const conversionScript = useMemo(
    () =>
      buildConversionPipelineCommands({
        sourceFile: convFileName,
        baseArch: convBaseArch,
        turboLoraName: convTurboLora,
        turboSteps: convTurboSteps,
        turboStrength: convTurboStrength,
        targetQuant: convTargetQuant,
        reuseSharedBase: settings.sharedBaseReuse,
        accelerator: settings.hardwareBackend,
      }),
    [
      convFileName,
      convBaseArch,
      convTurboLora,
      convTurboSteps,
      convTurboStrength,
      convTargetQuant,
      settings.sharedBaseReuse,
      settings.hardwareBackend,
    ]
  );

  const handleRegisterLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const inspected = await inspectLocalModelFile(file);
      const newModel: LocalModel = {
        id: `mdl-${Date.now()}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        fileName: file.name,
        category: inspected.category,
        format: inspected.format,
        baseArch: inspected.detectedArch,
        engine:
          inspected.format === 'litert'
            ? 'litert'
            : inspected.format === 'qnn'
              ? 'qnn'
              : inspected.category === 'llm'
                ? 'llama.cpp'
                : 'sd.cpp',
        quantization: inspected.quantization,
        sizeMB: inspected.sizeMB,
        reusesSharedBase:
          inspected.category === 'image' && settings.sharedBaseReuse,
        tensorCount: inspected.tensorCount,
        ggufVersion: inspected.ggufVersion,
        sourceHub: 'local',
        addedAt: new Date().toISOString().slice(0, 10),
      };
      onAddModel(newModel);
      setInspectBanner(
        `파일 검증 완료: ${file.name} · ${inspected.summary}`
      );
      setTimeout(() => setInspectBanner(null), 5000);
    } catch (err) {
      setInspectBanner(
        `파일 헤더 검사 오류: ${err instanceof Error ? err.message : '알 수 없는 오류'}`
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleSelectConverterFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const inspected = await inspectLocalModelFile(file, convBaseArch);
    setConvFileName(file.name);
    setConvOrigSizeGB(Math.max(0.5, Number((file.size / (1024 * 1024 * 1024)).toFixed(2))));
    setInspectBanner(`변환 대상 체크포인트 확인: ${file.name} (${inspected.summary})`);
    setTimeout(() => setInspectBanner(null), 5000);
    e.target.value = '';
  };

  const handleRegisterConvertedProfile = () => {
    const cleanName = convFileName.replace(/\.(safetensors|gguf)$/i, '');
    const ext =
      convTargetQuant === 'W4A16'
        ? 'bin'
        : convTargetQuant === 'INT4'
          ? 'litertlm'
          : 'gguf';
    const outFile = `${cleanName}_turbo${convTurboSteps}_${convTargetQuant.toLowerCase()}.${ext}`;
    const newModel: LocalModel = {
      id: `mdl-conv-${Date.now()}`,
      name: `[${convBaseArch}] ${cleanName} (${convTurboSteps}step ${convTargetQuant})`,
      fileName: outFile,
      category: convBaseArch === 'Wan 2.2 Turbo' ? 'video' : 'image',
      format:
        convTargetQuant === 'W4A16'
          ? 'qnn'
          : convTargetQuant === 'INT4'
            ? 'litert'
            : 'gguf',
      baseArch: convBaseArch,
      engine:
        convTargetQuant === 'W4A16'
          ? 'qnn'
          : convTargetQuant === 'INT4'
            ? 'litert'
            : 'sd.cpp',
      quantization: convTargetQuant,
      sizeMB: Math.round(estimatedConvertedGB * 1024),
      originalSizeMB: Math.round(convOrigSizeGB * 1024),
      reusesSharedBase: settings.sharedBaseReuse,
      sharedBaseGroup: 'MOSS/Flux 공용 TextEncoder+VAE',
      turboLora: {
        name: convTurboLora,
        steps: convTurboSteps,
        strength: convTurboStrength,
      },
      sourceHub: 'local',
      addedAt: new Date().toISOString().slice(0, 10),
    };
    onAddModel(newModel);
    setInspectBanner(
      `변환 프로필 등록 완료: ${outFile} (${convOrigSizeGB} GB → ${estimatedConvertedGB} GB)`
    );
    setSubTab('local');
  };

  const handleSearchHub = async (overrideSource?: 'huggingface' | 'civitai', overrideQuery?: string) => {
    const src = overrideSource ?? hubSource;
    const q = overrideQuery ?? hubQuery;
    setHubLoading(true);
    setHubError(null);
    setHasSearchedHub(true);
    try {
      const activeHubToken =
        src === 'huggingface' ? settings.hfToken.trim() : settings.civitaiToken.trim();
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
        .Capacitor;
      const isNative = Boolean(cap?.isNativePlatform?.());

      if (isNative) {
        if (src === 'huggingface') {
          const searchTerms = [q, hubFormatFilter !== 'all' ? hubFormatFilter : '']
            .filter(Boolean)
            .join(' ')
            .trim();
          const hfParams = new URLSearchParams({
            sort: 'downloads',
            direction: '-1',
            limit: '18',
            full: 'true',
          });
          if (searchTerms) hfParams.set('search', searchTerms);
          const upstreamBase =
            settings.downloadSource === 'hf-mirror'
              ? 'https://hf-mirror.com'
              : 'https://huggingface.co';
          const headers: Record<string, string> = { Accept: 'application/json' };
          if (activeHubToken) headers.Authorization = `Bearer ${activeHubToken}`;
          const res = await fetch(
            `https://huggingface.co/api/models?${hfParams.toString()}`,
            { headers }
          );
          if (!res.ok) throw new Error(`HuggingFace API 오류 (${res.status})`);
          const rawModels = (await res.json()) as Array<{
            id?: string;
            modelId?: string;
            author?: string;
            downloads?: number;
            likes?: number;
            tags?: string[];
            pipeline_tag?: string;
            siblings?: Array<{ rfilename?: string; size?: number }>;
          }>;
          const items: HubModelResult[] = rawModels.map((m) => {
            const repoId = m.id || m.modelId || '';
            const files = (m.siblings || [])
              .filter((f) =>
                /\.(gguf|safetensors|tflite|litertlm|task|bin|qnn)$/i.test(f.rfilename || '')
              )
              .slice(0, 8)
              .map((f) => ({
                filename: f.rfilename || '',
                sizeBytes: typeof f.size === 'number' ? f.size : null,
                downloadUrl: `${upstreamBase}/${repoId}/resolve/main/${encodeURIComponent(
                  f.rfilename || ''
                ).replace(/%2F/g, '/')}`,
              }));
            const lowerRepo = `${repoId} ${(m.tags || []).join(' ')}`.toLowerCase();
            const detectedFormat: HubModelResult['detectedFormat'] =
              lowerRepo.includes('gguf') || files.some((f) => f.filename.toLowerCase().endsWith('.gguf'))
                ? 'gguf'
                : lowerRepo.includes('litert') || lowerRepo.includes('tflite')
                  ? 'litert'
                  : lowerRepo.includes('qnn')
                    ? 'qnn'
                    : 'safetensors';
            return {
              id: repoId,
              source: 'huggingface',
              name: repoId.split('/').pop() || repoId,
              author: m.author || repoId.split('/')[0] || 'unknown',
              downloads: m.downloads ?? 0,
              likes: m.likes ?? 0,
              pipelineTag: m.pipeline_tag || 'model',
              detectedFormat,
              tags: (m.tags || []).slice(0, 6),
              repoUrl: `${upstreamBase}/${repoId}`,
              files,
            };
          });
          setHubResults(items);
          return;
        } else {
          const civParams = new URLSearchParams({
            limit: '18',
            sort: 'Most Downloaded',
            nsfw: settings.showMatureHub ? 'true' : 'false',
          });
          if (q.trim()) civParams.set('query', q.trim());
          if (hubFormatFilter !== 'all') civParams.set('types', hubFormatFilter);
          const headers: Record<string, string> = { Accept: 'application/json' };
          if (activeHubToken) headers.Authorization = `Bearer ${activeHubToken}`;
          const res = await fetch(`https://civitai.com/api/v1/models?${civParams.toString()}`, {
            headers,
          });
          if (!res.ok) throw new Error(`Civitai API 오류 (${res.status})`);
          const data = (await res.json()) as {
            items?: Array<{
              id: number;
              name: string;
              type: string;
              creator?: { username?: string };
              stats?: { downloadCount?: number; thumbsUpCount?: number };
              tags?: string[];
              modelVersions?: Array<{
                id: number;
                name: string;
                baseModel?: string;
                trainedWords?: string[];
                files?: Array<{
                  name: string;
                  sizeKB?: number;
                  downloadUrl?: string;
                  metadata?: { format?: string; fp?: string };
                }>;
                images?: Array<{ url?: string; nsfwLevel?: number }>;
              }>;
            }>;
          };
          const items: HubModelResult[] = (data.items || []).map((m) => {
            const latest = m.modelVersions?.[0];
            const files = (latest?.files || []).slice(0, 4).map((f) => ({
              filename: f.name,
              sizeBytes: typeof f.sizeKB === 'number' ? Math.round(f.sizeKB * 1024) : null,
              downloadUrl:
                f.downloadUrl || `https://civitai.com/api/download/models/${latest?.id || m.id}`,
              format: f.metadata?.format || 'SafeTensor',
              fp: f.metadata?.fp || '',
            }));
            const safeImage = latest?.images?.find(
              (img) => !img.nsfwLevel || img.nsfwLevel <= (settings.showMatureHub ? 16 : 2)
            );
            return {
              id: `civitai-${m.id}`,
              source: 'civitai',
              name: m.name,
              author: m.creator?.username || 'Civitai Creator',
              modelType: m.type,
              baseModel: latest?.baseModel || 'Unknown',
              versionName: latest?.name || '',
              trainedWords: latest?.trainedWords?.slice(0, 6) || [],
              downloads: m.stats?.downloadCount ?? 0,
              likes: m.stats?.thumbsUpCount ?? 0,
              tags: (m.tags || []).slice(0, 6),
              previewUrl: safeImage?.url || null,
              repoUrl: `https://civitai.com/models/${m.id}`,
              files,
            };
          });
          setHubResults(items);
          return;
        }
      }

      const params = new URLSearchParams({ q, limit: '18' });
      if (src === 'huggingface') {
        if (hubFormatFilter !== 'all') params.set('format', hubFormatFilter);
        params.set('mirror', settings.downloadSource);
      } else {
        if (hubFormatFilter !== 'all') params.set('type', hubFormatFilter);
        if (settings.showMatureHub) params.set('nsfw', 'true');
      }

      const res = await fetch(`/api/hub/${src}?${params.toString()}`, {
        headers: activeHubToken ? { 'X-Hub-Token': activeHubToken } : undefined,
      });
      const data = (await res.json()) as { items?: HubModelResult[]; error?: string };
      if (!res.ok) throw new Error(data.error || '모델 허브 검색 실패');
      setHubResults(data.items || []);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : '검색 요청 중 오류가 발생했습니다.');
      setHubResults([]);
    } finally {
      setHubLoading(false);
    }
  };

  const registerHubItemLocally = (
    item: HubModelResult,
    file?: HubModelResult['files'][number]
  ) => {
    const filename = file?.filename || `${item.name.replace(/\s+/g, '_')}.safetensors`;
    const lower = filename.toLowerCase();
    const sizeMB = file?.sizeBytes
      ? Math.max(10, Math.round(file.sizeBytes / (1024 * 1024)))
      : 1850;
    const format: LocalModel['format'] = lower.endsWith('.gguf')
      ? 'gguf'
      : lower.endsWith('.litertlm') || lower.endsWith('.tflite')
        ? 'litert'
        : lower.endsWith('.qnn') || lower.endsWith('.bin')
          ? 'qnn'
          : 'safetensors';
    const isLora =
      item.modelType === 'LORA' || lower.includes('lora');
    const isVideo =
      lower.includes('wan') || lower.includes('ltx') || lower.includes('minimax');
    const isImage =
      !isLora &&
      !isVideo &&
      (item.source === 'civitai' ||
        lower.includes('flux') ||
        lower.includes('krea') ||
        lower.includes('moss') ||
        lower.includes('sdxl'));

    const newModel: LocalModel = {
      id: `hub-${Date.now()}`,
      name: item.name,
      fileName: filename,
      category: isLora ? 'lora' : isVideo ? 'video' : isImage ? 'image' : 'llm',
      format,
      baseArch: lower.includes('flux')
        ? 'Flux 2 Klein 4B'
        : lower.includes('krea')
          ? 'Krea 2'
          : lower.includes('moss')
            ? 'MOSS'
            : lower.includes('wan')
              ? 'Wan 2.2 Turbo'
              : isImage
                ? 'SDXL'
                : 'LLM',
      engine:
        format === 'litert'
          ? 'litert'
          : format === 'qnn'
            ? 'qnn'
            : isImage || isVideo || isLora
              ? 'sd.cpp'
              : 'llama.cpp',
      quantization: lower.includes('q4_k_m')
        ? 'Q4_K_M'
        : lower.includes('q4_0')
          ? 'Q4_0'
          : format === 'litert'
            ? 'INT4'
            : format === 'qnn'
              ? 'W4A16'
              : 'FP16',
      sizeMB,
      reusesSharedBase: isImage && settings.sharedBaseReuse,
      sourceHub: item.source,
      downloadUrl: file?.downloadUrl || item.repoUrl,
      thumbnail: item.previewUrl || undefined,
      addedAt: new Date().toISOString().slice(0, 10),
    };
    onAddModel(newModel);
    setInspectBanner(`"${item.name}" 모델을 로컬 레지스트리에 등록했습니다.`);
    setTimeout(() => setInspectBanner(null), 4000);
  };

  const filteredModels = models.filter(
    (m) => categoryFilter === 'all' || m.category === categoryFilter
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={localModelFileRef}
        type="file"
        accept=".safetensors,.gguf,.litertlm,.tflite,.task,.qnn,.bin,.dlc"
        className="hidden"
        onChange={handleRegisterLocalFile}
      />
      <input
        ref={convSourceFileRef}
        type="file"
        accept=".safetensors,.gguf"
        className="hidden"
        onChange={handleSelectConverterFile}
      />

      <div className="max-w-7xl mx-auto p-4 lg:p-6 space-y-5">
        {/* 8-10GB MOBILE STORAGE & MEMORY BUDGET GUARD */}
        <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                모바일 8~10GB 여유공간 최적화 가드
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                시스템 점유 용량을 제외한 여유 스토리지 안에서 LLM · 이미지 · 비디오 모델을 안전하게 서빙합니다.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>공용 베이스 재사용</span>
                <input
                  type="checkbox"
                  checked={settings.sharedBaseReuse}
                  onChange={(e) =>
                    onUpdateSettings({ sharedBaseReuse: e.target.checked })
                  }
                  className="accent-[#3B9EFF] w-4 h-4"
                />
              </label>
              <button
                type="button"
                onClick={() => localModelFileRef.current?.click()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold hover:bg-[#2B8EF0] flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                로컬 모델 파일 등록
              </button>
            </div>
          </div>

          {/* Budget Progress Bar */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                실효 사용량 {storageStats.effectiveUsedGB.toFixed(2)} GB /{' '}
                {storageStats.budgetGB.toFixed(1)} GB 목표 상한 ({storageStats.pct}%)
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                베이스 공유 절감 -{storageStats.savedBySharedBaseGB.toFixed(2)} GB · KV 캐시 예상{' '}
                {storageStats.kvCacheMB} MB ({settings.kvCacheQuant})
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-[#20242E] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  storageStats.isOver
                    ? 'bg-rose-500'
                    : storageStats.isTight
                      ? 'bg-amber-500'
                      : 'bg-[#3B9EFF]'
                }`}
                style={{ width: `${storageStats.pct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {storageStats.isOver
                  ? '경고: 모바일 여유공간 상한을 초과했습니다. 큰 .safetensors 모델은 Q4_K_M 또는 QNN W4A16으로 변환하세요.'
                  : '정상: 공용 TextEncoder/VAE 재사용 및 Q4_K_M 양자화로 8~10GB 모바일 환경에 최적화되어 있습니다.'}
              </span>
              <span className="font-mono">
                가속기: {settings.hardwareBackend.toUpperCase()} · Flash Attention{' '}
                {settings.flashAttention ? 'ON' : 'OFF'}
              </span>
            </div>
          </div>
        </section>

        {inspectBanner && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{inspectBanner}</span>
          </div>
        )}

        {/* Sub Navigation Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] w-full sm:w-fit overflow-x-auto">
          {[
            { id: 'local' as const, label: `내 로컬 모델 (${models.length})` },
            { id: 'convert' as const, label: '터보 LoRA + Q4_K_M 변환' },
            { id: 'hub' as const, label: 'Civitai · HuggingFace 허브' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                if (t.id === 'hub' && !hasSearchedHub) {
                  handleSearchHub('huggingface', 'gguf q4_k_m');
                }
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-[#3B9EFF] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B1F29]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* SUBTAB 1: REGISTERED LOCAL MODELS */}
        {subTab === 'local' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', '전체'],
                    ['llm', 'LLM 채팅'],
                    ['image', '이미지'],
                    ['video', '비디오'],
                    ['lora', 'LoRA'],
                  ] as const
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      categoryFilter === cat
                        ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF]'
                        : 'border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#14161C] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                지원 포맷: .safetensors · .gguf · .litertlm · .tflite · .qnn · .bin
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredModels.map((model) => (
                <div
                  key={model.id}
                  className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {model.name}
                        </h3>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {model.fileName}
                        </p>
                      </div>
                      <span className="text-xs font-mono font-semibold text-[#3B9EFF] tabular-nums shrink-0">
                        {(model.sizeMB / 1024).toFixed(2)} GB
                      </span>
                    </div>

                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {model.format.toUpperCase()} · {model.engine} · {model.baseArch} ·{' '}
                      {model.quantization}
                    </p>

                    {model.turboLora && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="truncate">
                          {model.turboLora.steps}스텝 터보 병합 ({model.turboLora.name})
                        </span>
                      </p>
                    )}

                    {model.originalSizeMB && model.originalSizeMB > model.sizeMB && (
                      <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                        원본 {(model.originalSizeMB / 1024).toFixed(2)} GB → 경량화{' '}
                        {Math.round((1 - model.sizeMB / model.originalSizeMB) * 100)}% 절감
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-[#20242E] gap-2">
                    <button
                      type="button"
                      onClick={() => setAdapterModalModel(model)}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      모델 · 어댑터 설정
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteModel(model.id)}
                      className="h-9 px-2.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                      aria-label="모델 삭제"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUBTAB 2: SAFETENSORS -> TURBO LORA (4/8 STEP) + Q4_K_M / QNN / LITERT CONVERTER */}
        {subTab === 'convert' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  대형 Safetensors → 터보 LoRA 병합 및 Q4_K_M 양자화 변환
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Flux 2, Krea 2, MOSS, Qwen Image 같은 대형 .safetensors 체크포인트에 4스텝/8스텝 터보 LoRA를 병합하고 Q4_K_M GGUF 또는 Qualcomm QNN NPU 포맷으로 변환합니다.
                </p>
              </div>

              {/* Base Architecture */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    기본 모델 아키텍처
                  </label>
                  <select
                    value={convBaseArch}
                    onChange={(e) => setConvBaseArch(e.target.value as ImageBaseArch)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100"
                  >
                    {IMAGE_ARCH_OPTIONS.map((arch) => (
                      <option key={arch} value={arch}>
                        {arch}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    원본 체크포인트 크기 (GB)
                  </label>
                  <input
                    type="number"
                    step={0.1}
                    min={0.5}
                    max={32}
                    value={convOrigSizeGB}
                    onChange={(e) => setConvOrigSizeGB(Number(e.target.value) || 4)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Source .safetensors picker */}
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  모델 체크포인트 (.safetensors 또는 .gguf)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={convFileName}
                    onChange={(e) => setConvFileName(e.target.value)}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => convSourceFileRef.current?.click()}
                    className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#181B22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-4 h-4 text-[#3B9EFF]" />
                    파일 선택
                  </button>
                </div>
              </div>

              {/* Turbo LoRA Merge Options */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    터보 LoRA 병합 설정 (4-Step / 8-Step)
                  </span>
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-200 dark:bg-[#101218] shrink-0">
                    {([4, 8] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setConvTurboSteps(st)}
                        className={`px-3 py-1 rounded-md text-xs font-mono font-semibold ${
                          convTurboSteps === st
                            ? 'bg-[#3B9EFF] text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {st}-Step
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <select
                      value={convTurboLora}
                      onChange={(e) => {
                        const found = TURBO_LORA_PRESETS.find((p) => p.name === e.target.value);
                        setConvTurboLora(e.target.value);
                        if (found) setConvTurboSteps(found.steps);
                      }}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    >
                      {TURBO_LORA_PRESETS.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name} ({p.steps}step)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <input
                      type="number"
                      step={0.05}
                      min={0.1}
                      max={1.5}
                      value={convTurboStrength}
                      onChange={(e) => setConvTurboStrength(Number(e.target.value) || 1)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                      aria-label="터보 LoRA 병합 강도"
                    />
                  </div>
                </div>
              </div>

              {/* Target Quantization Grid */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  목표 양자화 / 온디바이스 백엔드 포맷
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(['Q4_K_M', 'Q4_0', 'Q5_K_M', 'IQ4_XS', 'W4A16', 'INT4'] as QuantType[]).map(
                    (q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setConvTargetQuant(q)}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          convTargetQuant === q
                            ? 'bg-[#3B9EFF]/15 border-[#3B9EFF]'
                            : 'border-slate-200 dark:border-[#262B36] bg-slate-50/50 dark:bg-[#171A21]'
                        }`}
                      >
                        <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {QUANT_RATIOS[q].label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {QUANT_RATIOS[q].desc}
                        </p>
                      </button>
                    )
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleRegisterConvertedProfile}
                className="w-full h-11 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white font-semibold text-sm flex items-center justify-center gap-2"
              >
                <Zap className="w-4 h-4" />
                터보 LoRA 병합 + {convTargetQuant} 변환 프로필 생성 및 등록
              </button>
            </section>

            {/* Right: Size Reduction Preview + Exact sd-cli / QNN Script */}
            <section className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  모바일 용량 절감 시뮬레이션
                </h3>
                <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                  <div>
                    <p className="text-[11px] text-slate-500">변환 전 (FP16)</p>
                    <p className="text-xl font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                      {convOrigSizeGB.toFixed(2)} GB
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 text-[#3B9EFF]" />
                  <div className="text-right">
                    <p className="text-[11px] text-slate-500">변환 후 ({convTargetQuant})</p>
                    <p className="text-xl font-mono font-bold tabular-nums text-[#3B9EFF]">
                      {estimatedConvertedGB.toFixed(2)} GB
                    </p>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {estimatedConvertedGB <= settings.mobileStorageBudgetGB * 0.45
                    ? `적합: 변환 후 용량이 ${estimatedConvertedGB} GB로, 8~10GB 모바일 여유공간에서 LLM 및 공용 TextEncoder/VAE와 함께 안정적으로 동작합니다.`
                    : `참고: 변환 후 용량이 ${estimatedConvertedGB} GB입니다. Q4_0 또는 IQ4_XS를 선택하면 여유공간을 더 확보할 수 있습니다.`}
                </p>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    실행 파이프라인 스크립트 (sd.cpp / QNN / LiteRT)
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(conversionScript);
                      setConvCopied(true);
                      setTimeout(() => setConvCopied(false), 2000);
                    }}
                    className="text-xs text-[#3B9EFF] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    {convCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {convCopied ? '복사됨' : '복사'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0C0F] border border-slate-200 dark:border-[#222630] text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {conversionScript}
                </pre>
              </div>
            </section>
          </div>
        )}

        {/* SUBTAB 3: LIVE CIVITAI & HUGGINGFACE MODEL HUB */}
        {subTab === 'hub' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                  <button
                    type="button"
                    onClick={() => {
                      setHubSource('huggingface');
                      setHubFormatFilter('all');
                      handleSearchHub('huggingface', hubQuery || 'gguf');
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                      hubSource === 'huggingface'
                        ? 'bg-[#3B9EFF] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    HuggingFace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHubSource('civitai');
                      setHubFormatFilter('all');
                      handleSearchHub('civitai', hubQuery === 'gguf q4_k_m' ? 'flux' : hubQuery);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                      hubSource === 'civitai'
                        ? 'bg-[#3B9EFF] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Civitai
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSearchHub();
                  }}
                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] flex gap-2"
                >
                  <input
                    type="text"
                    value={hubQuery}
                    onChange={(e) => setHubQuery(e.target.value)}
                    placeholder={
                      hubSource === 'huggingface'
                        ? '예: flux gguf, qwen3 gguf, litert, moss, wan 2.2...'
                        : '예: flux turbo, krea, moss, illustrious, lora...'
                    }
                    className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                  />
                  <button
                    type="submit"
                    disabled={hubLoading}
                    className="h-10 px-4 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold hover:bg-[#2B8EF0] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {hubLoading ? '검색 중...' : '검색'}
                  </button>
                </form>
              </div>

              {/* Quick search chips + Optional Token Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500 dark:text-slate-400 mr-1">추천 검색:</span>
                  {(hubSource === 'huggingface'
                    ? ['gguf q4_k_m', 'flux gguf', 'litert', 'wan 2.2 gguf', 'qwen3 gguf']
                    : ['flux turbo', 'sdxl lora', 'krea', 'anime', 'lightning 4step']
                  ).map((presetQ) => (
                    <button
                      key={presetQ}
                      type="button"
                      onClick={() => {
                        setHubQuery(presetQ);
                        handleSearchHub(hubSource, presetQ);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] font-mono text-[11px]"
                    >
                      {presetQ}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowHubTokens((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    settings.hfToken || settings.civitaiToken
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {settings.hfToken || settings.civitaiToken
                    ? '허브 토큰 적용됨'
                    : '토큰 설정 (게이트/인증 모델용)'}
                </button>
              </div>

              {showHubTokens && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      공개 모델은 토큰 없이 바로 불러올 수 있으며, 게이트·인증 모델용으로 입력한 토큰은 앱 재실행 후에도 유지되도록 기기 내부에 암호화 보관됩니다 (백업 JSON 내보내기에는 포함되지 않음).
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        HuggingFace Read Token (선택)
                      </label>
                      <input
                        type="password"
                        value={settings.hfToken}
                        onChange={(e) => onUpdateSettings({ hfToken: e.target.value })}
                        placeholder="hf_..."
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Civitai API Token (선택)
                      </label>
                      <input
                        type="password"
                        value={settings.civitaiToken}
                        onChange={(e) => onUpdateSettings({ civitaiToken: e.target.value })}
                        placeholder="Civitai 계정 설정에서 발급한 토큰"
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
                    <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.rememberTokens}
                        onChange={(e) =>
                          onUpdateSettings({ rememberTokens: e.target.checked })
                        }
                        className="accent-[#3B9EFF]"
                      />
                      <span>기기 내 암호화 자동 저장 유지</span>
                    </label>
                    {(settings.hfToken || settings.civitaiToken) && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ hfToken: '', civitaiToken: '' })}
                        className="text-[11px] text-rose-500 hover:underline"
                      >
                        허브 토큰 지우기
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {hubError && (
              <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{hubError}</span>
              </div>
            )}

            {hubLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div
                    key={n}
                    className="h-44 rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {hubResults.map((item) => {
                  const firstFile = item.files[0];
                  const sizeGB = firstFile?.sizeBytes
                    ? firstFile.sizeBytes / (1024 * 1024 * 1024)
                    : null;
                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {item.author} · 다운로드 {item.downloads.toLocaleString()}
                            </p>
                          </div>
                          <a
                            href={item.repoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#3B9EFF]"
                            aria-label="원본 페이지 열기"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        </div>

                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {item.baseModel || item.detectedFormat?.toUpperCase() || item.pipelineTag}
                          {sizeGB !== null ? ` · ${sizeGB.toFixed(2)} GB` : ''}
                          {sizeGB !== null && sizeGB > 4.5
                            ? ' · Q4_K_M 변환 권장'
                            : sizeGB !== null
                              ? ' · 8~10GB 모바일 적합'
                              : ''}
                        </p>

                        {item.files.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {item.files.slice(0, 2).map((f) => (
                              <div
                                key={f.filename}
                                className="flex items-center justify-between gap-2 text-[11px] font-mono bg-slate-50 dark:bg-[#171A21] px-2.5 py-1.5 rounded-lg"
                              >
                                <span className="truncate text-slate-700 dark:text-slate-300">
                                  {f.filename}
                                </span>
                                <a
                                  href={f.downloadUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[#3B9EFF] hover:underline shrink-0 flex items-center gap-0.5"
                                >
                                  <Download className="w-3 h-3" />
                                  받기
                                </a>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-[#20242E]">
                        <button
                          type="button"
                          onClick={() => registerHubItemLocally(item, firstFile)}
                          className="flex-1 h-9 rounded-lg bg-[#3B9EFF]/15 text-[#3B9EFF] hover:bg-[#3B9EFF] hover:text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          로컬 목록 등록
                        </button>
                        {firstFile?.downloadUrl && (
                          <a
                            href={firstFile.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1"
                          >
                            <Download className="w-3.5 h-3.5" />
                            다운로드
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* MODEL ADAPTERS MODAL (SD.CPP / QNN / LiteRT — matching Layla screenshot!) */}
      {adapterModalModel && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#262B36] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#222630]">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  모델 설정 · {adapterModalModel.engine.toUpperCase()}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {adapterModalModel.name} · 모델 파일과 어댑터 로드 옵션
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdapterModalModel(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 max-h-[65dvh] overflow-y-auto">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Flux 2 · Krea 2 · MOSS · Qwen Image · Wan 2.2 같은 대형 DiT 모델은 Diffusion 가중치만 분리되어 있으므로 아래 VAE와 Text Encoder(CLIP-L / T5-XXL / Qwen-VL)를 지정해 공용 풀에서 재사용할 수 있습니다.
              </p>
              {(
                [
                  ['vae', 'VAE (--vae) · 예: ae.safetensors / wan_2.1_vae.safetensors'],
                  ['clipL', 'Text Encoder 1 / CLIP-L (--clip_l)'],
                  ['t5xxl', 'Text Encoder 2 / T5-XXL · Qwen-VL (--t5xxl / --llm)'],
                  ['clipG', 'CLIP-G (선택 · SDXL / SD3.5)'],
                  ['controlNet', 'ControlNet'],
                  ['ipAdapter', 'IP-Adapter'],
                  ['photoMaker', 'PhotoMaker'],
                  ['pulidWeights', 'PuLID weights'],
                  ['motionModule', 'Motion module (비디오)'],
                  ['audioModule', 'Audio module (오디오)'],
                ] as Array<[keyof ModelAdapters, string]>
              ).map(([key, label]) => (
                <div key={key}>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {label}
                  </label>
                  <input
                    type="text"
                    placeholder="설정되지 않음 (파일 경로 또는 이름 입력)"
                    value={adapterModalModel.adapters?.[key] || ''}
                    onChange={(e) =>
                      setAdapterModalModel({
                        ...adapterModalModel,
                        adapters: {
                          ...adapterModalModel.adapters,
                          [key]: e.target.value,
                        },
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              ))}
            </div>
            <div className="px-5 py-4 border-t border-slate-200 dark:border-[#222630] flex gap-2.5">
              <button
                type="button"
                onClick={() => setAdapterModalModel(null)}
                className="flex-1 h-11 rounded-xl border border-slate-200 dark:border-[#262B36] text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateModel(adapterModalModel);
                  setAdapterModalModel(null);
                }}
                className="flex-1 h-11 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold hover:bg-[#2B8EF0]"
              >
                변경 사항 저장
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
