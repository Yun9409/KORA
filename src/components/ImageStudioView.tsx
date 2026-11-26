import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  FolderOpen,
  ImagePlus,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  Shuffle,
  Square,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  CustomApiEndpointPreset,
  EngineSettings,
  GeneratedImageItem,
  ImageBackendMode,
  LocalModel,
} from '../types/studio';
import {
  ALL_IMAGE_SAMPLERS,
  ALL_IMAGE_SCHEDULERS,
  combineImagePrompt,
  CUSTOM_IMAGE_API_TEMPLATES,
  enhanceImagePromptWithLlm,
  generateStudioImage,
  getEffectiveImageToken,
  isFlux1AeVaeFileName,
  isLlmOnlyDitModelName,
  isMossOrFlux2ModelName,
  isStandaloneDitModelName,
  LATEST_NOVELAI_MODELS,
  LATEST_OPENROUTER_IMAGE_MODELS,
  testImageBackendConnection,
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
import { CollapsibleBlock } from './CollapsibleBlock';
import { ComfyChairPanel } from './ComfyChairPanel';
import { ImageNodeGraph } from './ImageNodeGraph';
import { ModelHubPanel } from './ModelHubPanel';
import { NumericInput } from './NumericInput';

interface ImageStudioViewProps {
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

type StudioWorkspaceTab = 'simple' | 'graph' | 'hub' | 'comfychair';

const BACKEND_MODES: Array<{ id: ImageBackendMode; label: string }> = [
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'novelai', label: 'NovelAI V5' },
  { id: 'sd_native', label: '온디바이스 SD.cpp' },
  { id: 'forge', label: 'WebUI Forge' },
  { id: 'comfyui', label: 'ComfyUI' },
  { id: 'custom_api', label: '기타 (직접 입력)' },
];

const ASPECT_PRESETS: Array<{ label: string; w: number; h: number }> = [
  { label: '1:1 (1024×1024)', w: 1024, h: 1024 },
  { label: '3:4 (768×1024)', w: 768, h: 1024 },
  { label: '4:3 (1024×768)', w: 1024, h: 768 },
  { label: '2:3 (832×1216)', w: 832, h: 1216 },
  { label: '9:16 (576×1024)', w: 576, h: 1024 },
  { label: '16:9 (1024×576)', w: 1024, h: 576 },
];

export const ImageStudioView: React.FC<ImageStudioViewProps> = ({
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
  const [workspaceTab, setWorkspaceTab] = useState<StudioWorkspaceTab>('simple');
  const prompt = settings.imgPositivePrompt || '';
  const setPrompt = (next: string) => onUpdateSettings({ imgPositivePrompt: next });
  const [initImage, setInitImage] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [lifecycleStatus, setLifecycleStatus] = useState<string | null>(null);
  const [showLegacyEncoders, setShowLegacyEncoders] = useState(false);
  const [enhancing, setEnhancing] = useState<'natural' | 'danbooru' | null>(null);
  const [probing, setProbing] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [dynamicSamplers, setDynamicSamplers] = useState<string[]>([]);
  const [dynamicSchedulers, setDynamicSchedulers] = useState<string[]>([]);
  const [probeNotice, setProbeNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [activeImage, setActiveImage] = useState<GeneratedImageItem | null>(null);
  const [lightboxItem, setLightboxItem] = useState<GeneratedImageItem | null>(null);
  const [targetCharId, setTargetCharId] = useState<string>(
    activeCharId || characters[0]?.id || ''
  );
  const [assetLabelInput, setAssetLabelInput] = useState('smile');

  const [newPresetName, setNewPresetName] = useState('');
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

  const [openBlocks, setOpenBlocks] = useState({
    backend: true,
    sdCompanions: true,
    sdAdvanced: false,
    resolution: true,
    sampling: true,
    img2img: false,
  });

  const abortRef = useRef<AbortController | null>(null);
  const refImgInputRef = useRef<HTMLInputElement>(null);

  useOverlayBackHandler(Boolean(lightboxItem), () => setLightboxItem(null));

  const allOpen = Object.values(openBlocks).every(Boolean);
  const toggleAllBlocks = () => {
    const next = !allOpen;
    setOpenBlocks({
      backend: next,
      sdCompanions: next,
      sdAdvanced: next,
      resolution: next,
      sampling: next,
      img2img: next,
    });
  };

  // Show ALL registered local files in companion slots so users can pick any .safetensors/.gguf without restrictive filtering
  const allLocalFiles = useMemo(
    () => models.filter((m) => Boolean(m.filePath)),
    [models]
  );

  const localImageModels = useMemo(
    () =>
      allLocalFiles.filter(
        (m) =>
          m.category === 'image' ||
          /\.(safetensors|ckpt|gguf)$/i.test(m.fileName)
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

  const activeModelNeedsCompanions = Boolean(
    settings.imageBackend === 'sd_native' &&
      activeLocalImageModel &&
      (settings.sdNativeUseStandaloneDiffusion ||
        isStandaloneDitModelName(activeLocalImageModel.fileName))
  );

  const isLlmOnlyModel = Boolean(
    activeLocalImageModel && isLlmOnlyDitModelName(activeLocalImageModel.fileName)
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

  const missingDitCompanion =
    activeModelNeedsCompanions &&
    !settings.sdNativeLlmEncoderId &&
    !settings.sdNativeT5xxlId &&
    !settings.sdNativeClipLId;

  const refreshNativeStatus = useCallback(async () => {
    if (!isNative) return;
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore outside native
    }
  }, [isNative]);

  useEffect(() => {
    void refreshNativeStatus();
    let mounted = true;
    void loadGalleryImagesFromIdb().then((items) => {
      if (!mounted) return;
      setGallery(items);
      if (items.length > 0) {
        setActiveImage(items[0]);
      }
    });
    return () => {
      mounted = false;
    };
  }, [refreshNativeStatus]);

  useEffect(() => {
    if (activeCharId && !targetCharId) {
      setTargetCharId(activeCharId);
    }
  }, [activeCharId, targetCharId]);

  const showTempNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => {
      setActionNotice((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handlePickSlotFile = async (
    slot: 'image' | 'vae' | 'llm' | 't5xxl' | 'clip_l' | 'clip_g' | 'tokenizer' | 'lora'
  ) => {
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
        (m) => m.filePath === picked.path || m.fileName.toLowerCase() === picked.name.toLowerCase()
      );
      let modelId = existing?.id || '';
      if (!existing) {
        modelId = `picked-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const lower = picked.name.toLowerCase();
        const category: LocalModel['category'] =
          slot === 'vae'
            ? 'vae'
            : slot === 'lora'
              ? 'lora'
              : slot === 'image'
                ? 'image'
                : 'encoder';
        onAddModel({
          id: modelId,
          name: picked.name.replace(/\.(safetensors|gguf|ckpt|json)$/i, ''),
          fileName: picked.name,
          filePath: picked.path,
          category,
          format: lower.endsWith('.gguf') ? 'GGUF' : lower.endsWith('.ckpt') ? 'CKPT' : 'SAFETENSORS',
          engine: 'sd.cpp',
          baseArch: isStandaloneDitModelName(picked.name) ? 'MOSS' : 'SDXL / Illustrious',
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
      if (msg && !msg.includes('취소')) {
        setErrorMsg(msg);
      }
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
        if (settings.imageBackend === 'forge' && !settings.forgeModelName && res.models[0]) {
          onUpdateSettings({ forgeModelName: res.models[0] });
        }
        if (settings.imageBackend === 'comfyui' && !settings.comfyModelName && res.models[0]) {
          onUpdateSettings({ comfyModelName: res.models[0] });
        }
      }
      if (res.samplers && res.samplers.length > 0) {
        setDynamicSamplers(res.samplers);
      }
      if (res.schedulers && res.schedulers.length > 0) {
        setDynamicSchedulers(res.schedulers);
      }
      if (res.ok) {
        setProbeNotice(`${res.message} (${res.latencyMs}ms)`);
      } else {
        setErrorMsg(res.message);
      }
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
          style === 'danbooru'
            ? '공유 LLM으로 영문 Danbooru 태그 변환을 완료했습니다.'
            : '공유 LLM으로 영문 상세 묘사 프롬프트 변환을 완료했습니다.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '프롬프트 변환 실패 — [API · 설정]에서 공유 LLM 연결을 확인해 주세요.'
      );
    } finally {
      setEnhancing(null);
    }
  };

  const appendGeneratedImage = (created: GeneratedImageItem) => {
    setActiveImage(created);
    setGallery((prev) => [created, ...prev].slice(0, 120));
    void saveGalleryImageToIdb(created);
  };

  const handleGenerate = async () => {
    const finalCombinedPrompt = combineImagePrompt(settings.imgPromptPrefix || '', prompt);
    if (!finalCombinedPrompt) {
      setErrorMsg('프리픽스 또는 생성할 장면·캐릭터 프롬프트를 입력해 주세요.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setLifecycleStatus(
      settings.imageBackend === 'sd_native' && isNative
        ? '이미지 모델 자동 로드 준비 중...'
        : '이미지 생성 중...'
    );
    setErrorMsg(null);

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
          }),
        {
          onStatus: (msg) => setLifecycleStatus(msg),
          keepLoaded: false,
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
        setProbeNotice('이미지 생성이 취소되었습니다.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : '이미지 생성 중 오류가 발생했습니다.'
        );
      }
      await refreshNativeStatus();
    } finally {
      setGenerating(false);
      setLifecycleStatus(null);
      abortRef.current = null;
    }
  };

  const handleUploadInitImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setInitImage(reader.result);
        setOpenBlocks((p) => ({ ...p, img2img: true }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCustomImagePreset = () => {
    const cleanUrl = settings.customImageApiUrl.trim();
    if (!cleanUrl) {
      setErrorMsg('[API · 설정]에서 커스텀 API 엔드포인트 URL을 먼저 입력해 주세요.');
      return;
    }
    const label =
      newPresetName.trim() ||
      cleanUrl.replace(/^https?:\/\//, '').split('/')[0] ||
      '커스텀 API';
    const item: CustomApiEndpointPreset = {
      id: `cimg-${Date.now()}`,
      name: label,
      baseUrl: cleanUrl,
      modelName: settings.customImageApiModel.trim(),
      protocol: settings.customImageApiProtocol,
      extraHeadersJson: settings.customImageExtraHeadersJson.trim(),
    };
    onUpdateSettings({
      customImageApiPresets: [item, ...(settings.customImageApiPresets || [])],
    });
    setNewPresetName('');
    showTempNotice(`커스텀 이미지 API 프리셋 '${label}' 저장 완료`);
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
    showTempNotice('생성 이미지 갤러리를 모두 비웠습니다.');
  };

  const activeTokenConfigured = Boolean(getEffectiveImageToken(settings));

  const mergedSamplerOptions = useMemo(() => {
    const baseValues = new Set(ALL_IMAGE_SAMPLERS.map((s) => s.value.toLowerCase()));
    const extras = dynamicSamplers
      .filter((name) => !baseValues.has(name.toLowerCase()))
      .map((name) => ({ value: name, label: `${name} (서버 감지)` }));
    return [...ALL_IMAGE_SAMPLERS, ...extras];
  }, [dynamicSamplers]);

  const mergedSchedulerOptions = useMemo(() => {
    const baseValues = new Set(ALL_IMAGE_SCHEDULERS.map((s) => s.value.toLowerCase()));
    const extras = dynamicSchedulers
      .filter((name) => !baseValues.has(name.toLowerCase()))
      .map((name) => ({ value: name, label: `${name} (서버 감지)` }));
    return [...ALL_IMAGE_SCHEDULERS, ...extras];
  }, [dynamicSchedulers]);

  const numInputClass =
    'w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  const inputClass =
    'w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={refImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleUploadInitImage}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 sm:py-6 pb-14 space-y-4">
        {/* Page Header + 4-Mode Nightmare / ComfyChair Workspace Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              이미지 생성 스튜디오
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              온디바이스 SD.cpp (MOSS · FLUX.2 · Z-Image · SDXL) · 노드 그래프 · GGUF 양자화 · ComfyUI PC 원격
            </p>
          </div>

          <div className="flex items-center gap-2">
            {workspaceTab === 'simple' && (
              <button
                type="button"
                onClick={toggleAllBlocks}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
              >
                {allOpen ? (
                  <>
                    <ChevronsDownUp className="w-3.5 h-3.5" />
                    접기
                  </>
                ) : (
                  <>
                    <ChevronsUpDown className="w-3.5 h-3.5" />
                    펼치기
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettingsApp}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs font-medium text-[#3B9EFF] hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              API 키 설정
            </button>
          </div>
        </div>

        {/* Workspace Mode Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/75 dark:bg-[#151822] overflow-x-auto">
          {(
            [
              { id: 'simple', label: '간편 생성' },
              { id: 'graph', label: '노드 그래프' },
              { id: 'hub', label: '모델 · LoRA · GGUF 변환' },
              { id: 'comfychair', label: 'ComfyUI PC 원격' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setWorkspaceTab(t.id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                workspaceTab === t.id
                  ? 'bg-white dark:bg-[#232836] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* MODE 2: Nightmare Touch Node Graph */}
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
              showTempNotice('노드 그래프를 ComfyUI PC 워크플로우 JSON으로 내보냈습니다.');
            }}
            generating={generating}
            lifecycleStatus={lifecycleStatus}
            sdRunning={Boolean(engineStatus?.sdRunning)}
          />
        )}

        {/* MODE 3: Nightmare Model / LoRA Hub & On-Device GGUF/LiteRT Converter */}
        {workspaceTab === 'hub' && (
          <ModelHubPanel
            settings={settings}
            models={models}
            onAddModel={onAddModel}
            onUpdateSettings={onUpdateSettings}
            onOpenSettingsApp={onOpenSettingsApp}
          />
        )}

        {/* MODE 4: ComfyChair PC Workflow Runner & Auto-Installer */}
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

        {/* MODE 1: Simple Studio + Output Canvas & Gallery */}
        {workspaceTab === 'simple' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT COLUMN */}
            <div className="lg:col-span-5 space-y-4">
              {/* Prompt Composer (Prefix + Positive + Negative — ALL auto-saved) */}
              <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-3.5">
                {/* Prefix Prompt (Style / Quality — always remembered) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      프리픽스 프롬프트 (Prefix · 공통 화풍/품질)
                    </label>
                    <span className="text-[11px] text-slate-400">자동 기억됨</span>
                  </div>
                  <textarea
                    rows={2}
                    value={settings.imgPromptPrefix || ''}
                    onChange={(e) => onUpdateSettings({ imgPromptPrefix: e.target.value })}
                    placeholder="예: masterpiece, best quality, anime illustration, soft cinematic lighting (항상 앞부분에 자동 결합)"
                    className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    포지티브 프롬프트 (장면 · 캐릭터 묘사)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={Boolean(enhancing) || !prompt.trim()}
                      onClick={() => void handleEnhancePrompt('natural')}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Wand2 className={`w-3 h-3 text-[#3B9EFF] ${enhancing === 'natural' ? 'animate-spin' : ''}`} />
                      영문 묘사 변환
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(enhancing) || !prompt.trim()}
                      onClick={() => void handleEnhancePrompt('danbooru')}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Wand2 className={`w-3 h-3 text-[#3B9EFF] ${enhancing === 'danbooru' ? 'animate-spin' : ''}`} />
                      태그 변환
                    </button>
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="한글로 묘사 후 [영문 묘사 변환 / 태그 변환]을 누르거나, 영문 프롬프트·태그를 직접 입력하세요..."
                  className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF] leading-relaxed"
                />

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    네거티브 프롬프트 (제외할 요소)
                  </label>
                  <textarea
                    rows={2}
                    value={settings.imgNegativePrompt}
                    onChange={(e) => onUpdateSettings({ imgNegativePrompt: e.target.value })}
                    placeholder="lowres, bad anatomy, blurry..."
                    className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  {generating ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="flex-1 min-h-[48px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Square className="w-4 h-4" />
                      {lifecycleStatus || '생성 중단'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleGenerate()}
                      className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                    >
                      <Play className="w-4 h-4" />
                      이미지 생성 ({settings.imgWidth}×{settings.imgHeight})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => refImgInputRef.current?.click()}
                    className={`min-h-[48px] px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                      initImage
                        ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF]'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]'
                    }`}
                  >
                    <ImagePlus className="w-4 h-4" />
                    {initImage ? '참조됨' : '참조 이미지'}
                  </button>
                </div>

                {actionNotice && (
                  <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 break-words">{actionNotice}</span>
                  </div>
                )}

                {errorMsg && (
                  <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2 overflow-hidden">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="leading-relaxed min-w-0 break-words [overflow-wrap:anywhere]">
                        {errorMsg}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setErrorMsg(null)}
                      className="text-rose-500 hover:underline shrink-0 whitespace-nowrap"
                    >
                      닫기
                    </button>
                  </div>
                )}
              </section>

              {/* Block 1: Backend & Model Selection (NO API KEY INPUTS — centralized in API · 설정) */}
              <CollapsibleBlock
                title="이미지 엔진 · 모델 선택"
                subtitle={
                  BACKEND_MODES.find((b) => b.id === settings.imageBackend)?.label ||
                  settings.imageBackend
                }
                open={openBlocks.backend}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, backend: v }))}
              >
                <div className="space-y-4 pt-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {BACKEND_MODES.map((mode) => {
                      const active = settings.imageBackend === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => {
                            setProbeNotice(null);
                            setErrorMsg(null);
                            onUpdateSettings({ imageBackend: mode.id });
                          }}
                          className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                              : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300 hover:border-[#3B9EFF]/60'
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Saved Key Status Banner (Non-SD.cpp APIs) */}
                  {settings.imageBackend !== 'sd_native' && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] text-xs">
                      <span className="text-slate-600 dark:text-slate-300 truncate">
                        {activeTokenConfigured
                          ? '저장된 API 키 연결됨 (설정에서 관리 중)'
                          : 'API 키 미등록 — 설정에서 키를 저장해 주세요'}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenSettingsApp}
                        className="text-[#3B9EFF] font-semibold hover:underline whitespace-nowrap shrink-0"
                      >
                        API 키 관리
                      </button>
                    </div>
                  )}

                  {/* OpenRouter */}
                  {settings.imageBackend === 'openrouter' && (
                    <div className="space-y-2.5">
                      <select
                        value={
                          LATEST_OPENROUTER_IMAGE_MODELS.some(
                            (m) => m.id === settings.openRouterImageModel
                          ) || fetchedModels.includes(settings.openRouterImageModel)
                            ? settings.openRouterImageModel
                            : '__custom__'
                        }
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            onUpdateSettings({ openRouterImageModel: e.target.value });
                          }
                        }}
                        className={inputClass}
                      >
                        <optgroup label="2026 최신 이미지 모델">
                          {LATEST_OPENROUTER_IMAGE_MODELS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </optgroup>
                        {fetchedModels.length > 0 && (
                          <optgroup label={`실시간 조회된 모델 (${fetchedModels.length}개)`}>
                            {fetchedModels.map((id) => (
                              <option key={id} value={id}>
                                {id}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <option value="__custom__">기타 모델 ID 직접 입력</option>
                      </select>
                      <input
                        type="text"
                        value={settings.openRouterImageModel}
                        onChange={(e) =>
                          onUpdateSettings({ openRouterImageModel: e.target.value })
                        }
                        placeholder="모델 ID 직접 입력"
                        className={numInputClass}
                      />
                    </div>
                  )}

                  {/* NovelAI V5 */}
                  {settings.imageBackend === 'novelai' && (
                    <div className="space-y-2.5">
                      <select
                        value={
                          LATEST_NOVELAI_MODELS.some((m) => m.id === settings.novelAiModel)
                            ? settings.novelAiModel
                            : '__custom__'
                        }
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            onUpdateSettings({ novelAiModel: e.target.value });
                          }
                        }}
                        className={inputClass}
                      >
                        {LATEST_NOVELAI_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                        <option value="__custom__">기타 모델명 직접 입력</option>
                      </select>
                      <input
                        type="text"
                        value={settings.novelAiModel}
                        onChange={(e) => onUpdateSettings({ novelAiModel: e.target.value })}
                        placeholder="nai-diffusion-5-full"
                        className={numInputClass}
                      />
                    </div>
                  )}

                  {/* On-Device stable-diffusion.cpp (Automatic On-Demand Load → Generate → Auto-Unload) */}
                  {settings.imageBackend === 'sd_native' && (
                    <div className="space-y-3">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#252A35] text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            온디바이스 SD.cpp · 자동 로드/해제
                          </span>
                          <button
                            type="button"
                            onClick={() => setWorkspaceTab('graph')}
                            className="text-[11px] font-semibold text-[#3B9EFF] hover:underline flex items-center gap-1"
                          >
                            <Layers className="w-3 h-3" />
                            노드 그래프 보기
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          별도 서버 시작 버튼 없이 [이미지 생성]을 누르면 선택한 모델·인코더·VAE를 자동으로 로드하고, 생성 완료 즉시 메모리를 해제합니다.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            메인 모델 ({localImageModels.length}개 등록)
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handlePickSlotFile('image')}
                              className="text-xs font-semibold text-[#3B9EFF] hover:underline"
                            >
                              파일 선택
                            </button>
                            <button
                              type="button"
                              onClick={onOpenModelsApp}
                              className="text-xs text-slate-500 hover:underline"
                            >
                              전체 스캔
                            </button>
                          </div>
                        </div>
                        <select
                          value={settings.activeLocalImageModelId}
                          onChange={(e) => {
                            const chosen = localImageModels.find((m) => m.id === e.target.value);
                            onUpdateSettings({
                              activeLocalImageModelId: e.target.value,
                              ...(chosen
                                ? {
                                    sdNativeUseStandaloneDiffusion: isStandaloneDitModelName(
                                      chosen.fileName
                                    ),
                                  }
                                : {}),
                            });
                          }}
                          className={inputClass}
                        >
                          {localImageModels.length === 0 && (
                            <option value="">등록된 로컬 이미지 모델 없음</option>
                          )}
                          {localImageModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                            </option>
                          ))}
                        </select>
                      </div>

                      {hasIncompatibleMossVae && (
                        <div className="p-3 rounded-xl border border-rose-500/45 bg-rose-500/10 text-xs text-rose-800 dark:text-rose-200 space-y-1.5">
                          <p className="font-semibold flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                            MOSS / FLUX.2 VAE 불일치 감지 ({selectedVaeModel?.fileName})
                          </p>
                          <p className="leading-relaxed opacity-90">
                            MOSS-Image · FLUX.2는 기존 FLUX.1용 <strong>ae.safetensors(16ch)</strong>가 아니라 32채널 <strong>flux2-vae.safetensors</strong>가 필요합니다.
                          </p>
                          <button
                            type="button"
                            onClick={() => setWorkspaceTab('hub')}
                            className="text-xs font-semibold text-[#3B9EFF] hover:underline"
                          >
                            MOSS / FLUX.2 전용 VAE (flux2-vae) 바로 받기 →
                          </button>
                        </div>
                      )}

                      {missingDitCompanion && (
                        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 space-y-1.5">
                          <p className="font-semibold flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            MOSS / DiT 단독 모델 — Text Encoder &amp; VAE 지정 필요
                          </p>
                          <p className="leading-relaxed opacity-90">
                            아래 <strong>[Text Encoder · VAE · Tokenizer]</strong> 블록에서 LLM 텍스트 인코더와 전용 VAE를 선택하거나, [모델 · LoRA · GGUF 변환] 탭에서 바로 받으세요.
                          </p>
                          <button
                            type="button"
                            onClick={() => setWorkspaceTab('hub')}
                            className="text-xs font-semibold text-[#3B9EFF] hover:underline"
                          >
                            필수 인코더 · VAE · Tokenizer 바로 받기 →
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* WebUI Forge */}
                  {settings.imageBackend === 'forge' && (
                    <div className="space-y-2.5">
                      {fetchedModels.length > 0 && (
                        <select
                          value={settings.forgeModelName}
                          onChange={(e) => onUpdateSettings({ forgeModelName: e.target.value })}
                          className={inputClass}
                        >
                          <option value="">서버 현재 모델 유지</option>
                          {fetchedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={settings.forgeModelName}
                        onChange={(e) => onUpdateSettings({ forgeModelName: e.target.value })}
                        placeholder="체크포인트 이름 (비워두면 서버 현재 모델 사용)"
                        className={numInputClass}
                      />
                    </div>
                  )}

                  {/* ComfyUI */}
                  {settings.imageBackend === 'comfyui' && (
                    <div className="space-y-2.5">
                      {fetchedModels.length > 0 && (
                        <select
                          value={settings.comfyModelName}
                          onChange={(e) => onUpdateSettings({ comfyModelName: e.target.value })}
                          className={inputClass}
                        >
                          {fetchedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={settings.comfyModelName}
                        onChange={(e) => onUpdateSettings({ comfyModelName: e.target.value })}
                        placeholder="체크포인트 파일명 (예: illustriousXL_v20.safetensors)"
                        className={numInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('comfychair')}
                        className="w-full min-h-[38px] px-3 rounded-xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold"
                      >
                        JSON 워크플로우 · 누락 노드/모델 자동설치 열기 →
                      </button>
                    </div>
                  )}

                  {/* Custom ("기타") API */}
                  {settings.imageBackend === 'custom_api' && (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {CUSTOM_IMAGE_API_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                customImageApiUrl: tpl.url,
                                customImageApiProtocol: tpl.protocol,
                                ...(tpl.sampleModel ? { customImageApiModel: tpl.sampleModel } : {}),
                              })
                            }
                            className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>

                      {(settings.customImageApiPresets || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {settings.customImageApiPresets.map((cp) => (
                            <div
                              key={cp.id}
                              className="inline-flex items-center rounded-lg border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({
                                    customImageApiUrl: cp.baseUrl,
                                    customImageApiModel: cp.modelName,
                                    customImageApiProtocol: cp.protocol || 'openai_images',
                                    customImageExtraHeadersJson: cp.extraHeadersJson || '',
                                  })
                                }
                                className="min-h-[30px] px-2.5 text-[11px] font-semibold text-[#3B9EFF]"
                              >
                                {cp.name}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({
                                    customImageApiPresets: (settings.customImageApiPresets || []).filter(
                                      (p) => p.id !== cp.id
                                    ),
                                  })
                                }
                                className="px-1.5 text-slate-400 hover:text-rose-500"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <input
                        type="url"
                        value={settings.customImageApiUrl}
                        onChange={(e) => onUpdateSettings({ customImageApiUrl: e.target.value })}
                        placeholder="커스텀 API 엔드포인트 URL"
                        className={numInputClass}
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newPresetName}
                          onChange={(e) => setNewPresetName(e.target.value)}
                          placeholder="프리셋 이름 저장"
                          className={numInputClass}
                        />
                        <button
                          type="button"
                          onClick={handleSaveCustomImagePreset}
                          className="min-h-[40px] px-3 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          저장
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Probe Connection Button */}
                  <button
                    type="button"
                    disabled={probing}
                    onClick={() => void handleProbeBackend()}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[#3B9EFF] ${probing ? 'animate-spin' : ''}`} />
                    {probing ? '연결 · 모델/샘플러 조회 중...' : '연결 확인 · 모델/샘플러 목록 동기화'}
                  </button>

                  {probeNotice && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <Check className="w-4 h-4 shrink-0" />
                      <span>{probeNotice}</span>
                    </div>
                  )}
                </div>
              </CollapsibleBlock>

              {/* Block 1B: On-Device SD.cpp Companion Encoders, VAE, Tokenizer & Hardware Acceleration */}
              {settings.imageBackend === 'sd_native' && (
                <CollapsibleBlock
                  title="Text Encoder · VAE · Tokenizer · 가속 설정"
                  subtitle={`양자화:${settings.sdNativeWeightType.toUpperCase()} · FA:${settings.sdNativeFlashAttn.toUpperCase()} · LoRA:${(settings.activeLoras || []).length}개`}
                  open={openBlocks.sdCompanions}
                  onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sdCompanions: v }))}
                >
                  <div className="space-y-3 pt-2">
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                      <div>
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          단독 DiT 모델 모드 (--diffusion-model)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          MOSS-Image · Anima · FLUX.2 · Z-Image · Qwen-Image 체크포인트용
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.sdNativeUseStandaloneDiffusion}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeUseStandaloneDiffusion: e.target.checked })
                        }
                        className="w-4 h-4 accent-[#3B9EFF]"
                      />
                    </label>

                    {/* LLM Text Encoder (--llm) */}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        LLM 텍스트 인코더 (--llm · MOSS / Qwen3 / Anima / Z-Image / FLUX.2)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={settings.sdNativeLlmEncoderId}
                          onChange={(e) =>
                            onUpdateSettings({ sdNativeLlmEncoderId: e.target.value })
                          }
                          className={numInputClass}
                        >
                          <option value="">미지정</option>
                          {allLocalFiles.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fileName}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handlePickSlotFile('llm')}
                          className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* External VAE (--vae) */}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        외부 VAE (--vae · MOSS/FLUX.2는 flux2-vae.safetensors 필수)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={settings.sdNativeVaeModelId}
                          onChange={(e) =>
                            onUpdateSettings({ sdNativeVaeModelId: e.target.value })
                          }
                          className={numInputClass}
                        >
                          <option value="">체크포인트 내장 VAE 사용</option>
                          {allLocalFiles.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fileName}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handlePickSlotFile('vae')}
                          className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* External Tokenizer (--tokenizer) & Flow Shift */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          외부 Tokenizer (--tokenizer · MOSS 필수)
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={settings.sdNativeTokenizerPath}
                            onChange={(e) =>
                              onUpdateSettings({ sdNativeTokenizerPath: e.target.value })
                            }
                            placeholder="tokenizer.json 경로"
                            className={numInputClass}
                          />
                          <button
                            type="button"
                            onClick={() => void handlePickSlotFile('tokenizer')}
                            className="min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-[#2A303D] text-[#3B9EFF] shrink-0"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">
                          실시간 양자화 가속 (--type)
                        </label>
                        <select
                          value={settings.sdNativeWeightType}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativeWeightType: e.target.value as EngineSettings['sdNativeWeightType'],
                            })
                          }
                          className={numInputClass}
                        >
                          <option value="auto">기본값 (모델 원본)</option>
                          <option value="q4_0">Q4_0 (최대 압축 · 모바일 추천)</option>
                          <option value="q4_k">Q4_K (RAM ~70%↓)</option>
                          <option value="q4_1">Q4_1</option>
                          <option value="iq4_xs">IQ4_XS</option>
                          <option value="iq4_nl">IQ4_NL</option>
                          <option value="q5_k">Q5_K (RAM ~62%↓)</option>
                          <option value="q5_0">Q5_0</option>
                          <option value="q5_1">Q5_1</option>
                          <option value="q6_k">Q6_K</option>
                          <option value="q8_0">Q8_0 (RAM ~50%↓ 고화질)</option>
                          <option value="q3_k">Q3_K</option>
                          <option value="q2_k">Q2_K</option>
                          <option value="f8_e4m3">FP8 (E4M3)</option>
                          <option value="f8_e5m2">FP8 (E5M2)</option>
                          <option value="bf16">BF16</option>
                          <option value="f16">F16</option>
                          <option value="f32">F32</option>
                        </select>
                      </div>
                    </div>

                    {/* T5XXL + CLIP-L + CLIP-G: folded automatically for MOSS / LLM-only DiT models */}
                    {isLlmOnlyModel && !showLegacyEncoders ? (
                      <button
                        type="button"
                        onClick={() => setShowLegacyEncoders(true)}
                        className="w-full min-h-[36px] px-3 rounded-xl border border-dashed border-slate-300 dark:border-[#2A303D] text-[11px] text-slate-500 dark:text-slate-400 hover:border-[#3B9EFF] hover:text-[#3B9EFF] text-left"
                      >
                        MOSS / LLM DiT 모델은 T5-XXL · CLIP-L · CLIP-G가 필요 없습니다 (FLUX.1 / SD3.5용 슬롯 펼치기)
                      </button>
                    ) : (
                      <div className="space-y-2">
                        {isLlmOnlyModel && (
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>FLUX.1 · SD3.5 · SDXL 전용 보조 인코더 (MOSS는 미지정 권장)</span>
                            <button
                              type="button"
                              onClick={() => setShowLegacyEncoders(false)}
                              className="text-[#3B9EFF] hover:underline"
                            >
                              숨기기
                            </button>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="space-y-1">
                            <label className="block text-[11px] text-slate-500">
                              T5-XXL (--t5xxl)
                            </label>
                            <div className="flex items-center gap-1">
                              <select
                                value={settings.sdNativeT5xxlId}
                                onChange={(e) => onUpdateSettings({ sdNativeT5xxlId: e.target.value })}
                                className={numInputClass}
                              >
                                <option value="">미지정</option>
                                {allLocalFiles.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.fileName}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handlePickSlotFile('t5xxl')}
                                className="min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-[#2A303D] text-[#3B9EFF] shrink-0"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] text-slate-500">
                              CLIP-L (--clip_l)
                            </label>
                            <div className="flex items-center gap-1">
                              <select
                                value={settings.sdNativeClipLId}
                                onChange={(e) => onUpdateSettings({ sdNativeClipLId: e.target.value })}
                                className={numInputClass}
                              >
                                <option value="">미지정</option>
                                {allLocalFiles.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.fileName}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handlePickSlotFile('clip_l')}
                                className="min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-[#2A303D] text-[#3B9EFF] shrink-0"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] text-slate-500">
                              CLIP-G (--clip_g)
                            </label>
                            <div className="flex items-center gap-1">
                              <select
                                value={settings.sdNativeClipGId}
                                onChange={(e) => onUpdateSettings({ sdNativeClipGId: e.target.value })}
                                className={numInputClass}
                              >
                                <option value="">미지정</option>
                                {allLocalFiles.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.fileName}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handlePickSlotFile('clip_g')}
                                className="min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-[#2A303D] text-[#3B9EFF] shrink-0"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Acceleration Toggles */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>VAE 타일링 (RAM 절약)</span>
                        <input
                          type="checkbox"
                          checked={settings.sdNativeVaeTiling}
                          onChange={(e) => onUpdateSettings({ sdNativeVaeTiling: e.target.checked })}
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>CPU 오프로드</span>
                        <input
                          type="checkbox"
                          checked={settings.sdNativeOffloadCpu}
                          onChange={(e) => onUpdateSettings({ sdNativeOffloadCpu: e.target.checked })}
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>Diffusion FA 가속</span>
                        <input
                          type="checkbox"
                          checked={settings.sdNativeDiffusionFa}
                          onChange={(e) => onUpdateSettings({ sdNativeDiffusionFa: e.target.checked })}
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>인코더 CPU 분리</span>
                        <input
                          type="checkbox"
                          checked={settings.sdNativeClipOnCpu}
                          onChange={(e) => onUpdateSettings({ sdNativeClipOnCpu: e.target.checked })}
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                    </div>
                  </div>
                </CollapsibleBlock>
              )}

              {/* Block 1C: Local Dream-Grade SD.cpp Advanced Options (LoRA · Step Cache · SLG · Precision · Extra CLI) */}
              {settings.imageBackend === 'sd_native' && (
                <CollapsibleBlock
                  title="고급 모델 · LoRA · Step Cache · SLG (SD.cpp)"
                  subtitle={`LoRA ${(settings.activeLoras || []).length}개 (${settings.sdNativeLoraApplyMode}) · Cache:${settings.sdNativeStepCacheMode || 'default'}`}
                  open={openBlocks.sdAdvanced}
                  onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sdAdvanced: v }))}
                >
                  <div className="space-y-4 pt-2">
                    {/* LoRAs & Apply Mode */}
                    <div className="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          LoRA 어댑터 ({(settings.activeLoras || []).length}개)
                        </span>
                        <button
                          type="button"
                          onClick={() => void handlePickSlotFile('lora')}
                          className="min-h-[30px] px-2.5 rounded-lg border border-[#3B9EFF]/50 text-[11px] font-semibold text-[#3B9EFF] hover:bg-[#3B9EFF]/10"
                        >
                          + LoRA 추가
                        </button>
                      </div>

                      {(settings.activeLoras || []).length > 0 && (
                        <div className="space-y-2">
                          {(settings.activeLoras || []).map((lora) => (
                            <div
                              key={lora.id}
                              className="flex items-center gap-2 text-xs bg-white dark:bg-[#12141A] px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#252A35]"
                            >
                              <span className="font-mono truncate flex-1 text-slate-700 dark:text-slate-200">
                                {lora.name}
                              </span>
                              <input
                                type="range"
                                min={-1}
                                max={2}
                                step={0.05}
                                value={lora.weight}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    activeLoras: (settings.activeLoras || []).map((item) =>
                                      item.id === lora.id
                                        ? { ...item, weight: Number(e.target.value) }
                                        : item
                                    ),
                                  })
                                }
                                className="w-20 accent-[#3B9EFF]"
                              />
                              <span className="font-mono text-[11px] w-9 text-right tabular-nums text-[#3B9EFF]">
                                {lora.weight.toFixed(2)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({
                                    activeLoras: (settings.activeLoras || []).filter(
                                      (item) => item.id !== lora.id
                                    ),
                                  })
                                }
                                className="text-slate-400 hover:text-rose-500 p-0.5"
                                aria-label="LoRA 제거"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1 pt-1">
                        <label className="block text-[11px] text-slate-500">
                          LoRA Apply Mode (--lora-apply-mode)
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(['auto', 'immediately', 'at_runtime'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => onUpdateSettings({ sdNativeLoraApplyMode: mode })}
                              className={`min-h-[32px] rounded-lg border text-[11px] font-mono transition-colors ${
                                settings.sdNativeLoraApplyMode === mode
                                  ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF] font-semibold'
                                  : 'border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Step Cache (DiT Acceleration) */}
                    <div className="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920]">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Step Cache 고속 추론 (--cache-mode · DiT 속도 향상)
                      </p>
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
                            className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-mono transition-colors ${
                              (settings.sdNativeStepCacheMode || 'default') === mode
                                ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF] font-semibold'
                                : 'border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {mode === 'default' ? '기본값' : mode}
                          </button>
                        ))}
                      </div>
                      {settings.sdNativeStepCacheMode &&
                        settings.sdNativeStepCacheMode !== 'default' &&
                        settings.sdNativeStepCacheMode !== 'disabled' && (
                          <div className="grid grid-cols-3 gap-2 pt-1">
                            <div className="space-y-1">
                              <label className="block text-[11px] text-slate-500">Threshold</label>
                              <NumericInput
                                value={settings.sdNativeStepCacheThreshold ?? 0.15}
                                allowFloat
                                min={0.01}
                                max={1}
                                fallbackOnEmpty={0.15}
                                onChange={(v) => onUpdateSettings({ sdNativeStepCacheThreshold: v })}
                                className={numInputClass}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11px] text-slate-500">Start %</label>
                              <NumericInput
                                value={settings.sdNativeStepCacheStart ?? 0.15}
                                allowFloat
                                min={0}
                                max={1}
                                fallbackOnEmpty={0.15}
                                onChange={(v) => onUpdateSettings({ sdNativeStepCacheStart: v })}
                                className={numInputClass}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11px] text-slate-500">End %</label>
                              <NumericInput
                                value={settings.sdNativeStepCacheEnd ?? 0.95}
                                allowFloat
                                min={0}
                                max={1}
                                fallbackOnEmpty={0.95}
                                onChange={(v) => onUpdateSettings({ sdNativeStepCacheEnd: v })}
                                className={numInputClass}
                              />
                            </div>
                          </div>
                        )}
                    </div>

                    {/* Advanced Sampling (Flow Shift / CLIP Skip / Eta / Custom Sigmas) */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">
                          Flow Shift (0=자동)
                        </label>
                        <NumericInput
                          value={settings.sdNativeFlowShift ?? 0}
                          allowFloat
                          min={0}
                          max={20}
                          fallbackOnEmpty={0}
                          onChange={(v) => onUpdateSettings({ sdNativeFlowShift: v })}
                          className={numInputClass}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">
                          CLIP Skip (-1=자동)
                        </label>
                        <NumericInput
                          value={settings.sdNativeClipSkip ?? -1}
                          allowMinusOne
                          min={0}
                          max={12}
                          fallbackOnEmpty={-1}
                          onChange={(v) => onUpdateSettings({ sdNativeClipSkip: v })}
                          className={numInputClass}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">
                          Eta (-1=자동)
                        </label>
                        <NumericInput
                          value={settings.sdNativeEta ?? -1}
                          allowFloat
                          allowMinusOne
                          min={0}
                          max={1}
                          fallbackOnEmpty={-1}
                          onChange={(v) => onUpdateSettings({ sdNativeEta: v })}
                          className={numInputClass}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500">
                        Custom Sigmas (쉼표 구분, 비우면 기본값)
                      </label>
                      <input
                        type="text"
                        value={settings.sdNativeCustomSigmas || ''}
                        onChange={(e) => onUpdateSettings({ sdNativeCustomSigmas: e.target.value })}
                        placeholder="예: 14.6, 8.2, 4.1, 1.5, 0.0"
                        className={numInputClass}
                      />
                    </div>

                    {/* Skip Layer Guidance (SLG) */}
                    <div className="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920]">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Skip Layer Guidance (SLG · Scale &gt; 0 시 활성)
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="space-y-1">
                          <label className="block text-[11px] text-slate-500">Layers</label>
                          <input
                            type="text"
                            value={settings.sdNativeSlgLayers || ''}
                            onChange={(e) => onUpdateSettings({ sdNativeSlgLayers: e.target.value })}
                            placeholder="7, 8, 9"
                            className={numInputClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] text-slate-500">Scale</label>
                          <NumericInput
                            value={settings.sdNativeSlgScale ?? 0}
                            allowFloat
                            min={0}
                            max={15}
                            fallbackOnEmpty={0}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgScale: v })}
                            className={numInputClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] text-slate-500">Start</label>
                          <NumericInput
                            value={settings.sdNativeSlgStart ?? 0.01}
                            allowFloat
                            min={0}
                            max={1}
                            fallbackOnEmpty={0.01}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgStart: v })}
                            className={numInputClass}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] text-slate-500">End</label>
                          <NumericInput
                            value={settings.sdNativeSlgEnd ?? 0.2}
                            allowFloat
                            min={0}
                            max={1}
                            fallbackOnEmpty={0.2}
                            onChange={(v) => onUpdateSettings({ sdNativeSlgEnd: v })}
                            className={numInputClass}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Precision, Prediction, RNG & Extra Memory Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">Prediction</label>
                        <select
                          value={settings.sdNativePrediction || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativePrediction: e.target.value as EngineSettings['sdNativePrediction'],
                            })
                          }
                          className={numInputClass}
                        >
                          <option value="auto">기본값</option>
                          <option value="eps">eps</option>
                          <option value="v">v</option>
                          <option value="edm_v">edm_v</option>
                          <option value="sd3_flow">sd3_flow</option>
                          <option value="flux_flow">flux_flow</option>
                          <option value="sefi_flow">sefi_flow</option>
                          <option value="minit2i_flow">minit2i_flow</option>
                          <option value="sensenova_u1_flow">sensenova_u1_flow</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">RNG</label>
                        <select
                          value={settings.sdNativeRng || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativeRng: e.target.value as EngineSettings['sdNativeRng'],
                            })
                          }
                          className={numInputClass}
                        >
                          <option value="auto">기본값</option>
                          <option value="std_default">std_default</option>
                          <option value="cuda">cuda</option>
                          <option value="cpu">cpu</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">VAE Tile Overlap</label>
                        <NumericInput
                          value={settings.sdNativeVaeTileOverlap ?? 0.5}
                          allowFloat
                          min={0.05}
                          max={0.95}
                          fallbackOnEmpty={0.5}
                          onChange={(v) => onUpdateSettings({ sdNativeVaeTileOverlap: v })}
                          className={numInputClass}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>VAE CPU 분리</span>
                        <input
                          type="checkbox"
                          checked={settings.sdNativeVaeOnCpu}
                          onChange={(e) => onUpdateSettings({ sdNativeVaeOnCpu: e.target.checked })}
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                      <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                        <span>Direct Conv (Diff)</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.sdNativeDiffusionConvDirect)}
                          onChange={(e) =>
                            onUpdateSettings({ sdNativeDiffusionConvDirect: e.target.checked })
                          }
                          className="accent-[#3B9EFF]"
                        />
                      </label>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500">
                        Tensor Type Rules (--tensor-type-rules)
                      </label>
                      <input
                        type="text"
                        value={settings.sdNativeTensorTypeRules || ''}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeTensorTypeRules: e.target.value })
                        }
                        placeholder="예: ^vae\\.=f16 (비우면 기본값)"
                        className={numInputClass}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500">
                        추가 모델 인자 (Extra model arguments · 자유 CLI 플래그)
                      </label>
                      <input
                        type="text"
                        value={settings.sdNativeExtraModelArgs || ''}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeExtraModelArgs: e.target.value })
                        }
                        placeholder="예: --vae-conv-direct --force-sdxl-vae-conv-scale"
                        className={numInputClass}
                      />
                    </div>
                  </div>
                </CollapsibleBlock>
              )}

              {/* Block 2: Resolution & Aspect Presets */}
              <CollapsibleBlock
                title="해상도 · 화면 비율"
                subtitle={`${settings.imgWidth} × ${settings.imgHeight}`}
                open={openBlocks.resolution}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, resolution: v }))}
              >
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {ASPECT_PRESETS.map((p) => {
                      const active = settings.imgWidth === p.w && settings.imgHeight === p.h;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => onUpdateSettings({ imgWidth: p.w, imgHeight: p.h })}
                          className={`min-h-[36px] px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF] font-semibold'
                              : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        가로 (Width)
                      </label>
                      <NumericInput
                        value={settings.imgWidth}
                        min={256}
                        max={2048}
                        fallbackOnEmpty={1024}
                        onChange={(v) => onUpdateSettings({ imgWidth: v })}
                        className={numInputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        세로 (Height)
                      </label>
                      <NumericInput
                        value={settings.imgHeight}
                        min={256}
                        max={2048}
                        fallbackOnEmpty={1024}
                        onChange={(v) => onUpdateSettings({ imgHeight: v })}
                        className={numInputClass}
                      />
                    </div>
                  </div>
                </div>
              </CollapsibleBlock>

              {/* Block 3: Full 2026 Samplers (26+) & Schedulers (21+) + Steps / CFG / Seed */}
              <CollapsibleBlock
                title="샘플러 · 스케줄러 · 스텝 · CFG · 시드"
                subtitle={`${settings.imgSampler} · ${settings.imgScheduler} · ${settings.imgSteps}스텝 · CFG ${settings.imgCfgScale}`}
                open={openBlocks.sampling}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sampling: v }))}
              >
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        스텝 (Steps)
                      </label>
                      <NumericInput
                        value={settings.imgSteps}
                        min={1}
                        max={100}
                        fallbackOnEmpty={28}
                        onChange={(v) => onUpdateSettings({ imgSteps: v })}
                        className={numInputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        CFG Scale
                      </label>
                      <NumericInput
                        value={settings.imgCfgScale}
                        allowFloat
                        min={1}
                        max={30}
                        fallbackOnEmpty={5.5}
                        onChange={(v) => onUpdateSettings({ imgCfgScale: v })}
                        className={numInputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Distilled CFG (Flux)
                      </label>
                      <NumericInput
                        value={settings.imgDistilledCfg}
                        allowFloat
                        min={1}
                        max={20}
                        fallbackOnEmpty={3.5}
                        onChange={(v) => onUpdateSettings({ imgDistilledCfg: v })}
                        className={numInputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        샘플러 ({mergedSamplerOptions.length}종)
                      </label>
                      <select
                        value={settings.imgSampler}
                        onChange={(e) => onUpdateSettings({ imgSampler: e.target.value })}
                        className={numInputClass}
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
                        스케줄러 ({mergedSchedulerOptions.length}종)
                      </label>
                      <select
                        value={settings.imgScheduler}
                        onChange={(e) => onUpdateSettings({ imgScheduler: e.target.value })}
                        className={numInputClass}
                      >
                        {mergedSchedulerOptions.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      시드 (Seed, -1 = 무작위)
                    </label>
                    <div className="flex items-center gap-2">
                      <NumericInput
                        value={settings.imgSeed}
                        allowMinusOne
                        min={0}
                        max={2147483647}
                        fallbackOnEmpty={-1}
                        onChange={(v) => onUpdateSettings({ imgSeed: v })}
                        className={numInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ imgSeed: -1 })}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap"
                      >
                        <Shuffle className="w-3.5 h-3.5 text-[#3B9EFF]" />
                        무작위
                      </button>
                    </div>
                  </div>
                </div>
              </CollapsibleBlock>

              {/* Block 4: img2img Reference */}
              <CollapsibleBlock
                title="참조 이미지 · img2img 편집"
                subtitle={initImage ? `참조 적용됨 · 강도 ${settings.imgDenoisingStrength}` : '미사용'}
                open={openBlocks.img2img}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, img2img: v }))}
              >
                <div className="space-y-3 pt-2">
                  {initImage ? (
                    <div className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21]">
                      <img
                        src={initImage}
                        alt="참조 이미지"
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-lg object-cover shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          참조 이미지 활성화됨
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInitImage(null)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-rose-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => refImgInputRef.current?.click()}
                      className="w-full min-h-[44px] px-4 rounded-xl border border-dashed border-slate-300 dark:border-[#2A303D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center justify-center gap-2"
                    >
                      <ImagePlus className="w-4 h-4 text-[#3B9EFF]" />
                      기기에서 참조 이미지 선택
                    </button>
                  )}

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      변형 강도 (Denoising Strength, 0.1 ~ 1.0)
                    </label>
                    <NumericInput
                      value={settings.imgDenoisingStrength}
                      allowFloat
                      min={0.05}
                      max={1.0}
                      fallbackOnEmpty={0.65}
                      onChange={(v) => onUpdateSettings({ imgDenoisingStrength: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
              </CollapsibleBlock>
            </div>

            {/* RIGHT COLUMN: Live Output Canvas & Gallery */}
            <div className="lg:col-span-7 space-y-5">
              <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-4">
                <div className="relative w-full min-h-[320px] sm:min-h-[420px] rounded-xl bg-slate-100 dark:bg-[#0D0F14] border border-slate-200/70 dark:border-[#1E222B] flex items-center justify-center overflow-hidden">
                  {generating ? (
                    <div className="flex flex-col items-center gap-3 p-6 text-center">
                      <RefreshCw className="w-7 h-7 text-[#3B9EFF] animate-spin" />
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        이미지 생성 중...
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {BACKEND_MODES.find((b) => b.id === settings.imageBackend)?.label}에서 렌더링하고 있습니다.
                      </p>
                    </div>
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
                        className="max-h-[540px] w-auto object-contain"
                      />
                    </button>
                  ) : (
                    <div className="flex flex-col items-center gap-2 p-8 text-center max-w-sm">
                      <ImagePlus className="w-8 h-8 text-slate-400 dark:text-slate-500" />
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                        아직 생성된 이미지가 없습니다
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        프롬프트를 입력하고 [이미지 생성]을 누르면 결과가 이곳에 표시되며 기기 갤러리에 자동 저장됩니다.
                      </p>
                    </div>
                  )}
                </div>

                {activeImage && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span className="text-slate-800 dark:text-slate-200 font-semibold">
                        {activeImage.model}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {activeImage.width}×{activeImage.height}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Seed {activeImage.seed}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeImage.createdAt}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadImage(activeImage)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        파일 저장
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPrompt(activeImage.prompt);
                          onUpdateSettings({ imgSeed: activeImage.seed });
                          showTempNotice(`프롬프트와 시드(${activeImage.seed})를 불러왔습니다.`);
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#3B9EFF]" />
                        프롬프트·시드 재사용
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInitImage(activeImage.dataUrl);
                          setOpenBlocks((p) => ({ ...p, img2img: true }));
                          showTempNotice('참조 이미지로 설정했습니다.');
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ImagePlus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                        img2img로 보내기
                      </button>
                    </div>

                    {characters.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 dark:border-[#1E222B] flex flex-wrap items-center gap-2">
                        <select
                          value={targetCharId}
                          onChange={(e) => setTargetCharId(e.target.value)}
                          className="h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-800 dark:text-slate-200"
                        >
                          {characters.map((c) => (
                            <option key={c.id} value={c.id}>
                              캐릭터: {c.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            if (!targetCharId) return;
                            onSetCharacterAvatar(targetCharId, activeImage.dataUrl);
                            showTempNotice('캐릭터 대표 프로필 이미지로 적용했습니다.');
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <UserCheck className="w-3.5 h-3.5 text-[#3B9EFF]" />
                          프로필로 적용
                        </button>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={assetLabelInput}
                            onChange={(e) => setAssetLabelInput(e.target.value)}
                            placeholder="에셋 태그"
                            className="w-28 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!targetCharId) return;
                              const cleanName = assetLabelInput.trim() || `scene_${Date.now()}`;
                              onAddCharacterAsset(targetCharId, cleanName, activeImage.dataUrl);
                              showTempNotice(`캐릭터 에셋 '${cleanName}'으로 추가했습니다.`);
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] whitespace-nowrap"
                          >
                            감정 에셋 추가
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Gallery */}
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    생성 히스토리 갤러리 ({gallery.length}장)
                  </h2>
                  {gallery.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearGallery()}
                      className="text-xs font-medium text-rose-500 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      전체 비우기
                    </button>
                  )}
                </div>

                {gallery.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#2A303D] bg-white/50 dark:bg-[#12141A]/50 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    생성된 이미지가 이곳에 자동 저장됩니다.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                    {gallery.map((item) => {
                      const selected = activeImage?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`group relative aspect-square rounded-xl overflow-hidden border bg-slate-100 dark:bg-[#14171F] ${
                            selected
                              ? 'border-[#3B9EFF] ring-2 ring-[#3B9EFF]/40'
                              : 'border-slate-200 dark:border-[#222630]'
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

      {/* Fullscreen Lightbox */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="max-w-4xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between text-white">
              <span className="text-xs font-mono truncate max-w-[75%]">
                {lightboxItem.model} · {lightboxItem.width}×{lightboxItem.height} · Seed {lightboxItem.seed}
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
              className="max-h-[78vh] w-auto rounded-xl object-contain"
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
