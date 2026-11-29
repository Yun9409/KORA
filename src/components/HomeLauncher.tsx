import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Cpu,
  HardDrive,
  PackagePlus,
  RefreshCw,
  Settings,
  Sliders,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, EngineSettings, LocalModel } from '../types/studio';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { CartridgeIcon } from './CartridgeIcon';
import { CollapsibleBlock } from './CollapsibleBlock';

interface HomeLauncherProps {
  models: LocalModel[];
  settings: EngineSettings;
  cartridges: KoraCartridge[];
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab) => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onEjectCartridge: (id: string) => void;
  onMoveCartridge: (id: string, direction: -1 | 1) => void;
  onOpenVault: () => void;
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  models,
  settings,
  cartridges,
  onUpdateSettings,
  onOpenApp,
  onLaunchCartridge,
  onEjectCartridge,
  onMoveCartridge,
  onOpenVault,
}) => {
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const mountedCartridges = useMemo(
    () => cartridges.filter((c) => c.mounted),
    [cartridges]
  );

  useEffect(() => {
    if (mountedCartridges.length === 0 && editMode) {
      setEditMode(false);
    }
  }, [mountedCartridges.length, editMode]);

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

  const refreshEngineStatus = async () => {
    if (!isNative) return;
    setLoadingStatus(true);
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore outside Android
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
        return engineStatus.liteRtLoadedModel;
      }
      return activeLocalModel ? activeLocalModel.fileName : '로컬 모델 선택';
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      if (engineStatus?.llamaRunning && engineStatus.llamaLoadedModel) {
        return engineStatus.llamaLoadedModel;
      }
      return activeLocalModel ? activeLocalModel.fileName : '로컬 모델 선택';
    }
    if (settings.llmBaseUrl.trim() && settings.llmModelName.trim()) {
      return settings.llmModelName;
    }
    if (settings.llmBaseUrl.trim()) {
      return `${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]} · 모델 선택`;
    }
    return '연결된 모델 없음';
  }, [settings, engineStatus, activeLocalModel]);

  const currentRuntimeMeta = useMemo(() => {
    if (settings.activeLlmRuntime === 'litert_native') {
      return `LiteRT-LM · ${(engineStatus?.liteRtBackend || settings.liteRtBackend).toUpperCase()}`;
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      return 'llama.cpp · 로컬';
    }
    if (settings.llmBaseUrl.trim()) {
      return settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
    }
    return '로컬 모델 또는 API를 연결하세요';
  }, [settings, engineStatus]);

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
      setStatusNotice(`모델 전환: ${modelName}`);
      return;
    }

    if (value.startsWith('local::')) {
      const id = value.slice('local::'.length);
      const found = realLocalLlms.find((m) => m.id === id);
      if (!found?.filePath) return;

      if (!isNative) {
        setStatusError('로컬 모델 실행은 Android 앱에서 지원됩니다.');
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
          setStatusNotice(`로드 완료: ${res.modelName}`);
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
          setStatusNotice(`로드 완료: ${res.modelName}`);
        }
        await refreshEngineStatus();
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : '로컬 모델 로드 실패');
      } finally {
        setSwitchingModel(false);
      }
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
    <div className="flex-1 overflow-y-auto overscroll-contain bg-[#F5F6F8] dark:bg-[#0B0C0F]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-[max(2rem,var(--safe-bottom))] sm:py-7 space-y-6">
        {/* Compact Active Model Bar */}
        <section className="rounded-2xl border border-slate-200/90 dark:border-[#1E222C] bg-white dark:bg-[#12141B] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {currentRuntimeMeta}
              </p>
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white mt-0.5 truncate">
                {currentModelLabel}
              </h1>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenApp('models')}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] transition-colors whitespace-nowrap"
              >
                모델
              </button>
              <button
                type="button"
                onClick={() => onOpenApp('settings')}
                className="min-h-[40px] px-3 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                API
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={currentSelectValue}
              disabled={!hasAnySelectableModel || switchingModel}
              onChange={(e) => void handleQuickModelSelect(e.target.value)}
              aria-label="활성 LLM 모델 선택"
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A22] text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF] disabled:opacity-60"
            >
              {!hasAnySelectableModel && (
                <option value="">로컬 모델 추가 또는 API 연결</option>
              )}
              {hasAnySelectableModel && !currentSelectValue && (
                <option value="">모델 선택...</option>
              )}
              {realLocalLlms.length > 0 && (
                <optgroup label="로컬 모델">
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
                  <optgroup label={`API (${apiHostLabel})`}>
                    {settings.llmModelName &&
                      !settings.llmFetchedModels.includes(settings.llmModelName) && (
                        <option value={`api::${settings.llmModelName}`}>
                          {settings.llmModelName}
                        </option>
                      )}
                    {settings.llmFetchedModels.map((m) => (
                      <option key={m} value={`api::${m}`}>
                        {m}
                      </option>
                    ))}
                  </optgroup>
                )}
            </select>

            {switchingModel && (
              <RefreshCw className="w-4 h-4 text-[#3B9EFF] animate-spin shrink-0" />
            )}
          </div>

          {statusNotice && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400">{statusNotice}</p>
          )}
          {statusError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{statusError}</p>
          )}
        </section>

        {/* Modular Cartridge Deck */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                장착된 팩
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {mountedCartridges.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {mountedCartridges.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    editMode
                      ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF]'
                      : 'border-slate-200 dark:border-[#242834] bg-white dark:bg-[#12141B] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]/60'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {editMode ? '완료' : '편집'}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="min-h-[36px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                <PackagePlus className="w-3.5 h-3.5" />
                팩 보관함
              </button>
            </div>
          </div>

          {mountedCartridges.length === 0 ? (
            <button
              type="button"
              onClick={onOpenVault}
              className="w-full rounded-2xl border border-dashed border-slate-300 dark:border-[#2B303E] bg-white/70 dark:bg-[#12141B]/70 hover:border-[#3B9EFF] p-8 text-center space-y-2 transition-colors"
            >
              <PackagePlus className="w-7 h-7 mx-auto text-slate-400" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                장착된 팩이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                팩 보관함에서 RisuAI, 나이트메어 또는 로컬 팩을 장착해 보세요
              </p>
            </button>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {mountedCartridges.map((pack, idx) => (
                <div
                  key={pack.id}
                  className="relative group rounded-2xl border border-slate-200/90 dark:border-[#1F2430] bg-white dark:bg-[#12141B] hover:border-slate-300 dark:hover:border-[#31384A] overflow-hidden transition-colors flex flex-col"
                >
                  {/* Tactile Cartridge Top Bar */}
                  <div
                    className="h-1 w-full shrink-0"
                    style={{ backgroundColor: pack.accent }}
                  />

                  <button
                    type="button"
                    disabled={editMode}
                    onClick={() => onLaunchCartridge(pack)}
                    className="flex-1 text-left p-4 flex flex-col justify-between min-h-[132px] sm:min-h-[144px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3B9EFF] disabled:cursor-default"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${pack.accent}1A`,
                          color: pack.accent,
                        }}
                      >
                        <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
                      </div>
                      {!editMode && (
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200 group-hover:translate-x-0.5 transition-all mt-0.5 shrink-0" />
                      )}
                    </div>

                    <div className="mt-3.5 space-y-1 min-w-0">
                      <h3 className="text-[15px] font-bold text-slate-900 dark:text-white truncate">
                        {pack.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                        {pack.subtitle}
                      </p>
                    </div>
                  </button>

                  {/* Edit Mode Slot Controls (Reorder / Eject) */}
                  {editMode && (
                    <div className="px-3 pb-3 pt-1 flex items-center justify-between gap-1 border-t border-slate-100 dark:border-[#1B1F29]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveCartridge(pack.id, -1)}
                          className="h-8 w-8 rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 flex items-center justify-center disabled:opacity-30"
                          aria-label="앞으로 이동"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === mountedCartridges.length - 1}
                          onClick={() => onMoveCartridge(pack.id, 1)}
                          className="h-8 w-8 rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 flex items-center justify-center disabled:opacity-30"
                          aria-label="뒤로 이동"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEjectCartridge(pack.id)}
                        className="h-8 px-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <X className="w-3 h-3" />
                        해제
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Core System Utilities (Always accessible regardless of mounted packs) */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-0.5">
            시스템
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onOpenApp('models')}
              className="group text-left rounded-2xl border border-slate-200/90 dark:border-[#1F2430] bg-white dark:bg-[#12141B] hover:border-[#3B9EFF]/60 px-4 py-3.5 transition-colors flex items-center justify-between gap-3 min-h-[68px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-500 flex items-center justify-center shrink-0">
                  <Cpu className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    로컬 모델
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    LLM {realLocalLlms.length} · 이미지/보조 {realLocalImageModels.length}
                  </p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onOpenApp('settings')}
              className="group text-left rounded-2xl border border-slate-200/90 dark:border-[#1F2430] bg-white dark:bg-[#12141B] hover:border-[#3B9EFF]/60 px-4 py-3.5 transition-colors flex items-center justify-between gap-3 min-h-[68px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-slate-500/12 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <Settings className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    API · 설정
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {apiHostLabel} · 온도 {settings.temperature}
                  </p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#3B9EFF] shrink-0" />
            </button>
          </div>
        </section>

        {/* Collapsible Device & Engine Status */}
        <CollapsibleBlock
          title="기기 상태"
          subtitle={
            isNative && engineStatus
              ? `여유 RAM ${engineStatus.freeRamGB} / ${engineStatus.totalRamGB} GB · 저장공간 ${engineStatus.freeStorageGB} GB`
              : isNative
                ? '엔진 및 메모리 상태 확인'
                : '웹 미리보기 모드'
          }
          defaultOpen={false}
          headerRight={
            isNative ? (
              <button
                type="button"
                onClick={() => void refreshEngineStatus()}
                disabled={loadingStatus}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-500 hover:text-[#3B9EFF]"
                aria-label="상태 새로고침"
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
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A22] border border-slate-200/80 dark:border-[#232732] space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Zap className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>추론 엔진</span>
                </div>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100">
                  llama.cpp: {engineStatus.hasLlamaBinary ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100">
                  LiteRT-LM: {engineStatus.hasLiteRtEngine ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100">
                  SD.cpp: {engineStatus.hasSdBinary ? '준비됨' : '미포함'}
                </p>
                <p className="text-xs font-mono text-violet-600 dark:text-violet-400">
                  나이트메어: {engineStatus.hasNightmareEmbedded ? '준비됨' : '미포함'}
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A22] border border-slate-200/80 dark:border-[#232732] space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Sliders className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>메모리 · CPU</span>
                </div>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100">
                  RAM: {engineStatus.freeRamGB} / {engineStatus.totalRamGB} GB
                </p>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100">
                  CPU: {engineStatus.cpuCores}코어
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A22] border border-slate-200/80 dark:border-[#232732] space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>저장공간 · 권한</span>
                </div>
                <p className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100">
                  여유: {engineStatus.freeStorageGB} / {engineStatus.totalStorageGB} GB
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-100">
                  전체 파일 접근: {engineStatus.hasAllFilesAccess ? '허용' : '미허용'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 leading-relaxed">
              Android 앱에서 기기 메모리, 저장공간 및 로컬 추론 엔진 상태가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>
      </div>
    </div>
  );
};
