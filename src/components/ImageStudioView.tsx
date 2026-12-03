import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  Globe,
  Grid,
  ImagePlus,
  KeyRound,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  EngineSettings,
  GeneratedImageItem,
  ImageBackendMode,
  LocalModel,
} from '../types/studio';
import {
  ALL_IMAGE_SAMPLERS,
  ALL_IMAGE_SCHEDULERS,
  combineImagePrompt,
  enhanceImagePromptWithLlm,
  generateStudioImage,
  isFlux1AeVaeFileName,
  isMossOrFlux2ModelName,
  isStandaloneDitModelName,
  testImageBackendConnection,
  type ImageBackendProbeResult,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import { runWithOnDeviceSdLifecycle } from '../utils/onDeviceLifecycle';
import {
  clearGalleryImagesInIdb,
  deleteGalleryImageFromIdb,
  loadGalleryImagesFromIdb,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { ComfyChairPanel } from './ComfyChairPanel';
import {
  ImageModelSettingsModal,
  type PickSlotType,
} from './ImageModelSettingsModal';
import { ImageNodeGraph } from './ImageNodeGraph';
import { ModelHubPanel } from './ModelHubPanel';
import { NumericInput } from './NumericInput';
import { WebUiBrowserPanel } from './WebUiBrowserPanel';
import { DeviceHardwareBar } from './DeviceHardwareBar';
import {
  applySelectedTagToPrompt,
  decodeKoreanCsvBytes,
  exportActiveKoreanTagCsv,
  extractActiveTagToken,
  loadActiveKoreanTagDictionary,
  loadActiveKoreanTagDictionaryAsync,
  resetKoreanTagDictionary,
  saveCustomKoreanTagCsv,
  searchKoreanTags,
  type KoreanTagDictionaryMeta,
  type KoreanTagEntry,
} from '../data/koreanTagCsv';

interface ImageStudioViewProps {
  initialWorkspaceTab?: 'simple' | 'browser';
  settings: EngineSettings;
  models: LocalModel[];
  characters: CharacterCard[];
  activeCharId: string;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onSetCharacterAvatar: (charId: string, dataUrl: string) => void;
  onAddCharacterAsset: (charId: string, assetName: string, dataUrl: string) => void;
  onOpenModelsApp: () => void;
  onOpenSettingsApp: () => void;
  onAddModel: (model: LocalModel) => void;
}

type StudioWorkspaceTab = 'simple' | 'browser' | 'comfychair' | 'graph' | 'hub';

const BACKEND_MODES: Array<{ id: ImageBackendMode; shortLabel: string; label: string }> = [
  { id: 'nightmare', shortLabel: '나이트메어 (NPU)', label: '나이트메어 (QNN NPU)' },
  { id: 'comfyui', shortLabel: 'ComfyUI', label: 'ComfyUI' },
  { id: 'forge', shortLabel: 'Forge Neo', label: 'WebUI Forge Neo' },
  { id: 'sd_native', shortLabel: 'SD.cpp (NPU·GPU)', label: 'SD.cpp (Hexagon NPU · Vulkan)' },
  { id: 'openrouter', shortLabel: 'OpenRouter', label: 'OpenRouter' },
  { id: 'novelai', shortLabel: 'NovelAI', label: 'NovelAI V5' },
  { id: 'custom_api', shortLabel: '커스텀 API', label: '커스텀 API' },
];

const ASPECT_PRESETS: Array<{ label: string; w: number; h: number }> = [
  { label: '1:1', w: 1024, h: 1024 },
  { label: '3:4', w: 768, h: 1024 },
  { label: '4:3', w: 1024, h: 768 },
  { label: '2:3', w: 832, h: 1216 },
  { label: '9:16', w: 576, h: 1024 },
  { label: '16:9', w: 1024, h: 576 },
];

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatEta(sec?: number): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
  const rounded = Math.max(1, Math.round(sec));
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return m > 0 ? `남은 ~${m}분 ${s}초` : `남은 ~${s}초`;
}

function isHardwareAcceleratedLabel(label?: string): boolean {
  if (!label) return false;
  return /vulkan|hexagon|npu|htp|opencl|gpu|cuda|metal/i.test(label);
}

export const ImageStudioView: React.FC<ImageStudioViewProps> = ({
  initialWorkspaceTab = 'simple',
  settings,
  models,
  characters,
  activeCharId,
  onUpdateSettings,
  onSetCharacterAvatar,
  onAddCharacterAsset,
  onOpenModelsApp,
  onOpenSettingsApp,
  onAddModel,
}) => {
  const isNative = isNativeAndroidApp();
  const [workspaceTab, setWorkspaceTab] = useState<StudioWorkspaceTab>(initialWorkspaceTab);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);

  const prompt = settings.imgPositivePrompt || '';
  const setPrompt = (next: string) => onUpdateSettings({ imgPositivePrompt: next });

  const [initImage, setInitImage] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lifecycleStatus, setLifecycleStatus] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<ImageGenerationProgress | null>(null);
  const [enhancing, setEnhancing] = useState<'natural' | 'danbooru' | null>(null);
  const [probing, setProbing] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchedFlows, setFetchedFlows] = useState<string[]>([]);
  const [comfyCatalog, setComfyCatalog] = useState<ImageBackendProbeResult['comfyCatalog']>(undefined);
  const [dynamicSamplers, setDynamicSamplers] = useState<string[]>([]);
  const [dynamicSchedulers, setDynamicSchedulers] = useState<string[]>([]);
  const [probeNotice, setProbeNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Local Dream-style sleek accordion states
  const [showPrefix, setShowPrefix] = useState(Boolean(settings.imgPromptPrefix?.trim()));
  const [openAdvSampling, setOpenAdvSampling] = useState(false);
  const [openSlg, setOpenSlg] = useState(false);
  const [openVaeTiling, setOpenVaeTiling] = useState(false);
  const [openStepCache, setOpenStepCache] = useState(false);
  const [showCharActions, setShowCharActions] = useState(false);

  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [activeImage, setActiveImage] = useState<GeneratedImageItem | null>(null);
  const [lightboxItem, setLightboxItem] = useState<GeneratedImageItem | null>(null);
  const [targetCharId, setTargetCharId] = useState<string>(
    activeCharId || characters[0]?.id || ''
  );
  const [assetLabelInput, setAssetLabelInput] = useState('smile');
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

  // Korean Danbooru CSV tag autocomplete state
  const [koreanTags, setKoreanTags] = useState<KoreanTagEntry[]>(
    () => loadActiveKoreanTagDictionary().entries
  );
  const [koreanTagMeta, setKoreanTagMeta] = useState<KoreanTagDictionaryMeta>(
    () => loadActiveKoreanTagDictionary().meta
  );
  const [focusedTagField, setFocusedTagField] = useState<'positive' | 'negative' | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const refImgInputRef = useRef<HTMLInputElement>(null);
  const csvImportInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLDivElement>(null);

  useOverlayBackHandler(Boolean(lightboxItem), () => setLightboxItem(null));

  // Live elapsed timer during generation
  useEffect(() => {
    if (!generating) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [generating]);

  const allLocalFiles = useMemo(() => models.filter((m) => Boolean(m.filePath)), [models]);

  const localImageModels = useMemo(
    () =>
      allLocalFiles.filter(
        (m) => m.category === 'image' || /\.(safetensors|ckpt|gguf)$/i.test(m.fileName)
      ),
    [allLocalFiles]
  );

  const activeLocalImageModel = useMemo(
    () =>
      localImageModels.find((m) => m.id === settings.activeLocalImageModelId) ||
      localImageModels[0] ||
      null,
    [localImageModels, settings.activeLocalImageModelId]
  );

  const selectedVaeModel = useMemo(
    () => allLocalFiles.find((m) => m.id === settings.sdNativeVaeModelId) || null,
    [allLocalFiles, settings.sdNativeVaeModelId]
  );

  const hasIncompatibleMossVae = Boolean(
    settings.imageBackend === 'sd_native' &&
      activeLocalImageModel &&
      isMossOrFlux2ModelName(activeLocalImageModel.fileName) &&
      selectedVaeModel &&
      isFlux1AeVaeFileName(selectedVaeModel.fileName)
  );

  const activeModelSummary = useMemo(() => {
    switch (settings.imageBackend) {
      case 'nightmare':
        return settings.nightmareModelName
          ? `${settings.nightmareModelName}${settings.nightmareFlow && settings.nightmareFlow !== 'txt2img' ? ` · ${settings.nightmareFlow}` : ''}`
          : '내장 나이트메어 NPU (자동 연동)';
      case 'sd_native':
        return activeLocalImageModel?.fileName || '로컬 모델 미선택';
      case 'comfyui':
        return settings.comfyCustomWorkflowJson.trim()
          ? 'ComfyChair 워크플로우'
          : settings.comfyModelName || 'PC ComfyUI 기본';
      case 'forge':
        return settings.forgeModelName || 'Forge 현재 모델';
      case 'openrouter':
        return settings.openRouterImageModel || 'google/gemini-nano-banana-2.1';
      case 'novelai':
        return settings.novelAiModel || 'nai-diffusion-5-full';
      case 'custom_api':
        return settings.customImageApiModel || settings.customImageApiUrl || '커스텀 API';
    }
  }, [settings, activeLocalImageModel]);

  const refreshNativeStatus = useCallback(async () => {
    if (!isNative) return;
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore
    }
  }, [isNative]);

  const syncCapturedWebUiImages = useCallback(async (): Promise<number> => {
    if (!isNative) return 0;
    try {
      const res = await KoraOnDevice.drainCapturedWebUiImages();
      const incoming = res?.images || [];
      if (incoming.length === 0) return 0;
      const converted: GeneratedImageItem[] = incoming.map((img) => ({
        id: img.id || `webui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: img.dataUrl,
        prompt: img.prompt || '웹UI 브라우저 원본 결과물',
        negativePrompt: '',
        width: img.width || 1024,
        height: img.height || 1024,
        steps: 0,
        cfgScale: 0,
        sampler: 'webui',
        seed: -1,
        model: img.model || '웹UI 브라우저',
        backend: img.model?.toLowerCase().includes('forge') ? 'forge' : 'comfyui',
        createdAt:
          img.createdAt || new Date().toISOString().slice(0, 16).replace('T', ' '),
      }));
      for (const item of converted) {
        void saveGalleryImageToIdb(item);
      }
      setGallery((prev) => {
        const existingIds = new Set(prev.map((x) => x.id));
        const uniqueNew = converted.filter((x) => !existingIds.has(x.id)).reverse();
        return [...uniqueNew, ...prev];
      });
      setActiveImage(converted[converted.length - 1]);
      setActionNotice(
        `웹UI 브라우저 원본 결과물 ${converted.length}장이 코라 통합 갤러리에 자동 저장되었습니다.`
      );
      return converted.length;
    } catch {
      return 0;
    }
  }, [isNative]);

  useEffect(() => {
    void refreshNativeStatus();
    let mounted = true;
    void loadGalleryImagesFromIdb().then((items) => {
      if (!mounted) return;
      setGallery(items);
      if (items.length > 0) setActiveImage(items[0]);
      void syncCapturedWebUiImages();
    });
    void loadActiveKoreanTagDictionaryAsync().then((dict) => {
      if (!mounted) return;
      setKoreanTags(dict.entries);
      setKoreanTagMeta(dict.meta);
    });

    const onResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void syncCapturedWebUiImages();
      }
    };
    window.addEventListener('focus', onResumeSync);
    document.addEventListener('visibilitychange', onResumeSync);

    return () => {
      mounted = false;
      window.removeEventListener('focus', onResumeSync);
      document.removeEventListener('visibilitychange', onResumeSync);
    };
  }, [refreshNativeStatus, syncCapturedWebUiImages]);

  useEffect(() => {
    if (activeCharId && !targetCharId) setTargetCharId(activeCharId);
  }, [activeCharId, targetCharId]);

  const showTempNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => {
      setActionNotice((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handlePickRawPath = async (
    field: 'sdNativeTaesdPath' | 'sdNativeControlNetPath' | 'sdNativeEmbdDir'
  ) => {
    if (!isNative) {
      setErrorMsg('기기 파일 선택은 Android APK에서 지원됩니다.');
      return;
    }
    try {
      const picked = await KoraOnDevice.pickModelFile();
      onUpdateSettings({ [field]: picked.path });
      showTempNotice(`${picked.name} 연결됨`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg && !msg.includes('취소')) setErrorMsg(msg);
    }
  };

  const handlePickSlotFile = async (slot: PickSlotType) => {
    if (!isNative) {
      setErrorMsg('기기 파일 직접 선택은 Android APK에서 지원됩니다.');
      return;
    }
    setErrorMsg(null);
    try {
      const picked = await KoraOnDevice.pickModelFile();
      if (slot === 'tokenizer') {
        onUpdateSettings({ sdNativeTokenizerPath: picked.path });
        showTempNotice(`Tokenizer 연결됨: ${picked.name}`);
        return;
      }

      const existing = models.find(
        (m) =>
          m.filePath === picked.path ||
          m.fileName.toLowerCase() === picked.name.toLowerCase()
      );
      let modelId = existing?.id || '';
      if (!existing) {
        modelId = `picked-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const lower = picked.name.toLowerCase();
        const isDedicatedEncoder =
          lower.includes('t5xxl') ||
          lower.includes('umt5') ||
          lower.includes('clip_l') ||
          lower.includes('clip-l') ||
          lower.includes('clip_g') ||
          lower.includes('clip-g') ||
          lower.includes('mmproj') ||
          lower.includes('text_encoder');
        const category: LocalModel['category'] =
          slot === 'vae'
            ? 'vae'
            : slot === 'lora'
              ? 'lora'
              : slot === 'image'
                ? 'image'
                : slot === 'llm' && lower.endsWith('.gguf') && !isDedicatedEncoder
                  ? 'llm'
                  : 'encoder';
        onAddModel({
          id: modelId,
          name: picked.name.replace(/\.(safetensors|gguf|ckpt|json)$/i, ''),
          fileName: picked.name,
          filePath: picked.path,
          category,
          format: lower.endsWith('.gguf')
            ? 'GGUF'
            : lower.endsWith('.ckpt')
              ? 'CKPT'
              : 'SAFETENSORS',
          engine: category === 'llm' ? 'llama.cpp' : 'sd.cpp',
          baseArch:
            category === 'llm'
              ? 'LLM'
              : isStandaloneDitModelName(picked.name)
                ? 'MOSS'
                : 'SDXL / Illustrious',
          quantization: lower.includes('q4') ? 'Q4_K_M' : lower.includes('q8') ? 'Q8_0' : 'FP16',
          sizeMB: Math.max(1, Math.round(picked.sizeBytes / (1024 * 1024))),
          addedAt: new Date().toISOString().slice(0, 10),
          source: 'local',
        });
      }

      if (slot === 'image') {
        onUpdateSettings({
          activeLocalImageModelId: modelId,
          sdNativeUseStandaloneDiffusion: isStandaloneDitModelName(picked.name),
        });
      } else if (slot === 'vae') {
        onUpdateSettings({ sdNativeVaeModelId: modelId });
      } else if (slot === 'llm') {
        onUpdateSettings({ sdNativeLlmEncoderId: modelId });
      } else if (slot === 't5xxl') {
        onUpdateSettings({ sdNativeT5xxlId: modelId });
      } else if (slot === 'clip_l') {
        onUpdateSettings({ sdNativeClipLId: modelId });
      } else if (slot === 'clip_g') {
        onUpdateSettings({ sdNativeClipGId: modelId });
      } else if (slot === 'lora') {
        const cleanName = picked.name.replace(/\.(safetensors|ckpt|gguf)$/i, '');
        const already = (settings.activeLoras || []).some(
          (l) => l.name.toLowerCase() === cleanName.toLowerCase()
        );
        if (!already) {
          onUpdateSettings({
            activeLoras: [
              ...(settings.activeLoras || []),
              { id: `lora-${Date.now()}`, name: cleanName, weight: 0.8, filePath: picked.path },
            ],
          });
        }
      }
      showTempNotice(`${picked.name} 연결 완료`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg && !msg.includes('취소')) setErrorMsg(msg);
    }
  };

  const handleProbeBackend = async () => {
    setProbing(true);
    setProbeNotice(null);
    setErrorMsg(null);
    try {
      const res = await testImageBackendConnection(settings);
      if (res.models && res.models.length > 0) {
        setFetchedModels(res.models);
        if (settings.imageBackend === 'nightmare' && !settings.nightmareModelName && res.models[0]) {
          onUpdateSettings({ nightmareModelName: res.models[0] });
        }
        if (settings.imageBackend === 'forge' && !settings.forgeModelName && res.models[0]) {
          onUpdateSettings({ forgeModelName: res.models[0] });
        }
        if (settings.imageBackend === 'comfyui' && !settings.comfyModelName && res.models[0]) {
          onUpdateSettings({ comfyModelName: res.models[0] });
        }
      }
      if (res.flows && res.flows.length > 0) {
        setFetchedFlows(res.flows);
      }
      if (res.comfyCatalog) {
        setComfyCatalog(res.comfyCatalog);
        if (settings.imageBackend === 'comfyui') {
          const patch: Partial<EngineSettings> = {};
          if (res.comfyCatalog.checkpoints.length === 0 && res.comfyCatalog.unets.length > 0) {
            patch.comfyModelLoader = 'unet';
            if (!settings.comfyModelName) patch.comfyModelName = res.comfyCatalog.unets[0];
          }
          if (!settings.comfyClipName && res.comfyCatalog.clips[0]) {
            patch.comfyClipName = res.comfyCatalog.clips[0];
          }
          if (!settings.comfyVaeName && res.comfyCatalog.vaes[0]) {
            patch.comfyVaeName = res.comfyCatalog.vaes[0];
          }
          if (Object.keys(patch).length > 0) {
            onUpdateSettings(patch);
          }
        }
      }
      if (res.samplers && res.samplers.length > 0) setDynamicSamplers(res.samplers);
      if (res.schedulers && res.schedulers.length > 0) setDynamicSchedulers(res.schedulers);
      if (res.ok) setProbeNotice(`${res.message} (${res.latencyMs}ms)`);
      else setErrorMsg(res.message);
    } finally {
      setProbing(false);
    }
  };

  const handleEnhancePrompt = async (style: 'natural' | 'danbooru') => {
    if (!prompt.trim() || enhancing) return;
    setEnhancing(style);
    setErrorMsg(null);
    try {
      const converted = await enhanceImagePromptWithLlm(settings, prompt, style);
      if (converted) {
        setPrompt(converted);
        showTempNotice(
          style === 'danbooru' ? '영문 태그 변환 완료' : '영문 묘사 변환 완료'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '프롬프트 변환 실패 — 설정에서 공유 LLM을 확인해 주세요.'
      );
    } finally {
      setEnhancing(null);
    }
  };

  const appendGeneratedImage = (created: GeneratedImageItem) => {
    setActiveImage(created);
    setGallery((prev) => [created, ...prev]);
    void saveGalleryImageToIdb(created);
  };

  const handleGenerate = async () => {
    const finalCombinedPrompt = combineImagePrompt(settings.imgPromptPrefix || '', prompt);
    if (!finalCombinedPrompt) {
      setErrorMsg('프롬프트를 입력해 주세요.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setLiveProgress(null);
    setLifecycleStatus(
      settings.imageBackend === 'sd_native' && isNative
        ? '모델 자동 로드 준비 중...'
        : `${BACKEND_MODES.find((b) => b.id === settings.imageBackend)?.shortLabel || '이미지'} 생성 중...`
    );
    setErrorMsg(null);

    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      window.setTimeout(() => {
        previewCanvasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 120);
    }

    const handleProgress = (p: ImageGenerationProgress) => {
      setLiveProgress((prev) => ({
        ...prev,
        ...p,
        previewDataUrl: p.previewDataUrl || prev?.previewDataUrl,
        accelerator: p.accelerator || prev?.accelerator,
      }));
    };

    try {
      const res = await runWithOnDeviceSdLifecycle(
        settings,
        models,
        () =>
          generateStudioImage(settings, {
            prompt: finalCombinedPrompt,
            negativePrompt: settings.imgNegativePrompt,
            initImageDataUrl: initImage || undefined,
            signal: controller.signal,
            onProgress: handleProgress,
          }),
        {
          onStatus: (msg) => setLifecycleStatus(msg),
          onProgress: handleProgress,
          keepLoaded: false,
          signal: controller.signal,
        }
      );

      appendGeneratedImage({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        dataUrl: res.dataUrl,
        prompt: finalCombinedPrompt,
        negativePrompt: settings.imgNegativePrompt,
        width: settings.imgWidth,
        height: settings.imgHeight,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: res.backend,
        createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      });
      await refreshNativeStatus();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        showTempNotice('이미지 생성이 취소되었습니다.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : '이미지 생성 중 오류가 발생했습니다.'
        );
      }
      await refreshNativeStatus();
    } finally {
      setGenerating(false);
      setLifecycleStatus(null);
      setLiveProgress(null);
      abortRef.current = null;
    }
  };

  const handleUploadInitImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setInitImage(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const positiveTagSuggestions = useMemo(() => {
    if (focusedTagField !== 'positive') return [];
    const { token } = extractActiveTagToken(prompt);
    return token ? searchKoreanTags(koreanTags, token, 8) : [];
  }, [focusedTagField, prompt, koreanTags]);

  const negativeTagSuggestions = useMemo(() => {
    if (focusedTagField !== 'negative') return [];
    const { token } = extractActiveTagToken(settings.imgNegativePrompt || '');
    return token ? searchKoreanTags(koreanTags, token, 8) : [];
  }, [focusedTagField, settings.imgNegativePrompt, koreanTags]);

  const handleImportKoreanCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const decoded = decodeKoreanCsvBytes(buf);
      const loaded = saveCustomKoreanTagCsv(decoded, file.name);
      setKoreanTags(loaded.entries);
      setKoreanTagMeta(loaded.meta);
      showTempNotice(`한국어 CSV 불러오기 완료: ${file.name} (${loaded.meta.count.toLocaleString()}개 태그)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '한국어 CSV 불러오기에 실패했습니다.');
    }
  };

  const handleExportKoreanCsv = () => {
    const csvText = exportActiveKoreanTagCsv(koreanTags);
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'danbooru_ko.csv';
    a.click();
    URL.revokeObjectURL(url);
    showTempNotice('한국어 태그 CSV를 내보냈습니다.');
  };

  const handleResetKoreanCsv = () => {
    const restored = resetKoreanTagDictionary();
    setKoreanTags(restored.entries);
    setKoreanTagMeta(restored.meta);
    showTempNotice(`기본 한국어 CSV 사전으로 복원했습니다 (${restored.meta.count}개 태그).`);
  };

  const handleOpenEmbeddedNightmare = async () => {
    setErrorMsg(null);
    if (!isNative) {
      showTempNotice('네이티브 나이트메어 스튜디오는 Android APK에서 바로 실행됩니다.');
      return;
    }
    try {
      await KoraOnDevice.openNightmareStudio();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '내장 나이트메어 스튜디오를 열 수 없습니다.'
      );
    }
  };

  const handleDownloadImage = (item: GeneratedImageItem) => {
    const a = document.createElement('a');
    a.href = item.dataUrl;
    const ext = item.dataUrl.startsWith('data:image/webp')
      ? 'webp'
      : item.dataUrl.startsWith('data:image/jpeg')
        ? 'jpg'
        : 'png';
    a.download = `kora-image-${item.seed}.${ext}`;
    a.click();
  };

  const handleDeleteGalleryItem = async (id: string) => {
    await deleteGalleryImageFromIdb(id);
    setGallery((prev) => {
      const next = prev.filter((x) => x.id !== id);
      if (activeImage?.id === id) setActiveImage(next[0] || null);
      if (lightboxItem?.id === id) setLightboxItem(null);
      return next;
    });
  };

  const handleClearGallery = async () => {
    await clearGalleryImagesInIdb();
    setGallery([]);
    setActiveImage(null);
    setLightboxItem(null);
    showTempNotice('갤러리를 비웠습니다.');
  };

  const handleResetGenParams = () => {
    onUpdateSettings({
      imgWidth: 832,
      imgHeight: 1216,
      imgSteps: 24,
      imgCfgScale: 5.5,
      imgDistilledCfg: 3.5,
      imgSampler: 'default',
      imgScheduler: 'default',
      imgSeed: -1,
      sdNativeFlowShift: 0,
      sdNativeClipSkip: -1,
      sdNativeEta: -1,
      sdNativeCustomSigmas: '',
      sdNativeStepCacheMode: 'default',
      sdNativeSlgScale: 0,
      sdNativeSlgLayers: '',
      sdNativeVaeTiling: true,
      sdNativeVaeTileOverlap: 0.5,
    });
    showTempNotice('생성 파라미터를 기본값으로 초기화했습니다.');
  };

  const mergedSamplerOptions = useMemo(() => {
    const baseValues = new Set(ALL_IMAGE_SAMPLERS.map((s) => s.value.toLowerCase()));
    const extras = dynamicSamplers
      .filter((name) => !baseValues.has(name.toLowerCase()))
      .map((name) => ({ value: name, label: `${name} (서버)` }));
    return [...ALL_IMAGE_SAMPLERS, ...extras];
  }, [dynamicSamplers]);

  const mergedSchedulerOptions = useMemo(() => {
    const baseValues = new Set(ALL_IMAGE_SCHEDULERS.map((s) => s.value.toLowerCase()));
    const extras = dynamicSchedulers
      .filter((name) => !baseValues.has(name.toLowerCase()))
      .map((name) => ({ value: name, label: `${name} (서버)` }));
    return [...ALL_IMAGE_SCHEDULERS, ...extras];
  }, [dynamicSchedulers]);

  const fieldClass =
    'kora-input w-full h-11 px-3.5 rounded-xl text-xs sm:text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none';

  const activeToolObj =
    BACKEND_MODES.find((b) => b.id === settings.imageBackend) || BACKEND_MODES[0];

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <input
        ref={refImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleUploadInitImage}
      />
      <input
        ref={csvImportInputRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={(e) => void handleImportKoreanCsv(e)}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 pb-[max(4rem,var(--safe-bottom))] space-y-4">
        {/* Clean Minimal Top Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              이미지 스튜디오
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono mt-0.5">
              {activeToolObj.shortLabel} · {activeModelSummary}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setModelSettingsOpen(true)}
              className="kora-press min-h-[42px] px-3.5 rounded-xl border border-[#3B9EFF]/45 bg-[#3B9EFF]/14 hover:bg-[#3B9EFF]/22 text-[#2B8AEF] dark:text-[#7AC4FF] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sliders className="w-3.5 h-3.5" />
              모델 설정
            </button>
            <button
              type="button"
              onClick={onOpenSettingsApp}
              className="kora-btn-glass min-h-[42px] min-w-[42px] rounded-xl text-slate-600 dark:text-slate-200 hover:text-[#3B9EFF] flex items-center justify-center"
              aria-label="기본 툴 및 API 키 설정"
              title="기본 툴 및 API 키 설정"
            >
              <KeyRound className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live RAM · Chip Temp · Memory Cleanup Strip */}
        <DeviceHardwareBar variant="compact" />

        {/* Clean 5-Tab Liquid Glass Segmented Switcher */}
        <div className="kora-surface flex items-center gap-1 p-1 rounded-2xl overflow-x-auto">
          {(
            [
              { id: 'simple', label: '생성' },
              { id: 'browser', label: '웹UI 브라우저' },
              { id: 'comfychair', label: 'ComfyChair' },
              { id: 'graph', label: '노드 그래프' },
              { id: 'hub', label: '허브 · 변환' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setWorkspaceTab(t.id)}
              className={`flex-1 min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                workspaceTab === t.id
                  ? 'kora-glass-pill text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 2: Direct Endpoint WebUI Browser (ComfyUI / Forge Neo / Custom) */}
        {workspaceTab === 'browser' && (
          <WebUiBrowserPanel
            settings={settings}
            gallery={gallery}
            onUpdateSettings={onUpdateSettings}
            onSyncUnifiedGallery={syncCapturedWebUiImages}
            onSelectGalleryImage={(item) => {
              setActiveImage(item);
              setLightboxItem(item);
            }}
          />
        )}

        {/* TAB 3: ComfyChair */}
        {workspaceTab === 'comfychair' && (
          <ComfyChairPanel
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onImageGenerated={(item) => {
              appendGeneratedImage(item);
              setWorkspaceTab('simple');
            }}
            onOpenSettingsApp={onOpenSettingsApp}
          />
        )}

        {/* TAB 3: Touch Node Graph */}
        {workspaceTab === 'graph' && (
          <ImageNodeGraph
            settings={settings}
            models={models}
            prompt={prompt}
            onChangePrompt={setPrompt}
            onUpdateSettings={onUpdateSettings}
            onPickSlotFile={handlePickSlotFile}
            onOpenHub={() => setWorkspaceTab('hub')}
            onGenerate={handleGenerate}
            onSendToComfyChair={(jsonText) => {
              onUpdateSettings({ comfyCustomWorkflowJson: jsonText, imageBackend: 'comfyui' });
              setWorkspaceTab('comfychair');
              showTempNotice('노드 그래프를 ComfyChair 워크플로우 JSON으로 보냈습니다.');
            }}
            generating={generating}
            lifecycleStatus={lifecycleStatus}
            sdRunning={Boolean(engineStatus?.sdRunning)}
          />
        )}

        {/* TAB 4: Model Hub & GGUF Converter */}
        {workspaceTab === 'hub' && (
          <ModelHubPanel
            settings={settings}
            models={models}
            onAddModel={onAddModel}
            onUpdateSettings={onUpdateSettings}
            onOpenSettingsApp={onOpenSettingsApp}
          />
        )}

        {/* TAB 1: Local Dream-Grade Clean Generation Studio */}
        {workspaceTab === 'simple' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT COLUMN: Controls (5 cols on desktop, stacked cleanly on mobile) */}
            <div className="lg:col-span-5 space-y-4">
              {/* Compact Engine Selector Strip (Single row, horizontal scroll on small phones) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {BACKEND_MODES.map((mode) => {
                  const active = settings.imageBackend === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setProbeNotice(null);
                        onUpdateSettings({ imageBackend: mode.id });
                      }}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {mode.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Nightmare Quick Action Strip */}
              {settings.imageBackend === 'nightmare' && (
                <div className="kora-surface rounded-2xl !border-violet-500/35 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-violet-600 dark:text-violet-300 truncate">
                        나이트메어 · 스냅드래곤 QNN NPU
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                        Qualcomm QNN Hexagon NPU 초고속 로컬 생성, 노드 그래프 및 한국어 태그 자동완성을 바로 사용할 수 있습니다.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenEmbeddedNightmare()}
                      className="min-h-[40px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      나이트메어 열기
                    </button>
                    <button
                      type="button"
                      disabled={probing}
                      onClick={() => void handleProbeBackend()}
                      className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-violet-600 dark:text-violet-300 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${probing ? 'animate-spin' : ''}`} />
                      모델 동기화
                    </button>
                  </div>
                  {probeNotice && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      {probeNotice}
                    </p>
                  )}
                </div>
              )}

              {/* Direct WebUI Browser Quick Shortcut for ComfyUI / Forge Neo */}
              {(settings.imageBackend === 'comfyui' || settings.imageBackend === 'forge') && (
                <div className="kora-surface rounded-2xl !border-[#3B9EFF]/35 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {settings.imageBackend === 'comfyui' ? 'ComfyUI' : 'Forge Neo'} 원본 웹UI 바로 접속
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {settings.imageBackend === 'comfyui'
                        ? settings.comfyBaseUrl || 'http://127.0.0.1:8188'
                        : settings.forgeBaseUrl || 'http://127.0.0.1:7860'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('browser')}
                    className="kora-btn-primary min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    웹UI 열기
                  </button>
                </div>
              )}

              {/* Critical Compatibility Alert Only (Zero Noise) */}
              {hasIncompatibleMossVae && (
                <button
                  type="button"
                  onClick={() => setModelSettingsOpen(true)}
                  className="w-full text-left px-3.5 py-3 rounded-2xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    <strong>MOSS/FLUX.2 VAE 불일치</strong> — 모델 설정에서 32ch{' '}
                    <span className="font-mono">flux2-vae.safetensors</span>로 교체해 주세요.
                  </span>
                </button>
              )}

              {/* Prompt Card (Clean single surface, hairline dividers) */}
              <section className="kora-surface rounded-2xl p-4 space-y-3.5">
                {/* Prefix toggle + input */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setShowPrefix((v) => !v)}
                      className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center gap-1"
                    >
                      {showPrefix ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      프리픽스 (공통 화풍 · 자동 기억)
                    </button>
                    {!showPrefix && settings.imgPromptPrefix?.trim() && (
                      <span className="text-[11px] font-mono text-slate-400 truncate max-w-[160px]">
                        {settings.imgPromptPrefix.trim()}
                      </span>
                    )}
                  </div>
                  {showPrefix && (
                    <textarea
                      rows={2}
                      value={settings.imgPromptPrefix || ''}
                      onChange={(e) => onUpdateSettings({ imgPromptPrefix: e.target.value })}
                      placeholder="masterpiece, best quality, anime illustration..."
                      className="kora-input w-full rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                    />
                  )}
                </div>

                {/* Positive Prompt */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-900 dark:text-white">
                      프롬프트
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(enhancing) || !prompt.trim()}
                        onClick={() => void handleEnhancePrompt('natural')}
                        className="text-[11px] font-medium text-[#3B9EFF] hover:underline disabled:opacity-40 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Wand2
                          className={`w-3 h-3 ${enhancing === 'natural' ? 'animate-spin' : ''}`}
                        />
                        영문 묘사
                      </button>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <button
                        type="button"
                        disabled={Boolean(enhancing) || !prompt.trim()}
                        onClick={() => void handleEnhancePrompt('danbooru')}
                        className="text-[11px] font-medium text-[#3B9EFF] hover:underline disabled:opacity-40 whitespace-nowrap"
                      >
                        태그 변환
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={4}
                    value={prompt}
                    onFocus={() => setFocusedTagField('positive')}
                    onBlur={() => window.setTimeout(() => setFocusedTagField((f) => (f === 'positive' ? null : f)), 180)}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="한국어로 태그를 입력하면 자동완성됩니다 (예: 긴머리, 파란눈, 노을)..."
                    className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none leading-relaxed"
                  />
                  {positiveTagSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {positiveTagSuggestions.map((item) => (
                        <button
                          key={item.tag}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setPrompt(applySelectedTagToPrompt(prompt, item.tag));
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-[#3B9EFF]/35 bg-[#3B9EFF]/10 hover:bg-[#3B9EFF]/20 text-xs flex items-center gap-1.5 transition-colors"
                        >
                          <span className="font-mono font-semibold text-[#3B9EFF]">
                            {item.tag}
                          </span>
                          {item.ko && (
                            <span className="text-[11px] text-slate-600 dark:text-slate-300">
                              {item.ko}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Negative Prompt */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                    네거티브 프롬프트
                  </label>
                  <textarea
                    rows={2}
                    value={settings.imgNegativePrompt}
                    onFocus={() => setFocusedTagField('negative')}
                    onBlur={() => window.setTimeout(() => setFocusedTagField((f) => (f === 'negative' ? null : f)), 180)}
                    onChange={(e) => onUpdateSettings({ imgNegativePrompt: e.target.value })}
                    placeholder="제외할 요소 입력 (한국어 태그 검색 지원: 저해상도, 손가락, 흐림...)"
                    className="kora-input w-full rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                  {negativeTagSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {negativeTagSuggestions.map((item) => (
                        <button
                          key={item.tag}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            onUpdateSettings({
                              imgNegativePrompt: applySelectedTagToPrompt(
                                settings.imgNegativePrompt || '',
                                item.tag
                              ),
                            });
                          }}
                          className="kora-btn-glass px-2.5 py-1.5 rounded-xl text-xs flex items-center gap-1.5"
                        >
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                            {item.tag}
                          </span>
                          {item.ko && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.ko}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Korean CSV Tag Dictionary Bar */}
                <div className="pt-2.5 border-t border-white/40 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 min-w-0 truncate">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="truncate">
                      한국어 CSV ({koreanTagMeta.count.toLocaleString()}개)
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => csvImportInputRef.current?.click()}
                      className="kora-btn-glass px-2.5 py-1.5 rounded-xl text-slate-700 dark:text-slate-200 font-medium flex items-center gap-1 whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3 text-[#3B9EFF]" />
                      CSV 불러오기
                    </button>
                    <button
                      type="button"
                      onClick={handleExportKoreanCsv}
                      className="kora-btn-glass px-2.5 py-1.5 rounded-xl text-slate-700 dark:text-slate-200 font-medium flex items-center gap-1 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3 text-slate-400" />
                      내보내기
                    </button>
                    {koreanTagMeta.isCustom && (
                      <button
                        type="button"
                        onClick={handleResetKoreanCsv}
                        className="kora-btn-glass px-2.5 py-1.5 rounded-xl text-slate-500 hover:text-rose-500 flex items-center gap-1 whitespace-nowrap"
                        title="기본 내장 한국어 CSV로 복원"
                      >
                        <RotateCcw className="w-3 h-3" />
                        초기화
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact Img2Img Attachment Row */}
                <div className="pt-2.5 border-t border-white/40 dark:border-white/[0.08]">
                  {initImage ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-3">
                        <img
                          src={initImage}
                          alt="참조 이미지"
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-lg object-cover shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            참조 이미지 (img2img)
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[11px] text-slate-400">강도</span>
                            <input
                              type="range"
                              min={0.1}
                              max={1}
                              step={0.05}
                              value={settings.imgDenoisingStrength}
                              onChange={(e) =>
                                onUpdateSettings({ imgDenoisingStrength: Number(e.target.value) })
                              }
                              className="flex-1 accent-[#3B9EFF]"
                            />
                            <span className="text-[11px] font-mono tabular-nums text-slate-500 w-8 text-right">
                              {settings.imgDenoisingStrength.toFixed(2)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInitImage(null)}
                          className="min-h-[38px] min-w-[38px] rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                          aria-label="참조 이미지 제거"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => refImgInputRef.current?.click()}
                      className="w-full min-h-[40px] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 hover:text-[#3B9EFF] transition-colors"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <ImagePlus className="w-4 h-4 text-[#3B9EFF]" />
                        참조 이미지 추가 (img2img)
                      </span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Notices / Errors */}
                {actionNotice && (
                  <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 break-words">{actionNotice}</span>
                  </div>
                )}
                {errorMsg && (
                  <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="leading-relaxed min-w-0 break-words [overflow-wrap:anywhere]">
                        {errorMsg}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setErrorMsg(null)}
                      className="text-rose-500 shrink-0 whitespace-nowrap"
                    >
                      닫기
                    </button>
                  </div>
                )}
              </section>

              {/* Core Generation Parameters Card (Clean, No Bloat) */}
              <section className="kora-surface rounded-2xl p-4 space-y-4">
                {/* Aspect Ratio Quick Strip + Width/Height */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      해상도
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {settings.imgWidth} × {settings.imgHeight}
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {ASPECT_PRESETS.map((p) => {
                      const active = settings.imgWidth === p.w && settings.imgHeight === p.h;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => onUpdateSettings({ imgWidth: p.w, imgHeight: p.h })}
                          className={`min-h-[36px] rounded-lg border text-xs font-mono transition-colors ${
                            active
                              ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/18 text-[#3B9EFF] font-semibold'
                              : 'border-white/50 dark:border-white/[0.12] bg-white/25 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <NumericInput
                      value={settings.imgWidth}
                      min={256}
                      max={2048}
                      fallbackOnEmpty={832}
                      onChange={(v) => onUpdateSettings({ imgWidth: v })}
                      className={fieldClass}
                    />
                    <NumericInput
                      value={settings.imgHeight}
                      min={256}
                      max={2048}
                      fallbackOnEmpty={1216}
                      onChange={(v) => onUpdateSettings({ imgHeight: v })}
                      className={fieldClass}
                    />
                  </div>
                </div>

                {/* Steps + CFG */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      스텝 수
                    </label>
                    <NumericInput
                      value={settings.imgSteps}
                      min={1}
                      max={100}
                      fallbackOnEmpty={24}
                      onChange={(v) => onUpdateSettings({ imgSteps: v })}
                      className={fieldClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      CFG 강도
                    </label>
                    <NumericInput
                      value={settings.imgCfgScale}
                      allowFloat
                      min={1}
                      max={30}
                      fallbackOnEmpty={5.5}
                      onChange={(v) => onUpdateSettings({ imgCfgScale: v })}
                      className={fieldClass}
                    />
                  </div>
                </div>

                {/* Sampler + Scheduler */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      샘플러
                    </label>
                    <select
                      value={settings.imgSampler}
                      onChange={(e) => onUpdateSettings({ imgSampler: e.target.value })}
                      className={fieldClass}
                    >
                      {mergedSamplerOptions.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      스케줄러
                    </label>
                    <select
                      value={settings.imgScheduler}
                      onChange={(e) => onUpdateSettings({ imgScheduler: e.target.value })}
                      className={fieldClass}
                    >
                      {mergedSchedulerOptions.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Seed */}
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    시드 (-1 = 무작위)
                  </label>
                  <div className="flex items-center gap-2">
                    <NumericInput
                      value={settings.imgSeed}
                      allowMinusOne
                      min={0}
                      max={2147483647}
                      fallbackOnEmpty={-1}
                      onChange={(v) => onUpdateSettings({ imgSeed: v })}
                      className={fieldClass}
                    />
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ imgSeed: -1 })}
                      className="kora-glass-pill h-11 px-3.5 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Shuffle className="w-3.5 h-3.5 text-[#3B9EFF]" />
                      무작위
                    </button>
                  </div>
                </div>
              </section>

              {/* Local Dream-Style Sleek Hairline Accordion Rows (ADVANCED SAMPLING / SLG / VAE TILING / STEP CACHE) */}
              <div className="divide-y divide-white/35 dark:divide-white/[0.08] px-1">
                {/* 1. 고급 샘플링 */}
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenAdvSampling((v) => !v)}
                    className="w-full min-h-[48px] flex items-center justify-between text-xs font-semibold tracking-wider text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  >
                    <span className="flex items-center gap-2.5">
                      <Activity className="w-4 h-4 text-slate-400" />
                      고급 샘플링
                    </span>
                    {openAdvSampling ? (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    )}
                  </button>
                  {openAdvSampling && (
                    <div className="kora-surface rounded-2xl p-4 mb-3 space-y-3.5">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                            증류 가이던스
                          </label>
                          <NumericInput
                            value={settings.imgDistilledCfg}
                            allowFloat
                            min={1}
                            max={20}
                            fallbackOnEmpty={3.5}
                            onChange={(v) => onUpdateSettings({ imgDistilledCfg: v })}
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                            플로우 시프트 (0=자동)
                          </label>
                          <NumericInput
                            value={settings.sdNativeFlowShift ?? 0}
                            allowFloat
                            min={0}
                            max={20}
                            fallbackOnEmpty={0}
                            onChange={(v) => onUpdateSettings({ sdNativeFlowShift: v })}
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                            CLIP 스킵 (-1=자동)
                          </label>
                          <NumericInput
                            value={settings.sdNativeClipSkip ?? -1}
                            allowMinusOne
                            min={0}
                            max={12}
                            fallbackOnEmpty={-1}
                            onChange={(v) => onUpdateSettings({ sdNativeClipSkip: v })}
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                            에타 (-1=자동)
                          </label>
                          <NumericInput
                            value={settings.sdNativeEta ?? -1}
                            allowFloat
                            allowMinusOne
                            min={0}
                            max={1}
                            fallbackOnEmpty={-1}
                            onChange={(v) => onUpdateSettings({ sdNativeEta: v })}
                            className={fieldClass}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                          사용자 시그마 (쉼표 구분)
                        </label>
                        <input
                          type="text"
                          value={settings.sdNativeCustomSigmas || ''}
                          onChange={(e) =>
                            onUpdateSettings({ sdNativeCustomSigmas: e.target.value })
                          }
                          placeholder="기본값"
                          className={fieldClass}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. 스킵 레이어 가이던스 (SD.cpp) */}
                {settings.imageBackend === 'sd_native' && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setOpenSlg((v) => !v)}
                      className="w-full min-h-[48px] flex items-center justify-between text-xs font-semibold tracking-wider text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span className="flex items-center gap-2.5">
                        <Ban className="w-4 h-4 text-slate-400" />
                        스킵 레이어 가이던스 (SLG)
                      </span>
                      {openSlg ? (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                    {openSlg && (
                      <div className="kora-surface rounded-2xl p-4 mb-3 grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-xs text-slate-500">레이어</label>
                          <input
                            type="text"
                            value={settings.sdNativeSlgLayers || ''}
                            onChange={(e) =>
                              onUpdateSettings({ sdNativeSlgLayers: e.target.value })
                            }
                            placeholder="7, 8, 9"
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs text-slate-500">강도 (0=끔)</label>
                          <NumericInput
                            value={settings.sdNativeSlgScale ?? 0}
                            allowFloat
                            min={0}
                            max={15}
                            fallbackOnEmpty={0}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgScale: v })}
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs text-slate-500">시작</label>
                          <NumericInput
                            value={settings.sdNativeSlgStart ?? 0.01}
                            allowFloat
                            min={0}
                            max={1}
                            fallbackOnEmpty={0.01}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgStart: v })}
                            className={fieldClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs text-slate-500">종료</label>
                          <NumericInput
                            value={settings.sdNativeSlgEnd ?? 0.2}
                            allowFloat
                            min={0}
                            max={1}
                            fallbackOnEmpty={0.2}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgEnd: v })}
                            className={fieldClass}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. VAE 타일링 (SD.cpp) */}
                {settings.imageBackend === 'sd_native' && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setOpenVaeTiling((v) => !v)}
                      className="w-full min-h-[48px] flex items-center justify-between text-xs font-semibold tracking-wider text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span className="flex items-center gap-2.5">
                        <Grid className="w-4 h-4 text-slate-400" />
                        VAE 타일링
                      </span>
                      {openVaeTiling ? (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                    {openVaeTiling && (
                      <div className="kora-surface rounded-2xl p-4 mb-3 space-y-3">
                        <label className="flex items-center justify-between cursor-pointer">
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-100">
                            VAE 타일링 활성화 (고해상도 메모리 부족 방지)
                          </span>
                          <input
                            type="checkbox"
                            checked={settings.sdNativeVaeTiling}
                            onChange={(e) =>
                              onUpdateSettings({ sdNativeVaeTiling: e.target.checked })
                            }
                            className="w-4 h-4 accent-[#3B9EFF]"
                          />
                        </label>
                        <div className="space-y-1">
                          <label className="block text-xs text-slate-500">타일 겹침 비율</label>
                          <NumericInput
                            value={settings.sdNativeVaeTileOverlap ?? 0.5}
                            allowFloat
                            min={0.05}
                            max={0.95}
                            fallbackOnEmpty={0.5}
                            onChange={(v) => onUpdateSettings({ sdNativeVaeTileOverlap: v })}
                            className={fieldClass}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 4. 스텝 캐시 (SD.cpp) */}
                {settings.imageBackend === 'sd_native' && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setOpenStepCache((v) => !v)}
                      className="w-full min-h-[48px] flex items-center justify-between text-xs font-semibold tracking-wider text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span className="flex items-center gap-2.5">
                        <Database className="w-4 h-4 text-slate-400" />
                        스텝 캐시
                      </span>
                      {openStepCache ? (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                    {openStepCache && (
                      <div className="kora-surface rounded-2xl p-4 mb-3 space-y-3">
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              'default',
                              'disabled',
                              'easycache',
                              'ucache',
                              'dbcache',
                              'taylorseer',
                              'cache_dit',
                              'spectrum',
                            ] as const
                          ).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => onUpdateSettings({ sdNativeStepCacheMode: mode })}
                              className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-mono transition-colors ${
                                (settings.sdNativeStepCacheMode || 'default') === mode
                                  ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/18 text-[#3B9EFF] font-semibold'
                                  : 'border-white/50 dark:border-white/[0.12] bg-white/25 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {mode === 'default'
                                ? '기본값'
                                : mode === 'disabled'
                                  ? '사용 안 함'
                                  : mode}
                            </button>
                          ))}
                        </div>
                        {settings.sdNativeStepCacheMode &&
                          settings.sdNativeStepCacheMode !== 'default' &&
                          settings.sdNativeStepCacheMode !== 'disabled' && (
                            <div className="grid grid-cols-3 gap-2">
                              <div className="space-y-1">
                                <label className="block text-[11px] text-slate-500">임계값</label>
                                <NumericInput
                                  value={settings.sdNativeStepCacheThreshold ?? 0.15}
                                  allowFloat
                                  min={0.01}
                                  max={1}
                                  fallbackOnEmpty={0.15}
                                  onChange={(v) =>
                                    onUpdateSettings({ sdNativeStepCacheThreshold: v })
                                  }
                                  className={fieldClass}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="block text-[11px] text-slate-500">시작</label>
                                <NumericInput
                                  value={settings.sdNativeStepCacheStart ?? 0.15}
                                  allowFloat
                                  min={0}
                                  max={1}
                                  fallbackOnEmpty={0.15}
                                  onChange={(v) => onUpdateSettings({ sdNativeStepCacheStart: v })}
                                  className={fieldClass}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="block text-[11px] text-slate-500">종료</label>
                                <NumericInput
                                  value={settings.sdNativeStepCacheEnd ?? 0.95}
                                  allowFloat
                                  min={0}
                                  max={1}
                                  fallbackOnEmpty={0.95}
                                  onChange={(v) => onUpdateSettings({ sdNativeStepCacheEnd: v })}
                                  className={fieldClass}
                                />
                              </div>
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Clean Reset Link + Dominant Primary Generate CTA (Local Dream Bottom Action) */}
              <div className="space-y-3 pt-1">
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={handleResetGenParams}
                    className="text-xs font-medium text-rose-500/90 hover:text-rose-500 underline underline-offset-4 py-1"
                  >
                    생성 파라미터 초기화
                  </button>
                </div>

                {generating ? (
                  <div className="space-y-2.5">
                    {/* Compact Live Progress Bar right above Stop CTA (always visible on mobile) */}
                    <div className="kora-surface rounded-2xl border-[#3B9EFF]/40 p-3 space-y-2">
                      <div className="flex items-center gap-2.5">
                        {liveProgress?.previewDataUrl ? (
                          <img
                            src={liveProgress.previewDataUrl}
                            alt="실시간 미리보기"
                            className="w-11 h-11 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-[#242834]"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-[#3B9EFF]/10 flex items-center justify-center shrink-0">
                            <RefreshCw className="w-4 h-4 text-[#3B9EFF] animate-spin" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {liveProgress?.phase || lifecycleStatus || '이미지 생성 중...'}
                            </p>
                            <span className="text-xs font-mono font-semibold tabular-nums text-[#3B9EFF] shrink-0">
                              {typeof liveProgress?.percent === 'number'
                                ? `${Math.round(liveProgress.percent)}%`
                                : formatElapsed(elapsedSec)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {liveProgress?.step && liveProgress?.totalSteps ? (
                              <span>
                                Step {liveProgress.step}/{liveProgress.totalSteps}
                              </span>
                            ) : null}
                            {liveProgress?.secPerStep ? (
                              <span>{liveProgress.secPerStep.toFixed(1)}s/step</span>
                            ) : null}
                            {formatEta(liveProgress?.etaSeconds) && (
                              <span>{formatEta(liveProgress?.etaSeconds)}</span>
                            )}
                            {liveProgress?.accelerator && (
                              <span
                                className={
                                  isHardwareAcceleratedLabel(liveProgress.accelerator)
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-amber-600 dark:text-amber-400 font-semibold'
                                }
                              >
                                {liveProgress.accelerator}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#222632] overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-[#3B9EFF] transition-all duration-300 ${
                            typeof liveProgress?.percent !== 'number' ? 'animate-pulse w-1/3' : ''
                          }`}
                          style={
                            typeof liveProgress?.percent === 'number'
                              ? { width: `${Math.max(3, Math.min(100, liveProgress.percent))}%` }
                              : undefined
                          }
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="w-full min-h-[50px] px-4 rounded-2xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      <Square className="w-4 h-4 fill-current" />
                      생성 중단 ({formatElapsed(elapsedSec)})
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleGenerate()}
                    className="kora-btn-primary w-full min-h-[50px] px-4 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    생성
                  </button>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: Clean Preview Canvas + Compact History Strip (7 cols) */}
            <div ref={previewCanvasRef} className="lg:col-span-7 space-y-4">
              <section className="kora-surface rounded-2xl p-4 space-y-3.5">
                <div className="relative w-full min-h-[340px] sm:min-h-[460px] rounded-xl bg-white/25 dark:bg-black/25 border border-white/40 dark:border-white/[0.08] flex items-center justify-center overflow-hidden">
                  {generating ? (
                    liveProgress?.previewDataUrl ? (
                      <div className="relative w-full h-full min-h-[340px] sm:min-h-[460px] flex items-center justify-center bg-[#090B0F]">
                        <img
                          src={liveProgress.previewDataUrl}
                          alt="실시간 디노이징 미리보기"
                          className="max-h-[560px] w-full object-contain transition-opacity duration-200"
                        />
                        {/* Top-left live status & hardware accelerator strip */}
                        <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                          <span className="px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-md text-[11px] font-semibold text-white flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#3B9EFF] animate-pulse" />
                            실시간 미리보기
                          </span>
                          {liveProgress.accelerator && (
                            <span
                              className={`px-2.5 py-1 rounded-lg backdrop-blur-md text-[11px] font-mono font-semibold ${
                                isHardwareAcceleratedLabel(liveProgress.accelerator)
                                  ? 'bg-emerald-500/85 text-white'
                                  : 'bg-amber-500/85 text-white'
                              }`}
                            >
                              {liveProgress.accelerator}
                            </span>
                          )}
                        </div>
                        {/* Bottom translucent HUD with step progress, speed, ETA, and log */}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/75 to-transparent p-4 pt-8 text-white space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold truncate">
                              {liveProgress.phase || lifecycleStatus || '디노이징 샘플링 중...'}
                            </span>
                            <span className="font-mono font-bold tabular-nums text-[#6BC0FF] shrink-0">
                              {liveProgress.step && liveProgress.totalSteps
                                ? `Step ${liveProgress.step}/${liveProgress.totalSteps}`
                                : ''}
                              {typeof liveProgress.percent === 'number'
                                ? ` · ${Math.round(liveProgress.percent)}%`
                                : ''}
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-white/20 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#3B9EFF] transition-all duration-300"
                              style={{
                                width: `${Math.max(4, Math.min(100, liveProgress.percent ?? 10))}%`,
                              }}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-200">
                            <span>경과 {formatElapsed(elapsedSec)}</span>
                            <div className="flex items-center gap-2.5">
                              {liveProgress.secPerStep ? (
                                <span>{liveProgress.secPerStep.toFixed(1)}s/step</span>
                              ) : null}
                              {formatEta(liveProgress.etaSeconds) && (
                                <span className="text-[#8ACBFF]">
                                  {formatEta(liveProgress.etaSeconds)}
                                </span>
                              )}
                            </div>
                          </div>
                          {liveProgress.lastLog && (
                            <p className="text-[11px] font-mono text-slate-300/90 truncate">
                              {liveProgress.lastLog}
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="w-full max-w-md flex flex-col items-center gap-3.5 p-6 text-center">
                        <div className="flex items-center gap-2">
                          <RefreshCw className="w-6 h-6 text-[#3B9EFF] animate-spin" />
                          <span className="text-xl font-mono font-bold tabular-nums text-[#3B9EFF]">
                            {formatElapsed(elapsedSec)}
                          </span>
                        </div>

                        {liveProgress?.accelerator && (
                          <div
                            className={`px-3 py-1 rounded-lg text-xs font-mono font-semibold border ${
                              isHardwareAcceleratedLabel(liveProgress.accelerator)
                                ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            활성 가속기: {liveProgress.accelerator}
                          </div>
                        )}

                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {liveProgress?.phase || lifecycleStatus || '이미지 생성 중...'}
                        </p>

                        {/* Step & Progress Bar */}
                        <div className="w-full space-y-1.5">
                          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#1E222E] overflow-hidden">
                            <div
                              className={`h-full rounded-full bg-[#3B9EFF] transition-all duration-300 ${
                                typeof liveProgress?.percent !== 'number'
                                  ? 'animate-pulse w-1/3'
                                  : ''
                              }`}
                              style={
                                typeof liveProgress?.percent === 'number'
                                  ? {
                                      width: `${Math.max(4, Math.min(100, liveProgress.percent))}%`,
                                    }
                                  : undefined
                              }
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            <span>
                              {liveProgress?.step && liveProgress?.totalSteps
                                ? `Step ${liveProgress.step} / ${liveProgress.totalSteps}`
                                : activeToolObj.label}
                            </span>
                            <span>
                              {typeof liveProgress?.percent === 'number'
                                ? `${Math.round(liveProgress.percent)}%`
                                : ''}
                              {liveProgress?.secPerStep
                                ? ` · ${liveProgress.secPerStep.toFixed(1)}s/step`
                                : ''}
                              {formatEta(liveProgress?.etaSeconds)
                                ? ` · ${formatEta(liveProgress?.etaSeconds)}`
                                : ''}
                            </span>
                          </div>
                        </div>

                        {(liveProgress?.logTail || liveProgress?.lastLog) && (
                          <div className="kora-glass-tile w-full max-h-24 overflow-y-auto px-3 py-2 rounded-xl text-[11px] font-mono leading-relaxed text-slate-600 dark:text-slate-300 text-left break-words whitespace-pre-wrap">
                            {liveProgress.logTail || liveProgress.lastLog}
                          </div>
                        )}

                        {settings.imageBackend === 'sd_native' &&
                        elapsedSec >= 60 &&
                        !liveProgress?.step ? (
                          <p className="text-[11px] text-amber-600 dark:text-amber-300 leading-relaxed">
                            첫 스텝 준비가 오래 걸리고 있습니다. 첫 실행 Vulkan 셰이더 컴파일 또는 고해상도({settings.imgWidth}×{settings.imgHeight}) / CPU 인코더 설정 때문일 수 있으니, 모델 설정에서 CLIP CPU 분리 해제와 해상도 조정을 확인해 주세요.
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            첫 디노이징 스텝이 시작되면 실시간 미리보기 이미지가 바로 표시됩니다
                          </p>
                        )}
                      </div>
                    )
                  ) : activeImage ? (
                    <button
                      type="button"
                      onClick={() => setLightboxItem(activeImage)}
                      className="w-full h-full flex items-center justify-center focus:outline-none"
                    >
                      <img
                        src={activeImage.dataUrl}
                        alt={activeImage.prompt}
                        referrerPolicy="no-referrer"
                        className="max-h-[560px] w-auto object-contain"
                      />
                    </button>
                  ) : (
                    <div className="flex flex-col items-center gap-2 p-8 text-center max-w-xs">
                      <Play className="w-7 h-7 text-slate-400 dark:text-slate-600" />
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                        생성된 이미지가 여기에 표시됩니다
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {activeToolObj.shortLabel} · {activeModelSummary}
                      </p>
                    </div>
                  )}
                </div>

                {activeImage && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span className="truncate">
                        {activeImage.model} · {activeImage.width}×{activeImage.height} · Seed{' '}
                        {activeImage.seed}
                      </span>
                      <span>{activeImage.createdAt}</span>
                    </div>

                    <div
                      className={`grid gap-2 ${
                        characters.length > 0 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleDownloadImage(activeImage)}
                        className="kora-btn-primary w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        저장
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPrompt(activeImage.prompt);
                          onUpdateSettings({ imgSeed: activeImage.seed });
                          showTempNotice(`프롬프트와 시드(${activeImage.seed})를 불러왔습니다.`);
                        }}
                        className="kora-btn-glass w-full min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        재사용
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInitImage(activeImage.dataUrl);
                          showTempNotice('참조 이미지로 연결했습니다.');
                        }}
                        className="kora-btn-glass w-full min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <ImagePlus className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        이미지 변환
                      </button>
                      {characters.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowCharActions((v) => !v)}
                          className="kora-btn-glass w-full min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <UserCheck className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                          캐릭터 적용
                        </button>
                      )}
                    </div>

                    {showCharActions && characters.length > 0 && (
                      <div className="pt-3 border-t border-white/40 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="grid grid-cols-[1fr_auto] gap-2">
                          <select
                            value={targetCharId}
                            onChange={(e) => setTargetCharId(e.target.value)}
                            className="kora-input min-w-0 h-10 px-3 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
                          >
                            {characters.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              if (!targetCharId) return;
                              onSetCharacterAvatar(targetCharId, activeImage.dataUrl);
                              showTempNotice('캐릭터 대표 프로필로 적용했습니다.');
                            }}
                            className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap"
                          >
                            프로필 설정
                          </button>
                        </div>
                        <div className="grid grid-cols-[1fr_auto] gap-2">
                          <input
                            type="text"
                            value={assetLabelInput}
                            onChange={(e) => setAssetLabelInput(e.target.value)}
                            placeholder="에셋 태그"
                            className="kora-input min-w-0 h-10 px-2.5 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!targetCharId) return;
                              const cleanName = assetLabelInput.trim() || `scene_${Date.now()}`;
                              onAddCharacterAsset(targetCharId, cleanName, activeImage.dataUrl);
                              showTempNotice(`에셋 '${cleanName}'으로 추가했습니다.`);
                            }}
                            className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap"
                          >
                            에셋 추가
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Clean Gallery Grid */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums">
                    히스토리 · {gallery.length}
                  </h2>
                  {gallery.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearGallery()}
                      className="text-xs font-medium text-rose-500 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      비우기
                    </button>
                  )}
                </div>

                {gallery.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                    {gallery.map((item) => {
                      const selected = activeImage?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`kora-glass-tile group relative aspect-square rounded-xl overflow-hidden ${
                            selected
                              ? '!border-[#3B9EFF] ring-2 ring-[#3B9EFF]/40'
                              : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveImage(item)}
                            className="w-full h-full block focus:outline-none"
                          >
                            <img
                              src={item.dataUrl}
                              alt={item.prompt}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteGalleryItem(item.id)}
                            className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/65 text-white flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-rose-600"
                            aria-label="이미지 삭제"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>

      {/* Local Dream-Style Dedicated Model Settings Modal */}
      <ImageModelSettingsModal
        open={modelSettingsOpen}
        onClose={() => setModelSettingsOpen(false)}
        settings={settings}
        models={models}
        isNative={isNative}
        probing={probing}
        fetchedModels={fetchedModels}
        fetchedFlows={fetchedFlows}
        comfyCatalog={comfyCatalog}
        probeNotice={probeNotice}
        onUpdateSettings={onUpdateSettings}
        onPickSlotFile={handlePickSlotFile}
        onPickRawPath={handlePickRawPath}
        onProbeBackend={handleProbeBackend}
        onOpenModelsApp={onOpenModelsApp}
        onOpenSettingsApp={onOpenSettingsApp}
        onOpenHubTab={() => setWorkspaceTab('hub')}
        onOpenComfyChairTab={() => setWorkspaceTab('comfychair')}
        onNotify={showTempNotice}
      />

      {/* Fullscreen Lightbox */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-50 bg-black/88 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="max-w-4xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between text-white">
              <span className="text-xs font-mono truncate max-w-[75%]">
                {lightboxItem.model} · {lightboxItem.width}×{lightboxItem.height} · Seed{' '}
                {lightboxItem.seed}
              </span>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={lightboxItem.dataUrl}
              alt={lightboxItem.prompt}
              referrerPolicy="no-referrer"
              className="max-h-[78dvh] max-w-full w-auto rounded-xl object-contain"
            />
            <p className="text-xs text-slate-300 max-w-2xl text-center line-clamp-3">
              {lightboxItem.prompt}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
