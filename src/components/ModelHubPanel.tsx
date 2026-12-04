import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react';
import type { EngineSettings, LocalModel } from '../types/studio';
import {
  CURATED_ONDEVICE_PACKAGES,
  fetchHuggingFaceRepoFiles,
  searchCivitaiModels,
  searchHuggingFaceModels,
  type HubDownloadItem,
  type HuggingFaceRepoFile,
  type HuggingFaceRepoSearchItem,
} from '../utils/modelHubAndComfy';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type NativeDownloadStatus,
} from '../utils/nativeBridge';

interface ModelHubPanelProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenSettingsApp: () => void;
}

type HubSubTab = 'curated' | 'civitai' | 'huggingface';

export const ModelHubPanel: React.FC<ModelHubPanelProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateSettings,
  onOpenSettingsApp,
}) => {
  const isNative = isNativeAndroidApp();
  const [subTab, setSubTab] = useState<HubSubTab>('curated');
  const [searchQuery, setSearchQuery] = useState('');
  const [civitaiType, setCivitaiType] = useState<'All' | 'Checkpoint' | 'LORA' | 'VAE'>('All');
  const [searching, setSearching] = useState(false);
  const [civitaiResults, setCivitaiResults] = useState<HubDownloadItem[]>([]);
  const [hfRepos, setHfRepos] = useState<HuggingFaceRepoSearchItem[]>([]);
  const [expandedRepo, setExpandedRepo] = useState<string | null>(null);
  const [hfFilesByRepo, setHfFilesByRepo] = useState<Record<string, HuggingFaceRepoFile[]>>({});
  const [loadingRepoFiles, setLoadingRepoFiles] = useState<string | null>(null);

  const [dlStatus, setDlStatus] = useState<NativeDownloadStatus | null>(null);
  const [activeDlItem, setActiveDlItem] = useState<HubDownloadItem | null>(null);
  const [hubNotice, setHubNotice] = useState<string | null>(null);
  const [hubError, setHubError] = useState<string | null>(null);

  const dlPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (dlPollRef.current) clearInterval(dlPollRef.current);
    };
  }, []);

  const registerDownloadedFile = (item: HubDownloadItem, filePath: string, sizeBytes: number) => {
    const newId = `hub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const lower = item.fileName.toLowerCase();
    const format: LocalModel['format'] = lower.endsWith('.gguf')
      ? 'GGUF'
      : lower.endsWith('.litertlm') || lower.endsWith('.task')
        ? 'LITERT'
        : 'SAFETENSORS';
    const newModel: LocalModel = {
      id: newId,
      name: item.fileName.replace(/\.(safetensors|gguf|ckpt|litertlm|task)$/i, ''),
      fileName: item.fileName,
      filePath,
      category: item.category,
      format,
      engine: format === 'LITERT' ? 'litert' : item.category === 'llm' ? 'llama.cpp' : 'external',
      baseArch: 'SDXL / Illustrious',
      quantization: lower.includes('mxfp4')
        ? 'MXFP4'
        : lower.includes('q4_0')
          ? 'Q4_0'
          : lower.includes('q4_k')
            ? 'Q4_K_M'
            : lower.includes('q8')
              ? 'Q8_0'
              : lower.includes('fp8') || lower.includes('e4m3')
                ? 'FP8'
                : 'FP16',
      sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024)) || item.sizeMB || 100),
      addedAt: new Date().toISOString().slice(0, 10),
      source: item.source,
    };
    onAddModel(newModel);

    if (item.autoSlot === 'lora') {
      const exists = (settings.activeLoras || []).some((l) => l.name === newModel.name);
      if (!exists) {
        onUpdateSettings({
          activeLoras: [
            ...(settings.activeLoras || []),
            { id: `lora-${Date.now()}`, name: newModel.name, weight: 0.8, filePath },
          ],
        });
      }
    }
  };

  const handleStartDownload = async (item: HubDownloadItem) => {
    setHubError(null);
    setHubNotice(null);

    if (!isNative) {
      // In web preview, trigger direct browser download via anchor
      const a = document.createElement('a');
      a.href = item.downloadUrl;
      a.download = item.fileName;
      a.rel = 'noopener noreferrer';
      a.click();
      setHubNotice(`${item.fileName} 브라우저 다운로드를 시작했습니다 (Android APK에서는 기기 저장소에 직접 저장·자동 등록됩니다).`);
      return;
    }

    try {
      const authToken =
        item.source === 'huggingface'
          ? settings.hfToken
          : item.source === 'civitai'
            ? settings.civitaiToken
            : '';

      setActiveDlItem(item);
      await KoraOnDevice.downloadModelFile({
        url: item.downloadUrl,
        fileName: item.fileName,
        subdir: item.subdir,
        authToken,
      });

      if (dlPollRef.current) clearInterval(dlPollRef.current);
      dlPollRef.current = setInterval(async () => {
        try {
          const st = await KoraOnDevice.getDownloadStatus();
          setDlStatus(st);
          if (!st.active) {
            if (dlPollRef.current) {
              clearInterval(dlPollRef.current);
              dlPollRef.current = null;
            }
            if (st.status === 'completed') {
              registerDownloadedFile(item, st.targetPath, st.totalBytes || st.downloadedBytes);
              setHubNotice(
                `다운로드 및 자동 연결 완료: ${st.fileName} (${st.targetPath})`
              );
              setActiveDlItem(null);
            } else if (st.status === 'error') {
              setHubError(st.error || '다운로드 중 오류가 발생했습니다.');
              setActiveDlItem(null);
            } else if (st.status === 'cancelled') {
              setHubNotice('다운로드가 취소되었습니다.');
              setActiveDlItem(null);
            }
          }
        } catch {
          // Ignore polling hiccup
        }
      }, 650);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : '다운로드 시작 실패');
      setActiveDlItem(null);
    }
  };

  const handleCancelDownload = async () => {
    if (!isNative) return;
    await KoraOnDevice.cancelDownload().catch(() => undefined);
  };

  const handleSearchCivitai = async () => {
    setSearching(true);
    setHubError(null);
    try {
      const res = await searchCivitaiModels(
        searchQuery,
        settings.civitaiToken,
        civitaiType,
        16
      );
      setCivitaiResults(res);
      if (res.length === 0) {
        setHubNotice('검색 결과가 없습니다. 다른 영문 키워드(예: illustrious, flux, anime, lora)로 검색해 보세요.');
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'CivitAI 검색 실패');
    } finally {
      setSearching(false);
    }
  };

  const handleSearchHuggingFace = async () => {
    setSearching(true);
    setHubError(null);
    try {
      const res = await searchHuggingFaceModels(searchQuery, settings.hfToken, 16);
      setHfRepos(res);
      if (res.length === 0) {
        setHubNotice('Hugging Face 검색 결과가 없습니다.');
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Hugging Face 검색 실패');
    } finally {
      setSearching(false);
    }
  };

  const handleExpandHfRepo = async (repoId: string) => {
    if (expandedRepo === repoId) {
      setExpandedRepo(null);
      return;
    }
    setExpandedRepo(repoId);
    if (hfFilesByRepo[repoId]) return;
    setLoadingRepoFiles(repoId);
    try {
      const files = await fetchHuggingFaceRepoFiles(repoId, settings.hfToken);
      setHfFilesByRepo((prev) => ({ ...prev, [repoId]: files }));
    } catch (err) {
      setHubError(err instanceof Error ? err.message : '저장소 파일 목록 조회 실패');
    } finally {
      setLoadingRepoFiles(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="kora-surface flex items-center gap-1 p-1 rounded-2xl overflow-x-auto">
          {(
            [
              { id: 'curated', label: '추천 모델 · 리소스' },
              { id: 'civitai', label: 'CivitAI 모델 · LoRA' },
              { id: 'huggingface', label: 'Hugging Face' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                subTab === tab.id
                  ? 'kora-glass-pill text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSettingsApp}
          className="text-xs font-medium text-[#3B9EFF] hover:underline whitespace-nowrap"
        >
          HF / CivitAI 토큰 설정
        </button>
      </div>

      {/* Active Native Download Progress Banner */}
      {dlStatus?.active && activeDlItem && (
        <div className="rounded-2xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
              다운로드 중: {dlStatus.fileName}
            </p>
            <button
              type="button"
              onClick={() => void handleCancelDownload()}
              className="min-h-[32px] px-2.5 rounded-lg bg-rose-500 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0"
            >
              <Square className="w-3 h-3" />
              취소
            </button>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
            <div
              className="h-full bg-[#3B9EFF] transition-all"
              style={{ width: `${Math.max(3, dlStatus.percent)}%` }}
            />
          </div>
          <p className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {dlStatus.percent}% · {(dlStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
            {dlStatus.totalBytes > 0
              ? ` / ${(dlStatus.totalBytes / (1024 * 1024)).toFixed(1)} MB`
              : ''}
          </p>
        </div>
      )}

      {hubNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{hubNotice}</span>
        </div>
      )}
      {hubError && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{hubError}</span>
          </div>
          <button type="button" onClick={() => setHubError(null)} className="text-rose-500 shrink-0">
            닫기
          </button>
        </div>
      )}

      {/* TAB 1: Curated 2026 Companions (MOSS / Z-Image / FLUX.2 / SDXL) */}
      {subTab === 'curated' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {CURATED_ONDEVICE_PACKAGES.map((item) => {
            const installed = models.some(
              (m) => m.fileName.toLowerCase() === item.fileName.toLowerCase()
            );
            return (
              <div
                key={item.id}
                className="kora-surface rounded-2xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {item.name}
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-[#3B9EFF] shrink-0">
                      {item.sizeLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {item.subtitle}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                    {item.fileName} · {item.baseArch}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(dlStatus?.active)}
                  onClick={() => void handleStartDownload(item)}
                  className={`w-full min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
                    installed
                      ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'kora-btn-primary'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  {installed ? '이미 보유 중 (다시 다운로드)' : '기기에 바로 다운로드 · 자동 연결'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: Live CivitAI Search */}
      {subTab === 'civitai' && (
        <div className="space-y-3">
          <div className="kora-surface rounded-2xl p-4 flex flex-wrap items-center gap-2">
            <select
              value={civitaiType}
              onChange={(e) => setCivitaiType(e.target.value as typeof civitaiType)}
              className="kora-input h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <option value="All">전체</option>
              <option value="Checkpoint">체크포인트</option>
              <option value="LORA">LoRA</option>
              <option value="VAE">VAE</option>
            </select>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSearchCivitai();
              }}
              placeholder="CivitAI 모델 · LoRA 검색 (예: illustrious, moss, flux, turbo, anime)..."
              className="kora-input flex-1 min-w-[180px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearchCivitai()}
              className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search className={`w-3.5 h-3.5 ${searching ? 'animate-spin' : ''}`} />
              검색
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {civitaiResults.map((item) => (
              <div
                key={item.id}
                className="kora-surface rounded-2xl p-3.5 flex gap-3"
              >
                {item.thumbnail && (
                  <img
                    src={item.thumbnail}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="w-20 h-24 rounded-xl object-cover shrink-0 bg-slate-200 dark:bg-[#1A1E28]"
                  />
                )}
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                        {item.name}
                      </h3>
                      <span className="text-[11px] font-mono text-[#3B9EFF] shrink-0">
                        {item.sizeLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                    {item.triggerWords && item.triggerWords.length > 0 && (
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        트리거: {item.triggerWords.join(', ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(dlStatus?.active)}
                    onClick={() => void handleStartDownload(item)}
                    className="kora-btn-primary w-full min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    바로 다운로드
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: Live Hugging Face Search */}
      {subTab === 'huggingface' && (
        <div className="space-y-3">
          <div className="kora-surface rounded-2xl p-4 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSearchHuggingFace();
              }}
              placeholder="Hugging Face 검색 (예: moss image, qwen3 gguf, z-image, flux2 gguf, litertlm)..."
              className="kora-input flex-1 min-w-[200px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearchHuggingFace()}
              className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search className={`w-3.5 h-3.5 ${searching ? 'animate-spin' : ''}`} />
              검색
            </button>
          </div>

          <div className="space-y-2.5">
            {hfRepos.map((repo) => {
              const isOpen = expandedRepo === repo.repoId;
              const files = hfFilesByRepo[repo.repoId] || [];
              return (
                <div
                  key={repo.repoId}
                  className="kora-surface rounded-2xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => void handleExpandHfRepo(repo.repoId)}
                    className="w-full p-3.5 flex items-center justify-between gap-2 text-left hover:bg-white/25 dark:hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                        {repo.repoId}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        다운로드 {repo.downloads.toLocaleString()} · 좋아요 {repo.likes.toLocaleString()} · {repo.lastModified}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#3B9EFF] shrink-0">
                      {isOpen ? '닫기' : '파일 보기'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-white/40 dark:border-white/[0.08] p-3 space-y-2 bg-white/15 dark:bg-black/15">
                      {loadingRepoFiles === repo.repoId ? (
                        <p className="text-xs text-slate-500 flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          파일 목록 조회 중...
                        </p>
                      ) : files.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          다운로드 가능한 .safetensors / .gguf / .json 파일이 없습니다.
                        </p>
                      ) : (
                        files.map((f) => {
                          const baseName = f.path.split('/').pop() || f.path;
                          const lower = baseName.toLowerCase();
                          const isDedicatedEnc =
                            lower.includes('t5') ||
                            lower.includes('clip') ||
                            lower.includes('mmproj') ||
                            lower.includes('text_encoder') ||
                            lower.endsWith('.json');
                          const isDiffusionName =
                            lower.includes('moss') ||
                            lower.includes('flux') ||
                            lower.includes('sdxl') ||
                            lower.includes('sd3') ||
                            lower.includes('chroma') ||
                            lower.includes('z-image') ||
                            lower.includes('z_image') ||
                            lower.includes('qwen-image') ||
                            lower.includes('qwen_image') ||
                            lower.includes('anima') ||
                            lower.includes('illustrious') ||
                            lower.includes('noobai') ||
                            lower.includes('pony') ||
                            lower.includes('wan2');
                          const cat: LocalModel['category'] =
                            lower.endsWith('.litertlm') || lower.endsWith('.task')
                              ? 'llm'
                              : lower.includes('vae')
                                ? 'vae'
                                : lower.includes('lora')
                                  ? 'lora'
                                  : isDedicatedEnc
                                    ? 'encoder'
                                    : lower.endsWith('.gguf') && !isDiffusionName
                                      ? 'llm'
                                      : 'image';
                          const sizeMB = Math.max(1, Math.round(f.size / (1024 * 1024)));
                          const sizeLabel =
                            sizeMB >= 1024
                              ? `${(sizeMB / 1024).toFixed(2)} GB`
                              : `${sizeMB} MB`;
                          return (
                            <div
                              key={f.path}
                              className="kora-glass-tile flex items-center justify-between gap-2 p-2.5 rounded-xl"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                                  {f.path}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {sizeLabel}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={Boolean(dlStatus?.active)}
                                onClick={() =>
                                  void handleStartDownload({
                                    id: `hf-${repo.repoId}-${f.path}`,
                                    name: baseName,
                                    subtitle: repo.repoId,
                                    source: 'huggingface',
                                    category: cat,
                                    subdir:
                                      cat === 'llm'
                                        ? 'llm'
                                        : cat === 'lora'
                                          ? 'loras'
                                          : cat === 'vae'
                                            ? 'vae'
                                            : cat === 'encoder'
                                              ? 'encoders'
                                              : 'checkpoints',
                                    fileName: baseName,
                                    downloadUrl: f.downloadUrl,
                                    sizeLabel,
                                    sizeMB,
                                    baseArch: repo.repoId,
                                  })
                                }
                                className="kora-btn-primary min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                              >
                                받기
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
