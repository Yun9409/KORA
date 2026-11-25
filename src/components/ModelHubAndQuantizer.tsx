import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Square,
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
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';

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

export const ModelHubAndQuantizer: React.FC<ModelHubAndQuantizerProps> = ({
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  settings,
  onUpdateSettings,
}) => {
  const isNative = isNativeAndroidApp();
  const [subTab, setSubTab] = useState<'local' | 'convert' | 'hub'>('local');
  const [categoryFilter, setCategoryFilter] = useState<'all' | LocalModel['category']>('all');
  const [adapterModalModel, setAdapterModalModel] = useState<LocalModel | null>(null);
  const [inspectBanner, setInspectBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Real Android Device Telemetry & Native Engine Status
  const [deviceStatus, setDeviceStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [busyLlmId, setBusyLlmId] = useState<string | null>(null);

  // Real On-Device Converter State (sd-cli -M convert) & Real Turbo LoRA file
  const [convBaseArch, setConvBaseArch] = useState<ImageBaseArch>('Flux 2 Klein 4B');
  const [convFileName, setConvFileName] = useState('');
  const [convSourcePath, setConvSourcePath] = useState('');
  const [convOrigSizeGB, setConvOrigSizeGB] = useState(8.4);
  const [convTurboLoraFile, setConvTurboLoraFile] = useState('');
  const [convTurboLoraPath, setConvTurboLoraPath] = useState('');
  const [convTurboSteps, setConvTurboSteps] = useState<4 | 8>(4);
  const [convTurboStrength, setConvTurboStrength] = useState(1.0);
  const [convTargetQuant, setConvTargetQuant] = useState<QuantType>('Q4_K_M');
  const [convCopied, setConvCopied] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [convertLogs, setConvertLogs] = useState<string[]>([]);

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
  const turboLoraFileRef = useRef<HTMLInputElement>(null);

  const refreshDeviceStatus = async () => {
    if (!isNative) return;
    try {
      const st = await KoraOnDevice.getEngineStatus();
      setDeviceStatus(st);
    } catch {
      // ignore on web
    }
  };

  useEffect(() => {
    if (!isNative) return;
    void refreshDeviceStatus();
    const timer = window.setInterval(() => {
      void refreshDeviceStatus();
    }, 10000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative]);

  // Real device storage vs registered catalog math
  const storageStats = useMemo(() => {
    const realFiles = models.filter((m) => Boolean(m.filePath));
    const catalogOnlyCount = models.length - realFiles.length;
    const realTotalMB = realFiles.reduce((acc, m) => acc + m.sizeMB, 0);
    const allTotalMB = models.reduce((acc, m) => acc + m.sizeMB, 0);
    const kvCacheMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheQuant);

    if (deviceStatus && deviceStatus.totalStorageGB > 0) {
      const usedDeviceGB = Math.max(0, deviceStatus.totalStorageGB - deviceStatus.freeStorageGB);
      const pct = Math.min(100, Math.round((usedDeviceGB / deviceStatus.totalStorageGB) * 100));
      return {
        isLiveDevice: true,
        realFileCount: realFiles.length,
        catalogOnlyCount,
        realModelsGB: realTotalMB / 1024,
        usedDeviceGB,
        freeDeviceGB: deviceStatus.freeStorageGB,
        totalDeviceGB: deviceStatus.totalStorageGB,
        freeRamGB: deviceStatus.freeRamGB,
        totalRamGB: deviceStatus.totalRamGB,
        pct,
        kvCacheMB,
        isTight: deviceStatus.freeStorageGB < 6,
        isOver: deviceStatus.freeStorageGB < 2.5,
      };
    }

    const budgetMB = settings.mobileStorageBudgetGB * 1024;
    const pct = Math.min(100, Math.round((allTotalMB / Math.max(1, budgetMB)) * 100));
    return {
      isLiveDevice: false,
      realFileCount: realFiles.length,
      catalogOnlyCount,
      realModelsGB: allTotalMB / 1024,
      usedDeviceGB: allTotalMB / 1024,
      freeDeviceGB: Math.max(0, settings.mobileStorageBudgetGB - allTotalMB / 1024),
      totalDeviceGB: settings.mobileStorageBudgetGB,
      freeRamGB: 0,
      totalRamGB: 0,
      pct,
      kvCacheMB,
      isTight: pct >= 82,
      isOver: allTotalMB > budgetMB,
    };
  }, [models, settings, deviceStatus]);

  const estimatedConvertedGB = useMemo(() => {
    const ratio = QUANT_RATIOS[convTargetQuant]?.ratio ?? 0.28;
    return Number((convOrigSizeGB * ratio).toFixed(2));
  }, [convOrigSizeGB, convTargetQuant]);

  const conversionScript = useMemo(
    () =>
      buildConversionPipelineCommands({
        sourceFile: convSourcePath || convFileName || 'model_fp16.safetensors',
        baseArch: convBaseArch,
        turboLoraName: convTurboLoraPath || convTurboLoraFile || '',
        turboSteps: convTurboSteps,
        turboStrength: convTurboStrength,
        targetQuant: convTargetQuant,
        reuseSharedBase: settings.sharedBaseReuse,
        accelerator: settings.hardwareBackend,
      }),
    [
      convSourcePath,
      convFileName,
      convBaseArch,
      convTurboLoraPath,
      convTurboLoraFile,
      convTurboSteps,
      convTurboStrength,
      convTargetQuant,
      settings.sharedBaseReuse,
      settings.hardwareBackend,
    ]
  );

  const classifyFileMetadata = (
    name: string,
    sizeBytes: number,
    filePath?: string
  ): LocalModel => {
    const lower = name.toLowerCase();
    const format: LocalModel['format'] = lower.endsWith('.gguf')
      ? 'gguf'
      : lower.endsWith('.litertlm') || lower.endsWith('.tflite') || lower.endsWith('.task')
        ? 'litert'
        : lower.endsWith('.qnn') || lower.endsWith('.bin') || lower.endsWith('.dlc')
          ? 'qnn'
          : 'safetensors';

    const isLora = lower.includes('lora') || lower.includes('turbo') && sizeBytes < 650 * 1024 * 1024;
    const isVideo = lower.includes('wan') || lower.includes('ltx') || lower.includes('cogvideo');
    const isImage =
      !isLora &&
      !isVideo &&
      (lower.includes('flux') ||
        lower.includes('sdxl') ||
        lower.includes('sd15') ||
        lower.includes('sd3') ||
        lower.includes('krea') ||
        lower.includes('moss') ||
        lower.includes('illustrious') ||
        lower.includes('pony') ||
        lower.includes('z-image') ||
        lower.includes('qwen-image') ||
        lower.includes('chroma') ||
        format === 'safetensors');

    const category: LocalModel['category'] = isLora
      ? 'lora'
      : isVideo
        ? 'video'
        : isImage
          ? 'image'
          : 'llm';

    const quantization: QuantType = lower.includes('q4_k_m')
      ? 'Q4_K_M'
      : lower.includes('q4_0')
        ? 'Q4_0'
        : lower.includes('q5_k_m')
          ? 'Q5_K_M'
          : lower.includes('iq4_xs')
            ? 'IQ4_XS'
            : lower.includes('q8_0')
              ? 'Q8_0'
              : format === 'litert'
                ? 'INT4'
                : format === 'qnn'
                  ? 'W4A16'
                  : 'FP16';

    return {
      id: `mdl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.replace(/\.[^.]+$/, ''),
      fileName: name,
      filePath,
      category,
      format,
      baseArch: lower.includes('flux')
        ? 'Flux 2 Klein 4B'
        : lower.includes('krea')
          ? 'Krea 2'
          : lower.includes('moss')
            ? 'MOSS'
            : lower.includes('wan')
              ? 'Wan 2.2 Turbo'
              : lower.includes('sdxl') || lower.includes('illustrious') || lower.includes('pony')
                ? 'SDXL'
                : isImage
                  ? 'SDXL'
                  : 'LLM',
      engine:
        format === 'litert'
          ? 'litert'
          : format === 'qnn'
            ? 'qnn'
            : category === 'llm'
              ? 'llama.cpp'
              : 'sd.cpp',
      quantization,
      sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024))),
      reusesSharedBase: category === 'image' && settings.sharedBaseReuse,
      sourceHub: 'local',
      addedAt: new Date().toISOString().slice(0, 10),
    };
  };

  const handlePickNativeOrWebLocalModel = async () => {
    if (isNative) {
      try {
        const picked = await KoraOnDevice.pickModelFile();
        const existing = models.find((m) => m.filePath === picked.path);
        if (existing) {
          setInspectBanner({
            type: 'info',
            text: `이미 등록된 기기 모델 파일입니다: ${picked.name}`,
          });
          return;
        }
        const model = classifyFileMetadata(picked.name, picked.sizeBytes, picked.path);
        onAddModel(model);
        setInspectBanner({
          type: 'success',
          text: `기기 실제 모델 등록 완료: ${picked.name} (${(picked.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB) · 경로: ${picked.path}`,
        });
        void refreshDeviceStatus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '파일 선택 취소됨';
        if (!msg.includes('취소')) {
          setInspectBanner({ type: 'error', text: msg });
        }
      }
      return;
    }
    localModelFileRef.current?.click();
  };

  const handleScanDeviceModels = async () => {
    if (!isNative || scanningLocal) return;
    setScanningLocal(true);
    setInspectBanner(null);
    try {
      const res = await KoraOnDevice.scanLocalModels();
      let addedCount = 0;
      const existingPaths = new Set(models.map((m) => m.filePath).filter(Boolean));
      for (const f of res.files) {
        if (existingPaths.has(f.path)) continue;
        onAddModel(classifyFileMetadata(f.name, f.sizeBytes, f.path));
        existingPaths.add(f.path);
        addedCount += 1;
      }
      await refreshDeviceStatus();
      if (res.files.length === 0) {
        setInspectBanner({
          type: 'info',
          text: res.hasAllFilesAccess
            ? 'Download / KoraStudio / Models 폴더에서 .gguf · .safetensors 모델 파일을 찾지 못했습니다. [기기 모델 파일 선택]으로 직접 지정할 수 있습니다.'
            : '저장소 스캔 결과가 0개입니다. 위 [모든 파일 접근 권한 허용]을 먼저 켜거나 [기기 모델 파일 선택]으로 직접 지정하세요.',
        });
      } else {
        setInspectBanner({
          type: 'success',
          text: `기기 저장소 스캔 완료: 총 ${res.files.length}개 발견 · 새 모델 ${addedCount}개 등록됨`,
        });
      }
    } catch (err) {
      setInspectBanner({
        type: 'error',
        text: err instanceof Error ? err.message : '기기 저장소 스캔 오류',
      });
    } finally {
      setScanningLocal(false);
    }
  };

  const handleStartOrStopLlm = async (model: LocalModel) => {
    if (!isNative || !model.filePath) return;
    setBusyLlmId(model.id);
    setInspectBanner(null);
    try {
      const isThisRunning =
        deviceStatus?.llamaRunning && deviceStatus.llamaLoadedModel === model.fileName;
      if (isThisRunning) {
        await KoraOnDevice.stopLlamaServer();
        setInspectBanner({ type: 'info', text: '내장 llama.cpp 서버를 중지했습니다.' });
      } else {
        const res = await KoraOnDevice.startLlamaServer({
          modelPath: model.filePath,
          contextSize: settings.contextSize,
          threads: settings.nThreads,
        });
        onUpdateSettings({
          llmBaseUrl: `${res.baseUrl}/chat/completions`,
          llmModelName: res.modelName,
          useBuiltInFreeChat: false,
          llmFetchedModels: Array.from(
            new Set([res.modelName, ...settings.llmFetchedModels])
          ),
        });
        setInspectBanner({
          type: 'success',
          text: `내장 llama.cpp 실행 완료! 이제 채팅 탭에서 "${res.modelName}" 모델로 바로 대화할 수 있습니다.`,
        });
      }
      await refreshDeviceStatus();
    } catch (err) {
      setInspectBanner({
        type: 'error',
        text: err instanceof Error ? err.message : '내장 llama.cpp 실행 실패',
      });
    } finally {
      setBusyLlmId(null);
    }
  };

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
      setInspectBanner({
        type: 'success',
        text: `파일 검증 완료: ${file.name} · ${inspected.summary}`,
      });
    } catch (err) {
      setInspectBanner({
        type: 'error',
        text: `파일 헤더 검사 오류: ${err instanceof Error ? err.message : '알 수 없는 오류'}`,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handlePickConverterSource = async () => {
    if (isNative) {
      try {
        const picked = await KoraOnDevice.pickModelFile();
        setConvFileName(picked.name);
        setConvSourcePath(picked.path);
        setConvOrigSizeGB(
          Math.max(0.1, Number((picked.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)))
        );
        setInspectBanner({
          type: 'success',
          text: `변환 대상 원본 파일 지정됨: ${picked.name} (${(picked.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB)`,
        });
      } catch {
        // user cancelled
      }
      return;
    }
    convSourceFileRef.current?.click();
  };

  const handlePickTurboLoraFile = async () => {
    if (isNative) {
      try {
        const picked = await KoraOnDevice.pickModelFile();
        setConvTurboLoraFile(picked.name);
        setConvTurboLoraPath(picked.path);
        const existing = models.find((m) => m.filePath === picked.path);
        if (!existing) {
          onAddModel({
            id: `lora-turbo-${Date.now()}`,
            name: picked.name.replace(/\.[^.]+$/, ''),
            fileName: picked.name,
            filePath: picked.path,
            category: 'lora',
            format: 'safetensors',
            baseArch: convBaseArch,
            engine: 'sd.cpp',
            quantization: 'FP16',
            sizeMB: Math.max(1, Math.round(picked.sizeBytes / (1024 * 1024))),
            reusesSharedBase: false,
            turboLora: {
              name: picked.name,
              steps: convTurboSteps,
              strength: convTurboStrength,
            },
            sourceHub: 'local',
            addedAt: new Date().toISOString().slice(0, 10),
          });
        }
        setInspectBanner({
          type: 'success',
          text: `실제 터보 LoRA 파일 등록됨: ${picked.name} (이미지 탭 LoRA 스택에서 바로 적용 가능)`,
        });
      } catch {
        // user cancelled
      }
      return;
    }
    turboLoraFileRef.current?.click();
  };

  const handleSelectConverterFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const inspected = await inspectLocalModelFile(file, convBaseArch);
    setConvFileName(file.name);
    setConvOrigSizeGB(Math.max(0.1, Number((file.size / (1024 * 1024 * 1024)).toFixed(2))));
    setInspectBanner({
      type: 'success',
      text: `변환 대상 체크포인트 확인: ${file.name} (${inspected.summary})`,
    });
    e.target.value = '';
  };

  const handleRunRealGgufQuantization = async () => {
    if (!isNative) {
      setInspectBanner({
        type: 'info',
        text: '실제 GGUF 양자화는 Android 앱 내장 sd.cpp 엔진 또는 우측 CLI 스크립트로 PC/Termux에서 실행됩니다 (가짜 변환을 수행하지 않습니다).',
      });
      return;
    }
    if (!convSourcePath) {
      setInspectBanner({
        type: 'error',
        text: '먼저 [파일 선택] 버튼으로 기기에 저장된 실제 .safetensors / .ckpt 원본 모델 파일을 선택해 주세요.',
      });
      return;
    }
    if (convTargetQuant === 'W4A16' || convTargetQuant === 'INT4') {
      setInspectBanner({
        type: 'error',
        text: `${convTargetQuant} 포맷은 PC Qualcomm QNN / LiteRT SDK 컴파일러가 필요합니다. 온디바이스 즉시 변환은 Q4_K_M · Q4_0 · Q5_K_M · Q8_0을 선택하세요.`,
      });
      return;
    }

    setIsConverting(true);
    setConvertLogs([`sd-cli -M convert 시작 (${convTargetQuant})...`]);
    setInspectBanner(null);

    const listener = await KoraOnDevice.addListener('sdConvertProgress', (ev) => {
      setConvertLogs((prev) => [...prev.slice(-24), ev.line]);
    });

    try {
      const res = await KoraOnDevice.runSdConvert({
        inputPath: convSourcePath,
        quantType: convTargetQuant.toLowerCase(),
      });
      const newModel: LocalModel = {
        id: `mdl-conv-${Date.now()}`,
        name: `[${convBaseArch}] ${res.outputName.replace(/\.gguf$/i, '')}`,
        fileName: res.outputName,
        filePath: res.outputPath,
        category: convBaseArch === 'Wan 2.2 Turbo' ? 'video' : 'image',
        format: 'gguf',
        baseArch: convBaseArch,
        engine: 'sd.cpp',
        quantization: convTargetQuant,
        sizeMB: Math.max(1, Math.round(res.sizeBytes / (1024 * 1024))),
        originalSizeMB: Math.max(1, Math.round(res.originalSizeBytes / (1024 * 1024))),
        reusesSharedBase: settings.sharedBaseReuse,
        ...(convTurboLoraFile
          ? {
              turboLora: {
                name: convTurboLoraFile,
                steps: convTurboSteps,
                strength: convTurboStrength,
              },
            }
          : {}),
        sourceHub: 'local',
        addedAt: new Date().toISOString().slice(0, 10),
      };
      onAddModel(newModel);
      await refreshDeviceStatus();
      setInspectBanner({
        type: 'success',
        text: `실제 온디바이스 GGUF 변환 완료: ${res.outputName} (${(res.originalSizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB → ${(res.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB)`,
      });
      setSubTab('local');
    } catch (err) {
      setInspectBanner({
        type: 'error',
        text: err instanceof Error ? err.message : '온디바이스 양자화 실패',
      });
    } finally {
      await listener.remove();
      setIsConverting(false);
    }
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
    setInspectBanner({
      type: 'success',
      text: `"${item.name}" 모델을 목록에 추가했습니다. 실제 온디바이스 구동하려면 [다운로드]로 폰에 받은 뒤 [기기 저장소 자동 스캔]을 누르세요.`,
    });
  };

  const filteredModels = models.filter(
    (m) => categoryFilter === 'all' || m.category === categoryFilter
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={localModelFileRef}
        type="file"
        className="hidden"
        onChange={handleRegisterLocalFile}
      />
      <input
        ref={convSourceFileRef}
        type="file"
        className="hidden"
        onChange={handleSelectConverterFile}
      />
      <input
        ref={turboLoraFileRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setConvTurboLoraFile(f.name);
            setInspectBanner({
              type: 'success',
              text: `터보 LoRA 파일 선택됨: ${f.name}`,
            });
          }
          e.target.value = '';
        }}
      />

      <div className="max-w-7xl mx-auto p-4 lg:p-6 pb-24 md:pb-6 space-y-5">
        {/* REAL DEVICE STORAGE & RAM GUARD */}
        <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                {storageStats.isLiveDevice
                  ? '실시간 기기 저장소 · RAM 리소스 모니터'
                  : '모델 저장소 용량 현황 (웹 미리보기)'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {storageStats.isLiveDevice
                  ? `실제 기기에서 읽은 저장공간 및 가용 메모리입니다 · 등록된 실제 파일 ${storageStats.realFileCount}개 (${storageStats.realModelsGB.toFixed(2)} GB)`
                  : 'Android 앱에서 실행 시 기기의 실제 남은 저장공간과 실시간 RAM 사용량이 자동으로 표시됩니다.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isNative && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleScanDeviceModels()}
                    disabled={scanningLocal}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#3B9EFF]/50 bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningLocal ? 'animate-spin' : ''}`} />
                    {scanningLocal ? '스캔 중...' : '기기 모델 자동 스캔'}
                  </button>
                  {deviceStatus && !deviceStatus.hasAllFilesAccess && (
                    <button
                      type="button"
                      onClick={async () => {
                        await KoraOnDevice.requestStoragePermission();
                        setTimeout(() => void refreshDeviceStatus(), 800);
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      파일 권한 허용
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => void handlePickNativeOrWebLocalModel()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold hover:bg-[#2B8EF0] flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                기기 모델 파일 선택
              </button>
            </div>
          </div>

          {/* Live Storage & RAM Progress Bar */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {storageStats.isLiveDevice
                  ? `실제 기기 여유공간 ${storageStats.freeDeviceGB.toFixed(2)} GB / 전체 ${storageStats.totalDeviceGB.toFixed(1)} GB (사용률 ${storageStats.pct}%)`
                  : `목록 모델 합계 ${storageStats.realModelsGB.toFixed(2)} GB / 목표 ${storageStats.totalDeviceGB.toFixed(1)} GB (${storageStats.pct}%)`}
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {storageStats.isLiveDevice
                  ? `실시간 가용 RAM ${storageStats.freeRamGB.toFixed(1)} / ${storageStats.totalRamGB.toFixed(1)} GB · KV 예상 ${storageStats.kvCacheMB} MB`
                  : `KV 캐시 예상 ${storageStats.kvCacheMB} MB (${settings.kvCacheQuant})`}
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
                {storageStats.isLiveDevice
                  ? `내장 엔진: llama.cpp ${deviceStatus?.hasLlamaBinary ? '준비됨' : '미설치'} · sd.cpp ${deviceStatus?.hasSdBinary ? '준비됨' : '미설치'}${storageStats.catalogOnlyCount > 0 ? ` · 참고 카탈로그 ${storageStats.catalogOnlyCount}개(파일 미연결)` : ''}`
                  : '실제 파일이 연결된 모델만 기기 내장 llama.cpp / sd.cpp로 직접 실행됩니다.'}
              </span>
              {isNative && (
                <button
                  type="button"
                  onClick={() => void refreshDeviceStatus()}
                  className="font-mono text-[#3B9EFF] hover:underline"
                >
                  실시간 갱신
                </button>
              )}
            </div>
          </div>
        </section>

        {inspectBanner && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs flex items-start justify-between gap-2 ${
              inspectBanner.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : inspectBanner.type === 'info'
                  ? 'bg-[#3B9EFF]/10 border-[#3B9EFF]/30 text-[#3B9EFF]'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <div className="flex items-start gap-2">
              {inspectBanner.type === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <Check className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{inspectBanner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setInspectBanner(null)}
              className="underline shrink-0"
            >
              닫기
            </button>
          </div>
        )}

        {/* Sub Navigation Tabs — grid-cols-3 on mobile so zero right-edge clipping */}
        <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] w-full sm:w-fit">
          {[
            { id: 'local' as const, label: `내 모델 (${models.length})` },
            { id: 'convert' as const, label: '양자화 · LoRA' },
            { id: 'hub' as const, label: '허브 검색' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                if (t.id === 'hub' && !hasSearchedHub) {
                  void handleSearchHub('huggingface', 'gguf q4_k_m');
                }
              }}
              className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap truncate text-center ${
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
              {filteredModels.map((model) => {
                const isRunningThisLlm = Boolean(
                  deviceStatus?.llamaRunning &&
                    deviceStatus.llamaLoadedModel === model.fileName
                );
                return (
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

                      {model.filePath ? (
                        <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 truncate">
                          실제 파일 연결됨 · {model.filePath}
                        </p>
                      ) : (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400">
                          카탈로그 항목 (실제 실행하려면 폰의 모델 파일을 선택·연결하세요)
                        </p>
                      )}

                      {model.turboLora && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="truncate">
                            {model.turboLora.steps}스텝 터보 ({model.turboLora.name})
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

                    <div className="flex flex-wrap items-center justify-between pt-3 border-t border-slate-100 dark:border-[#20242E] gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isNative &&
                          model.category === 'llm' &&
                          model.filePath &&
                          model.fileName.toLowerCase().endsWith('.gguf') && (
                            <button
                              type="button"
                              disabled={busyLlmId === model.id}
                              onClick={() => void handleStartOrStopLlm(model)}
                              className={`h-9 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                                isRunningThisLlm
                                  ? 'bg-rose-500/15 border border-rose-500/40 text-rose-500'
                                  : 'bg-[#3B9EFF] text-white hover:bg-[#2B8EF0]'
                              }`}
                            >
                              {isRunningThisLlm ? (
                                <>
                                  <Square className="w-3 h-3" />
                                  실행 중 · 중지
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3" />
                                  {busyLlmId === model.id ? '로딩 중...' : '내장 llama.cpp 실행'}
                                </>
                              )}
                            </button>
                          )}
                        {isNative && !model.filePath && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const picked = await KoraOnDevice.pickModelFile();
                                onUpdateModel({
                                  ...model,
                                  fileName: picked.name,
                                  filePath: picked.path,
                                  sizeMB: Math.max(1, Math.round(picked.sizeBytes / (1024 * 1024))),
                                });
                                setInspectBanner({
                                  type: 'success',
                                  text: `"${model.name}"에 실제 파일(${picked.name})을 연결했습니다.`,
                                });
                              } catch {
                                // cancelled
                              }
                            }}
                            className="h-9 px-3 rounded-lg bg-[#3B9EFF]/15 border border-[#3B9EFF]/40 text-xs font-semibold text-[#3B9EFF] flex items-center gap-1.5"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            파일 연결
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setAdapterModalModel(model)}
                          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          어댑터 설정
                        </button>
                      </div>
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
                );
              })}
            </div>
          </div>
        )}

        {/* SUBTAB 2: REAL ON-DEVICE GGUF QUANTIZER (sd-cli -M convert) + REAL TURBO LORA FILE */}
        {subTab === 'convert' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  온디바이스 실제 GGUF 양자화 (sd.cpp) · 터보 LoRA 등록
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  기기에 저장된 실제 <code className="font-mono">.safetensors</code> / <code className="font-mono">.ckpt</code> 체크포인트를 내장 <code className="font-mono">sd-cli -M convert</code> 엔진으로 실제 Q4_K_M / Q4_0 / Q5_K_M / Q8_0 GGUF 파일로 변환합니다. (수 분 소요될 수 있으며 가짜 완료를 띄우지 않습니다.)
                </p>
              </div>

              {/* Base Architecture & Orig Size */}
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
                    원본 파일 크기 (GB · 파일 선택 시 자동 측정)
                  </label>
                  <input
                    type="number"
                    step={0.1}
                    min={0.1}
                    max={64}
                    value={convOrigSizeGB}
                    onChange={(e) => setConvOrigSizeGB(Number(e.target.value) || 4)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Source .safetensors picker */}
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  원본 체크포인트 파일 (실제 기기 파일 필수)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly={isNative}
                    value={convSourcePath || convFileName}
                    onChange={(e) => setConvFileName(e.target.value)}
                    placeholder="오른쪽 [파일 선택]으로 기기의 .safetensors 파일을 선택하세요"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickConverterSource()}
                    className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#181B22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-4 h-4 text-[#3B9EFF]" />
                    파일 선택
                  </button>
                </div>
              </div>

              {/* Real Turbo LoRA File Selector (No fake un-downloaded merge!) */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      터보 LoRA 파일 적용 (4-Step / 8-Step · 실제 파일 필요)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      터보 LoRA 가중치는 허브에서 직접 받은 실제 <code className="font-mono">.safetensors</code> 파일을 지정해야 적용됩니다. 등록하면 이미지 탭 LoRA 스택에서 생성 시 자동 적용됩니다.
                    </p>
                  </div>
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

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={convTurboLoraPath || convTurboLoraFile}
                    placeholder="선택된 터보 LoRA 파일 없음 (선택 사항)"
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickTurboLoraFile()}
                    className="h-9 px-3 rounded-lg bg-[#3B9EFF]/15 border border-[#3B9EFF]/40 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    LoRA 파일 선택
                  </button>
                  <input
                    type="number"
                    step={0.05}
                    min={0.1}
                    max={1.5}
                    value={convTurboStrength}
                    onChange={(e) => setConvTurboStrength(Number(e.target.value) || 1)}
                    className="w-20 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    aria-label="터보 LoRA 강도"
                  />
                </div>
              </div>

              {/* Target Quantization Grid */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  목표 양자화 포맷 (Q4_K_M · Q4_0 · Q5_K_M · Q8_0 온디바이스 실행 지원)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(['Q4_K_M', 'Q4_0', 'Q5_K_M', 'Q8_0', 'W4A16', 'INT4'] as QuantType[]).map(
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
                disabled={isConverting || (isNative && !convSourcePath)}
                onClick={() => void handleRunRealGgufQuantization()}
                className="w-full h-11 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-2"
              >
                {isConverting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    내장 sd.cpp 실제 양자화 진행 중... (기기를 끄지 마세요)
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4" />
                    {isNative
                      ? `실제 온디바이스 ${convTargetQuant} GGUF 양자화 시작`
                      : `CLI 변환 명령 생성 (${convTargetQuant} · 실제 변환은 Android 앱 내장 엔진에서 실행)`}
                  </>
                )}
              </button>

              {convertLogs.length > 0 && (
                <div className="p-3 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[11px] max-h-40 overflow-y-auto space-y-0.5">
                  {convertLogs.map((line, i) => (
                    <p key={i} className="break-all">
                      {line}
                    </p>
                  ))}
                </div>
              )}
            </section>

            {/* Right: Size Reduction Preview + Exact sd-cli / QNN Script */}
            <section className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  변환 예상 용량 계산
                </h3>
                <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                  <div>
                    <p className="text-[11px] text-slate-500">변환 전</p>
                    <p className="text-xl font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                      {convOrigSizeGB.toFixed(2)} GB
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 text-[#3B9EFF]" />
                  <div className="text-right">
                    <p className="text-[11px] text-slate-500">변환 후 예상 ({convTargetQuant})</p>
                    <p className="text-xl font-mono font-bold tabular-nums text-[#3B9EFF]">
                      {estimatedConvertedGB.toFixed(2)} GB
                    </p>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  실제 변환 시 원본 + 변환 결과물 공간이 함께 필요하므로, 기기에 최소{' '}
                  <strong className="font-mono">{(estimatedConvertedGB + 1.0).toFixed(1)} GB</strong> 이상의 여유 공간이 확보되어 있는지 확인하세요.
                </p>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    실행 파이프라인 명령어 (sd.cpp / QNN / LiteRT)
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
