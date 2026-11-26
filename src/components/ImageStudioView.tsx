import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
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
  CustomImageApiProtocol,
  EngineSettings,
  GeneratedImageItem,
  ImageBackendMode,
  LocalModel,
} from '../types/studio';
import {
  CUSTOM_IMAGE_API_TEMPLATES,
  enhanceImagePromptWithLlm,
  generateStudioImage,
  LATEST_NOVELAI_MODELS,
  LATEST_OPENROUTER_IMAGE_MODELS,
  testImageBackendConnection,
} from '../utils/imageBackends';
import {
  clearGalleryImagesInIdb,
  deleteGalleryImageFromIdb,
  loadGalleryImagesFromIdb,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import { sanitizeBearerToken } from '../utils/localBackends';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { CollapsibleBlock } from './CollapsibleBlock';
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
}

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
  { label: '3:4 세로 (896×1152)', w: 896, h: 1152 },
  { label: '2:3 포트레이트 (832×1216)', w: 832, h: 1216 },
  { label: '4:3 가로 (1152×896)', w: 1152, h: 896 },
  { label: '16:9 와이드 (1344×768)', w: 1344, h: 768 },
  { label: '9:16 모바일 (768×1344)', w: 768, h: 1344 },
];

const SAMPLER_OPTIONS = [
  { value: 'euler_a', label: 'Euler a (범용 권장)' },
  { value: 'euler', label: 'Euler (Flux 2 / Z-Image 권장)' },
  { value: 'dpmpp_2m', label: 'DPM++ 2M' },
  { value: 'dpmpp_2m_sde', label: 'DPM++ 2M SDE' },
  { value: 'dpmpp_2s_a', label: 'DPM++ 2S Ancestral' },
  { value: 'dpmpp_sde', label: 'DPM++ SDE' },
  { value: 'ddim', label: 'DDIM' },
  { value: 'uni_pc', label: 'UniPC' },
];

const SCHEDULER_OPTIONS = [
  { value: 'karras', label: 'Karras' },
  { value: 'automatic', label: 'Automatic' },
  { value: 'simple', label: 'Simple (Flux / DiT)' },
  { value: 'sgm_uniform', label: 'SGM Uniform' },
  { value: 'exponential', label: 'Exponential' },
  { value: 'beta', label: 'Beta' },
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
}) => {
  const isNative = isNativeAndroidApp();
  const [prompt, setPrompt] = useState('');
  const [initImage, setInitImage] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [enhancing, setEnhancing] = useState<'natural' | 'danbooru' | null>(null);
  const [probing, setProbing] = useState(false);
  const [startingSd, setStartingSd] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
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

  // Custom API preset save state
  const [newPresetName, setNewPresetName] = useState('');
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

  const [openBlocks, setOpenBlocks] = useState({
    backend: true,
    resolution: true,
    sampling: false,
    img2img: false,
    sdNativeAdv: false,
  });

  const abortRef = useRef<AbortController | null>(null);
  const refImgInputRef = useRef<HTMLInputElement>(null);
  const imageTokenInputRef = useRef<HTMLInputElement>(null);

  useOverlayBackHandler(Boolean(lightboxItem), () => setLightboxItem(null));

  const allOpen = Object.values(openBlocks).every(Boolean);
  const toggleAllBlocks = () => {
    const next = !allOpen;
    setOpenBlocks({
      backend: next,
      resolution: next,
      sampling: next,
      img2img: next,
      sdNativeAdv: next,
    });
  };

  const localImageModels = useMemo(
    () =>
      models.filter(
        (m) =>
          Boolean(m.filePath) &&
          (m.category === 'image' ||
            /\.(safetensors|ckpt)$/i.test(m.fileName))
      ),
    [models]
  );

  const localAuxModels = useMemo(
    () =>
      models.filter(
        (m) =>
          Boolean(m.filePath) &&
          (m.category === 'vae' || m.category === 'encoder' || m.category === 'llm')
      ),
    [models]
  );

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

  const syncImageTokenFromDom = (raw?: string) => {
    const val = raw ?? imageTokenInputRef.current?.value ?? settings.imageAccessToken;
    if (val !== settings.imageAccessToken) {
      onUpdateSettings({ imageAccessToken: val });
    }
  };

  const showTempNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => {
      setActionNotice((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handleProbeBackend = async () => {
    syncImageTokenFromDom();
    setProbing(true);
    setProbeNotice(null);
    setErrorMsg(null);
    try {
      const liveToken =
        imageTokenInputRef.current?.value ?? settings.imageAccessToken;
      const mergedSettings: EngineSettings = {
        ...settings,
        imageAccessToken: sanitizeBearerToken(liveToken),
      };
      const res = await testImageBackendConnection(mergedSettings);
      if (res.models && res.models.length > 0) {
        setFetchedModels(res.models);
        if (
          settings.imageBackend === 'forge' &&
          !settings.forgeModelName &&
          res.models[0]
        ) {
          onUpdateSettings({ forgeModelName: res.models[0] });
        }
        if (
          settings.imageBackend === 'comfyui' &&
          !settings.comfyModelName &&
          res.models[0]
        ) {
          onUpdateSettings({ comfyModelName: res.models[0] });
        }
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

  const handleStartOnDeviceSd = async () => {
    if (!isNative) {
      setErrorMsg('온디바이스 stable-diffusion.cpp 실행은 Android APK에서 지원됩니다.');
      return;
    }
    const chosen =
      localImageModels.find((m) => m.id === settings.activeLocalImageModelId) ||
      localImageModels[0];
    if (!chosen?.filePath) {
      setErrorMsg(
        '먼저 [로컬 모델] 메뉴에서 .safetensors / .gguf / .ckpt 이미지 생성 모델을 등록해 주세요.'
      );
      return;
    }

    const vaeFile = localAuxModels.find((m) => m.id === settings.sdNativeVaeModelId)?.filePath;
    const llmEncFile = localAuxModels.find((m) => m.id === settings.sdNativeLlmEncoderId)?.filePath;
    const t5File = localAuxModels.find((m) => m.id === settings.sdNativeT5xxlId)?.filePath;
    const clipFile = localAuxModels.find((m) => m.id === settings.sdNativeClipLId)?.filePath;

    setStartingSd(true);
    setErrorMsg(null);
    setProbeNotice(null);
    try {
      const res = await KoraOnDevice.startSdServer({
        modelPath: chosen.filePath,
        port: 8081,
        useDiffusionModelFlag: settings.sdNativeUseStandaloneDiffusion,
        vaePath: vaeFile,
        llmPath: llmEncFile,
        t5xxlPath: t5File,
        clipLPath: clipFile,
        threads: settings.sdNativeThreads,
        flashAttn: settings.sdNativeFlashAttn,
        vaeTiling: settings.sdNativeVaeTiling,
        offloadToCpu: settings.sdNativeOffloadCpu,
        useMmap: settings.useMmap,
      });
      onUpdateSettings({ activeLocalImageModelId: chosen.id });
      setProbeNotice(
        `온디바이스 sd.cpp 로드 완료: ${res.modelName} (${res.baseUrl} · RisuAI 내장 이미지 생성과도 즉시 연동됨)`
      );
      await refreshNativeStatus();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '온디바이스 sd.cpp 서버 시작 실패'
      );
    } finally {
      setStartingSd(false);
    }
  };

  const handleStopOnDeviceSd = async () => {
    if (!isNative) return;
    try {
      await KoraOnDevice.stopSdServer();
      setProbeNotice('온디바이스 sd.cpp 서버를 중지하고 메모리를 해제했습니다.');
      await refreshNativeStatus();
    } catch {
      // Ignore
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
            ? '현재 연결된 LLM으로 영문 Danbooru 태그 변환을 완료했습니다.'
            : '현재 연결된 LLM으로 영문 상세 묘사 프롬프트 변환을 완료했습니다.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '프롬프트 변환 실패 — 홈/설정에서 공유 LLM 모델이 연결되어 있는지 확인해 주세요.'
      );
    } finally {
      setEnhancing(null);
    }
  };

  const handleGenerate = async () => {
    if (!prompt.trim()) {
      setErrorMsg('생성할 장면이나 캐릭터 묘사 프롬프트를 입력해 주세요.');
      return;
    }
    syncImageTokenFromDom();
    const liveToken =
      imageTokenInputRef.current?.value ?? settings.imageAccessToken;
    const effectiveSettings: EngineSettings = {
      ...settings,
      imageAccessToken: sanitizeBearerToken(liveToken),
    };

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setErrorMsg(null);

    try {
      const res = await generateStudioImage(effectiveSettings, {
        prompt,
        negativePrompt: effectiveSettings.imgNegativePrompt,
        initImageDataUrl: initImage || undefined,
        signal: controller.signal,
      });

      const created: GeneratedImageItem = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        dataUrl: res.dataUrl,
        prompt: prompt.trim(),
        negativePrompt: effectiveSettings.imgNegativePrompt,
        width: effectiveSettings.imgWidth,
        height: effectiveSettings.imgHeight,
        steps: effectiveSettings.imgSteps,
        cfgScale: effectiveSettings.imgCfgScale,
        sampler: effectiveSettings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: res.backend,
        createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      };

      setActiveImage(created);
      setGallery((prev) => [created, ...prev].slice(0, 120));
      void saveGalleryImageToIdb(created);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setProbeNotice('이미지 생성이 취소되었습니다.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : '이미지 생성 중 오류가 발생했습니다.'
        );
      }
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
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
      setErrorMsg('저장할 커스텀 API 엔드포인트 URL을 먼저 입력해 주세요.');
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

  const handleDeleteCustomImagePreset = (id: string) => {
    onUpdateSettings({
      customImageApiPresets: (settings.customImageApiPresets || []).filter(
        (p) => p.id !== id
      ),
    });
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
      if (activeImage?.id === id) {
        setActiveImage(next[0] || null);
      }
      if (lightboxItem?.id === id) {
        setLightboxItem(null);
      }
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

  const numInputClass =
    'w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  const inputClass =
    'w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  const usingSharedOpenRouterKey =
    settings.imageBackend === 'openrouter' &&
    !sanitizeBearerToken(settings.imageAccessToken) &&
    Boolean(sanitizeBearerToken(settings.llmAccessToken));

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={refImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleUploadInitImage}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-14">
        {/* Page Header */}
        <div className="flex items-center justify-between gap-3 mb-5 px-0.5">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              이미지 생성 스튜디오
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              OpenRouter · NovelAI V5 · 온디바이스 SD.cpp · WebUI Forge · ComfyUI · 기타 모든 커스텀 API 지원
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAllBlocks}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {allOpen ? (
              <>
                <ChevronsDownUp className="w-3.5 h-3.5" />
                설정 접기
              </>
            ) : (
              <>
                <ChevronsUpDown className="w-3.5 h-3.5" />
                설정 펼치기
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN: Prompt Composer & Collapsible Parameter Blocks */}
          <div className="lg:col-span-5 space-y-4">
            {/* Prompt Composer Card */}
            <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  프롬프트 (생성할 장면 · 캐릭터 묘사)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(enhancing) || !prompt.trim()}
                    onClick={() => void handleEnhancePrompt('natural')}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                    title="공유 LLM으로 자연스러운 영문 프롬프트로 변환"
                  >
                    <Wand2
                      className={`w-3 h-3 text-[#3B9EFF] ${
                        enhancing === 'natural' ? 'animate-spin' : ''
                      }`}
                    />
                    영문 묘사 변환
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(enhancing) || !prompt.trim()}
                    onClick={() => void handleEnhancePrompt('danbooru')}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                    title="공유 LLM으로 영문 Danbooru 태그로 변환"
                  >
                    <Wand2
                      className={`w-3 h-3 text-[#3B9EFF] ${
                        enhancing === 'danbooru' ? 'animate-spin' : ''
                      }`}
                    />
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
                  onChange={(e) =>
                    onUpdateSettings({ imgNegativePrompt: e.target.value })
                  }
                  placeholder="lowres, bad anatomy, blurry..."
                  className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                {generating ? (
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="flex-1 min-h-[48px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Square className="w-4 h-4" />
                    생성 중단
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
                  title="참조 이미지 업로드 (img2img / 편집)"
                >
                  <ImagePlus className="w-4 h-4" />
                  {initImage ? '참조됨' : '참조 이미지'}
                </button>
              </div>

              {actionNotice && (
                <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{actionNotice}</span>
                </div>
              )}

              {errorMsg && (
                <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorMsg(null)}
                    className="text-rose-500 hover:underline shrink-0"
                  >
                    닫기
                  </button>
                </div>
              )}
            </section>

            {/* Block 1: Backend & API / Model Connection */}
            <CollapsibleBlock
              title="이미지 엔진 · API 선택"
              subtitle={
                BACKEND_MODES.find((b) => b.id === settings.imageBackend)?.label ||
                settings.imageBackend
              }
              open={openBlocks.backend}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, backend: v }))}
            >
              <div className="space-y-4 pt-2">
                {/* Segmented Backend Selector including 기타 (직접 입력) */}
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

                {/* Mode A: OpenRouter Multimodal Image */}
                {settings.imageBackend === 'openrouter' && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        OpenRouter 모델 (2026 최신 라인업 · 기타 직접 입력 가능)
                      </label>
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
                        <optgroup label="2026 추천 최신 이미지 모델">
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
                        placeholder="모델 ID 직접 입력 (예: google/gemini-nano-banana-2.1)"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        엔드포인트 주소 (기본 OpenRouter 또는 커스텀 프록시 주소)
                      </label>
                      <input
                        type="url"
                        value={settings.openRouterImageBaseUrl}
                        onChange={(e) =>
                          onUpdateSettings({ openRouterImageBaseUrl: e.target.value })
                        }
                        placeholder="https://openrouter.ai/api/v1"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>
                  </div>
                )}

                {/* Mode B: NovelAI V5 / V4.5 */}
                {settings.imageBackend === 'novelai' && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        NovelAI 모델 (V5 / V4.5 · 기타 직접 입력 가능)
                      </label>
                      <select
                        value={
                          LATEST_NOVELAI_MODELS.some(
                            (m) => m.id === settings.novelAiModel
                          )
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
                        onChange={(e) =>
                          onUpdateSettings({ novelAiModel: e.target.value })
                        }
                        placeholder="nai-diffusion-5-full"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        NovelAI API 주소 (기본 공식 주소 또는 기타 프록시 주소)
                      </label>
                      <input
                        type="url"
                        value={settings.novelAiBaseUrl}
                        onChange={(e) =>
                          onUpdateSettings({ novelAiBaseUrl: e.target.value })
                        }
                        placeholder="https://image.novelai.net"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>
                  </div>
                )}

                {/* Mode C: On-Device stable-diffusion.cpp */}
                {settings.imageBackend === 'sd_native' && (
                  <div className="space-y-3">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#252A35] text-xs space-y-1.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        안드로이드 내장 stable-diffusion.cpp (127.0.0.1:8081)
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                        SDXL / Illustrious / SD 1.5 / FLUX.2 Klein / Qwen-Image 2.1 / Z-Image Turbo (.safetensors · .gguf · .ckpt) 모델을 오프라인 온디바이스로 구동합니다.
                      </p>
                      {isNative && engineStatus && (
                        <p className="font-mono text-[#3B9EFF]">
                          상태:{' '}
                          {engineStatus.sdRunning
                            ? `실행 중 (${engineStatus.sdLoadedModel})`
                            : engineStatus.hasSdBinary
                              ? '대기 중 (모델 로드 필요)'
                              : 'APK 바이너리 확인 필요'}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          로컬 이미지 모델 ({localImageModels.length}개 등록됨)
                        </label>
                        <button
                          type="button"
                          onClick={onOpenModelsApp}
                          className="text-xs font-medium text-[#3B9EFF] hover:underline"
                        >
                          로컬 모델 추가/스캔
                        </button>
                      </div>
                      <select
                        value={settings.activeLocalImageModelId}
                        onChange={(e) =>
                          onUpdateSettings({ activeLocalImageModelId: e.target.value })
                        }
                        className={inputClass}
                      >
                        {localImageModels.length === 0 && (
                          <option value="">
                            등록된 .safetensors / .gguf 이미지 모델 없음
                          </option>
                        )}
                        {localImageModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={startingSd || localImageModels.length === 0}
                        onClick={() => void handleStartOnDeviceSd()}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {startingSd
                          ? 'sd.cpp 모델 로드 중...'
                          : engineStatus?.sdRunning
                            ? '온디바이스 SD 서버 재시작'
                            : '온디바이스 SD 서버 시작'}
                      </button>
                      {engineStatus?.sdRunning && (
                        <button
                          type="button"
                          onClick={() => void handleStopOnDeviceSd()}
                          className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-medium text-rose-500 hover:border-rose-500"
                        >
                          중지
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Mode D: PC / LAN / Tunnel WebUI Forge / A1111 */}
                {settings.imageBackend === 'forge' && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        SD WebUI Forge / reForge / A1111 주소 (LAN 또는 외부 터널 URL)
                      </label>
                      <input
                        type="url"
                        value={settings.forgeBaseUrl}
                        onChange={(e) =>
                          onUpdateSettings({ forgeBaseUrl: e.target.value })
                        }
                        placeholder="http://192.168.0.10:7860"
                        autoComplete="off"
                        spellCheck={false}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        체크포인트 모델 (비워두면 서버 현재 모델 사용)
                      </label>
                      {fetchedModels.length > 0 && (
                        <select
                          value={settings.forgeModelName}
                          onChange={(e) =>
                            onUpdateSettings({ forgeModelName: e.target.value })
                          }
                          className={inputClass}
                        >
                          <option value="">서버 현재 로드된 모델 유지</option>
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
                        onChange={(e) =>
                          onUpdateSettings({ forgeModelName: e.target.value })
                        }
                        placeholder="또는 체크포인트 파일명 직접 입력"
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>
                  </div>
                )}

                {/* Mode E: ComfyUI */}
                {settings.imageBackend === 'comfyui' && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        ComfyUI 서버 주소 (PC LAN 또는 원격 주소)
                      </label>
                      <input
                        type="url"
                        value={settings.comfyBaseUrl}
                        onChange={(e) =>
                          onUpdateSettings({ comfyBaseUrl: e.target.value })
                        }
                        placeholder="http://192.168.0.10:8188"
                        autoComplete="off"
                        spellCheck={false}
                        className={inputClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        체크포인트 모델명
                      </label>
                      {fetchedModels.length > 0 && (
                        <select
                          value={settings.comfyModelName}
                          onChange={(e) =>
                            onUpdateSettings({ comfyModelName: e.target.value })
                          }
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
                        onChange={(e) =>
                          onUpdateSettings({ comfyModelName: e.target.value })
                        }
                        placeholder="예: illustriousXL_v20.safetensors"
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        커스텀 API Workflow JSON (선택 · Flux 2 / Z-Image / Qwen-Image 2.1 노드 그래프용)
                      </label>
                      <textarea
                        rows={3}
                        value={settings.comfyCustomWorkflowJson}
                        onChange={(e) =>
                          onUpdateSettings({ comfyCustomWorkflowJson: e.target.value })
                        }
                        placeholder='비워두면 기본 KSampler 워크플로우로 실행됩니다. 직접 넣을 때 {{prompt}}, {{negative_prompt}}, {{seed}}, {{width}}, {{height}} 치환 지원'
                        className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>
                  </div>
                )}

                {/* Mode F: 기타 (직접 입력 — Any Custom Image API + Savable Presets) */}
                {settings.imageBackend === 'custom_api' && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        빠른 템플릿 또는 저장된 커스텀 API 선택
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {CUSTOM_IMAGE_API_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                customImageApiUrl: tpl.url,
                                customImageApiProtocol: tpl.protocol,
                                ...(tpl.sampleModel
                                  ? { customImageApiModel: tpl.sampleModel }
                                  : {}),
                              })
                            }
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] whitespace-nowrap"
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>

                      {(settings.customImageApiPresets || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {settings.customImageApiPresets.map((p) => (
                            <div
                              key={p.id}
                              className="inline-flex items-center rounded-lg border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({
                                    customImageApiUrl: p.baseUrl,
                                    customImageApiModel: p.modelName,
                                    customImageApiProtocol:
                                      p.protocol || 'openai_images',
                                    customImageExtraHeadersJson:
                                      p.extraHeadersJson || '',
                                  })
                                }
                                className="min-h-[32px] px-2.5 text-[11px] font-semibold text-[#3B9EFF] whitespace-nowrap"
                              >
                                {p.name}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomImagePreset(p.id)}
                                className="min-h-[32px] px-1.5 text-slate-400 hover:text-rose-500"
                                aria-label="프리셋 삭제"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        API 프로토콜 규격
                      </label>
                      <select
                        value={settings.customImageApiProtocol}
                        onChange={(e) =>
                          onUpdateSettings({
                            customImageApiProtocol:
                              e.target.value as CustomImageApiProtocol,
                          })
                        }
                        className={inputClass}
                      >
                        <option value="openai_images">
                          OpenAI Images 호환 (/v1/images/generations · OpenAI / Together / xAI / LocalAI)
                        </option>
                        <option value="chat_multimodal">
                          Chat Completions 멀티모달 (/v1/chat/completions · OpenRouter 호환 프록시)
                        </option>
                        <option value="sdapi">
                          SD WebUI 호환 (/sdapi/v1/txt2img · RunPod / 클라우드 터널)
                        </option>
                        <option value="gemini_rest">
                          Google Gemini / Imagen REST (/v1beta/models/...)
                        </option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        커스텀 엔드포인트 URL (자유 입력)
                      </label>
                      <input
                        type="url"
                        value={settings.customImageApiUrl}
                        onChange={(e) =>
                          onUpdateSettings({ customImageApiUrl: e.target.value })
                        }
                        placeholder="https://api.together.xyz/v1/images/generations"
                        autoComplete="off"
                        spellCheck={false}
                        className={inputClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        모델 이름 / ID
                      </label>
                      {fetchedModels.length > 0 && (
                        <select
                          value={settings.customImageApiModel}
                          onChange={(e) =>
                            onUpdateSettings({ customImageApiModel: e.target.value })
                          }
                          className={inputClass}
                        >
                          <option value="">조회된 모델 선택...</option>
                          {fetchedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={settings.customImageApiModel}
                        onChange={(e) =>
                          onUpdateSettings({ customImageApiModel: e.target.value })
                        }
                        placeholder="예: black-forest-labs/FLUX.2-pro, gpt-image-2.6-sunburst, Qwen/Qwen-Image-2.1"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        추가 커스텀 HTTP 헤더 JSON (선택)
                      </label>
                      <input
                        type="text"
                        value={settings.customImageExtraHeadersJson}
                        onChange={(e) =>
                          onUpdateSettings({
                            customImageExtraHeadersJson: e.target.value,
                          })
                        }
                        placeholder='{"X-Api-Key": "..."}'
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                      />
                    </div>

                    {/* Save Custom Preset Row */}
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        placeholder="별칭 입력 후 저장 (예: 내 Together API)"
                        className="flex-1 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveCustomImagePreset}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                        프리셋 저장
                      </button>
                    </div>
                  </div>
                )}

                {/* Shared Image API Token Input (for non-sd_native modes) */}
                {settings.imageBackend !== 'sd_native' && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-[#1E222B]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        이미지 전용 API 키 / 토큰
                      </label>
                      {usingSharedOpenRouterKey && (
                        <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          비워두면 [API · 설정]의 OpenRouter 키 자동 사용
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={imageTokenInputRef}
                        type={showToken ? 'text' : 'password'}
                        value={settings.imageAccessToken}
                        onChange={(e) => syncImageTokenFromDom(e.target.value)}
                        onInput={(e) => syncImageTokenFromDom(e.currentTarget.value)}
                        onBlur={() => syncImageTokenFromDom()}
                        placeholder={
                          settings.imageBackend === 'novelai'
                            ? 'pst-... (NovelAI Persistent API Token)'
                            : usingSharedOpenRouterKey
                              ? '공유 OpenRouter 키 자동 연동 중 (별도 키 입력 가능)'
                              : 'API 키 입력 (기기에 암호화 저장됨)'
                        }
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          syncImageTokenFromDom();
                          setShowToken((v) => !v);
                        }}
                        className="h-11 w-11 shrink-0 flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-500 hover:text-[#3B9EFF]"
                        aria-label="키 표시 전환"
                      >
                        {showToken ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={probing}
                  onClick={() => void handleProbeBackend()}
                  className="w-full min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] hover:border-[#3B9EFF] text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#3B9EFF] ${probing ? 'animate-spin' : ''}`} />
                  {probing ? '연결 및 모델 조회 중...' : '연결 확인 · 사용 가능 모델 불러오기'}
                </button>

                {probeNotice && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400">
                    {probeNotice}
                  </p>
                )}
              </div>
            </CollapsibleBlock>

            {/* Block 2: Resolution & Aspect Ratio */}
            <CollapsibleBlock
              title="해상도 · 화면 비율"
              subtitle={`${settings.imgWidth} × ${settings.imgHeight}`}
              open={openBlocks.resolution}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, resolution: v }))}
            >
              <div className="space-y-3 pt-2">
                <div className="grid grid-cols-2 gap-1.5">
                  {ASPECT_PRESETS.map((preset) => {
                    const selected =
                      settings.imgWidth === preset.w &&
                      settings.imgHeight === preset.h;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            imgWidth: preset.w,
                            imgHeight: preset.h,
                          })
                        }
                        className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-mono tabular-nums transition-colors whitespace-nowrap ${
                          selected
                            ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF] font-semibold'
                            : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}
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

            {/* Block 3: Sampling, Steps, CFG, Distilled CFG & Seed */}
            <CollapsibleBlock
              title="샘플링 · 스텝 · CFG · 시드"
              subtitle={`Steps ${settings.imgSteps} · CFG ${settings.imgCfgScale} · ${settings.imgSampler} · Seed ${settings.imgSeed}`}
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
                      fallbackOnEmpty={6.5}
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
                      샘플러 (Sampler)
                    </label>
                    <select
                      value={settings.imgSampler}
                      onChange={(e) =>
                        onUpdateSettings({ imgSampler: e.target.value })
                      }
                      className={numInputClass}
                    >
                      {SAMPLER_OPTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      스케줄러 (Scheduler)
                    </label>
                    <select
                      value={settings.imgScheduler}
                      onChange={(e) =>
                        onUpdateSettings({ imgScheduler: e.target.value })
                      }
                      className={numInputClass}
                    >
                      {SCHEDULER_OPTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    시드 (Seed, -1 = 매번 무작위)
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

            {/* Block 4: img2img Reference Image */}
            <CollapsibleBlock
              title="참조 이미지 · img2img 편집"
              subtitle={initImage ? `참조 이미지 적용됨 · 강도 ${settings.imgDenoisingStrength}` : '미사용 (텍스트로만 생성)'}
              open={openBlocks.img2img}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, img2img: v }))}
            >
              <div className="space-y-3 pt-2">
                {initImage ? (
                  <div className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21]">
                    <img
                      src={initImage}
                      alt="참조 이미지 미리보기"
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-lg object-cover shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        참조 이미지 활성화됨
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        OpenRouter 멀티모달 편집 · NovelAI V5 · Forge · SD.cpp img2img에 전달됩니다.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInitImage(null)}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500"
                      aria-label="참조 이미지 해제"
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
                    onChange={(v) =>
                      onUpdateSettings({ imgDenoisingStrength: v })
                    }
                    className={numInputClass}
                  />
                </div>
              </div>
            </CollapsibleBlock>

            {/* Block 5: On-Device sd.cpp Advanced Component Paths (Flux 2 / Z-Image / Qwen-Image) */}
            {settings.imageBackend === 'sd_native' && (
              <CollapsibleBlock
                title="온디바이스 SD.cpp 고급 설정 (Flux 2 · Z-Image · VAE 분리)"
                subtitle={`VAE 타일링 ${settings.sdNativeVaeTiling ? 'ON' : 'OFF'} · 스레드 ${settings.sdNativeThreads}`}
                open={openBlocks.sdNativeAdv}
                onOpenChange={(v) =>
                  setOpenBlocks((p) => ({ ...p, sdNativeAdv: v }))
                }
              >
                <div className="space-y-3 pt-2">
                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        단독 Diffusion 모델 플래그 (--diffusion-model)
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        FLUX.2 Klein / Qwen-Image 2.1 / Z-Image Turbo 등 분리형 모델일 때 켜세요
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.sdNativeUseStandaloneDiffusion}
                      onChange={(e) =>
                        onUpdateSettings({
                          sdNativeUseStandaloneDiffusion: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-[#3B9EFF]"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                        외부 VAE (--vae)
                      </label>
                      <select
                        value={settings.sdNativeVaeModelId}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeVaeModelId: e.target.value })
                        }
                        className={numInputClass}
                      >
                        <option value="">체크포인트 내장 VAE 사용</option>
                        {localAuxModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                        LLM 텍스트 인코더 (--llm · Qwen/Z-Image/Flux2)
                      </label>
                      <select
                        value={settings.sdNativeLlmEncoderId}
                        onChange={(e) =>
                          onUpdateSettings({
                            sdNativeLlmEncoderId: e.target.value,
                          })
                        }
                        className={numInputClass}
                      >
                        <option value="">미지정</option>
                        {localAuxModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer text-xs">
                      <span>VAE 타일링 (RAM 절약)</span>
                      <input
                        type="checkbox"
                        checked={settings.sdNativeVaeTiling}
                        onChange={(e) =>
                          onUpdateSettings({
                            sdNativeVaeTiling: e.target.checked,
                          })
                        }
                        className="accent-[#3B9EFF]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#161920] cursor-pointer text-xs">
                      <span>CPU 오프로드</span>
                      <input
                        type="checkbox"
                        checked={settings.sdNativeOffloadCpu}
                        onChange={(e) =>
                          onUpdateSettings({
                            sdNativeOffloadCpu: e.target.checked,
                          })
                        }
                        className="accent-[#3B9EFF]"
                      />
                    </label>
                  </div>
                </div>
              </CollapsibleBlock>
            )}
          </div>

          {/* RIGHT COLUMN: Live Output Viewport, Character Card Integration & Gallery */}
          <div className="lg:col-span-7 space-y-5">
            {/* Primary Output Canvas */}
            <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-4">
              <div className="relative w-full min-h-[320px] sm:min-h-[420px] rounded-xl bg-slate-100 dark:bg-[#0D0F14] border border-slate-200/70 dark:border-[#1E222B] flex items-center justify-center overflow-hidden">
                {generating ? (
                  <div className="flex flex-col items-center gap-3 p-6 text-center">
                    <RefreshCw className="w-7 h-7 text-[#3B9EFF] animate-spin" />
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      이미지 생성 중...
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      선택한 백엔드({BACKEND_MODES.find((b) => b.id === settings.imageBackend)?.label})에서 렌더링하고 있습니다.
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
                      왼쪽에서 프롬프트를 입력하고 [이미지 생성]을 누르면 이곳에 고해상도 결과가 표시되며 기기 갤러리(IndexedDB)에 자동 보관됩니다.
                    </p>
                  </div>
                )}
              </div>

              {activeImage && (
                <div className="space-y-3">
                  {/* Clean Unboxed Metadata Line */}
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

                  {/* Quick Image Actions */}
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
                        showTempNotice('현재 이미지를 img2img 참조 이미지로 설정했습니다.');
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                      img2img로 보내기
                    </button>
                  </div>

                  {/* Direct Character Avatar / Asset Integration */}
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
                          showTempNotice('선택한 캐릭터의 대표 프로필 이미지로 적용했습니다.');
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
                          placeholder="에셋 태그 (예: happy)"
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

            {/* Persistent IndexedDB Gallery */}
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
                  생성된 이미지가 이곳에 자동 저장됩니다 (용량 제한 없는 기기 IndexedDB 보관).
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
