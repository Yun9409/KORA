import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Cpu,
  HardDrive,
  ImagePlus,
  Layers,
  MessageSquare,
  RefreshCw,
  Settings,
  Sliders,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  AppTab,
  CharacterCard,
  EngineSettings,
  LocalModel,
} from '../types/studio';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { CollapsibleBlock } from './CollapsibleBlock';

interface HomeLauncherProps {
  characters: CharacterCard[];
  activeCharId: string;
  models: LocalModel[];
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab) => void;
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  characters,
  activeCharId,
  models,
  settings,
  onUpdateSettings,
  onOpenApp,
}) => {
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const activeChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0],
    [characters, activeCharId]
  );

  const realLocalLlms = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const realLocalImageModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category !== 'llm' &&
          Boolean(m.filePath) &&
          /\.(gguf|safetensors|ckpt)$/i.test(m.fileName)
      ),
    [models]
  );

  const activeLocalModel = useMemo(
    () => realLocalLlms.find((m) => m.id === settings.activeLocalModelId) || null,
    [realLocalLlms, settings.activeLocalModelId]
  );

  const activeImageBackendLabel = useMemo(() => {
    switch (settings.imageBackend) {
      case 'nightmare':
        return `나이트메어 내장 NPU · ${settings.nightmareModelName || '자동 연결'}`;
      case 'openrouter':
        return `OpenRouter · ${settings.openRouterImageModel || 'google/gemini-nano-banana-2.1'}`;
      case 'novelai':
        return `NovelAI V5 · ${settings.novelAiModel || 'nai-diffusion-5-full'}`;
      case 'sd_native':
        return engineStatus?.sdRunning && engineStatus.sdLoadedModel
          ? `온디바이스 SD.cpp · ${engineStatus.sdLoadedModel}`
          : '온디바이스 SD.cpp (127.0.0.1:8081)';
      case 'forge':
        return `WebUI Forge · ${settings.forgeBaseUrl}`;
      case 'comfyui':
        return `ComfyUI · ${settings.comfyBaseUrl}`;
      case 'custom_api': {
        const host = settings.customImageApiUrl
          ? settings.customImageApiUrl.replace(/^https?:\/\//, '').split('/')[0]
          : '직접 입력';
        return `기타 API (${host}) · ${settings.customImageApiModel || '커스텀'}`;
      }
      default:
        return '나이트메어 내장 NPU · ComfyUI · OpenRouter · SD.cpp';
    }
  }, [settings, engineStatus]);

  const refreshEngineStatus = async () => {
    if (!isNative) return;
    setLoadingStatus(true);
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore bridge error outside Android
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void refreshEngineStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentModelLabel = useMemo(() => {
    if (settings.activeLlmRuntime === 'litert_native') {
      if (engineStatus?.liteRtLoaded && engineStatus.liteRtLoadedModel) {
        return `LiteRT-LM (${engineStatus.liteRtBackend || settings.liteRtBackend.toUpperCase()}) · ${engineStatus.liteRtLoadedModel}`;
      }
      return activeLocalModel
        ? `LiteRT-LM · ${activeLocalModel.fileName}`
        : 'LiteRT-LM 모델 선택 필요';
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      if (engineStatus?.llamaRunning && engineStatus.llamaLoadedModel) {
        return `llama.cpp · ${engineStatus.llamaLoadedModel}`;
      }
      return activeLocalModel
        ? `llama.cpp · ${activeLocalModel.fileName}`
        : 'llama.cpp 모델 선택 필요';
    }
    if (settings.llmBaseUrl.trim() && settings.llmModelName.trim()) {
      const host = settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
      return `${host} · ${settings.llmModelName}`;
    }
    if (settings.llmBaseUrl.trim()) {
      const host = settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
      return `${host} · 모델 선택 필요`;
    }
    return '연결된 LLM 없음';
  }, [settings, engineStatus, activeLocalModel]);

  const currentSelectValue = useMemo(() => {
    if (
      (settings.activeLlmRuntime === 'llama_native' ||
        settings.activeLlmRuntime === 'litert_native') &&
      settings.activeLocalModelId &&
      realLocalLlms.some((m) => m.id === settings.activeLocalModelId)
    ) {
      return `local::${settings.activeLocalModelId}`;
    }
    if (settings.llmBaseUrl.trim() && settings.llmModelName.trim()) {
      return `api::${settings.llmModelName}`;
    }
    return '';
  }, [settings, realLocalLlms]);

  const handleQuickModelSelect = async (value: string) => {
    if (!value || switchingModel) return;
    setStatusError(null);
    setStatusNotice(null);

    if (value.startsWith('api::')) {
      const modelName = value.slice('api::'.length);
      onUpdateSettings({
        activeLlmRuntime: 'api',
        llmModelName: modelName,
        useBuiltInFreeChat: false,
      });
      setStatusNotice(`API 모델 전환: ${modelName}`);
      return;
    }

    if (value.startsWith('local::')) {
      const id = value.slice('local::'.length);
      const found = realLocalLlms.find((m) => m.id === id);
      if (!found?.filePath) return;

      if (!isNative) {
        setStatusError('로컬 온디바이스 추론은 Android APK에서 실행할 수 있습니다.');
        return;
      }

      setSwitchingModel(true);
      try {
        const isLiteRt =
          found.format === 'LITERT' || /\.(litertlm|task)$/i.test(found.fileName);
        if (isLiteRt) {
          const res = await KoraOnDevice.loadLiteRtModel({
            modelPath: found.filePath,
            backend: settings.liteRtBackend,
            maxTokens: settings.contextSize,
            threads: settings.nThreads,
          });
          onUpdateSettings({
            activeLlmRuntime: 'litert_native',
            activeLocalModelId: found.id,
            llmModelName: res.modelName,
            useBuiltInFreeChat: false,
          });
          setStatusNotice(
            `LiteRT-LM 로드 완료: ${res.modelName} (${res.backend})${
              res.fallbackNote ? ` · ${res.fallbackNote}` : ''
            }`
          );
        } else {
          const res = await KoraOnDevice.startLlamaServer(
            buildStartLlamaParams(found.filePath, settings)
          );
          onUpdateSettings({
            activeLlmRuntime: 'llama_native',
            activeLocalModelId: found.id,
            llmModelName: res.modelName,
            useBuiltInFreeChat: false,
          });
          setStatusNotice(`llama.cpp 로드 완료: ${res.modelName} (127.0.0.1:${res.port})`);
        }
        await refreshEngineStatus();
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : '로컬 모델 로드 실패');
      } finally {
        setSwitchingModel(false);
      }
    }
  };

  const handleOpenEmbeddedNightmare = async () => {
    setStatusError(null);
    setStatusNotice(null);
    if (!isNative) {
      onUpdateSettings({ imageBackend: 'nightmare' });
      onOpenApp('image');
      return;
    }
    try {
      await KoraOnDevice.openNightmareStudio();
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : '내장 나이트메어 스튜디오를 열 수 없습니다.'
      );
    }
  };

  const apiHostLabel = settings.llmBaseUrl.trim()
    ? settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]
    : '미연결';

  const hasAnySelectableModel =
    realLocalLlms.length > 0 ||
    (Boolean(settings.llmBaseUrl.trim()) &&
      (settings.llmFetchedModels.length > 0 || Boolean(settings.llmModelName.trim())));

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Shared Base LLM Engine Bar */}
        <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                공유 LLM 베이스 엔진
              </p>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5 truncate">
                {currentModelLabel}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenApp('models')}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] transition-colors whitespace-nowrap"
              >
                로컬 모델 로드
              </button>
              <button
                type="button"
                onClick={() => onOpenApp('settings')}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-medium transition-colors whitespace-nowrap"
              >
                API 연결
              </button>
            </div>
          </div>

          {/* Direct Quick Model Switcher */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              value={currentSelectValue}
              disabled={!hasAnySelectableModel || switchingModel}
              onChange={(e) => void handleQuickModelSelect(e.target.value)}
              aria-label="활성 LLM 모델 선택"
              className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF] disabled:opacity-60"
            >
              {!hasAnySelectableModel && (
                <option value="">
                  모델 없음 — 로컬 모델(.gguf / .litertlm)을 추가하거나 API를 연결하세요
                </option>
              )}
              {hasAnySelectableModel && !currentSelectValue && (
                <option value="">사용할 모델을 선택하세요...</option>
              )}
              {realLocalLlms.length > 0 && (
                <optgroup label="내 기기 로컬 LLM (.gguf / .litertlm)">
                  {realLocalLlms.map((lm) => {
                    const isLite =
                      lm.format === 'LITERT' || /\.(litertlm|task)$/i.test(lm.fileName);
                    return (
                      <option key={lm.id} value={`local::${lm.id}`}>
                        [{isLite ? 'LiteRT' : 'GGUF'}] {lm.fileName}
                      </option>
                    );
                  })}
                </optgroup>
              )}
              {Boolean(settings.llmBaseUrl.trim()) &&
                (settings.llmFetchedModels.length > 0 ||
                  Boolean(settings.llmModelName.trim())) && (
                  <optgroup label={`연결된 API (${apiHostLabel})`}>
                    {settings.llmModelName &&
                      !settings.llmFetchedModels.includes(settings.llmModelName) && (
                        <option value={`api::${settings.llmModelName}`}>
                          [API] {settings.llmModelName}
                        </option>
                      )}
                    {settings.llmFetchedModels.map((m) => (
                      <option key={m} value={`api::${m}`}>
                        [API] {m}
                      </option>
                    ))}
                  </optgroup>
                )}
            </select>

            {switchingModel && (
              <span className="text-xs text-[#3B9EFF] font-medium flex items-center gap-1.5 px-2 shrink-0">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                모델 로드 중...
              </span>
            )}
          </div>

          {statusNotice && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400">{statusNotice}</p>
          )}
          {statusError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{statusError}</p>
          )}
        </section>

        {/* Mini-Apps Launcher Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              미니앱
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              6개 설치됨
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {/* Mini-App 1: Official Full RisuAI */}
            <button
              type="button"
              onClick={() => onOpenApp('risu')}
              className="group text-left rounded-2xl border border-[#3B9EFF]/40 dark:border-[#3B9EFF]/45 bg-white dark:bg-[#12141A] hover:border-[#3B9EFF] p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#3B9EFF]/15 text-[#3B9EFF] flex items-center justify-center shrink-0">
                  <Layers className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-[#3B9EFF] group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  RisuAI (공식 풀버전)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Lua 스크립트 · risu-btn · .charx · .risum · .risup · 모듈 100% 원본 구동 + 로컬 엔진 브리지
                </p>
                <p className="text-xs font-mono text-[#3B9EFF] pt-1.5 truncate">
                  내장 브리지 · LLM 8080 / SD 8081
                </p>
              </div>
            </button>

            {/* Mini-App 2: Embedded Nightmare Native Studio (100% Korean UI + Hexagon NPU + Korean CSV) */}
            <button
              type="button"
              onClick={() => void handleOpenEmbeddedNightmare()}
              className="group text-left rounded-2xl border border-violet-500/40 dark:border-violet-400/45 bg-white dark:bg-[#12141A] hover:border-violet-500 p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-violet-500/15 text-violet-500 dark:text-violet-400 flex items-center justify-center shrink-0">
                  <Sparkles className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-violet-500 dark:text-violet-400 group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  나이트메어 스튜디오 (내장 NPU)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  완전 내장 네이티브 한국어 UI · 스냅드래곤 Hexagon NPU · 노드 그래프 · 한국어 CSV 태그 자동완성
                </p>
                <p className="text-xs font-mono text-violet-500 dark:text-violet-400 pt-1.5 truncate">
                  {isNative
                    ? engineStatus?.hasNightmareEmbedded
                      ? '앱 내장 완료 · 별도 설치 불필요'
                      : '내장 NPU 스튜디오 바로 실행'
                    : 'Android APK에서 네이티브 실행'}
                </p>
              </div>
            </button>

            {/* Mini-App 3: Image Generation Studio */}
            <button
              type="button"
              onClick={() => onOpenApp('image')}
              className="group text-left rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] hover:border-[#3B9EFF] p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-sky-500/12 text-[#3B9EFF] flex items-center justify-center shrink-0">
                  <ImagePlus className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  이미지 생성
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  나이트메어 내장 NPU · 한국어 CSV 태그 · OpenRouter · NovelAI V5 · SD.cpp · Forge · ComfyUI
                </p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1.5 truncate">
                  {activeImageBackendLabel}
                </p>
              </div>
            </button>

            {/* Mini-App 3: Kora Lite Chat */}
            <button
              type="button"
              onClick={() => onOpenApp('chat')}
              className="group text-left rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] hover:border-[#3B9EFF] p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-500/12 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Kora 라이트 채팅
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  빠른 경량 캐릭터 채팅 · 로어북 편집 · 에셋 미리보기
                </p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1.5 truncate">
                  캐릭터 {characters.length}개 · 최근: {activeChar?.name || '없음'}
                </p>
              </div>
            </button>

            {/* Mini-App 4: Local Models Loader */}
            <button
              type="button"
              onClick={() => onOpenApp('models')}
              className="group text-left rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] hover:border-[#3B9EFF] p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 text-emerald-500 flex items-center justify-center shrink-0">
                  <Cpu className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  로컬 모델
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  내 기기의 .gguf · .litertlm (LLM) 및 .safetensors (SD.cpp 이미지) 스캔·실행
                </p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1.5 truncate tabular-nums">
                  LLM {realLocalLlms.length}개 · 이미지/보조 {realLocalImageModels.length}개
                </p>
              </div>
            </button>

            {/* Mini-App 5: API & Engine Settings */}
            <button
              type="button"
              onClick={() => onOpenApp('settings')}
              className="group text-left rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] hover:border-[#3B9EFF] p-5 transition-colors flex flex-col justify-between min-h-[168px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-500/12 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <Settings className="w-6 h-6" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] group-hover:translate-x-0.5 transition-transform mt-1" />
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  API · 설정
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  OpenRouter · 기타 커스텀 API 직접 입력, 추론 파라미터, 데이터 백업
                </p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1.5 truncate">
                  API: {apiHostLabel} · 온도 {settings.temperature}
                </p>
              </div>
            </button>
          </div>
        </section>

        {/* Collapsible Device & Embedded Engine Status */}
        <CollapsibleBlock
          title="기기 엔진 · 메모리 상태"
          subtitle={
            isNative && engineStatus
              ? `여유 RAM ${engineStatus.freeRamGB} GB / ${engineStatus.totalRamGB} GB · 저장공간 ${engineStatus.freeStorageGB} GB 여유`
              : isNative
                ? '안드로이드 내장 엔진 상태 확인'
                : '웹 미리보기 모드 (온디바이스 엔진은 Android APK에서 활성화)'
          }
          defaultOpen={false}
          headerRight={
            isNative ? (
              <button
                type="button"
                onClick={() => void refreshEngineStatus()}
                disabled={loadingStatus}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-500 hover:text-[#3B9EFF]"
                aria-label="엔진 상태 새로고침"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                />
              </button>
            ) : undefined
          }
        >
          {isNative && engineStatus ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200/80 dark:border-[#232732]">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Zap className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>내장 추론 엔진</span>
                </div>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 mt-1.5">
                  llama.cpp (.gguf): {engineStatus.hasLlamaBinary ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 mt-0.5">
                  LiteRT-LM (.litertlm): {engineStatus.hasLiteRtEngine ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 mt-0.5">
                  SD.cpp (이미지 생성): {engineStatus.hasSdBinary ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-violet-600 dark:text-violet-400 mt-0.5">
                  나이트메어 NPU (내장): {engineStatus.hasNightmareEmbedded ? '준비됨' : '미포함'}
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200/80 dark:border-[#232732]">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Sliders className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>메모리 · CPU</span>
                </div>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100 mt-1.5">
                  RAM: {engineStatus.freeRamGB} / {engineStatus.totalRamGB} GB 여유
                </p>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100 mt-0.5">
                  CPU 코어: {engineStatus.cpuCores}코어
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200/80 dark:border-[#232732]">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>저장공간 · 권한</span>
                </div>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100 mt-1.5">
                  저장공간: {engineStatus.freeStorageGB} / {engineStatus.totalStorageGB} GB 여유
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 mt-0.5">
                  전체 파일 접근: {engineStatus.hasAllFilesAccess ? '허용됨' : '미허용'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 leading-relaxed">
              Android APK에서 실행하면 내장 llama.cpp (.gguf), Google AI Edge LiteRT-LM (.litertlm), stable-diffusion.cpp (.safetensors / .gguf) 엔진과 기기 실시간 메모리·저장공간 정보가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>

        <p className="text-xs text-slate-400 dark:text-slate-500 text-center pt-1">
          모든 LLM 및 이미지 생성 미니앱에서 공식 프리셋 외 [기타 (직접 입력)] 커스텀 API 주소를 자유롭게 추가해 사용할 수 있습니다.
        </p>
      </div>
    </div>
  );
};
