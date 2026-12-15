import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  GeneratedImageItem,
  SdApiBodyTemplatePreset,
  SdCheckpointArch,
  SdDitArch,
  SdModelConfig,
  SdModelKind,
  SdModelRuntimeTag,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { isNativeAndroidApp, KoraOnDevice, type SdVaultFileEntry } from '../utils/nativeBridge';
import { validateSdApiBodyTemplate } from '../utils/imageBackends';
import {
  autoPairFamilyEncodersAndVae,
  createSdModelConfig,
  dedupeSdTags,
  DEFAULT_SD_API_BODY_TEMPLATES,
  findLatestGalleryImageForModel,
  isDitModelCandidate,
  isQuantizedSdWeightType,
  isSdModelConvertibleToGguf,
  normalizeModelMatchKey,
  normalizeSdWeightType,
  pickSdFileWithVaultFallback,
  SD_CHECKPOINT_ARCH_OPTIONS,
  SD_DIT_ARCH_OPTIONS,
  SD_WEIGHT_TYPE_PILLS,
  stripModelFileExtension,
  type SdCandidateFile,
} from '../utils/sdStudioHelpers';
import { ViewportComboInput, ViewportSelect } from './ViewportDropdown';

interface SdModelPickerSheetProps {
  open: boolean;
  initialShowAddModal?: boolean;
  models: SdModelConfig[];
  serverModels: string[];
  vaultFiles?: SdVaultFileEntry[];
  apiBodyTemplatePresets?: SdApiBodyTemplatePreset[];
  onUpdateApiBodyTemplatePresets?: (next: SdApiBodyTemplatePreset[]) => void;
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
  vaultFiles = [],
  apiBodyTemplatePresets,
  onUpdateApiBodyTemplatePresets,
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
  const [addDitArch, setAddDitArch] = useState<SdDitArch>('moss');
  const [addCheckpointArch, setAddCheckpointArch] = useState<SdCheckpointArch>('sdxl');
  const [addName, setAddName] = useState('');
  const [addPath, setAddPath] = useState('');
  const [addVaePath, setAddVaePath] = useState('');
  const [addWeightType, setAddWeightType] = useState('q4_0');
  const [addTagsText, setAddTagsText] = useState('');
  const [addRuntimeTags, setAddRuntimeTags] = useState<SdModelRuntimeTag[]>(['downloaded']);
  const [pickingAddFile, setPickingAddFile] = useState(false);
  const [pickAddError, setPickAddError] = useState<string | null>(null);
  const [convertingAddModel, setConvertingAddModel] = useState(false);
  const [convertAddProgress, setConvertAddProgress] = useState<string | null>(null);
  // API tab fields
  const [addApiKey, setAddApiKey] = useState('');
  const [showAddApiKey, setShowAddApiKey] = useState(false);
  const [addApiModelName, setAddApiModelName] = useState('');
  const [addApiPresetId, setAddApiPresetId] = useState('sdapi-default');
  const [addApiBodyTemplate, setAddApiBodyTemplate] = useState(
    DEFAULT_SD_API_BODY_TEMPLATES[0].templateJson
  );
  const [newApiPresetName, setNewApiPresetName] = useState('');
  const [apiTemplateError, setApiTemplateError] = useState<string | null>(null);

  const effectiveApiPresets = useMemo(
    () =>
      apiBodyTemplatePresets && apiBodyTemplatePresets.length > 0
        ? apiBodyTemplatePresets
        : DEFAULT_SD_API_BODY_TEMPLATES,
    [apiBodyTemplatePresets]
  );

  const combinedCandidateFiles = useMemo<SdCandidateFile[]>(() => {
    const out: SdCandidateFile[] = [];
    const seen = new Set<string>();
    for (const vf of vaultFiles) {
      if (!vf.path || seen.has(vf.path)) continue;
      seen.add(vf.path);
      out.push({ path: vf.path, name: vf.name, category: vf.category });
    }
    return out;
  }, [vaultFiles]);

  const autoPairedPreview = useMemo(() => {
    if (addKind === 'api') return {};
    return autoPairFamilyEncodersAndVae(
      {
        name: addName || addPath,
        kind: addKind,
        ditArch: addKind === 'dit' ? addDitArch : undefined,
        checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
        diffusionModelPath: addKind === 'dit' ? addPath : undefined,
        checkpointPath: addKind === 'checkpoint' ? addPath : undefined,
        vaePath: addVaePath || undefined,
      },
      combinedCandidateFiles,
      { replaceExisting: false }
    );
  }, [addKind, addDitArch, addCheckpointArch, addName, addPath, addVaePath, combinedCandidateFiles]);

  useEffect(() => {
    if (open) {
      setShowAddForm(initialShowAddModal);
    }
  }, [open, initialShowAddModal]);

  // Merge user-registered models + server checkpoints
  const mergedModels = useMemo(() => {
    const out: SdModelConfig[] = [...models];
    const knownKeys = new Set<string>();
    for (const m of out) {
      [m.name, m.checkpointPath, m.diffusionModelPath]
        .map((v) => normalizeModelMatchKey(v) || (v ? v.trim().toLowerCase() : ''))
        .filter(Boolean)
        .forEach((k) => knownKeys.add(k));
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
  }, [models, serverModels]);

  const allAvailableTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const m of mergedModels) {
      for (const t of dedupeSdTags(m.tags || [])) {
        const key = t.toLowerCase();
        const prev = counts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          counts.set(key, { label: t, count: 1 });
        }
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .map((item) => item.label);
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
    const safeSel = (selectedModelName || '').trim();
    const selKey = normalizeModelMatchKey(safeSel) || safeSel.toLowerCase();
    if (!selKey) return false;
    const mNameKey = normalizeModelMatchKey(m.name) || m.name.trim().toLowerCase();
    return mNameKey === selKey;
  };

  const handleOpenAddForm = () => {
    setAddKind('dit');
    setAddDitArch('moss');
    setAddCheckpointArch('sdxl');
    setAddName('');
    setAddPath('');
    setAddVaePath('');
    setAddWeightType('q4_0');
    setAddTagsText('');
    setAddRuntimeTags(['downloaded']);
    setAddApiKey('');
    setShowAddApiKey(false);
    setAddApiModelName('');
    setAddApiPresetId(effectiveApiPresets[0]?.id || 'sdapi-default');
    setAddApiBodyTemplate(effectiveApiPresets[0]?.templateJson || '');
    setNewApiPresetName('');
    setApiTemplateError(null);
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
        const hay = `${picked.name} ${picked.path}`.toLowerCase();
        if (/moss/i.test(hay)) setAddDitArch('moss');
        else if (/anima|qwen/i.test(hay)) setAddDitArch('anima_qwen');
        else if (/flux|chroma/i.test(hay)) setAddDitArch('flux');
        else if (/sd3/i.test(hay)) setAddDitArch('sd3');
        else if (/wan/i.test(hay)) setAddDitArch('wan');
        else if (/z-?image/i.test(hay)) setAddDitArch('z_image');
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
    setApiTemplateError(null);
    if (nextKind === 'dit') {
      if (!addWeightType || addWeightType === 'default') {
        setAddWeightType('q4_0');
      }
      setAddRuntimeTags((prev) =>
        prev.filter((t) => t !== 'cloud').includes('downloaded')
          ? prev.filter((t) => t !== 'cloud')
          : [...prev.filter((t) => t !== 'cloud'), 'downloaded']
      );
    } else if (nextKind === 'checkpoint') {
      if (addWeightType === 'q4_0') {
        setAddWeightType('default');
      }
      setAddRuntimeTags((prev) =>
        prev.filter((t) => t !== 'cloud').includes('downloaded')
          ? prev.filter((t) => t !== 'cloud')
          : [...prev.filter((t) => t !== 'cloud'), 'downloaded']
      );
    } else {
      setAddRuntimeTags(['cloud']);
    }
  };

  const handleSaveNewApiPreset = () => {
    const cleanPresetName = newApiPresetName.trim();
    if (!cleanPresetName || !addApiBodyTemplate.trim()) return;
    const check = validateSdApiBodyTemplate(addApiBodyTemplate);
    if (!check.ok) {
      setApiTemplateError(check.error || '유효한 JSON 형식의 본문 템플릿을 입력해 주세요.');
      return;
    }
    setApiTemplateError(null);
    const createdPreset: SdApiBodyTemplatePreset = {
      id: `sd-tpl-${Date.now()}`,
      name: cleanPresetName,
      templateJson: addApiBodyTemplate.trim(),
    };
    const next = [...effectiveApiPresets, createdPreset];
    onUpdateApiBodyTemplatePresets?.(next);
    setAddApiPresetId(createdPreset.id);
    setNewApiPresetName('');
  };

  const handleDeleteApiPreset = (presetId: string) => {
    if (effectiveApiPresets.length <= 1) return;
    const next = effectiveApiPresets.filter((p) => p.id !== presetId);
    onUpdateApiBodyTemplatePresets?.(next);
    if (addApiPresetId === presetId && next[0]) {
      setAddApiPresetId(next[0].id);
      setAddApiBodyTemplate(next[0].templateJson);
    }
  };

  const handleSubmitAdd = async () => {
    if (convertingAddModel) return;
    const cleanName = addName.trim() || addApiModelName.trim() || addPath.trim();
    if (!cleanName) return;
    if (addKind === 'api' && addApiBodyTemplate.trim()) {
      const check = validateSdApiBodyTemplate(addApiBodyTemplate);
      if (!check.ok) {
        setApiTemplateError(check.error || '본문 템플릿 JSON 문법을 확인해 주세요.');
        return;
      }
      setApiTemplateError(null);
    }

    let finalModelPath = addPath.trim() || cleanName;
    const effectiveWeightType = normalizeSdWeightType(
      addKind === 'dit' ? addWeightType || 'q4_0' : addWeightType
    );

    if (
      addKind !== 'api' &&
      isNativeAndroidApp() &&
      addPath.trim() &&
      isQuantizedSdWeightType(effectiveWeightType) &&
      isSdModelConvertibleToGguf(addPath.trim())
    ) {
      try {
        const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
        if (status?.hasSdCliBinary) {
          setPickAddError(null);
          setConvertingAddModel(true);
          setConvertAddProgress(
            `선택한 모델을 ${effectiveWeightType} GGUF 포맷으로 변환 중입니다... (크기에 따라 수십 초~수 분 소요)`
          );
          const conv = await KoraOnDevice.convertSdModel({
            modelPath: addPath.trim(),
            weightType: effectiveWeightType,
          });
          if (conv?.ok && conv.outputPath) {
            finalModelPath = conv.outputPath;
            setAddPath(conv.outputPath);
          }
        }
      } catch (err) {
        setPickAddError(
          err instanceof Error
            ? `GGUF 양자화 변환 실패: ${err.message}`
            : 'GGUF 양자화 변환 중 오류가 발생했습니다.'
        );
        return;
      } finally {
        setConvertingAddModel(false);
        setConvertAddProgress(null);
      }
    }

    const extraTags = addTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const baseInput = {
      name: cleanName,
      kind: addKind,
      ditArch: addKind === 'dit' ? addDitArch : undefined,
      checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
      checkpointPath: addKind === 'checkpoint' ? finalModelPath : undefined,
      diffusionModelPath: addKind === 'dit' ? finalModelPath : undefined,
      vaePath: addKind !== 'api' ? addVaePath.trim() || undefined : undefined,
      apiEndpoint: addKind === 'api' ? addPath.trim() : undefined,
      apiKey: addKind === 'api' ? addApiKey.trim() || undefined : undefined,
      apiModelName: addKind === 'api' ? addApiModelName.trim() || cleanName : undefined,
      apiBodyTemplate: addKind === 'api' ? addApiBodyTemplate.trim() || undefined : undefined,
      apiBodyTemplatePresetId: addKind === 'api' ? addApiPresetId : undefined,
      weightType: effectiveWeightType,
      tags: extraTags,
      runtimeTags: addRuntimeTags,
      downloaded: addKind === 'api' ? false : addRuntimeTags.includes('downloaded'),
    };
    const pairedInput =
      addKind === 'api'
        ? baseInput
        : autoPairFamilyEncodersAndVae(baseInput, combinedCandidateFiles, {
            replaceExisting: false,
          });
    const created = createSdModelConfig({
      ...pairedInput,
      name: cleanName,
      kind: addKind,
    });
    onAddModel(created);
    onSelectModel(created);
    setShowAddForm(false);
    onClose();
  };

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
                  [+ 모델 추가]로 DiT(기본 weightType: q4_0) 또는 Checkpoint 모델을 등록하거나 서버 목록을 새로고침하세요.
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
                const cleanTags = dedupeSdTags(m.tags || [], [
                  m.kind,
                  m.weightType && m.weightType !== 'default' ? m.weightType : '',
                ]);
                const visibleTags = cleanTags.slice(0, 3);
                const extraCount = Math.max(0, cleanTags.length - 3);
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
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-3 sm:p-4"
          onClick={() => setShowAddForm(false)}
        >
          <div
            className="bg-white dark:bg-[#0F1218] w-full max-w-lg max-h-[90vh] flex flex-col rounded-3xl border border-slate-200 dark:border-white/[0.14] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Fixed Header + Top 3-Tab Switcher */}
            <div className="bg-slate-50 dark:bg-[#141821] px-4 pt-4 pb-3 border-b border-slate-200 dark:border-white/[0.08] space-y-3 shrink-0">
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

              {/* Top fixed category tabs: DiT · Checkpoint · API */}
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-white/[0.06]">
                {(
                  [
                    { id: 'dit', label: 'DiT' },
                    { id: 'checkpoint', label: 'Checkpoint' },
                    { id: 'api', label: 'API' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleKindChange(item.id)}
                    className={`h-8 rounded-xl text-xs font-bold transition-colors ${
                      addKind === item.id
                        ? 'bg-[#3B9EFF] text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Body per Selected Tab */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
              {/* Architecture selector per tab */}
              {addKind === 'dit' && (
                <div className="rounded-2xl bg-violet-500/[0.07] border border-violet-500/20 p-3 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    DiT 아키텍처 대분류
                  </label>
                  <ViewportSelect
                    ariaLabel="DiT 아키텍처 대분류"
                    value={addDitArch}
                    options={SD_DIT_ARCH_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                      subLabel: opt.desc,
                    }))}
                    onChange={(val) => setAddDitArch(val as SdDitArch)}
                    className="kora-input w-full h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                  <p className="text-[11px] text-violet-600 dark:text-violet-300">
                    DiT 등록 시 양자화 정밀도(weightType)가 기본 <span className="font-mono font-semibold">q4_0</span>으로 지정되며, 보관함의 같은 계열 인코더·VAE가 자동 연결됩니다. (.safetensors/.ckpt 등록 시 내장 sd-cli가 GGUF로 자동 변환하여 저장·실행합니다.)
                  </p>
                </div>
              )}

              {addKind === 'checkpoint' && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    체크포인트 아키텍처
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SD_CHECKPOINT_ARCH_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAddCheckpointArch(opt.id)}
                        className={`px-3 py-2 rounded-xl text-left border transition-colors ${
                          addCheckpointArch === opt.id
                            ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#1A7FE8] dark:text-[#7CC4FF]'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <p className="text-xs font-bold">{opt.label}</p>
                        <p className="text-[10px] opacity-80">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  모델 표시 이름
                </label>
                <input
                  type="text"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder={
                    addKind === 'dit'
                      ? '예: FLUX.2 Klein / MOSS Image'
                      : addKind === 'api'
                        ? '예: 원격 이미지 API / 사설 SDAPI'
                        : '예: Illustrious XL / Pony V6'
                  }
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                />
              </div>

              {addKind !== 'api' ? (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {addKind === 'dit'
                        ? 'Diffusion 모델 파일 (선택 시 KORA 비공개 보관함으로 복사)'
                        : 'Checkpoint 파일 (선택 시 KORA 비공개 보관함으로 복사)'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <ViewportComboInput
                        value={addPath}
                        onChange={setAddPath}
                        suggestions={[
                          ...combinedCandidateFiles.map((f) => f.path),
                          ...serverModels,
                        ]}
                        placeholder="파일 선택 또는 경로 직접 입력"
                        ariaLabel="모델 파일 경로"
                        className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                      />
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
                    </div>
                    {pickAddError && (
                      <p className="mt-1 text-[11px] text-rose-500">{pickAddError}</p>
                    )}
                  </div>

                  {/* Auto-paired family encoder & VAE preview */}
                  <div className="rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        계열 인코더 · VAE 자동 연결
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        보관함 자동 매칭
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 space-y-0.5">
                      <p className="truncate">
                        VAE: {autoPairedPreview.vaePath ? stripModelFileExtension(autoPairedPreview.vaePath) : '자동 매칭 대기 (기본 내장)'}
                      </p>
                      {addKind === 'dit' && (
                        <>
                          {autoPairedPreview.llmPath && (
                            <p className="truncate">LLM: {stripModelFileExtension(autoPairedPreview.llmPath)}</p>
                          )}
                          {autoPairedPreview.clipLPath && (
                            <p className="truncate">CLIP-L: {stripModelFileExtension(autoPairedPreview.clipLPath)}</p>
                          )}
                          {autoPairedPreview.clipGPath && (
                            <p className="truncate">CLIP-G: {stripModelFileExtension(autoPairedPreview.clipGPath)}</p>
                          )}
                          {autoPairedPreview.t5xxlPath && (
                            <p className="truncate">T5-XXL: {stripModelFileExtension(autoPairedPreview.t5xxlPath)}</p>
                          )}
                        </>
                      )}
                    </div>
                    <input
                      type="text"
                      value={addVaePath}
                      onChange={(e) => setAddVaePath(e.target.value)}
                      placeholder="수동 VAE 경로 지정 시 입력 (선택 사항)"
                      className="kora-input w-full h-8 px-2.5 rounded-lg text-[11px] font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          런타임 로드 정밀도 (Weight type)
                        </label>
                        <ViewportSelect
                          ariaLabel="런타임 로드 정밀도 (Weight type)"
                          value={addWeightType}
                          options={SD_WEIGHT_TYPE_PILLS.map((wt) => ({
                            value: wt,
                            label: wt === 'default' ? '기본값' : wt,
                          }))}
                          onChange={setAddWeightType}
                          className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          태그 (쉼표 구분)
                        </label>
                        <input
                          type="text"
                          value={addTagsText}
                          onChange={(e) => setAddTagsText(e.target.value)}
                          placeholder={addKind === 'dit' ? 'safetensor, fp8' : 'anime, sdxl'}
                          className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      ※ q4_0·q8_0 등 GGUF 양자화 포맷 선택 시 내장 sd-cli가 등록/실행 단계에서 .gguf 파일로 자동 변환합니다. (f16·bf16·default는 런타임 로드 옵션으로 적용됩니다.)
                    </p>
                    {convertAddProgress && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#3B9EFF]/35 bg-[#3B9EFF]/10 px-3 py-2 text-[11px] text-[#1A7FE8] dark:text-[#7CC4FF]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{convertAddProgress}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* API Tab Fields + Body Template Preset Override */
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      엔드포인트 URL
                    </label>
                    <input
                      type="url"
                      value={addPath}
                      onChange={(e) => setAddPath(e.target.value)}
                      placeholder="https://example.com/sdapi/v1/txt2img"
                      className="kora-input w-full h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        API 키 (선택)
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type={showAddApiKey ? 'text' : 'password'}
                          value={addApiKey}
                          onChange={(e) => setAddApiKey(e.target.value)}
                          placeholder="Bearer 키"
                          className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAddApiKey((v) => !v)}
                          className="kora-btn-glass h-9 w-9 rounded-xl flex items-center justify-center text-slate-500"
                          aria-label={showAddApiKey ? 'API 키 숨기기' : 'API 키 보기'}
                        >
                          {showAddApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        API 모델명
                      </label>
                      <input
                        type="text"
                        value={addApiModelName}
                        onChange={(e) => setAddApiModelName(e.target.value)}
                        placeholder="예: flux-1-dev / gpt-image-1"
                        className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        본문 템플릿 (JSON override)
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {'{{prompt}} {{negative_prompt}} {{width}} {{height}}'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {effectiveApiPresets.map((preset) => {
                        const active = addApiPresetId === preset.id;
                        const isCustom = !DEFAULT_SD_API_BODY_TEMPLATES.some((d) => d.id === preset.id);
                        return (
                          <div key={preset.id} className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setAddApiPresetId(preset.id);
                                setAddApiBodyTemplate(preset.templateJson);
                                setApiTemplateError(null);
                              }}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                                active
                                  ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {preset.name}
                            </button>
                            {isCustom && (
                              <button
                                type="button"
                                onClick={() => handleDeleteApiPreset(preset.id)}
                                className="p-1 text-slate-400 hover:text-rose-500"
                                aria-label={`${preset.name} 프리셋 삭제`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <textarea
                      rows={5}
                      value={addApiBodyTemplate}
                      onChange={(e) => setAddApiBodyTemplate(e.target.value)}
                      spellCheck={false}
                      className="kora-input w-full p-2.5 rounded-xl text-[11px] font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                    {apiTemplateError && (
                      <p className="text-[11px] text-rose-500">{apiTemplateError}</p>
                    )}

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newApiPresetName}
                        onChange={(e) => setNewApiPresetName(e.target.value)}
                        placeholder="새 템플릿 프리셋 이름"
                        className="kora-input flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[11px] text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={!newApiPresetName.trim() || !addApiBodyTemplate.trim()}
                        onClick={handleSaveNewApiPreset}
                        className="kora-btn-glass h-8 px-3 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45"
                      >
                        프리셋 저장
                      </button>
                    </div>
                  </div>
                </div>
              )}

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
            </div>

            {/* Footer */}
            <div className="bg-slate-50 dark:bg-[#141821] px-4 py-3 border-t border-slate-200 dark:border-white/[0.08] flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={convertingAddModel}
                onClick={() => setShowAddForm(false)}
                className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45"
              >
                취소
              </button>
              <button
                type="button"
                disabled={convertingAddModel || (!addName.trim() && !addPath.trim() && !addApiModelName.trim())}
                onClick={() => { void handleSubmitAdd(); }}
                className="kora-btn-primary h-9 px-5 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
              >
                {convertingAddModel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {convertingAddModel ? 'GGUF 변환 중…' : '등록 및 선택'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
