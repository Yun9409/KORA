import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  PackagePlus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, EngineSettings, LocalModel } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import {
  isMmprojModelFile,
  unloadAllLocalLlm,
} from '../utils/onDeviceLifecycle';
import { useI18n } from '../utils/i18n';
import { CartridgeIcon } from './CartridgeIcon';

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
  const { t } = useI18n();
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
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
          !isMmprojModelFile(m.fileName) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );


  const activeLocalModel = useMemo(
    () => realLocalLlms.find((m) => m.id === settings.activeLocalModelId) || null,
    [realLocalLlms, settings.activeLocalModelId]
  );

  const refreshEngineStatus = async () => {
    if (!isNative) return;
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
    } catch {
      // Ignore outside Android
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
    return '모델 미연결';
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
    return '설정에서 모델이나 API를 연결하세요';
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
      });
      if (isNative) {
        await unloadAllLocalLlm();
        await refreshEngineStatus();
      }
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
        // Never hold weights in RAM just from selecting in Home; unload any previously loaded model
        // and transparently load on-demand when the user sends a message or translation request.
        await unloadAllLocalLlm();
        onUpdateSettings({
          activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
          activeLocalModelId: found.id,
        });
        setStatusNotice(`선택됨: ${found.fileName}`);
        await refreshEngineStatus();
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : '로컬 모델 전환 실패');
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
      className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain"
      data-launching={isLaunching ? 'true' : undefined}
    >
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-6 sm:py-7 space-y-6">
        {/* Active Model Console Bar */}
        <section className="kora-surface relative overflow-hidden rounded-2xl p-4 sm:p-5 space-y-3.5">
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
                onClick={(e) => onOpenApp('settings', getClickOrigin(e), '#6366F1')}
                className="kora-btn-primary min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Settings className="w-3.5 h-3.5" />
                {t('nav.settings')}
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
                  Boolean(settings.llmModelName.trim() && !/\.(gguf|litertlm|task)$/i.test(settings.llmModelName))) && (
                  <optgroup label={`API (${apiHostLabel})`}>
                    {settings.llmModelName &&
                      !/\.(gguf|litertlm|task)$/i.test(settings.llmModelName) &&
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
        </section>

        {/* Modular Liquid Glass Cartridge Deck */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                {t('home.mountedPacks')}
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
                  className={`kora-press min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    editMode
                      ? 'border border-indigo-500/50 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {editMode ? t('home.done') : t('home.edit')}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <PackagePlus className="w-3.5 h-3.5" />
                {t('home.packVault')}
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
                표시할 앱이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                앱 관리에서 원하는 기능을 추가하세요
              </p>
            </button>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3.5">
              {mountedCartridges.map((pack, idx) => (
                <motion.div
                  key={pack.id}
                  layout
                  transition={{
                    layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                  }}
                  style={{ '--pack-accent': pack.accent } as React.CSSProperties}
                  className="kora-cartridge group rounded-2xl flex flex-col"
                >
                  <button
                    type="button"
                    disabled={editMode}
                    onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                    className="relative z-10 flex-1 text-left p-4 flex flex-col justify-between min-h-[126px] sm:min-h-[138px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 disabled:cursor-default"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="kora-module-icon-box w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border transition-transform duration-200 ease-out group-hover:scale-105">
                        <CartridgeIcon
                          icon={pack.icon}
                          className="w-[22px] h-[22px]"
                        />
                      </div>

                      {!editMode && (
                        <ArrowRight className="w-4 h-4 mt-1 text-slate-400 dark:text-slate-500 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
                      )}
                    </div>

                    <div className="mt-4 space-y-1 min-w-0">
                      <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
                        {pack.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">
                        {pack.subtitle}
                      </p>
                    </div>
                  </button>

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
                            className="kora-btn-glass h-9 w-9 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center disabled:opacity-30"
                            aria-label="앞으로 이동"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mountedCartridges.length - 1}
                            onClick={() => onMoveCartridge(pack.id, 1)}
                            className="kora-btn-glass h-9 w-9 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center disabled:opacity-30"
                            aria-label="뒤로 이동"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onEjectCartridge(pack.id)}
                          className="kora-press h-9 px-2.5 rounded-lg border border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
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
      </div>
    </div>
  );
};
