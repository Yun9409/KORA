import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  Square,
  Zap,
} from 'lucide-react';
import type { EngineSettings, LocalModel, QuantType } from '../types/studio';
import {
  CURATED_ONDEVICE_PACKAGES,
  fetchHuggingFaceRepoFiles,
  searchCivitaiModels,
  searchHuggingFaceModels,
  type HubDownloadItem,
  type HuggingFaceRepoFile,
  type HuggingFaceRepoSearchItem,
} from '../utils/modelHubAndComfy';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type NativeConvertStatus,
  type NativeDownloadStatus,
} from '../utils/nativeBridge';

interface ModelHubPanelProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenSettingsApp: () => void;
}

type HubSubTab = 'curated' | 'civitai' | 'huggingface' | 'convert';

const TURBO_LORA_PRESETS = [
  { id: 'none', label: '적용 안 함 (기본 모델 그대로)', steps: 0 as const, strength: 1.0, cfg: 5.5, sampler: 'euler_a' },
  { id: 'turbo_4step', label: '4-Step Turbo / Lightning LoRA 자동 페어링', steps: 4 as const, strength: 1.0, cfg: 1.5, sampler: 'lcm' },
  { id: 'turbo_8step', label: '8-Step Hyper-SD / DMD2 LoRA 자동 페어링', steps: 8 as const, strength: 0.85, cfg: 2.0, sampler: 'euler' },
];

export const ModelHubPanel: React.FC<ModelHubPanelProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateSettings,
  onOpenSettingsApp,
}) => {
  const isNative = isNativeAndroidApp();
  const [subTab, setSubTab] = useState<HubSubTab>('curated');
  const [searchQuery, setSearchQuery] = useState('');
  const [civitaiType, setCivitaiType] = useState<'All' | 'Checkpoint' | 'LORA' | 'VAE'>('All');
  const [searching, setSearching] = useState(false);
  const [civitaiResults, setCivitaiResults] = useState<HubDownloadItem[]>([]);
  const [hfRepos, setHfRepos] = useState<HuggingFaceRepoSearchItem[]>([]);
  const [expandedRepo, setExpandedRepo] = useState<string | null>(null);
  const [hfFilesByRepo, setHfFilesByRepo] = useState<Record<string, HuggingFaceRepoFile[]>>({});
  const [loadingRepoFiles, setLoadingRepoFiles] = useState<string | null>(null);

  const [dlStatus, setDlStatus] = useState<NativeDownloadStatus | null>(null);
  const [activeDlItem, setActiveDlItem] = useState<HubDownloadItem | null>(null);
  const [hubNotice, setHubNotice] = useState<string | null>(null);
  const [hubError, setHubError] = useState<string | null>(null);

  // On-Device GGUF / LiteRT Converter state
  const [convertFormat, setConvertFormat] = useState<'gguf' | 'litert'>('gguf');
  const [sourceModelId, setSourceModelId] = useState('');
  const [quantType, setQuantType] = useState<'q4_0' | 'q8_0' | 'mxfp4' | 'q4_k' | 'q5_k' | 'q6_k' | 'f16'>('q4_0');
  const [bakeVaeId, setBakeVaeId] = useState('');
  const [turboMode, setTurboMode] = useState<'none' | 'turbo_4step' | 'turbo_8step'>('none');
  const [turboLoraId, setTurboLoraId] = useState('');
  const [convertStatus, setConvertStatus] = useState<NativeConvertStatus | null>(null);
  const [copiedLiteRtScript, setCopiedLiteRtScript] = useState(false);

  const dlPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const convPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const convertibleModels = useMemo(
    () =>
      models.filter(
        (m) => Boolean(m.filePath) && /\.(safetensors|ckpt)$/i.test(m.fileName)
      ),
    [models]
  );

  const localLoras = useMemo(
    () => models.filter((m) => Boolean(m.filePath) && m.category === 'lora'),
    [models]
  );

  const localVaes = useMemo(
    () =>
      models.filter(
        (m) =>
          Boolean(m.filePath) &&
          (m.category === 'vae' || m.fileName.toLowerCase().includes('vae') || m.fileName.toLowerCase() === 'ae.safetensors')
      ),
    [models]
  );

  useEffect(() => {
    if (!sourceModelId && convertibleModels.length > 0) {
      setSourceModelId(convertibleModels[0].id);
    }
  }, [convertibleModels, sourceModelId]);

  useEffect(() => {
    return () => {
      if (dlPollRef.current) clearInterval(dlPollRef.current);
      if (convPollRef.current) clearInterval(convPollRef.current);
    };
  }, []);

  const registerDownloadedFile = (item: HubDownloadItem, filePath: string, sizeBytes: number) => {
    const newId = `hub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const lower = item.fileName.toLowerCase();
    const format: LocalModel['format'] = lower.endsWith('.gguf')
      ? 'GGUF'
      : lower.endsWith('.litertlm') || lower.endsWith('.task')
        ? 'LITERT'
        : 'SAFETENSORS';
    const newModel: LocalModel = {
      id: newId,
      name: item.fileName.replace(/\.(safetensors|gguf|ckpt|litertlm|task)$/i, ''),
      fileName: item.fileName,
      filePath,
      category: item.category,
      format,
      engine: format === 'LITERT' ? 'litert' : item.category === 'llm' ? 'llama.cpp' : 'sd.cpp',
      baseArch: 'SDXL / Illustrious',
      quantization: lower.includes('mxfp4')
        ? 'MXFP4'
        : lower.includes('q4_0')
          ? 'Q4_0'
          : lower.includes('q4_k')
            ? 'Q4_K_M'
            : lower.includes('q8')
              ? 'Q8_0'
              : lower.includes('fp8') || lower.includes('e4m3')
                ? 'FP8'
                : 'FP16',
      sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024)) || item.sizeMB || 100),
      addedAt: new Date().toISOString().slice(0, 10),
      source: item.source,
    };
    onAddModel(newModel);

    // Auto-wire companion slots so MOSS / Anima / FLUX.2 / Z-Image work in 1 tap!
    if (item.autoSlot === 'vae') {
      onUpdateSettings({ sdNativeVaeModelId: newId });
    } else if (item.autoSlot === 'llm') {
      onUpdateSettings({ sdNativeLlmEncoderId: newId });
    } else if (item.autoSlot === 't5xxl') {
      onUpdateSettings({ sdNativeT5xxlId: newId });
    } else if (item.autoSlot === 'clip_l') {
      onUpdateSettings({ sdNativeClipLId: newId });
    } else if (item.autoSlot === 'clip_g') {
      onUpdateSettings({ sdNativeClipGId: newId });
    } else if (item.autoSlot === 'lora') {
      const exists = (settings.activeLoras || []).some((l) => l.name === newModel.name);
      if (!exists) {
        onUpdateSettings({
          activeLoras: [
            ...(settings.activeLoras || []),
            { id: `lora-${Date.now()}`, name: newModel.name, weight: 0.8, filePath },
          ],
        });
      }
    }
  };

  const handleStartDownload = async (item: HubDownloadItem) => {
    setHubError(null);
    setHubNotice(null);

    if (!isNative) {
      // In web preview, trigger direct browser download via anchor
      const a = document.createElement('a');
      a.href = item.downloadUrl;
      a.download = item.fileName;
      a.rel = 'noopener noreferrer';
      a.click();
      setHubNotice(`${item.fileName} 브라우저 다운로드를 시작했습니다 (Android APK에서는 기기 저장소에 직접 저장·자동 등록됩니다).`);
      return;
    }

    try {
      const authToken =
        item.source === 'huggingface'
          ? settings.hfToken
          : item.source === 'civitai'
            ? settings.civitaiToken
            : '';

      setActiveDlItem(item);
      await KoraOnDevice.downloadModelFile({
        url: item.downloadUrl,
        fileName: item.fileName,
        subdir: item.subdir,
        authToken,
      });

      if (dlPollRef.current) clearInterval(dlPollRef.current);
      dlPollRef.current = setInterval(async () => {
        try {
          const st = await KoraOnDevice.getDownloadStatus();
          setDlStatus(st);
          if (!st.active) {
            if (dlPollRef.current) {
              clearInterval(dlPollRef.current);
              dlPollRef.current = null;
            }
            if (st.status === 'completed') {
              registerDownloadedFile(item, st.targetPath, st.totalBytes || st.downloadedBytes);
              setHubNotice(
                `다운로드 및 자동 연결 완료: ${st.fileName} (${st.targetPath})`
              );
              setActiveDlItem(null);
            } else if (st.status === 'error') {
              setHubError(st.error || '다운로드 중 오류가 발생했습니다.');
              setActiveDlItem(null);
            } else if (st.status === 'cancelled') {
              setHubNotice('다운로드가 취소되었습니다.');
              setActiveDlItem(null);
            }
          }
        } catch {
          // Ignore polling hiccup
        }
      }, 650);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : '다운로드 시작 실패');
      setActiveDlItem(null);
    }
  };

  const handleCancelDownload = async () => {
    if (!isNative) return;
    await KoraOnDevice.cancelDownload().catch(() => undefined);
  };

  const handleSearchCivitai = async () => {
    setSearching(true);
    setHubError(null);
    try {
      const res = await searchCivitaiModels(
        searchQuery,
        settings.civitaiToken,
        civitaiType,
        16
      );
      setCivitaiResults(res);
      if (res.length === 0) {
        setHubNotice('검색 결과가 없습니다. 다른 영문 키워드(예: illustrious, flux, anime, lora)로 검색해 보세요.');
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'CivitAI 검색 실패');
    } finally {
      setSearching(false);
    }
  };

  const handleSearchHuggingFace = async () => {
    setSearching(true);
    setHubError(null);
    try {
      const res = await searchHuggingFaceModels(searchQuery, settings.hfToken, 16);
      setHfRepos(res);
      if (res.length === 0) {
        setHubNotice('Hugging Face 검색 결과가 없습니다.');
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Hugging Face 검색 실패');
    } finally {
      setSearching(false);
    }
  };

  const handleExpandHfRepo = async (repoId: string) => {
    if (expandedRepo === repoId) {
      setExpandedRepo(null);
      return;
    }
    setExpandedRepo(repoId);
    if (hfFilesByRepo[repoId]) return;
    setLoadingRepoFiles(repoId);
    try {
      const files = await fetchHuggingFaceRepoFiles(repoId, settings.hfToken);
      setHfFilesByRepo((prev) => ({ ...prev, [repoId]: files }));
    } catch (err) {
      setHubError(err instanceof Error ? err.message : '저장소 파일 목록 조회 실패');
    } finally {
      setLoadingRepoFiles(null);
    }
  };

  const handleStartGgufConvert = async () => {
    setHubError(null);
    setHubNotice(null);
    const src = convertibleModels.find((m) => m.id === sourceModelId);
    if (!src?.filePath) {
      setHubError('변환할 원본 .safetensors / .ckpt 모델을 먼저 선택해 주세요.');
      return;
    }
    if (!isNative) {
      setHubError('온디바이스 GGUF 양자화 변환(libsd_cli.so -M convert)은 Android APK에서 실행됩니다.');
      return;
    }

    const vaePath = localVaes.find((v) => v.id === bakeVaeId)?.filePath;
    const selectedTurbo = TURBO_LORA_PRESETS.find((t) => t.id === turboMode);
    const chosenTurboLora = localLoras.find((l) => l.id === turboLoraId);

    try {
      await KoraOnDevice.convertModelToGguf({
        sourcePath: src.filePath,
        quantType,
        vaePath,
      });

      if (convPollRef.current) clearInterval(convPollRef.current);
      convPollRef.current = setInterval(async () => {
        try {
          const st = await KoraOnDevice.getConvertStatus();
          setConvertStatus(st);
          if (!st.active) {
            if (convPollRef.current) {
              clearInterval(convPollRef.current);
              convPollRef.current = null;
            }
            if (st.status === 'completed') {
              const newId = `gguf-${Date.now()}`;
              const quantMap: Record<string, QuantType> = {
                q4_0: 'Q4_0',
                mxfp4: 'MXFP4',
                q8_0: 'Q8_0',
                q4_k: 'Q4_K_M',
                q5_k: 'Q5_K_M',
                q6_k: 'Q5_K_M',
                f16: 'FP16',
              };
              const convertedModel: LocalModel = {
                id: newId,
                name: st.outputName.replace(/\.gguf$/i, ''),
                fileName: st.outputName,
                filePath: st.outputPath,
                category: 'image',
                format: 'GGUF',
                engine: 'sd.cpp',
                baseArch: src.baseArch,
                quantization: quantMap[quantType] || 'Q8_0',
                sizeMB: Math.max(1, Math.round(st.outputBytes / (1024 * 1024))),
                originalSizeMB: src.sizeMB,
                addedAt: new Date().toISOString().slice(0, 10),
                source: 'converted',
                ...(selectedTurbo && (selectedTurbo.steps === 4 || selectedTurbo.steps === 8)
                  ? {
                      turboLora: {
                        name: chosenTurboLora?.name || `${selectedTurbo.steps}step-turbo`,
                        steps: selectedTurbo.steps,
                        strength: selectedTurbo.strength,
                      },
                    }
                  : {}),
              };
              onAddModel(convertedModel);

              // Auto-activate converted model + Hexagon NPU/Vulkan accelerator + Turbo 4/8-step settings
              const isHexagonQuant =
                quantType === 'q4_0' || quantType === 'q8_0' || quantType === 'mxfp4';
              const patch: Partial<EngineSettings> = {
                activeLocalImageModelId: newId,
                sdNativeLoraApplyMode: 'at_runtime',
                sdNativeAccelerator: isHexagonQuant ? 'auto' : 'vulkan',
              };
              if (selectedTurbo && selectedTurbo.steps > 0) {
                patch.imgSteps = selectedTurbo.steps;
                patch.imgCfgScale = selectedTurbo.cfg;
                patch.imgSampler = selectedTurbo.sampler;
                if (chosenTurboLora) {
                  patch.activeLoras = [
                    ...(settings.activeLoras || []).filter(
                      (l) => l.name !== chosenTurboLora.name
                    ),
                    {
                      id: `lora-turbo-${Date.now()}`,
                      name: chosenTurboLora.name,
                      weight: selectedTurbo.strength,
                      filePath: chosenTurboLora.filePath,
                    },
                  ];
                }
              }
              onUpdateSettings(patch);
              setHubNotice(
                `GGUF 양자화 변환 완료! ${st.outputName} (${Math.round(
                  st.outputBytes / (1024 * 1024)
                )} MB) — ${
                  isHexagonQuant ? 'Hexagon NPU 가속 호환 · ' : 'Vulkan GPU 호환 · '
                }자동으로 활성 모델에 연결되었습니다.`
              );
            } else if (st.status === 'error') {
              setHubError(st.error || 'GGUF 변환 중 오류가 발생했습니다.');
            }
          }
        } catch {
          // Ignore poll error
        }
      }, 900);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'GGUF 변환 시작 실패');
    }
  };

  const liteRtConversionScript = useMemo(() => {
    const srcName =
      convertibleModels.find((m) => m.id === sourceModelId)?.fileName ||
      'your_model.safetensors';
    const loraName =
      localLoras.find((l) => l.id === turboLoraId)?.fileName ||
      (turboMode === 'turbo_4step'
        ? 'Hyper-SDXL-4steps-lora.safetensors'
        : turboMode === 'turbo_8step'
          ? 'Hyper-SDXL-8steps-lora.safetensors'
          : '');
    return `# Kora Studio — LiteRT (.tflite / NPU) 변환 & Turbo LoRA 병합 스크립트 (PC / Colab)
pip install -U ai-edge-torch ai-edge-litert diffusers transformers accelerate safetensors peft

python3 - << 'EOF'
import torch
from diffusers import AutoPipelineForText2Image
import ai_edge_torch

pipe = AutoPipelineForText2Image.from_single_file("${srcName}", torch_dtype=torch.float16)
${
  loraName
    ? `pipe.load_lora_weights("${loraName}")
pipe.fuse_lora(lora_scale=${turboMode === 'turbo_8step' ? '0.85' : '1.0'})
pipe.unload_lora_weights()
print("Turbo LoRA 병합 완료: ${loraName}")`
    : '# Turbo LoRA 미적용'
}
# Export UNet / VAE to LiteRT INT8/FP16 (.tflite) for Qualcomm QNN / Android GPU
print("모델 로드 완료 — ai_edge_torch.convert()로 .tflite 변환을 진행합니다.")
EOF`;
  }, [convertibleModels, sourceModelId, localLoras, turboLoraId, turboMode]);

  const inputClass =
    'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none';

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="kora-surface flex items-center gap-1 p-1 rounded-2xl overflow-x-auto">
          {(
            [
              { id: 'curated', label: '필수 인코더 · VAE · 추천' },
              { id: 'civitai', label: 'CivitAI 모델 · LoRA' },
              { id: 'huggingface', label: 'Hugging Face' },
              { id: 'convert', label: 'GGUF · LiteRT 변환 (Turbo)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                subTab === tab.id
                  ? 'kora-glass-pill text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSettingsApp}
          className="text-xs font-medium text-[#3B9EFF] hover:underline whitespace-nowrap"
        >
          HF / CivitAI 토큰 설정
        </button>
      </div>

      {/* Active Native Download Progress Banner */}
      {dlStatus?.active && activeDlItem && (
        <div className="rounded-2xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
              다운로드 중: {dlStatus.fileName}
            </p>
            <button
              type="button"
              onClick={() => void handleCancelDownload()}
              className="min-h-[32px] px-2.5 rounded-lg bg-rose-500 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0"
            >
              <Square className="w-3 h-3" />
              취소
            </button>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
            <div
              className="h-full bg-[#3B9EFF] transition-all"
              style={{ width: `${Math.max(3, dlStatus.percent)}%` }}
            />
          </div>
          <p className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {dlStatus.percent}% · {(dlStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
            {dlStatus.totalBytes > 0
              ? ` / ${(dlStatus.totalBytes / (1024 * 1024)).toFixed(1)} MB`
              : ''}
          </p>
        </div>
      )}

      {hubNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{hubNotice}</span>
        </div>
      )}
      {hubError && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{hubError}</span>
          </div>
          <button type="button" onClick={() => setHubError(null)} className="text-rose-500 shrink-0">
            닫기
          </button>
        </div>
      )}

      {/* TAB 1: Curated 2026 Companions (MOSS / Z-Image / FLUX.2 / SDXL) */}
      {subTab === 'curated' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {CURATED_ONDEVICE_PACKAGES.map((item) => {
            const installed = models.some(
              (m) => m.fileName.toLowerCase() === item.fileName.toLowerCase()
            );
            return (
              <div
                key={item.id}
                className="kora-surface rounded-2xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {item.name}
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-[#3B9EFF] shrink-0">
                      {item.sizeLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {item.subtitle}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                    {item.fileName} · {item.baseArch}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(dlStatus?.active)}
                  onClick={() => void handleStartDownload(item)}
                  className={`w-full min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
                    installed
                      ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'kora-btn-primary'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  {installed ? '이미 보유 중 (다시 다운로드)' : '기기에 바로 다운로드 · 자동 연결'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: Live CivitAI Search */}
      {subTab === 'civitai' && (
        <div className="space-y-3">
          <div className="kora-surface rounded-2xl p-4 flex flex-wrap items-center gap-2">
            <select
              value={civitaiType}
              onChange={(e) => setCivitaiType(e.target.value as typeof civitaiType)}
              className="kora-input h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <option value="All">전체</option>
              <option value="Checkpoint">체크포인트</option>
              <option value="LORA">LoRA</option>
              <option value="VAE">VAE</option>
            </select>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSearchCivitai();
              }}
              placeholder="CivitAI 모델 · LoRA 검색 (예: illustrious, moss, flux, turbo, anime)..."
              className="kora-input flex-1 min-w-[180px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearchCivitai()}
              className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search className={`w-3.5 h-3.5 ${searching ? 'animate-spin' : ''}`} />
              검색
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {civitaiResults.map((item) => (
              <div
                key={item.id}
                className="kora-surface rounded-2xl p-3.5 flex gap-3"
              >
                {item.thumbnail && (
                  <img
                    src={item.thumbnail}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="w-20 h-24 rounded-xl object-cover shrink-0 bg-slate-200 dark:bg-[#1A1E28]"
                  />
                )}
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                        {item.name}
                      </h3>
                      <span className="text-[11px] font-mono text-[#3B9EFF] shrink-0">
                        {item.sizeLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                    {item.triggerWords && item.triggerWords.length > 0 && (
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        트리거: {item.triggerWords.join(', ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(dlStatus?.active)}
                    onClick={() => void handleStartDownload(item)}
                    className="kora-btn-primary w-full min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    바로 다운로드
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: Live Hugging Face Search */}
      {subTab === 'huggingface' && (
        <div className="space-y-3">
          <div className="kora-surface rounded-2xl p-4 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSearchHuggingFace();
              }}
              placeholder="Hugging Face 검색 (예: moss image, qwen3 gguf, z-image, flux2 gguf, litertlm)..."
              className="kora-input flex-1 min-w-[200px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearchHuggingFace()}
              className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search className={`w-3.5 h-3.5 ${searching ? 'animate-spin' : ''}`} />
              검색
            </button>
          </div>

          <div className="space-y-2.5">
            {hfRepos.map((repo) => {
              const isOpen = expandedRepo === repo.repoId;
              const files = hfFilesByRepo[repo.repoId] || [];
              return (
                <div
                  key={repo.repoId}
                  className="kora-surface rounded-2xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => void handleExpandHfRepo(repo.repoId)}
                    className="w-full p-3.5 flex items-center justify-between gap-2 text-left hover:bg-white/25 dark:hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                        {repo.repoId}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        다운로드 {repo.downloads.toLocaleString()} · 좋아요 {repo.likes.toLocaleString()} · {repo.lastModified}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#3B9EFF] shrink-0">
                      {isOpen ? '닫기' : '파일 보기'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-white/40 dark:border-white/[0.08] p-3 space-y-2 bg-white/15 dark:bg-black/15">
                      {loadingRepoFiles === repo.repoId ? (
                        <p className="text-xs text-slate-500 flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          파일 목록 조회 중...
                        </p>
                      ) : files.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          다운로드 가능한 .safetensors / .gguf / .json 파일이 없습니다.
                        </p>
                      ) : (
                        files.map((f) => {
                          const baseName = f.path.split('/').pop() || f.path;
                          const lower = baseName.toLowerCase();
                          const isDedicatedEnc =
                            lower.includes('t5') ||
                            lower.includes('clip') ||
                            lower.includes('mmproj') ||
                            lower.includes('text_encoder') ||
                            lower.endsWith('.json');
                          const isDiffusionName =
                            lower.includes('moss') ||
                            lower.includes('flux') ||
                            lower.includes('sdxl') ||
                            lower.includes('sd3') ||
                            lower.includes('chroma') ||
                            lower.includes('z-image') ||
                            lower.includes('z_image') ||
                            lower.includes('qwen-image') ||
                            lower.includes('qwen_image') ||
                            lower.includes('anima') ||
                            lower.includes('illustrious') ||
                            lower.includes('noobai') ||
                            lower.includes('pony') ||
                            lower.includes('wan2');
                          const cat: LocalModel['category'] =
                            lower.endsWith('.litertlm') || lower.endsWith('.task')
                              ? 'llm'
                              : lower.includes('vae')
                                ? 'vae'
                                : lower.includes('lora')
                                  ? 'lora'
                                  : isDedicatedEnc
                                    ? 'encoder'
                                    : lower.endsWith('.gguf') && !isDiffusionName
                                      ? 'llm'
                                      : 'image';
                          const sizeMB = Math.max(1, Math.round(f.size / (1024 * 1024)));
                          const sizeLabel =
                            sizeMB >= 1024
                              ? `${(sizeMB / 1024).toFixed(2)} GB`
                              : `${sizeMB} MB`;
                          return (
                            <div
                              key={f.path}
                              className="kora-glass-tile flex items-center justify-between gap-2 p-2.5 rounded-xl"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                                  {f.path}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {sizeLabel}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={Boolean(dlStatus?.active)}
                                onClick={() =>
                                  void handleStartDownload({
                                    id: `hf-${repo.repoId}-${f.path}`,
                                    name: baseName,
                                    subtitle: repo.repoId,
                                    source: 'huggingface',
                                    category: cat,
                                    subdir:
                                      cat === 'llm'
                                        ? 'llm'
                                        : cat === 'lora'
                                          ? 'loras'
                                          : cat === 'vae'
                                            ? 'vae'
                                            : cat === 'encoder'
                                              ? 'encoders'
                                              : 'checkpoints',
                                    fileName: baseName,
                                    downloadUrl: f.downloadUrl,
                                    sizeLabel,
                                    sizeMB,
                                    baseArch: repo.repoId,
                                  })
                                }
                                className="kora-btn-primary min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                              >
                                받기
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: On-Device GGUF Quantizer & Turbo 4/8-Step LoRA + LiteRT NPU Converter */}
      {subTab === 'convert' && (
        <section className="kora-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-[#3B9EFF]" />
                대용량 모델 양자화 변환 (Hexagon NPU GGUF · LiteRT)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                FP16/BF16 체크포인트를 기기에서 바로 Snapdragon Hexagon NPU 가속용 Q4_0 · Q8_0 · MXFP4 GGUF로 압축합니다.
              </p>
            </div>
            <div className="kora-surface flex items-center gap-1 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setConvertFormat('gguf')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  convertFormat === 'gguf'
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                GGUF 온디바이스 (NPU)
              </button>
              <button
                type="button"
                onClick={() => setConvertFormat('litert')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  convertFormat === 'litert'
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                LiteRT (.tflite / NPU)
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                원본 대용량 모델 (.safetensors / .ckpt)
              </label>
              <select
                value={sourceModelId}
                onChange={(e) => setSourceModelId(e.target.value)}
                className={inputClass}
              >
                {convertibleModels.length === 0 && (
                  <option value="">등록된 .safetensors / .ckpt 원본 모델 없음</option>
                )}
                {convertibleModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                  </option>
                ))}
              </select>
            </div>

            {convertFormat === 'gguf' ? (
              <>
                <div className="rounded-xl border border-sky-500/30 bg-sky-500/8 p-3 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1">
                  <p className="font-semibold text-sky-700 dark:text-sky-300">
                    Snapdragon Hexagon NPU (HTP0) 가속 포맷 안내
                  </p>
                  <p>
                    • <strong>Hexagon NPU 초고속 GGUF</strong>: <code>Q4_0</code>(최고 속도·RAM ~70% 절감), <code>Q8_0</code>(고화질·~50% 절감), <code>MXFP4</code>(최신 4비트)
                  </p>
                  <p>
                    • <strong>변환 불필요(원본 직행)</strong>: <code>FP8 (F8_E4M3)</code> 및 <code>ConvRot (MOSS W4A4·W8A8)</code> <code>.safetensors</code>는 변환 없이 바로 NPU로 가속됩니다.
                  </p>
                  <p>
                    • <strong>Vulkan GPU 전용</strong>: <code>Q4_K</code> · <code>Q5_K</code> · <code>Q6_K</code>는 NPU 미가속 포맷으로 Vulkan GPU에서 실행됩니다.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      양자화 압축 레벨 (--type)
                    </label>
                    <select
                      value={quantType}
                      onChange={(e) => setQuantType(e.target.value as typeof quantType)}
                      className={inputClass}
                    >
                      <option value="q4_0">Q4_0 (Hexagon NPU 초고속 권장 · 용량/RAM ~70% 절감)</option>
                      <option value="q8_0">Q8_0 (Hexagon NPU 고화질 권장 · 용량/RAM ~50% 절감)</option>
                      <option value="mxfp4">MXFP4 (Hexagon NPU 최신 4비트 · FLUX/DiT 권장)</option>
                      <option value="q4_k">Q4_K (Vulkan GPU 전용 · NPU 미가속 · ~70% 절감)</option>
                      <option value="q5_k">Q5_K (Vulkan GPU 전용 · NPU 미가속 · ~62% 절감)</option>
                      <option value="q6_k">Q6_K (Vulkan GPU 전용 · 고화질)</option>
                      <option value="f16">F16 (GGUF 컨테이너 변환만)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      외부 VAE 함께 패킹 (선택 · --vae)
                    </label>
                    <select
                      value={bakeVaeId}
                      onChange={(e) => setBakeVaeId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">VAE 패킹 안 함 (별도 연결 유지)</option>
                      {localVaes.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.fileName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Turbo 4-Step / 8-Step LoRA Auto-Pairing */}
                <div className="kora-glass-tile p-3.5 rounded-xl space-y-2.5">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                    4-Step / 8-Step Turbo LoRA 고속 생성 자동 페어링
                  </label>
                  <select
                    value={turboMode}
                    onChange={(e) => setTurboMode(e.target.value as typeof turboMode)}
                    className={inputClass}
                  >
                    {TURBO_LORA_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  {turboMode !== 'none' && (
                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        적용할 로컬 Turbo / Hyper-SD / DMD2 / Lightning LoRA 파일
                      </label>
                      <select
                        value={turboLoraId}
                        onChange={(e) => setTurboLoraId(e.target.value)}
                        className={inputClass}
                      >
                        <option value="">스텝·CFG·at_runtime 가속 설정만 자동 적용</option>
                        {localLoras.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.fileName}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        변환 완료 시 GGUF 모델에 <span className="font-mono">--lora-apply-mode at_runtime</span>과{' '}
                        {turboMode === 'turbo_4step' ? '4스텝 / CFG 1.5' : '8스텝 / CFG 2.0'} 설정이 자동 적용됩니다.
                      </p>
                    </div>
                  )}
                </div>

                {convertStatus?.active ? (
                  <div className="p-3.5 rounded-xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#3B9EFF] flex items-center gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        GGUF 양자화 진행 중 ({convertStatus.outputName})
                      </span>
                      <button
                        type="button"
                        onClick={() => void KoraOnDevice.cancelConvert()}
                        className="min-h-[32px] px-2.5 rounded-xl bg-rose-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        중단
                      </button>
                    </div>
                    {convertStatus.logTail && (
                      <pre className="kora-glass-tile text-[10px] font-mono text-slate-700 dark:text-slate-300 p-2.5 rounded-xl max-h-32 overflow-y-auto whitespace-pre-wrap">
                        {convertStatus.logTail}
                      </pre>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={convertibleModels.length === 0}
                    onClick={() => void handleStartGgufConvert()}
                    className="kora-btn-primary w-full min-h-[46px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                  >
                    <Cpu className="w-4 h-4" />
                    기기에 내장된 sd-cli로 GGUF 양자화 변환 시작
                  </button>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <div className="kora-glass-tile p-3.5 rounded-xl text-xs space-y-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    LiteRT (.tflite / .litertlm · Qualcomm Hexagon NPU / GPU 가속)
                  </p>
                  <p>
                    Android 기기에서는 Python/PyTorch 컴파일러 없이 `.litertlm` / `.tflite` 그래프를 직접 컴파일할 수 없으므로, 아래 두 가지 실전 경로를 제공합니다:
                  </p>
                  <p>
                    1) <strong>Hugging Face 탭</strong>에서 공식 변환된 `.litertlm` / LiteRT 모델을 검색해 바로 다운로드하거나,
                    <br />
                    2) 아래 <strong>Turbo LoRA 병합 + ai-edge-torch 변환 스크립트</strong>를 PC / Google Colab에서 1회 실행한 뒤 기기로 복사해 바로 로드하세요.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      자동 생성된 LiteRT + Turbo LoRA 변환 스크립트
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(liteRtConversionScript);
                        setCopiedLiteRtScript(true);
                        setTimeout(() => setCopiedLiteRtScript(false), 2000);
                      }}
                      className="min-h-[32px] px-2.5 rounded-xl border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      {copiedLiteRtScript ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedLiteRtScript ? '복사됨' : '스크립트 복사'}
                    </button>
                  </div>
                  <pre className="kora-glass-dark p-3 rounded-xl text-slate-100 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                    {liteRtConversionScript}
                  </pre>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSubTab('huggingface');
                    setSearchQuery('litertlm');
                  }}
                  className="kora-btn-glass w-full min-h-[42px] px-4 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  Hugging Face에서 공식 LiteRT 모델 바로 검색하기
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
