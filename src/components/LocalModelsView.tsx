import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cpu,
  FolderOpen,
  HardDrive,
  MessageSquare,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import type { EngineSettings, LocalModel, QuantType } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { CollapsibleBlock } from './CollapsibleBlock';

interface LocalModelsViewProps {
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenChat: () => void;
}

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

function formatSize(sizeMB: number): string {
  if (sizeMB >= 1024) {
    return `${(sizeMB / 1024).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(sizeMB))} MB`;
}

export const LocalModelsView: React.FC<LocalModelsViewProps> = ({
  models,
  onAddModel,
  onDeleteModel,
  settings,
  onUpdateSettings,
  onOpenChat,
}) => {
  const isNative = isNativeAndroidApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [scanning, setScanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [loadingModelId, setLoadingModelId] = useState<string | null>(null);
  const [unloading, setUnloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const llmModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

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

  const registerLocalFile = (fileName: string, filePath: string, sizeBytes: number): boolean => {
    const lower = fileName.toLowerCase();
    const isLiteRt = lower.endsWith('.litertlm') || lower.endsWith('.task');
    const isGguf = lower.endsWith('.gguf');
    if (!isLiteRt && !isGguf) return false;

    const alreadyExists = models.some(
      (m) =>
        (filePath && m.filePath === filePath) ||
        m.fileName.toLowerCase() === lower
    );
    if (alreadyExists) return false;

    const cleanName = fileName.replace(/\.(gguf|litertlm|task)$/i, '');
    const model: LocalModel = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      fileName,
      filePath,
      category: 'llm',
      format: isLiteRt ? 'LITERT' : 'GGUF',
      engine: isLiteRt ? 'litert' : 'llama.cpp',
      baseArch: 'LLM',
      quantization: inferQuantFromName(fileName),
      sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024))),
      addedAt: new Date().toISOString().slice(0, 10),
      source: 'local',
    };
    onAddModel(model);
    return true;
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
        if (registerLocalFile(f.name, f.path, f.sizeBytes)) {
          added++;
        }
      }
      if ((res.files || []).length === 0) {
        setNotice(
          res.hasAllFilesAccess
            ? 'Download / Documents / Models 폴더에서 .gguf 또는 .litertlm LLM 파일을 찾지 못했습니다. [파일 직접 선택]을 사용해 보세요.'
            : '스캔된 파일이 없습니다. [모든 파일 접근 권한]을 허용하거나 [파일 직접 선택]을 사용해 주세요.'
        );
      } else {
        setNotice(
          `총 ${res.files.length}개 LLM 파일 발견 · 새로 ${added}개 등록되었습니다.`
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
      if (
        !lower.endsWith('.gguf') &&
        !lower.endsWith('.litertlm') &&
        !lower.endsWith('.task')
      ) {
        setError(
          `지원하지 않는 확장자입니다 (${picked.name}). .gguf, .litertlm, .task LLM 파일을 선택해 주세요.`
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
    if (
      !lower.endsWith('.gguf') &&
      !lower.endsWith('.litertlm') &&
      !lower.endsWith('.task')
    ) {
      setError('.gguf, .litertlm 또는 .task LLM 파일만 등록할 수 있습니다.');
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
    if (!isNative) {
      setError('온디바이스 모델 로드는 Android APK에서 실행됩니다.');
      return;
    }
    setLoadingModelId(model.id);
    setError(null);
    setNotice(null);
    try {
      const isLiteRt =
        model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
      if (isLiteRt) {
        const res = await KoraOnDevice.loadLiteRtModel({
          modelPath: model.filePath,
          backend: settings.liteRtBackend,
          maxTokens: settings.contextSize,
          threads: settings.nThreads,
        });
        onUpdateSettings({
          activeLlmRuntime: 'litert_native',
          activeLocalModelId: model.id,
          llmModelName: res.modelName,
          useBuiltInFreeChat: false,
        });
        setNotice(
          `LiteRT-LM 로드 완료: ${res.modelName} (${res.backend})${
            res.fallbackNote ? ` · ${res.fallbackNote}` : ''
          }`
        );
      } else {
        const res = await KoraOnDevice.startLlamaServer({
          modelPath: model.filePath,
          contextSize: settings.contextSize,
          threads: settings.nThreads,
        });
        onUpdateSettings({
          activeLlmRuntime: 'llama_native',
          activeLocalModelId: model.id,
          llmModelName: res.modelName,
          useBuiltInFreeChat: false,
        });
        setNotice(`llama.cpp 실행 완료: ${res.modelName} (127.0.0.1:${res.port})`);
      }
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : '로컬 모델 로드 실패');
    } finally {
      setLoadingModelId(null);
    }
  };

  const handleUnloadAll = async () => {
    if (!isNative) return;
    setUnloading(true);
    setError(null);
    try {
      await KoraOnDevice.stopLlamaServer().catch(() => undefined);
      await KoraOnDevice.unloadLiteRtModel().catch(() => undefined);
      if (
        settings.activeLlmRuntime === 'llama_native' ||
        settings.activeLlmRuntime === 'litert_native'
      ) {
        onUpdateSettings({
          activeLlmRuntime: 'api',
          activeLocalModelId: '',
        });
      }
      setNotice('실행 중인 로컬 LLM 모델을 언로드하고 메모리를 해제했습니다.');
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
    return false;
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={webFileInputRef}
        type="file"
        className="hidden"
        onChange={handleWebFileSelected}
      />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5 pb-10">
        {/* Action Bar */}
        <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                내 기기 로컬 LLM
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                지원 포맷: .gguf (내장 llama.cpp) · .litertlm / .task (내장 LiteRT-LM GPU/CPU)
              </p>
            </div>
            {(engineStatus?.llamaRunning || engineStatus?.liteRtLoaded) && (
              <button
                type="button"
                onClick={onOpenChat}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                RisuAI 채팅 열기
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanDevice()}
              className="min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
            >
              <Search className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? '스캔 중...' : '기기 LLM 자동 스캔'}
            </button>

            <button
              type="button"
              disabled={picking}
              onClick={() => void handlePickFile()}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] text-xs font-semibold flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
            >
              <FolderOpen className="w-4 h-4 text-[#3B9EFF]" />
              {picking ? '선택 중...' : '파일 직접 선택 (.gguf / .litertlm)'}
            </button>

            {isNative && engineStatus && !engineStatus.hasAllFilesAccess && (
              <button
                type="button"
                onClick={() => void handleRequestPermission()}
                className="min-h-[44px] px-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4" />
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
                className="text-rose-500 hover:underline shrink-0"
              >
                닫기
              </button>
            </div>
          )}
        </section>

        {/* Collapsible Device Resource & Embedded Engines Status */}
        <CollapsibleBlock
          title="기기 리소스 · 내장 엔진 상태"
          subtitle={
            engineStatus
              ? `RAM ${engineStatus.freeRamGB}/${engineStatus.totalRamGB} GB · 저장공간 ${engineStatus.freeStorageGB} GB 여유`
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
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#262B36] text-slate-500 hover:text-[#3B9EFF]"
                aria-label="새로고침"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            ) : undefined
          }
        >
          {engineStatus ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs font-mono">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200/80 dark:border-[#232732] space-y-1">
                <p className="font-sans font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  내장 LLM 엔진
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
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200/80 dark:border-[#232732] space-y-1 tabular-nums">
                <p className="font-sans font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  메모리 · 저장공간
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  여유 RAM: {engineStatus.freeRamGB} GB / 전체 {engineStatus.totalRamGB} GB ({engineStatus.cpuCores}코어)
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  여유 저장공간: {engineStatus.freeStorageGB} GB / {engineStatus.totalStorageGB} GB
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
              Android 기기에서 실행하면 실시간 RAM·저장공간 및 내장 llama.cpp / LiteRT-LM 엔진 상태가 표시됩니다.
            </p>
          )}
        </CollapsibleBlock>

        {/* Registered Real Local LLM Models */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              등록된 로컬 LLM ({llmModels.length}개)
            </h2>
            {(engineStatus?.llamaRunning || engineStatus?.liteRtLoaded) && (
              <button
                type="button"
                disabled={unloading}
                onClick={() => void handleUnloadAll()}
                className="text-xs font-medium text-rose-500 hover:underline flex items-center gap-1"
              >
                <Square className="w-3 h-3" />
                {unloading ? '언로드 중...' : '현재 모델 언로드'}
              </button>
            )}
          </div>

          {llmModels.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#2A303D] bg-white/60 dark:bg-[#12141A]/60 p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                등록된 로컬 모델이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                가짜 카탈로그 항목은 표시하지 않습니다. 상단의 [기기 LLM 자동 스캔] 또는 [파일 직접 선택]을 눌러 기기에 저장된 .gguf / .litertlm 파일을 등록해 주세요.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {llmModels.map((model) => {
                const isLiteRt =
                  model.format === 'LITERT' ||
                  /\.(litertlm|task)$/i.test(model.fileName);
                const running = isModelRunning(model);
                const isLoading = loadingModelId === model.id;

                return (
                  <div
                    key={model.id}
                    className={`rounded-2xl border p-4 bg-white dark:bg-[#12141A] flex flex-col justify-between gap-3.5 ${
                      running
                        ? 'border-[#3B9EFF]'
                        : 'border-slate-200 dark:border-[#222630]'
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
                        {isLiteRt ? 'LiteRT-LM (GPU/CPU)' : 'llama.cpp (GGUF)'} ·{' '}
                        {model.quantization}
                        {running ? ' · 실행 중' : ''}
                      </p>

                      {model.filePath && (
                        <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          {model.filePath}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {running ? (
                        <>
                          <button
                            type="button"
                            onClick={onOpenChat}
                            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            채팅에서 사용 중
                          </button>
                          <button
                            type="button"
                            disabled={unloading}
                            onClick={() => void handleUnloadAll()}
                            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-rose-500 hover:text-rose-500"
                          >
                            언로드
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isLoading || loadingModelId !== null}
                          onClick={() => void handleLoadModel(model)}
                          className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {isLoading ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              로드 중...
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              모델 로드
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteModel(model.id)}
                        className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#2A303D] text-slate-400 hover:text-rose-500 hover:border-rose-500/50 transition-colors"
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
