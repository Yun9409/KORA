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
import { AnimatePresence, motion } from 'motion/react';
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

export interface LaunchOrigin {
  x: number;
  y: number;
}

interface HomeLauncherProps {
  models: LocalModel[];
  settings: EngineSettings;
  cartridges: KoraCartridge[];
  isLaunching?: boolean;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab, origin?: LaunchOrigin, accent?: string) => void;
  onLaunchCartridge: (pack: KoraCartridge, origin?: LaunchOrigin) => void;
  onEjectCartridge: (id: string) => void;
  onMoveCartridge: (id: string, direction: -1 | 1) => void;
  onOpenVault: () => void;
}

function getClickOrigin(e: React.MouseEvent<HTMLElement>): LaunchOrigin {
  if (e.clientX > 0 || e.clientY > 0) {
    return { x: e.clientX, y: e.clientY };
  }
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  models,
  settings,
  cartridges,
  isLaunching = false,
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
    <div
      className={`kora-studio-canvas flex-1 overflow-y-auto overscroll-contain ${
        isLaunching ? 'kora-home-leaving' : ''
      }`}
    >
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-[max(2rem,var(--safe-bottom))] sm:py-7 space-y-6">
        {/* Liquid Glass Active Model Console Bar */}
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="kora-surface relative overflow-hidden rounded-2xl p-4 space-y-3"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1px]"
            style={{
              background:
                'linear-gradient(90deg, transparent 8%, rgba(148, 197, 255, 0.30) 45%, rgba(255, 255, 255, 0.38) 55%, transparent 92%)',
            }}
          />

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                {currentRuntimeMeta}
              </p>
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white mt-0.5 truncate">
                {currentModelLabel}
              </h1>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={(e) => onOpenApp('models', getClickOrigin(e), '#10B981')}
                className="kora-btn-glass min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 whitespace-nowrap"
              >
                모델
              </button>
              <button
                type="button"
                onClick={(e) => onOpenApp('settings', getClickOrigin(e), '#94A3B8')}
                className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap"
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
              className="kora-input flex-1 min-w-0 min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 disabled:opacity-60"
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
            <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              {statusNotice}
            </p>
          )}
          {statusError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
              {statusError}
            </p>
          )}
        </motion.section>

        {/* Modular Liquid Glass Cartridge Deck */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                장착된 팩
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {String(mountedCartridges.length).padStart(2, '0')}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {mountedCartridges.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className={`kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                    editMode
                      ? 'border border-[#3B9EFF]/60 bg-[#3B9EFF]/18 text-[#2B8AEF] dark:text-[#78C2FF]'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {editMode ? '완료' : '편집'}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="kora-btn-primary min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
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
              className="kora-surface-interactive w-full rounded-2xl border-dashed p-8 text-center space-y-2"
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
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3.5">
              {mountedCartridges.map((pack, idx) => (
                <motion.div
                  key={pack.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.18,
                    delay: idx * 0.02,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={{ '--pack-accent': pack.accent } as React.CSSProperties}
                  className="kora-cartridge group rounded-2xl flex flex-col"
                >
                  <button
                    type="button"
                    disabled={editMode}
                    onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                    className="relative z-10 flex-1 text-left p-4 pb-5 flex flex-col justify-between min-h-[138px] sm:min-h-[150px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3B9EFF] disabled:cursor-default"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border transition-transform duration-200 ease-out group-hover:scale-105"
                        style={{
                          background: `linear-gradient(155deg, ${pack.accent}20 0%, ${pack.accent}09 100%)`,
                          borderColor: `${pack.accent}38`,
                          boxShadow: `inset 0 1px 0 rgba(255,255,255,0.22), 0 4px 12px -8px ${pack.accent}66`,
                          color: pack.accent,
                        }}
                      >
                        <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
                      </div>

                      <div className="flex items-center gap-1.5 mt-0.5 shrink-0">
                        <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        {!editMode && (
                          <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150" />
                        )}
                      </div>
                    </div>

                    <div className="mt-4 space-y-1 min-w-0">
                      <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
                        {pack.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300/85 leading-snug line-clamp-2">
                        {pack.subtitle}
                      </p>
                    </div>
                  </button>

                  {/* Straight Linear Light Source along Bottom Edge Diffusing Upward into the Glass */}
                  <div aria-hidden="true" className="kora-bottom-light-bar" />

                  {/* Edit Mode Slot Controls (Reorder / Eject) */}
                  <AnimatePresence initial={false}>
                    {editMode && (
                      <motion.div
                        key="edit-bar"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.15 }}
                        className="relative z-10 px-3 pb-3 pt-2 flex items-center justify-between gap-1 border-t border-slate-200/60 dark:border-white/[0.08]"
                      >
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveCartridge(pack.id, -1)}
                            className="kora-btn-glass h-8 w-8 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center disabled:opacity-30"
                            aria-label="앞으로 이동"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mountedCartridges.length - 1}
                            onClick={() => onMoveCartridge(pack.id, 1)}
                            className="kora-btn-glass h-8 w-8 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center disabled:opacity-30"
                            aria-label="뒤로 이동"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onEjectCartridge(pack.id)}
                          className="kora-press h-8 px-2.5 rounded-lg border border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <X className="w-3 h-3" />
                          해제
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              ))}
            </div>
          )}
        </section>

        {/* Core System Utilities */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-0.5">
            시스템
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={(e) => onOpenApp('models', getClickOrigin(e), '#10B981')}
              style={{ '--pack-accent': '#10B981' } as React.CSSProperties}
              className="kora-surface-interactive group text-left rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 min-h-[72px]"
            >
              <div className="relative z-10 flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-400/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                  <Cpu className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    로컬 모델
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300/85 truncate tabular-nums">
                    LLM {realLocalLlms.length} · 이미지/보조 {realLocalImageModels.length}
                  </p>
                </div>
              </div>
              <ArrowRight className="relative z-10 w-4 h-4 text-slate-400 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all shrink-0" />
              <div aria-hidden="true" className="kora-bottom-light-bar" />
            </button>

            <button
              type="button"
              onClick={(e) => onOpenApp('settings', getClickOrigin(e), '#94A3B8')}
              style={{ '--pack-accent': '#94A3B8' } as React.CSSProperties}
              className="kora-surface-interactive group text-left rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 min-h-[72px]"
            >
              <div className="relative z-10 flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-slate-400/14 border border-slate-400/30 text-slate-600 dark:text-slate-200 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                  <Settings className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    API · 설정
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300/85 truncate">
                    {apiHostLabel} · 온도 {settings.temperature}
                  </p>
                </div>
              </div>
              <ArrowRight className="relative z-10 w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 group-hover:translate-x-0.5 transition-all shrink-0" />
              <div aria-hidden="true" className="kora-bottom-light-bar" />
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
                className="kora-btn-glass min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF]"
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
              <div className="p-3 rounded-xl bg-white/55 dark:bg-white/[0.04] border border-white/80 dark:border-white/[0.08] space-y-1">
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
                <p className="text-xs font-mono text-violet-600 dark:text-violet-300">
                  나이트메어: {engineStatus.hasNightmareEmbedded ? '준비됨' : '미포함'}
                </p>
              </div>

              <div className="p-3 rounded-xl bg-white/55 dark:bg-white/[0.04] border border-white/80 dark:border-white/[0.08] space-y-1">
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

              <div className="p-3 rounded-xl bg-white/55 dark:bg-white/[0.04] border border-white/80 dark:border-white/[0.08] space-y-1">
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
            <p className="text-xs text-slate-600 dark:text-slate-400 pt-2 leading-relaxed">
              Android 앱에서 기기 메모리, 저장공간 및 로컬 추론 엔진 상태가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>
      </div>
    </div>
  );
};
