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
  LocalModel,
  ModelFormat,
  QuantType,
} from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import {
  syncActiveAiCoreRuntimeFromStatus,
  syncActiveLiteRtRuntimeFromStatus,
  syncActiveLlamaRuntimeFromStatus,
  unloadAllLocalLlm,
} from '../utils/onDeviceLifecycle';
import { isExcludedImageModelPath } from '../utils/sdStudioHelpers';
import { CollapsibleBlock } from './CollapsibleBlock';
import { AiCoreStatusCard, MlKitGenAiHubCard } from './AiCoreAndRoutingPanel';
import { ModelHubPanel } from './ModelHubPanel';

interface LocalModelsViewProps {
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenChat: () => void;
  onOpenImageStudio: () => void;
  onOpenAiCore?: () => void;
  embedded?: boolean;
}

type ModelFilterTab = 'all' | 'llm' | 'mmproj';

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

function isMmprojName(lower: string): boolean {
  return (
    lower.includes('mmproj') ||
    lower.includes('vision-proj') ||
    lower.includes('vision_proj') ||
    lower.includes('visual-proj') ||
    lower.includes('visual_proj') ||
    lower.includes('projector')
  );
}

function isImageDiffusionGguf(lower: string): boolean {
  return (
    lower.includes('moss-image') ||
    lower.includes('moss_image') ||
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
    lower.includes('stable-diffusion') ||
    lower.includes('t5xxl') ||
    lower.includes('clip_l') ||
    lower.includes('clip_g') ||
    lower.includes('vae')
  );
}

function isSupportedLocalLlmFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (!/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) return false;
  if (lower.endsWith('.gguf') && !isMmprojName(lower) && isImageDiffusionGguf(lower)) {
    return false;
  }
  return true;
}

function inferCategoryFromFile(
  fileName: string,
  nativeCategory?: LocalModel['category']
): 'llm' | 'encoder' {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.litertlm') || lowerName.endsWith('.task')) return 'llm';
  if (lowerName.endsWith('.tflite') || lowerName.endsWith('.onnx')) return 'encoder';
  if (isMmprojName(lowerName)) return 'encoder';
  if (nativeCategory === 'encoder' && isMmprojName(lowerName)) return 'encoder';
  return 'llm';
}

function inferFormatFromFile(fileName: string): ModelFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.litertlm') || lower.endsWith('.task')) return 'LITERT';
  if (lower.endsWith('.tflite')) return 'TFLITE';
  if (lower.endsWith('.onnx')) return 'ONNX';
  return 'GGUF';
}

function formatSize(sizeMB: number): string {
  if (sizeMB >= 1024) {
    return `${(sizeMB / 1024).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(sizeMB))} MB`;
}

const CATEGORY_LABELS: Record<'llm' | 'encoder', string> = {
  llm: 'LLM 채팅',
  encoder: '비전 프로젝터 (mmproj)',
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
  onOpenAiCore,
  embedded = false,
}) => {
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [filterTab, setFilterTab] = useState<ModelFilterTab>('all');
  const [scanning, setScanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [unloading, setUnloading] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const validModels = useMemo(
    () =>
      models.filter(
        (m) =>
          Boolean(m.filePath) &&
          !isExcludedImageModelPath(m.filePath) &&
          (m.category === 'llm' || m.category === 'encoder') &&
          isSupportedLocalLlmFile(m.fileName)
      ),
    [models]
  );

  const llmCount = useMemo(
    () => validModels.filter((m) => m.category === 'llm').length,
    [validModels]
  );
  const mmprojCount = useMemo(
    () => validModels.filter((m) => isMmprojName(m.fileName.toLowerCase())).length,
    [validModels]
  );

  const filteredModels = useMemo(() => {
    if (filterTab === 'llm') {
      return validModels.filter((m) => m.category === 'llm');
    }
    if (filterTab === 'mmproj') {
      return validModels.filter((m) => isMmprojName(m.fileName.toLowerCase()));
    }
    return validModels;
  }, [validModels, filterTab]);

  const refreshStatus = async () => {
    if (!isNative) return;
    try {
      const s = await KoraOnDevice.getEngineStatus();
      setEngineStatus(s);
      syncActiveAiCoreRuntimeFromStatus(s);
      syncActiveLiteRtRuntimeFromStatus(s);
      syncActiveLlamaRuntimeFromStatus(s);
    } catch {
      // Ignore outside native runtime
    }
  };

  useEffect(() => {
    void refreshStatus();
    if (!isNative || typeof window === 'undefined') return;
    const onRuntimeChanged = () => {
      void refreshStatus();
    };
    window.addEventListener('kora:engine-unloaded', onRuntimeChanged);
    window.addEventListener('kora:litert-runtime-updated', onRuntimeChanged);
    window.addEventListener('kora:llama-runtime-updated', onRuntimeChanged);
    return () => {
      window.removeEventListener('kora:engine-unloaded', onRuntimeChanged);
      window.removeEventListener('kora:litert-runtime-updated', onRuntimeChanged);
      window.removeEventListener('kora:llama-runtime-updated', onRuntimeChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const registerLocalFile = (
    fileName: string,
    filePath: string,
    sizeBytes: number,
    nativeCategory?: LocalModel['category']
  ): boolean => {
    const lower = fileName.toLowerCase();
    if (!isSupportedLocalLlmFile(lower)) return false;

    const normPath = filePath.trim().toLowerCase();
    const alreadyExists = models.some((m) => {
      const mPath = (m.filePath || '').trim().toLowerCase();
      if (normPath && mPath) {
        return mPath === normPath;
      }
      return m.fileName.trim().toLowerCase() === lower;
    });
    if (alreadyExists) return false;

    const category = inferCategoryFromFile(fileName, nativeCategory);
    const format = inferFormatFromFile(fileName);
    const isLiteRt = format === 'LITERT' || format === 'TFLITE';
    const isOnnx = format === 'ONNX';
    const cleanName = fileName.replace(/\.(gguf|litertlm|task|tflite|onnx)$/i, '');

    const model: LocalModel = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      fileName,
      filePath,
      category,
      format,
      engine: isLiteRt ? 'litert' : isOnnx ? 'external' : 'llama.cpp',
      baseArch: 'LLM',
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
    const nextCategory: 'llm' | 'encoder' = model.category === 'llm' ? 'encoder' : 'llm';
    if (nextCategory === 'encoder' && !isMmprojName(model.fileName.toLowerCase())) {
      setError(
        `파일명에 mmproj 또는 projector 키워드가 없는 일반 LLM 본체(${model.fileName})는 비전 프로젝터(mmproj)로 지정할 수 없습니다.`
      );
      return;
    }
    onUpdateModel({
      ...model,
      category: nextCategory,
      engine: 'llama.cpp',
      baseArch: 'LLM',
    });
    const settingsPatch: Partial<EngineSettings> = {};
    if (nextCategory === 'encoder' && settings.activeLocalModelId === model.id) {
      settingsPatch.activeLocalModelId = '';
      if (settings.activeLlmRuntime !== 'api') {
        settingsPatch.activeLlmRuntime = 'api';
      }
    }
    if (nextCategory === 'llm' && settings.llamaMmprojModelId === model.id) {
      settingsPatch.llamaMmprojModelId = '';
    }
    if (Object.keys(settingsPatch).length > 0) {
      onUpdateSettings(settingsPatch);
    }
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
      let validFound = 0;
      const seenScanPaths = new Set<string>();
      const seenScanNames = new Set<string>();
      for (const f of res.files || []) {
        if (isExcludedImageModelPath(f.path)) continue;
        if (!isSupportedLocalLlmFile(f.name)) continue;
        const normPath = (f.path || '').trim().toLowerCase();
        const normName = f.name.trim().toLowerCase();
        if (normPath) {
          if (seenScanPaths.has(normPath)) continue;
          seenScanPaths.add(normPath);
        } else {
          if (seenScanNames.has(normName)) continue;
          seenScanNames.add(normName);
        }
        validFound++;
        if (registerLocalFile(f.name, f.path, f.sizeBytes, f.category)) {
          added++;
        }
      }
      if (validFound === 0) {
        setNotice(
          res.hasAllFilesAccess
            ? 'Download / Documents / Models 폴더에서 LLM 모델 파일(.gguf, .litertlm, .task)을 찾지 못했습니다. [파일 직접 선택]을 사용해 보세요.'
            : '스캔된 LLM 파일이 없습니다. [모든 파일 접근 권한]을 허용하거나 [파일 직접 선택]을 사용해 주세요.'
        );
      } else {
        setNotice(
          `총 ${validFound}개 로컬 LLM 발견 · 새로 ${added}개 등록되었습니다.`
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
      if (isExcludedImageModelPath(picked.path) || !isSupportedLocalLlmFile(lower)) {
        setError(
          `지원하지 않는 파일입니다 (${picked.name}). 로컬 모델 관리는 언어 모델(.gguf, .litertlm, .task) 전용이며, 이미지 모델은 Nightmare 또는 ComfyUI/Forge에서 관리해 주세요.`
        );
        return;
      }
      const added = registerLocalFile(picked.name, picked.path, picked.sizeBytes);
      setNotice(
        added
          ? `${picked.name} 등록 완료${picked.copied ? ' (앱 전용 폴더로 복사됨)' : ' (원본 경로 직접 연결)'}`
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
    if (!isSupportedLocalLlmFile(file.name)) {
      setError(
        '로컬 모델 관리는 언어 모델(.gguf, .litertlm, .task) 전용입니다. 이미지 모델은 Nightmare 또는 ComfyUI/Forge에서 설정해 주세요.'
      );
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

    if (model.category === 'encoder') {
      if (!isMmprojName(model.fileName.toLowerCase())) {
        setError(
          `${model.fileName}은(는) mmproj 비전 프로젝터 파일이 아닙니다. 일반 LLM 본체는 LLM 채팅 모델로 선택해 주세요.`
        );
        return;
      }
      onUpdateSettings({ llamaMmprojModelId: model.id });
      setNotice(
        `로컬 비전 프로젝터(mmproj)로 지정됨: ${model.fileName} (로컬 이미지 번역 및 비전 추론에 자동 연결)`
      );
      return;
    }

    // LLM model selection — auto-loads when sending a chat message & auto-unloads when leaving Chat
    const isLiteRt =
      model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
    onUpdateSettings({
      activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
      activeLocalModelId: model.id,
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
      await unloadAllLocalLlm({ includeNightmare: true });
      if (
        settings.activeLlmRuntime === 'llama_native' ||
        settings.activeLlmRuntime === 'litert_native' ||
        settings.activeLlmRuntime === 'aicore'
      ) {
        onUpdateSettings({
          activeLlmRuntime: 'api',
        });
      }
      setNotice('실행 중인 모든 로컬 엔진을 언로드하고 메모리를 해제했습니다.');
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : '언로드 실패');
    } finally {
      setUnloading(false);
    }
  };

  const handleDeleteModel = async (model: LocalModel, deleteFileOnDisk: boolean) => {
    setDeletingId(model.id);
    setError(null);
    setNotice(null);
    try {
      if (isModelRunning(model)) {
        await unloadAllLocalLlm().catch(() => undefined);
      }
      const clearDeletedSettings = () => {
        const patch: Partial<EngineSettings> = {};
        if (settings.llamaMmprojModelId === model.id) {
          patch.llamaMmprojModelId = '';
        }
        if (settings.activeLocalModelId === model.id) {
          patch.activeLocalModelId = '';
          if (
            settings.activeLlmRuntime === 'llama_native' ||
            settings.activeLlmRuntime === 'litert_native'
          ) {
            patch.activeLlmRuntime = 'api';
          }
        }
        if (
          settings.llmModelName === model.fileName ||
          settings.llmModelName === model.name
        ) {
          patch.llmModelName = '';
        }
        if (Object.keys(patch).length > 0) {
          onUpdateSettings(patch);
        }
      };

      if (deleteFileOnDisk && isNative) {
        const res = await KoraOnDevice.deleteLocalModelFile({
          filePath: model.filePath || '',
          fileName: model.fileName,
        });
        if (!res.deleted && model.filePath) {
          setError('파일 삭제에 실패했습니다. Android 파일 접근 권한을 확인해 주세요.');
          return;
        }
        clearDeletedSettings();
        onDeleteModel(model.id);
        await refreshStatus();
        setNotice(
          `"${model.fileName}" 파일까지 완전히 삭제했습니다 (${
            res.freedMB > 0 ? `${res.freedMB} MB 확보` : '저장공간 정리 완료'
          }).`
        );
      } else {
        clearDeletedSettings();
        onDeleteModel(model.id);
        setNotice(`"${model.name}" 항목을 목록에서 제거했습니다.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '모델 삭제에 실패했습니다.');
    } finally {
      setPendingDeleteId(null);
      setDeletingId(null);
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
    return false;
  };

  const anyEngineRunning = Boolean(
    engineStatus?.llamaRunning || engineStatus?.liteRtLoaded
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
        accept=".gguf,.litertlm,.task"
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
        {/* Flat Action Bar (no double-nested card border when embedded inside Settings) */}
        <section
          className={
            embedded
              ? 'space-y-3'
              : 'kora-surface rounded-3xl p-5 space-y-4'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {!embedded && (
                <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-[#E3E3E3]">
                  로컬 모델
                </h1>
              )}
              <p className="text-xs text-slate-500 dark:text-[#9AA0A6]">
                .gguf (llama.cpp) · .litertlm / .task (LiteRT-LM)
              </p>
            </div>
            {(engineStatus?.llamaRunning || engineStatus?.liteRtLoaded || engineStatus?.aiCoreLoaded) && (
              <button
                type="button"
                onClick={onOpenChat}
                className="kora-btn-primary min-h-[40px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                채팅 열기
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanDevice()}
              className="kora-btn-primary w-full sm:w-auto min-h-[44px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <Search className={`w-4 h-4 shrink-0 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? '스캔 중...' : '기기 LLM 자동 스캔'}
            </button>

            <button
              type="button"
              disabled={picking}
              onClick={() => void handlePickFile()}
              className="kora-btn-glass w-full sm:w-auto min-h-[44px] px-4 rounded-full text-slate-800 dark:text-[#E3E3E3] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <FolderOpen className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
              {picking ? '선택 중...' : 'LLM 파일 직접 선택'}
            </button>

            {isNative && engineStatus && !engineStatus.hasAllFilesAccess && (
              <button
                type="button"
                onClick={() => void handleRequestPermission()}
                className="col-span-2 sm:col-span-1 w-full sm:w-auto min-h-[44px] px-4 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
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

        {/* Android AICore (Gemini Nano / ML Kit GenAI) */}
        <AiCoreStatusCard
          settings={settings}
          compact={embedded}
          onSelectAiCore={() => {
            onUpdateSettings({ activeLlmRuntime: 'aicore' });
            setNotice(
              '채팅 모델 선택됨: Android AICore (Gemini Nano) — 별도 모델 파일 없이 시스템 엔진으로 동작합니다.'
            );
          }}
          onStatusChange={(msg) => setNotice(msg)}
        />

        {/* ML Kit GenAI Feature Hub */}
        <MlKitGenAiHubCard
          settings={settings}
          compact={embedded}
          onUpdateMlKitSettings={(next) => onUpdateSettings({ mlKitGenAi: next })}
          onOpenAiCoreHub={onOpenAiCore}
          onStatusChange={(msg) => setNotice(msg)}
        />

        {/* Collapsible Embedded Engines Status */}
        <CollapsibleBlock
          className={embedded ? '!bg-[var(--kora-surface-2)] rounded-2xl' : ''}
          title="내장 엔진 상태"
          subtitle={
            engineStatus
              ? `저장공간 ${engineStatus.freeStorageGB} GB 여유`
              : isNative
                ? '상태 확인 중...'
                : 'Android APK 전용'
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
                  내장 추론 엔진
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  llama.cpp (.gguf):{' '}
                  {engineStatus.hasLlamaBinary
                    ? engineStatus.llamaRunning
                      ? `실행 중 (${engineStatus.llamaLoadedModel}${
                          engineStatus.llamaActiveBackend
                            ? ` · ${engineStatus.llamaActiveBackend}`
                            : ''
                        }${
                          engineStatus.llamaContextSize
                            ? ` · ${engineStatus.llamaContextSize} ctx`
                            : ''
                        })`
                      : '대기 중'
                    : '미포함'}
                </p>
                {engineStatus.llamaRunning && engineStatus.llamaFallbackReason && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-300">
                    폴백 사유: {engineStatus.llamaFallbackReason}
                  </p>
                )}
                <p className="text-slate-600 dark:text-slate-300">
                  LiteRT-LM (.litertlm):{' '}
                  {engineStatus.hasLiteRtEngine
                    ? engineStatus.liteRtLoaded
                      ? `로드됨 (${engineStatus.liteRtLoadedModel} · ${engineStatus.liteRtBackend})`
                      : '대기 중'
                    : '미포함'}
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  Nightmare:{' '}
                  {engineStatus.hasNightmareEmbedded ? '준비됨 (8820)' : '미포함'}
                </p>
              </div>
              <div className="kora-glass-tile p-3 rounded-xl space-y-1 tabular-nums">
                <p className="font-sans font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  저장공간
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  여유 저장공간: {engineStatus.freeStorageGB} GB / {engineStatus.totalStorageGB} GB
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
              Android 기기에서 내장 엔진 상태가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>

        {/* LLM-Only Model Hub (Hugging Face Search & Curated GGUF Downloads) */}
        <CollapsibleBlock
          className={embedded ? '!bg-[var(--kora-surface-2)] rounded-2xl' : ''}
          title="모델 허브 (Hugging Face)"
          subtitle="추천 GGUF · Hugging Face 검색 및 다운로드"
          defaultOpen={false}
        >
          <div className="pt-2">
            <ModelHubPanel
              settings={settings}
              models={validModels}
              onAddModel={onAddModel}
              onUpdateSettings={onUpdateSettings}
            />
          </div>
        </CollapsibleBlock>

        {/* Registered Local Models List + Segmented Filter */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1 p-1 rounded-full bg-[var(--kora-surface-2)]">
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'all'
                    ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                    : 'text-slate-600 dark:text-[#9AA0A6] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                전체 ({validModels.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('llm')}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'llm'
                    ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                    : 'text-slate-600 dark:text-[#9AA0A6] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                LLM 채팅 ({llmCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('mmproj')}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filterTab === 'mmproj'
                    ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                    : 'text-slate-600 dark:text-[#9AA0A6] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                비전 mmproj ({mmprojCount})
              </button>
            </div>

            {anyEngineRunning && (
              <button
                type="button"
                disabled={unloading}
                onClick={() => void handleUnloadAll()}
                className="min-h-[36px] px-2.5 text-xs font-medium text-rose-500 hover:underline flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
              >
                <Square className="w-3 h-3" />
                {unloading ? '언로드 중...' : '실행 중 엔진 모두 언로드'}
              </button>
            )}
          </div>

          {filteredModels.length === 0 ? (
            <div className="kora-surface rounded-2xl border-dashed p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                등록된 로컬 LLM 모델이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                상단의 [기기 LLM 자동 스캔], [LLM 파일 직접 선택], 또는 [LLM 모델 허브]에서 .gguf / .litertlm / .task 언어 모델을 등록해 주세요.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredModels.map((model) => {
                const isLiteRt =
                  model.format === 'LITERT' ||
                  /\.(litertlm|task)$/i.test(model.fileName);
                const isMmproj =
                  model.category === 'encoder' &&
                  isMmprojName(model.fileName.toLowerCase());
                const running = isModelRunning(model);
                const isSelected =
                  (model.category === 'llm' &&
                    settings.activeLocalModelId === model.id &&
                    (settings.activeLlmRuntime === 'llama_native' ||
                      settings.activeLlmRuntime === 'litert_native')) ||
                  (isMmproj && settings.llamaMmprojModelId === model.id);
                const canSwitchCategory =
                  !isLiteRt &&
                  Boolean(onUpdateModel) &&
                  (model.format === 'GGUF' || /\.gguf$/i.test(model.fileName)) &&
                  (model.category === 'encoder' || isMmprojName(model.fileName.toLowerCase()));

                const engineLabel = isMmproj
                  ? '비전 프로젝터 (mmproj)'
                  : isLiteRt
                    ? 'LiteRT-LM (GPU/CPU)'
                    : 'llama.cpp (GGUF)';

                return (
                  <div
                    key={model.id}
                    className={`${
                      embedded ? 'bg-[var(--kora-surface-2)]' : 'kora-surface'
                    } rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3.5 ${
                      running || isSelected ? 'ring-2 ring-[var(--kora-accent)]/60' : ''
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
                        {running
                          ? isLiteRt && engineStatus?.liteRtMaxTokens
                            ? ` · 실행 중 (${engineStatus.liteRtMaxTokens} ctx${
                                engineStatus.liteRtContextFallbackApplied ? ' · 자동 폴백' : ''
                              })`
                            : !isLiteRt && engineStatus?.llamaRunning
                              ? ` · 실행 중 (${engineStatus.llamaActiveBackend || 'CPU'}${
                                  engineStatus.llamaContextSize
                                    ? ` · ${engineStatus.llamaContextSize} ctx`
                                    : ''
                                })`
                              : ' · 실행 중'
                          : isSelected
                            ? ' · 선택됨 (자동 로드)'
                            : ''}
                      </p>

                      {running && !isLiteRt && engineStatus?.llamaRunning && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold ${
                              /vulkan|hexagon|npu|htp|opencl|gpu/i.test(
                                engineStatus.llamaActiveBackend || ''
                              )
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {engineStatus.llamaActiveBackend || 'CPU'}
                          </span>
                          {engineStatus.llamaContextSize ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-[var(--kora-surface-3)] text-slate-600 dark:text-slate-300">
                              {engineStatus.llamaRequestedContextSize &&
                              engineStatus.llamaRequestedContextSize >
                                engineStatus.llamaContextSize
                                ? `ctx ${engineStatus.llamaRequestedContextSize}→${engineStatus.llamaContextSize}`
                                : `ctx ${engineStatus.llamaContextSize}`}
                            </span>
                          ) : null}
                          {engineStatus.llamaFallbackReason && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/12 text-amber-700 dark:text-amber-300">
                              {engineStatus.llamaFallbackReason}
                            </span>
                          )}
                        </div>
                      )}

                      {model.filePath && (
                        <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          {model.filePath}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {isSelected && !isMmproj ? (
                        <>
                          <button
                            type="button"
                            onClick={onOpenChat}
                            className="kora-btn-primary flex-1 min-h-[42px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            선택됨 · 채팅 열기
                          </button>
                          {running && (
                            <button
                              type="button"
                              disabled={unloading}
                              onClick={() => void handleUnloadAll()}
                              className="kora-btn-glass min-h-[42px] px-3.5 rounded-full text-xs font-medium text-slate-600 dark:text-[#C4C7C5] hover:text-rose-500 whitespace-nowrap shrink-0"
                            >
                              언로드
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleLoadModel(model)}
                            className={`flex-1 min-h-[42px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
                              isSelected
                                ? 'kora-btn-tonal'
                                : 'kora-btn-primary'
                            }`}
                          >
                            <Play className="w-3.5 h-3.5" />
                            {isMmproj
                              ? isSelected
                                ? 'mmproj 비전 프로젝터 연결됨'
                                : 'mmproj 비전 프로젝터로 연결'
                              : running
                                ? '실행 중 · 채팅 모델로 다시 선택'
                                : '채팅 모델로 선택 (자동 로드)'}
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
                      )}

                      {canSwitchCategory && (
                        <button
                          type="button"
                          onClick={() => handleToggleCategory(model)}
                          className="kora-btn-glass min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-[#3B9EFF] shrink-0"
                          aria-label="모델 용도 전환"
                          title={
                            isMmproj
                              ? 'LLM 채팅 모델로 전환'
                              : '비전 프로젝터(mmproj)로 용도 전환'
                          }
                        >
                          <ArrowLeftRight className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={deletingId === model.id}
                        onClick={() =>
                          setPendingDeleteId((prev) =>
                            prev === model.id ? null : model.id
                          )
                        }
                        className="kora-btn-glass min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 disabled:opacity-45 shrink-0"
                        aria-label="모델 삭제 옵션 열기"
                        title="모델 파일 삭제 또는 목록에서 제거"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {pendingDeleteId === model.id && (
                      <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-rose-600 dark:text-rose-300 font-medium">
                          {isNative
                            ? '저장된 모델 파일까지 함께 삭제할까요?'
                            : '이 모델을 목록에서 삭제할까요?'}
                        </span>
                        <div className="flex items-center gap-1.5 ml-auto">
                          {isNative ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingId === model.id}
                                onClick={() => void handleDeleteModel(model, true)}
                                className="h-8 px-2.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                              >
                                {deletingId === model.id ? '삭제 중...' : '파일까지 완전 삭제'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === model.id}
                                onClick={() => void handleDeleteModel(model, false)}
                                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
                              >
                                목록에서만 제거
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={deletingId === model.id}
                              onClick={() => void handleDeleteModel(model, false)}
                              className="h-8 px-2.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                            >
                              삭제 확인
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={deletingId === model.id}
                            onClick={() => setPendingDeleteId(null)}
                            className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-300 whitespace-nowrap"
                          >
                            취소
                          </button>
                        </div>
                      </div>
                    )}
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
