import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  Cpu,
  FolderOpen,
  HardDrive,
  ImagePlus,
  MessageSquare,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  EngineSettings,
  ImageBaseArch,
  LocalModel,
  ModelFormat,
  QuantType,
} from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { formatRamGb } from '../utils/hardwareMonitor';
import { CollapsibleBlock } from './CollapsibleBlock';
import { DeviceHardwareBar } from './DeviceHardwareBar';

interface LocalModelsViewProps {
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenChat: () => void;
  onOpenImageStudio: () => void;
  embedded?: boolean;
}

type ModelFilterTab = 'all' | 'llm' | 'image';

function inferQuantFromName(name: string): QuantType {
  const upper = name.toUpperCase();
  if (upper.includes('Q4_K_M') || upper.includes('Q4KM')) return 'Q4_K_M';
  if (upper.includes('Q5_K_M') || upper.includes('Q5KM')) return 'Q5_K_M';
  if (upper.includes('Q8_0') || upper.includes('Q8')) return 'Q8_0';
  if (upper.includes('IQ4')) return 'IQ4_XS';
  if (upper.includes('Q4_0')) return 'Q4_0';
  if (upper.includes('FP16')) return 'FP16';
  if (upper.includes('BF16')) return 'BF16';
  if (upper.includes('W4A16')) return 'W4A16';
  return 'INT4';
}

function inferImageArchFromName(name: string): ImageBaseArch {
  const lower = name.toLowerCase();
  if (lower.includes('moss')) return 'MOSS';
  if (lower.includes('krea')) return 'Krea 2';
  if (lower.includes('flux-2') || lower.includes('flux2') || lower.includes('klein')) {
    if (lower.includes('4b')) return 'Flux 2 Klein 4B';
    if (lower.includes('9b')) return 'Flux 2 Klein 9B';
    return 'Flux 2 Pro / Dev';
  }
  if (lower.includes('flux')) return 'Flux 1 Dev/Schnell';
  if (lower.includes('chroma') || lower.includes('radiance')) return 'Chroma / Radiance';
  if (lower.includes('z-image') || lower.includes('z_image')) return 'Z-Image Turbo';
  if (lower.includes('qwen-image') || lower.includes('qwen_image')) return 'Qwen Image 2.1';
  if (
    lower.includes('illustrious') ||
    lower.includes('noob') ||
    lower.includes('sdxl') ||
    lower.includes('pony') ||
    lower.includes('animagine')
  ) {
    return 'SDXL / Illustrious';
  }
  if (lower.includes('sd3') || lower.includes('sd-3')) return 'SD 3.5';
  return 'SDXL / Illustrious';
}

function isDedicatedEncoderName(lower: string): boolean {
  return (
    lower.includes('t5xxl') ||
    lower.includes('umt5') ||
    lower.includes('clip_l') ||
    lower.includes('clip-l') ||
    lower.includes('clip_g') ||
    lower.includes('clip-g') ||
    lower.includes('mmproj') ||
    lower.includes('vision-proj') ||
    lower.includes('vision_proj') ||
    lower.includes('visual-proj') ||
    lower.includes('visual_proj') ||
    lower.includes('text_encoder')
  );
}

function inferCategoryFromFile(
  fileName: string,
  filePath: string,
  sizeBytes: number,
  nativeCategory?: LocalModel['category']
): LocalModel['category'] {
  const lower = `${filePath} ${fileName}`.toLowerCase();
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.litertlm') || lowerName.endsWith('.task')) return 'llm';

  // Override legacy native 'encoder' tag for general chat LLM GGUFs (e.g. Qwen3.5-9B, Qwen3-4B)
  const isGeneralQwenGguf =
    lowerName.endsWith('.gguf') &&
    !isDedicatedEncoderName(lowerName) &&
    (lowerName.includes('qwen3.5') ||
      lowerName.includes('qwen3') ||
      lowerName.includes('qwen-3') ||
      lowerName.includes('qwen_3'));
  if (isGeneralQwenGguf) {
    return 'llm';
  }

  if (
    nativeCategory &&
    ['llm', 'image', 'lora', 'vae', 'encoder'].includes(nativeCategory)
  ) {
    return nativeCategory;
  }
  if (lowerName.includes('vae') && sizeBytes < 1_200_000_000) return 'vae';
  if (lowerName.includes('lora') || (lowerName.endsWith('.safetensors') && sizeBytes < 450_000_000)) {
    return 'lora';
  }
  if (isDedicatedEncoderName(lowerName)) {
    return 'encoder';
  }
  if (
    (lowerName.endsWith('.safetensors') || lowerName.endsWith('.ckpt')) &&
    (lowerName.includes('qwen3.5') ||
      lowerName.includes('qwen3_4b') ||
      lowerName.includes('qwen_3') ||
      lowerName.includes('qwen-3'))
  ) {
    return 'encoder';
  }
  if (lowerName.endsWith('.safetensors') || lowerName.endsWith('.ckpt')) {
    return 'image';
  }
  if (
    lower.includes('moss') ||
    lower.includes('anima') ||
    lower.includes('krea') ||
    lower.includes('flux') ||
    lower.includes('sdxl') ||
    lower.includes('sd3') ||
    lower.includes('illustrious') ||
    lower.includes('noobai') ||
    lower.includes('pony') ||
    lower.includes('animagine') ||
    lower.includes('chroma') ||
    lower.includes('z-image') ||
    lower.includes('z_image') ||
    lower.includes('qwen-image') ||
    lower.includes('qwen_image') ||
    lower.includes('stable-diffusion')
  ) {
    return 'image';
  }
  return 'llm';
}

function inferFormatFromFile(fileName: string): ModelFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.litertlm') || lower.endsWith('.task')) return 'LITERT';
  if (lower.endsWith('.safetensors')) return 'SAFETENSORS';
  if (lower.endsWith('.ckpt')) return 'CKPT';
  return 'GGUF';
}

function formatSize(sizeMB: number): string {
  if (sizeMB >= 1024) {
    return `${(sizeMB / 1024).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(sizeMB))} MB`;
}

const CATEGORY_LABELS: Record<LocalModel['category'], string> = {
  llm: 'LLM 채팅',
  image: '이미지 생성 (SD.cpp)',
  lora: 'LoRA 어댑터',
  vae: 'VAE 디코더',
  encoder: '텍스트 인코더 (T5/CLIP)',
  video: '비디오 모델',
};

export const LocalModelsView: React.FC<LocalModelsViewProps> = ({
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  settings,
  onUpdateSettings,
  onOpenChat,
  onOpenImageStudio,
  embedded = false,
}) => {
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [filterTab, setFilterTab] = useState<ModelFilterTab>('all');
  const [scanning, setScanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [unloading, setUnloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const validModels = useMemo(
    () =>
      models.filter(
        (m) =>
          Boolean(m.filePath) &&
          /\.(gguf|litertlm|task|safetensors|ckpt)$/i.test(m.fileName)
      ),
    [models]
  );

  const llmCount = useMemo(
    () => validModels.filter((m) => m.category === 'llm').length,
    [validModels]
  );
  const imageAssetCount = useMemo(
    () => validModels.filter((m) => m.category !== 'llm').length,
    [validModels]
  );

  const filteredModels = useMemo(() => {
    if (filterTab === 'llm') {
      return validModels.filter((m) => m.category === 'llm');
    }
    if (filterTab === 'image') {
      return validModels.filter((m) => m.category !== 'llm');
    }
    return validModels;
  }, [validModels, filterTab]);

  const refreshStatus = async () => {
    if (!isNative) return;
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore outside native runtime
    }
  };

  useEffect(() => {
    void refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const registerLocalFile = (
    fileName: string,
    filePath: string,
    sizeBytes: number,
    nativeCategory?: LocalModel['category']
  ): boolean => {
    const lower = fileName.toLowerCase();
    const supported = /\.(gguf|litertlm|task|safetensors|ckpt)$/i.test(lower);
    if (!supported) return false;

    const alreadyExists = models.some(
      (m) =>
        (filePath && m.filePath === filePath) ||
        m.fileName.toLowerCase() === lower
    );
    if (alreadyExists) return false;

    const category = inferCategoryFromFile(fileName, filePath, sizeBytes, nativeCategory);
    const format = inferFormatFromFile(fileName);
    const isLiteRt = format === 'LITERT';
    const cleanName = fileName.replace(/\.(gguf|litertlm|task|safetensors|ckpt)$/i, '');

    const model: LocalModel = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      fileName,
      filePath,
      category,
      format,
      engine: category === 'llm' ? (isLiteRt ? 'litert' : 'llama.cpp') : 'sd.cpp',
      baseArch: category === 'llm' ? 'LLM' : inferImageArchFromName(fileName),
      quantization: inferQuantFromName(fileName),
      sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024))),
      addedAt: new Date().toISOString().slice(0, 10),
      source: 'local',
    };
    onAddModel(model);
    return true;
  };

  const handleToggleCategory = (model: LocalModel) => {
    if (!onUpdateModel) return;
    const isLiteRt = /\.(litertlm|task)$/i.test(model.fileName);
    if (isLiteRt) return;
    const isGguf = /\.gguf$/i.test(model.fileName) || model.format === 'GGUF';
    let nextCategory: LocalModel['category'];
    if (isGguf) {
      // GGUF files can be used as Chat LLM, SD.cpp image model, or SD.cpp text encoder
      if (model.category === 'encoder') {
        nextCategory = 'llm';
      } else if (model.category === 'llm') {
        nextCategory = 'image';
      } else if (model.category === 'image') {
        nextCategory = 'encoder';
      } else {
        nextCategory = 'llm';
      }
    } else {
      // Safetensors / CKPT cannot run in llama.cpp; toggle between Image and Text Encoder
      nextCategory = model.category === 'image' ? 'encoder' : 'image';
    }
    onUpdateModel({
      ...model,
      category: nextCategory,
      engine: nextCategory === 'llm' ? 'llama.cpp' : 'sd.cpp',
      baseArch: nextCategory === 'llm' ? 'LLM' : inferImageArchFromName(model.fileName),
    });
    setNotice(
      `${model.fileName} 용도를 [${CATEGORY_LABELS[nextCategory]}](으)로 전환했습니다.`
    );
  };

  const handleRequestPermission = async () => {
    if (!isNative) return;
    setError(null);
    try {
      const res = await KoraOnDevice.requestStoragePermission();
      if (res.granted) {
        setNotice('모든 파일 접근 권한이 이미 허용되어 있습니다.');
      } else {
        setNotice('안드로이드 설정에서 권한을 허용한 뒤 돌아와서 자동 스캔을 눌러주세요.');
      }
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : '권한 요청 실패');
    }
  };

  const handleScanDevice = async () => {
    if (!isNative) {
      setError('기기 저장소 자동 스캔은 Android APK에서 사용할 수 있습니다.');
      return;
    }
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await KoraOnDevice.scanLocalModels();
      let added = 0;
      for (const f of res.files || []) {
        if (registerLocalFile(f.name, f.path, f.sizeBytes, f.category)) {
          added++;
        }
      }
      if ((res.files || []).length === 0) {
        setNotice(
          res.hasAllFilesAccess
            ? 'Download / Documents / Models 폴더에서 모델 파일(.gguf, .litertlm, .safetensors)을 찾지 못했습니다. [파일 직접 선택]을 사용해 보세요.'
            : '스캔된 파일이 없습니다. [모든 파일 접근 권한]을 허용하거나 [파일 직접 선택]을 사용해 주세요.'
        );
      } else {
        setNotice(
          `총 ${res.files.length}개 로컬 모델 발견 · 새로 ${added}개 등록되었습니다.`
        );
      }
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : '기기 스캔 실패');
    } finally {
      setScanning(false);
    }
  };

  const handlePickFile = async () => {
    setError(null);
    setNotice(null);
    if (!isNative) {
      webFileInputRef.current?.click();
      return;
    }
    setPicking(true);
    try {
      const picked = await KoraOnDevice.pickModelFile();
      const lower = picked.name.toLowerCase();
      if (!/\.(gguf|litertlm|task|safetensors|ckpt)$/i.test(lower)) {
        setError(
          `지원하지 않는 확장자입니다 (${picked.name}). .gguf, .litertlm, .task, .safetensors, .ckpt 파일을 선택해 주세요.`
        );
        return;
      }
      const added = registerLocalFile(picked.name, picked.path, picked.sizeBytes);
      setNotice(
        added
          ? `${picked.name} 등록 완료${picked.copied ? ' (앱 전용 폴더로 복사됨)' : ''}`
          : `${picked.name} 파일은 이미 목록에 등록되어 있습니다.`
      );
      await refreshStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '파일 선택 취소됨';
      if (!msg.includes('취소')) {
        setError(msg);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleWebFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!/\.(gguf|litertlm|task|safetensors|ckpt)$/i.test(lower)) {
      setError('.gguf, .litertlm, .task, .safetensors, .ckpt 모델 파일만 등록할 수 있습니다.');
      return;
    }
    const added = registerLocalFile(file.name, file.name, file.size);
    setNotice(
      added
        ? `${file.name} 등록됨 (실제 온디바이스 추론은 Android APK에서 실행됩니다)`
        : `${file.name}은 이미 등록되어 있습니다.`
    );
  };

  const handleLoadModel = async (model: LocalModel) => {
    if (!model.filePath) {
      setError('실제 기기 파일 경로가 없는 모델입니다.');
      return;
    }

    setError(null);
    setNotice(null);

    if (model.category === 'vae') {
      onUpdateSettings({ sdNativeVaeModelId: model.id });
      setNotice(`SD.cpp 보조 VAE 모델로 지정됨: ${model.fileName}`);
      return;
    }
    if (model.category === 'encoder') {
      const lower = model.fileName.toLowerCase();
      if (
        lower.endsWith('.gguf') &&
        (lower.includes('mmproj') ||
          lower.includes('vision-proj') ||
          lower.includes('vision_proj') ||
          lower.includes('visual-proj') ||
          lower.includes('visual_proj') ||
          lower.includes('projector'))
      ) {
        onUpdateSettings({ llamaMmprojModelId: model.id });
        setNotice(
          `로컬 비전 프로젝터(mmproj)로 지정됨: ${model.fileName} (로컬 이미지 번역 및 비전 추론에 자동 연결)`
        );
        return;
      }
      if (lower.includes('clip')) {
        onUpdateSettings({ sdNativeClipLId: model.id });
      } else if (lower.includes('qwen') || lower.includes('moss') || lower.includes('llm')) {
        onUpdateSettings({ sdNativeLlmEncoderId: model.id });
      } else {
        onUpdateSettings({ sdNativeT5xxlId: model.id });
      }
      setNotice(`SD.cpp 텍스트 인코더로 지정됨: ${model.fileName}`);
      return;
    }
    if (model.category === 'lora') {
      const cleanName = model.name.replace(/\.(safetensors|ckpt|gguf)$/i, '');
      const already = (settings.activeLoras || []).some(
        (l) => l.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (!already) {
        onUpdateSettings({
          activeLoras: [
            ...(settings.activeLoras || []),
            { id: `lora-${Date.now()}`, name: cleanName, weight: 0.8, filePath: model.filePath },
          ],
        });
      }
      setNotice(`LoRA 활성화됨: ${cleanName} (이미지 생성 시 자동 적용)`);
      return;
    }

    if (model.category === 'image') {
      const lowerName = model.fileName.toLowerCase();
      const autoUseDiffusionFlag =
        settings.sdNativeUseStandaloneDiffusion ||
        lowerName.includes('moss') ||
        lowerName.includes('anima') ||
        lowerName.includes('krea') ||
        lowerName.includes('flux') ||
        lowerName.includes('chroma') ||
        lowerName.includes('z-image') ||
        lowerName.includes('z_image') ||
        lowerName.includes('qwen-image') ||
        lowerName.includes('qwen_image') ||
        lowerName.includes('sd3');

      onUpdateSettings({
        imageBackend: 'sd_native',
        activeLocalImageModelId: model.id,
        sdNativeUseStandaloneDiffusion: autoUseDiffusionFlag,
      });
      setNotice(
        `이미지 모델 선택됨: ${model.fileName} — [이미지 생성] 실행 시 자동 로드되며 완료 즉시 메모리에서 해제됩니다.`
      );
      return;
    }

    // LLM model selection — auto-loads when sending a chat message & auto-unloads when leaving Chat
    const isLiteRt =
      model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
    onUpdateSettings({
      activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
      activeLocalModelId: model.id,
      llmModelName: model.fileName,
    });
    setNotice(
      `채팅 모델 선택됨: ${model.fileName} — 입력 시 자동 로드되며 유휴 상태가 지속되면 자동으로 언로드됩니다.`
    );
  };

  const handleUnloadAll = async () => {
    if (!isNative) return;
    setUnloading(true);
    setError(null);
    try {
      await KoraOnDevice.stopLlamaServer().catch(() => undefined);
      await KoraOnDevice.unloadLiteRtModel().catch(() => undefined);
      await KoraOnDevice.stopSdServer().catch(() => undefined);
      if (
        settings.activeLlmRuntime === 'llama_native' ||
        settings.activeLlmRuntime === 'litert_native'
      ) {
        onUpdateSettings({
          activeLlmRuntime: 'api',
          activeLocalModelId: '',
        });
      }
      setNotice('실행 중인 로컬 엔진(LLM · SD.cpp)을 언로드하고 메모리를 해제했습니다.');
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : '언로드 실패');
    } finally {
      setUnloading(false);
    }
  };

  const isModelRunning = (model: LocalModel): boolean => {
    if (!model.filePath) return false;
    if (
      engineStatus?.liteRtLoaded &&
      engineStatus.liteRtLoadedPath === model.filePath
    ) {
      return true;
    }
    if (
      engineStatus?.llamaRunning &&
      engineStatus.llamaLoadedPath === model.filePath
    ) {
      return true;
    }
    if (engineStatus?.sdRunning && engineStatus.sdLoadedPath === model.filePath) {
      return true;
    }
    return false;
  };

  const anyEngineRunning = Boolean(
    engineStatus?.llamaRunning ||
      engineStatus?.liteRtLoaded ||
      engineStatus?.sdRunning
  );

  return (
    <div
      className={
        embedded
          ? 'w-full'
          : 'kora-studio-canvas flex-1 overflow-y-auto overscroll-contain'
      }
    >
      <input
        ref={webFileInputRef}
        type="file"
        className="hidden"
        onChange={handleWebFileSelected}
      />

      <div
        className={
          embedded
            ? 'space-y-4'
            : 'max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5 pb-[max(2.5rem,var(--safe-bottom))]'
        }
      >
        {/* Action Bar */}
        <section className="kora-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                내 기기 로컬 모델 (LLM · 이미지 생성)
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                지원 포맷: .gguf (llama.cpp / SD.cpp) · .litertlm (LiteRT-LM) · .safetensors / .ckpt (stable-diffusion.cpp)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(engineStatus?.llamaRunning || engineStatus?.liteRtLoaded) && (
                <button
                  type="button"
                  onClick={onOpenChat}
                  className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  채팅 열기
                </button>
              )}
              {engineStatus?.sdRunning && (
                <button
                  type="button"
                  onClick={onOpenImageStudio}
                  className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  이미지 생성 열기
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanDevice()}
              className="kora-btn-primary w-full sm:w-auto min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <Search className={`w-4 h-4 shrink-0 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? '스캔 중...' : '기기 모델 자동 스캔'}
            </button>

            <button
              type="button"
              disabled={picking}
              onClick={() => void handlePickFile()}
              className="kora-btn-glass w-full sm:w-auto min-h-[44px] px-3.5 rounded-xl text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <FolderOpen className="w-4 h-4 text-[#3B9EFF] shrink-0" />
              {picking ? '선택 중...' : '파일 직접 선택'}
            </button>

            {isNative && engineStatus && !engineStatus.hasAllFilesAccess && (
              <button
                type="button"
                onClick={() => void handleRequestPermission()}
                className="col-span-2 sm:col-span-1 w-full sm:w-auto min-h-[44px] px-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                모든 파일 접근 권한
              </button>
            )}
          </div>

          {notice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-500 hover:underline shrink-0 whitespace-nowrap"
              >
                닫기
              </button>
            </div>
          )}
        </section>

        {/* Live Real RAM, Chip Temperature Sensors & 1-Tap Memory Cleanup */}
        <DeviceHardwareBar
          variant="card"
          onAfterClean={() => void refreshStatus()}
        />

        {/* Collapsible Device Resource & Embedded Engines Status */}
        <CollapsibleBlock
          title="기기 리소스 · 내장 엔진 상태"
          subtitle={
            engineStatus
              ? (() => {
                  const usedRam = Math.max(
                    0,
                    engineStatus.usedRamGB ?? engineStatus.totalRamGB - engineStatus.freeRamGB
                  );
                  const pct =
                    engineStatus.ramUsagePercent ??
                    (engineStatus.totalRamGB > 0
                      ? Math.round((usedRam / engineStatus.totalRamGB) * 100)
                      : 0);
                  return `RAM 사용 ${formatRamGb(usedRam)}/${formatRamGb(engineStatus.totalRamGB)} GB (${pct}%) · 저장공간 ${engineStatus.freeStorageGB} GB 여유`;
                })()
              : isNative
                ? '상태 확인 중...'
                : 'Android APK 전용 온디바이스 런타임'
          }
          defaultOpen={false}
          headerRight={
            isNative ? (
              <button
                type="button"
                onClick={() => void refreshStatus()}
                className="kora-btn-glass min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:text-[#3B9EFF]"
                aria-label="새로고침"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            ) : undefined
          }
        >
          {engineStatus ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs font-mono">
              <div className="kora-glass-tile p-3 rounded-xl space-y-1">
                <p className="font-sans font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  내장 온디바이스 엔진
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  llama.cpp (.gguf):{' '}
                  {engineStatus.hasLlamaBinary
                    ? engineStatus.llamaRunning
                      ? `실행 중 (${engineStatus.llamaLoadedModel})`
                      : '대기 중'
                    : '미포함'}
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  LiteRT-LM (.litertlm):{' '}
                  {engineStatus.hasLiteRtEngine
                    ? engineStatus.liteRtLoaded
                      ? `로드됨 (${engineStatus.liteRtLoadedModel} · ${engineStatus.liteRtBackend})`
                      : '대기 중'
                    : '미포함'}
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  stable-diffusion.cpp (8081):{' '}
                  {engineStatus.hasSdBinary
                    ? engineStatus.sdRunning
                      ? `실행 중 (${engineStatus.sdLoadedModel})`
                      : '대기 중'
                    : '미포함'}
                </p>
              </div>
              <div className="kora-glass-tile p-3 rounded-xl space-y-1 tabular-nums">
                <p className="font-sans font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  메모리 · 저장공간
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  사용 RAM:{' '}
                  {formatRamGb(
                    Math.max(
                      0,
                      engineStatus.usedRamGB ?? engineStatus.totalRamGB - engineStatus.freeRamGB
                    )
                  )}{' '}
                  GB / 전체 {formatRamGb(engineStatus.totalRamGB)} GB (여유{' '}
                  {formatRamGb(engineStatus.freeRamGB)} GB · {engineStatus.cpuCores}코어)
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  여유 저장공간: {engineStatus.freeStorageGB} GB / {engineStatus.totalStorageGB} GB
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
              Android 기기에서 실행하면 실시간 RAM·저장공간 및 내장 llama.cpp / LiteRT-LM / stable-diffusion.cpp 엔진 상태가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>

        {/* Registered Local Models List + Segmented Filter */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="kora-surface flex items-center gap-1 p-1 rounded-2xl">
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'all'
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                전체 ({validModels.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('llm')}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'llm'
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                LLM 채팅 ({llmCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('image')}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'image'
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                이미지 · SD.cpp ({imageAssetCount})
              </button>
            </div>

            {anyEngineRunning && (
              <button
                type="button"
                disabled={unloading}
                onClick={() => void handleUnloadAll()}
                className="min-h-[36px] px-2.5 text-xs font-medium text-rose-500 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Square className="w-3 h-3" />
                {unloading ? '언로드 중...' : '실행 중 엔진 모두 언로드'}
              </button>
            )}
          </div>

          {filteredModels.length === 0 ? (
            <div className="kora-surface rounded-2xl border-dashed p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                등록된 로컬 모델이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                상단의 [기기 모델 자동 스캔] 또는 [파일 직접 선택]을 눌러 기기에 저장된 .gguf / .litertlm (채팅) 또는 .safetensors / .gguf (SD.cpp 이미지 생성) 파일을 등록해 주세요.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredModels.map((model) => {
                const isLiteRt =
                  model.format === 'LITERT' ||
                  /\.(litertlm|task)$/i.test(model.fileName);
                const isImageCategory = model.category === 'image';
                const isAuxAsset =
                  model.category === 'vae' ||
                  model.category === 'lora' ||
                  model.category === 'encoder';
                const running = isModelRunning(model);
                const isSelected =
                  (model.category === 'llm' &&
                    settings.activeLocalModelId === model.id &&
                    (settings.activeLlmRuntime === 'llama_native' ||
                      settings.activeLlmRuntime === 'litert_native')) ||
                  (model.category === 'image' &&
                    settings.imageBackend === 'sd_native' &&
                    settings.activeLocalImageModelId === model.id) ||
                  (model.category === 'vae' && settings.sdNativeVaeModelId === model.id) ||
                  (model.category === 'encoder' &&
                    (settings.llamaMmprojModelId === model.id ||
                      settings.sdNativeLlmEncoderId === model.id ||
                      settings.sdNativeT5xxlId === model.id ||
                      settings.sdNativeClipLId === model.id ||
                      settings.sdNativeClipGId === model.id));
                const isAlsoSdEncoder =
                  model.category === 'llm' && settings.sdNativeLlmEncoderId === model.id;
                const canSwitchCategory =
                  !isLiteRt &&
                  Boolean(onUpdateModel) &&
                  (model.format === 'GGUF' ||
                    /\.gguf$/i.test(model.fileName) ||
                    model.category === 'image' ||
                    model.category === 'encoder');

                const engineLabel =
                  model.category === 'llm'
                    ? isLiteRt
                      ? 'LiteRT-LM (GPU/CPU)'
                      : 'llama.cpp (GGUF)'
                    : model.category === 'image'
                      ? `stable-diffusion.cpp · ${model.baseArch}`
                      : CATEGORY_LABELS[model.category];

                return (
                  <div
                    key={model.id}
                    className={`kora-surface rounded-2xl p-4 flex flex-col justify-between gap-3.5 ${
                      running || isSelected
                        ? '!border-[#3B9EFF]/80'
                        : ''
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {model.name}
                        </h3>
                        <span className="text-xs font-mono tabular-nums text-[#3B9EFF] shrink-0">
                          {formatSize(model.sizeMB)}
                        </span>
                      </div>

                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {engineLabel} · {model.quantization}
                        {running ? ' · 실행 중' : isSelected ? ' · 선택됨 (자동 로드)' : ''}
                        {isAlsoSdEncoder ? ' · 이미지 인코더 겸용' : ''}
                      </p>

                      {model.filePath && (
                        <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          {model.filePath}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {running || (isSelected && !isAuxAsset) ? (
                        <>
                          <button
                            type="button"
                            onClick={isImageCategory ? onOpenImageStudio : onOpenChat}
                            className="kora-btn-primary flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            {isImageCategory ? (
                              <>
                                <ImagePlus className="w-3.5 h-3.5" />
                                선택됨 · 이미지 생성 열기
                              </>
                            ) : (
                              <>
                                <MessageSquare className="w-3.5 h-3.5" />
                                선택됨 · 채팅 열기
                              </>
                            )}
                          </button>
                          {running && (
                            <button
                              type="button"
                              disabled={unloading}
                              onClick={() => void handleUnloadAll()}
                              className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-500 whitespace-nowrap shrink-0"
                            >
                              언로드
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleLoadModel(model)}
                          className={`flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
                            isSelected
                              ? 'border border-[#3B9EFF]/60 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]'
                              : 'kora-btn-primary'
                          }`}
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isImageCategory
                            ? '이미지 모델로 선택 (자동 로드)'
                            : isAuxAsset
                              ? isSelected
                                ? '보조 슬롯에 연결됨'
                                : '보조 경로로 지정'
                              : '채팅 모델로 선택 (자동 로드)'}
                        </button>
                      )}

                      {canSwitchCategory && (
                        <button
                          type="button"
                          onClick={() => handleToggleCategory(model)}
                          className="kora-btn-glass min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-[#3B9EFF] shrink-0"
                          aria-label="모델 용도 전환"
                          title={
                            model.category === 'encoder'
                              ? 'LLM 채팅 모델로 전환'
                              : model.category === 'llm'
                                ? '이미지 생성(SD.cpp) / 보조 인코더로 용도 전환'
                                : 'LLM 채팅 / 보조 인코더로 용도 전환'
                          }
                        >
                          <ArrowLeftRight className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteModel(model.id)}
                        className="kora-btn-glass min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 shrink-0"
                        aria-label="모델 목록에서 제거"
                        title="목록에서 제거 (원본 파일은 삭제되지 않음)"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
