import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Cpu,
  Download,
  FolderOpen,
  FolderSync,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import type {
  GeneratedImageItem,
  SdModelConfig,
  SdModelKind,
  SdModelRuntimeTag,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import type {
  EmbeddedNightmareModelInfo,
  EmbeddedNightmareSharedFile,
} from '../utils/nativeBridge';
import {
  createSdModelConfig,
  findLatestGalleryImageForModel,
  isDitModelCandidate,
  normalizeModelMatchKey,
  pickSdFileWithVaultFallback,
  SD_WEIGHT_TYPE_PILLS,
  stripModelFileExtension,
} from '../utils/sdStudioHelpers';

interface SdModelPickerSheetProps {
  open: boolean;
  initialShowAddModal?: boolean;
  models: SdModelConfig[];
  serverModels: string[];
  nightmareModels?: EmbeddedNightmareModelInfo[];
  nightmareSharedFiles?: EmbeddedNightmareSharedFile[];
  selectedModelId: string;
  selectedModelName: string;
  galleryLatestByModel: Map<string, string>;
  galleryItems: GeneratedImageItem[];
  loadingServer: boolean;
  onRefreshServer: () => void;
  onSelectModel: (model: SdModelConfig) => void;
  onOpenModelConfig: (model: SdModelConfig) => void;
  onAddModel: (model: SdModelConfig) => void;
  onClose: () => void;
}

type RuntimeFilterId = 'all' | SdModelRuntimeTag;

export const SdModelPickerSheet: React.FC<SdModelPickerSheetProps> = ({
  open,
  initialShowAddModal = false,
  models,
  serverModels,
  nightmareModels = [],
  nightmareSharedFiles = [],
  selectedModelId,
  selectedModelName,
  galleryLatestByModel,
  galleryItems,
  loadingServer,
  onRefreshServer,
  onSelectModel,
  onOpenModelConfig,
  onAddModel,
  onClose,
}) => {
  useOverlayBackHandler(open, onClose);

  const [search, setSearch] = useState('');
  const [runtimeFilter, setRuntimeFilter] = useState<RuntimeFilterId>('all');
  const [showTagDrawer, setShowTagDrawer] = useState(false);
  const [selectedTag, setSelectedTag] = useState('');

  // [+ 모델 추가] modal state
  const [showAddForm, setShowAddForm] = useState(initialShowAddModal);
  const [addKind, setAddKind] = useState<SdModelKind>('dit');
  const [addName, setAddName] = useState('');
  const [addPath, setAddPath] = useState('');
  const [addWeightType, setAddWeightType] = useState('q4_0');
  const [addTagsText, setAddTagsText] = useState('');
  const [addRuntimeTags, setAddRuntimeTags] = useState<SdModelRuntimeTag[]>(['downloaded']);
  const [pickingAddFile, setPickingAddFile] = useState(false);
  const [pickAddError, setPickAddError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setShowAddForm(initialShowAddModal);
    }
  }, [open, initialShowAddModal]);

  // Merge user-registered models + server checkpoints + Nightmare shared installed models
  const mergedModels = useMemo(() => {
    const out: SdModelConfig[] = [...models];
    const knownKeys = new Set<string>();
    for (const m of out) {
      [m.name, m.checkpointPath, m.diffusionModelPath]
        .map(normalizeModelMatchKey)
        .filter(Boolean)
        .forEach((k) => knownKeys.add(k));
    }

    for (const nm of nightmareModels) {
      const k = normalizeModelMatchKey(nm.label || nm.id);
      if (!k || knownKeys.has(k)) continue;
      knownKeys.add(k);
      const isDitFamily = isDitModelCandidate({
        name: `${nm.label} ${nm.family}`,
        diffusionModelPath: nm.path,
      });
      out.push(
        createSdModelConfig({
          id: `nm-shared-${nm.id}`,
          name: nm.label || nm.id,
          kind: isDitFamily ? 'dit' : 'checkpoint',
          checkpointPath: isDitFamily ? undefined : nm.path || nm.id,
          diffusionModelPath: isDitFamily ? nm.path || nm.id : undefined,
          tags: ['Nightmare 공유', nm.family.toLowerCase(), ...(isDitFamily ? ['dit', 'q4_0'] : ['sdcpp'])],
          runtimeTags: ['downloaded', 'npu'],
          downloaded: true,
          isNightmareShared: true,
        })
      );
    }

    for (const srv of serverModels) {
      const k = normalizeModelMatchKey(srv);
      if (!k || knownKeys.has(k)) continue;
      knownKeys.add(k);
      const isDitSrv = isDitModelCandidate({ name: srv });
      out.push(
        createSdModelConfig({
          id: `srv-${k}`,
          name: srv,
          kind: isDitSrv ? 'dit' : 'checkpoint',
          checkpointPath: isDitSrv ? undefined : srv,
          diffusionModelPath: isDitSrv ? srv : undefined,
          tags: ['sdapi', 'webui', ...(isDitSrv ? ['dit', 'q4_0'] : ['safetensor'])],
          runtimeTags: ['downloaded', 'cpu'],
          downloaded: true,
        })
      );
    }

    return out;
  }, [models, nightmareModels, serverModels]);

  const allAvailableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of mergedModels) {
      for (const t of m.tags || []) {
        const clean = t.trim();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }, [mergedModels]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedModels.filter((m) => {
      if (runtimeFilter !== 'all') {
        if (runtimeFilter === 'downloaded') {
          if (!m.downloaded && !m.runtimeTags.includes('downloaded')) return false;
        } else if (!m.runtimeTags.includes(runtimeFilter)) {
          return false;
        }
      }
      if (selectedTag) {
        const hasTag = (m.tags || []).some(
          (t) => t.toLowerCase() === selectedTag.toLowerCase()
        );
        if (!hasTag) return false;
      }
      if (q) {
        const hay = `${m.name} ${(m.tags || []).join(' ')} ${m.checkpointPath || ''} ${m.diffusionModelPath || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mergedModels, runtimeFilter, selectedTag, search]);

  if (!open) return null;

  const isModelSelected = (m: SdModelConfig) => {
    if (selectedModelId && m.id === selectedModelId) return true;
    if (
      selectedModelName.trim() &&
      normalizeModelMatchKey(m.name) === normalizeModelMatchKey(selectedModelName)
    ) {
      return true;
    }
    return false;
  };

  const handleOpenAddForm = () => {
    setAddKind('dit');
    setAddName('');
    setAddPath('');
    setAddWeightType('q4_0');
    setAddTagsText('');
    setAddRuntimeTags(['downloaded']);
    setPickAddError(null);
    setShowAddForm(true);
  };

  const handlePickAddModelFile = async () => {
    if (pickingAddFile) return;
    setPickAddError(null);
    setPickingAddFile(true);
    try {
      const picked = await pickSdFileWithVaultFallback('checkpoints');
      if (!picked) return;
      setAddPath(picked.path);
      if (!addName.trim()) {
        setAddName(stripModelFileExtension(picked.name));
      }
      const detectedDit = isDitModelCandidate({
        name: picked.name,
        diffusionModelPath: picked.path,
      });
      if (detectedDit) {
        setAddKind('dit');
        if (!addWeightType || addWeightType === 'default') {
          setAddWeightType('q4_0');
        }
      } else if (addKind === 'api') {
        setAddKind('checkpoint');
      }
      setAddRuntimeTags((prev) => (prev.includes('downloaded') ? prev : [...prev, 'downloaded']));
    } catch (err) {
      setPickAddError(
        err instanceof Error ? err.message : '파일을 비공개 보관함에 복사하지 못했습니다.'
      );
    } finally {
      setPickingAddFile(false);
    }
  };

  const handleKindChange = (nextKind: SdModelKind) => {
    setAddKind(nextKind);
    if (nextKind === 'dit' && (!addWeightType || addWeightType === 'default')) {
      setAddWeightType('q4_0');
    } else if (nextKind !== 'dit' && addWeightType === 'q4_0') {
      setAddWeightType('default');
    }
  };

  const handleSubmitAdd = () => {
    const cleanName = addName.trim() || addPath.trim();
    if (!cleanName) return;
    const extraTags = addTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const created = createSdModelConfig({
      name: cleanName,
      kind: addKind,
      checkpointPath: addKind === 'checkpoint' ? addPath.trim() || cleanName : undefined,
      diffusionModelPath: addKind === 'dit' ? addPath.trim() || cleanName : undefined,
      apiEndpoint: addKind === 'api' ? addPath.trim() : undefined,
      weightType: addKind === 'dit' ? addWeightType || 'q4_0' : addWeightType,
      tags: extraTags,
      runtimeTags: addRuntimeTags,
      downloaded: addRuntimeTags.includes('downloaded'),
    });
    onAddModel(created);
    onSelectModel(created);
    setShowAddForm(false);
    onClose();
  };

  const sharedModelFiles = nightmareSharedFiles.filter((f) => f.kind === 'model');

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="SD 모델 선택"
    >
      <div className="bg-white dark:bg-[#0F1218] w-full sm:max-w-2xl max-h-[89vh] rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.12] flex flex-col overflow-hidden shadow-2xl">
        {/* Sheet grabber on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-slate-50 dark:bg-[#141821]">
          <div className="w-10 h-1 rounded-full bg-slate-400/45" />
        </div>

        {/* Header */}
        <div className="bg-slate-50 dark:bg-[#141821] px-4 py-2.5 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/35 flex items-center justify-center shrink-0">
              <ImageIcon className="w-3.5 h-3.5 text-[#3B9EFF]" />
            </div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              모델 선택
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              ({filteredModels.length})
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleOpenAddForm}
              className="kora-btn-primary h-8 px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              모델 추가
            </button>
            <button
              type="button"
              onClick={onRefreshServer}
              disabled={loadingServer}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200 disabled:opacity-50"
              aria-label="서버 모델 새로고침"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingServer ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & Filter Chips */}
        <div className="bg-slate-50 dark:bg-[#141821] px-4 py-3 space-y-2.5 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="SD 모델 검색"
              className="kora-input w-full h-10 pl-9 pr-3 rounded-xl text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: 'downloaded', label: '다운로드됨', icon: Check },
                { id: 'cpu', label: 'CPU', icon: Cpu },
                { id: 'npu', label: 'NPU', icon: Zap },
                { id: 'cloud', label: 'Cloud', icon: Cloud },
              ] as const
            ).map((chip) => {
              const Icon = chip.icon;
              const active = runtimeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() =>
                    setRuntimeFilter((prev) => (prev === chip.id ? 'all' : chip.id))
                  }
                  className={`h-8 px-3 rounded-full text-[11px] font-semibold border flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#3B9EFF]/20 border-[#3B9EFF]/65 text-[#1A7FE8] dark:text-[#7CC4FF]'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  {chip.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setShowTagDrawer((v) => !v)}
              className={`h-8 px-3 rounded-full text-[11px] font-semibold border flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                showTagDrawer || selectedTag
                  ? 'bg-violet-500/20 border-violet-500/60 text-violet-600 dark:text-violet-300'
                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
              }`}
            >
              <Tag className="w-3 h-3 shrink-0" />
              {selectedTag ? `태그: ${selectedTag}` : '태그'}
            </button>
          </div>

          {showTagDrawer && allAvailableTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag('')}
                  className="px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-slate-900/10 dark:bg-white/10 text-slate-600 dark:text-slate-300"
                >
                  태그 초기화
                </button>
              )}
              {allAvailableTags.map((tag) => {
                const active = selectedTag.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setSelectedTag((prev) =>
                        prev.toLowerCase() === tag.toLowerCase() ? '' : tag
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-[10.5px] font-mono border transition-colors ${
                      active
                        ? 'bg-violet-500 border-violet-500 text-white'
                        : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 2-Column Vertical Tile Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {filteredModels.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-[#3B9EFF] mx-auto opacity-75" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  표시할 SD 모델이 없습니다
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  [+ 모델 추가]로 DiT(q4_0 자동) 또는 Checkpoint 모델을 등록하거나 서버 목록을 새로고침하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenAddForm}
                className="kora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                모델 추가하기
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {filteredModels.map((m) => {
                const selected = isModelSelected(m);
                const bgPoster = findLatestGalleryImageForModel(
                  m,
                  galleryLatestByModel,
                  galleryItems
                );
                const visibleTags = (m.tags || []).slice(0, 3);
                const extraCount = Math.max(0, (m.tags || []).length - 3);
                const isDit = isDitModelCandidate(m);

                return (
                  <div
                    key={m.id}
                    className={`group relative aspect-[3/4] rounded-2xl overflow-hidden border transition-all cursor-pointer select-none ${
                      selected
                        ? 'border-[#3B9EFF] ring-2 ring-[#3B9EFF]/50 shadow-lg'
                        : 'border-slate-200/70 dark:border-white/[0.1] hover:border-[#3B9EFF]/60'
                    }`}
                    onClick={() => {
                      onSelectModel(m);
                      onClose();
                    }}
                  >
                    {/* Background: Latest Gallery Image OR Default Gradient + Badge */}
                    {bgPoster ? (
                      <>
                        <img
                          src={bgPoster}
                          alt={m.name}
                          className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/20" />
                      </>
                    ) : (
                      <div
                        className={`absolute inset-0 flex flex-col items-center justify-center ${
                          isDit
                            ? 'bg-gradient-to-br from-[#2d1259] via-[#171235] to-[#0b0d14]'
                            : 'bg-gradient-to-br from-[#10294a] via-[#111827] to-[#090b10]'
                        }`}
                      >
                        <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mb-6 shadow-inner">
                          <Sparkles className="w-7 h-7 text-white/90" />
                        </div>
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                      </div>
                    )}

                    {/* Top-left Status Badge */}
                    <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1">
                      {m.downloaded || m.runtimeTags.includes('downloaded') ? (
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center shadow ${
                            selected
                              ? 'bg-emerald-500 text-white'
                              : 'bg-emerald-500/85 text-white'
                          }`}
                          title="다운로드/사용 가능"
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                        </span>
                      ) : (
                        <span
                          className="w-6 h-6 rounded-full bg-black/55 border border-white/20 text-white flex items-center justify-center"
                          title="원격/미설치"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </span>
                      )}

                      {m.isNightmareShared && (
                        <span className="px-1.5 py-0.5 rounded-md bg-violet-600/85 text-[9.5px] font-semibold text-white flex items-center gap-0.5 shadow">
                          <FolderSync className="w-2.5 h-2.5" />
                          공유
                        </span>
                      )}
                    </div>

                    {/* Top-right Config Gear Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenModelConfig(m);
                      }}
                      className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center transition-colors"
                      aria-label={`${m.name} 모델 설정`}
                      title="모델 설정"
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>

                    {/* Bottom Info Overlay */}
                    <div className="absolute inset-x-0 bottom-0 p-2.5 z-10 space-y-1.5">
                      <p className="text-xs font-bold text-white leading-snug line-clamp-2 drop-shadow">
                        {m.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        {visibleTags.map((t) => (
                          <span
                            key={t}
                            className="px-1.5 py-0.5 rounded-md bg-white/15 backdrop-blur-sm border border-white/15 text-[9.5px] font-mono text-white/95"
                          >
                            {t}
                          </span>
                        ))}
                        {extraCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-white/15 text-[9.5px] font-mono text-white/85">
                            +{extraCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Inline [+ 모델 추가] Sub-modal */}
      {showAddForm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setShowAddForm(false)}
        >
          <div
            className="bg-white dark:bg-[#0F1218] w-full max-w-md rounded-3xl border border-slate-200 dark:border-white/[0.14] p-4 sm:p-5 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#3B9EFF]" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  SD 모델 추가
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                모델 계열
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'dit', label: 'DiT 계열' },
                    { id: 'checkpoint', label: 'Checkpoint' },
                    { id: 'api', label: 'API / 원격' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleKindChange(item.id)}
                    className={`h-9 rounded-xl text-xs font-semibold border transition-colors ${
                      addKind === item.id
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {addKind === 'dit' && (
                <p className="mt-1.5 text-[11px] font-medium text-violet-600 dark:text-violet-300">
                  DiT(Standalone Diffusion) 모델 등록 시 자동으로 `q4_0` 양자화가 기본 적용됩니다.
                </p>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                모델 이름
              </label>
              <input
                type="text"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={addKind === 'dit' ? '예: FLUX.2 Klein / MOSS Image' : '예: Illustrious XL'}
                className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {addKind === 'api'
                  ? 'API 엔드포인트'
                  : '모델 파일 (선택 시 KORA 비공개 보관함으로 자동 복사)'}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  list="kora-add-model-files"
                  value={addPath}
                  onChange={(e) => setAddPath(e.target.value)}
                  placeholder="파일 선택 또는 경로 직접 입력"
                  className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                />
                {addKind !== 'api' && (
                  <button
                    type="button"
                    disabled={pickingAddFile}
                    onClick={() => void handlePickAddModelFile()}
                    className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {pickingAddFile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B9EFF]" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    )}
                    {pickingAddFile ? '복사 중…' : '파일 선택'}
                  </button>
                )}
              </div>
              {pickAddError && (
                <p className="mt-1 text-[11px] text-rose-500">{pickAddError}</p>
              )}
              <datalist id="kora-add-model-files">
                {sharedModelFiles.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.name} (Nightmare 공유)
                  </option>
                ))}
                {serverModels.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  양자화 (Weight type)
                </label>
                <select
                  value={addWeightType}
                  onChange={(e) => setAddWeightType(e.target.value)}
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                >
                  {SD_WEIGHT_TYPE_PILLS.map((wt) => (
                    <option key={wt} value={wt}>
                      {wt === 'default' ? '기본값' : wt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  태그 (쉼표 구분)
                </label>
                <input
                  type="text"
                  value={addTagsText}
                  onChange={(e) => setAddTagsText(e.target.value)}
                  placeholder="safetensor, moss"
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                런타임 태그
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(['downloaded', 'cpu', 'npu', 'cloud'] as const).map((rt) => {
                  const active = addRuntimeTags.includes(rt);
                  return (
                    <button
                      key={rt}
                      type="button"
                      onClick={() =>
                        setAddRuntimeTags((prev) =>
                          prev.includes(rt) ? prev.filter((x) => x !== rt) : [...prev, rt]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                        active
                          ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                          : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {rt === 'downloaded' ? '다운로드됨' : rt.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                disabled={!addName.trim() && !addPath.trim()}
                onClick={handleSubmitAdd}
                className="kora-btn-primary h-9 px-5 rounded-xl text-xs font-semibold disabled:opacity-45"
              >
                등록 및 선택
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
