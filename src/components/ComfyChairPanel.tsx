import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  Check,
  Download,
  FileJson,
  History,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { EngineSettings, GeneratedImageItem, SavedComfyWorkflow } from '../types/studio';
import { fetchLastUsedComfyWorkflow } from '../utils/imageBackends';
import {
  buildComfyWorkflowTemplate,
  fetchComfyPcCatalog,
  inspectComfyWorkflowOnPc,
  installComfyMissingModelOnPc,
  installComfyMissingNodeOnPc,
  parseComfyWorkflowJson,
  rebootComfyPcServer,
  runComfyWorkflowOnPc,
  type ComfyMissingModelItem,
  type ComfyMissingNodeItem,
  type ComfyPcCatalog,
  type ComfyWorkflowInspection,
} from '../utils/modelHubAndComfy';

interface ComfyChairPanelProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onImageGenerated: (item: GeneratedImageItem) => void;
  onOpenSettingsApp: () => void;
}

export const ComfyChairPanel: React.FC<ComfyChairPanelProps> = ({
  settings,
  onUpdateSettings,
  onImageGenerated,
  onOpenSettingsApp,
}) => {
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [pcCatalog, setPcCatalog] = useState<ComfyPcCatalog | null>(null);
  const [selectedCkpt, setSelectedCkpt] = useState(settings.comfyModelName || '');
  const [selectedUnet, setSelectedUnet] = useState(settings.comfyModelName || '');
  const [selectedClip, setSelectedClip] = useState(settings.comfyClipName || '');
  const [selectedClipType, setSelectedClipType] = useState(settings.comfyClipType || 'flux2');
  const [selectedVae, setSelectedVae] = useState(settings.comfyVaeName || '');

  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<ComfyWorkflowInspection | null>(null);
  const [fieldOverrides, setFieldOverrides] = useState<Record<string, string | number>>({});
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installingAll, setInstallingAll] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const [running, setRunning] = useState(false);
  const [loadingLastWf, setLoadingLastWf] = useState(false);
  const [saveWfName, setSaveWfName] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!running) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const parsedLocal = useMemo(
    () => parseComfyWorkflowJson(settings.comfyCustomWorkflowJson || ''),
    [settings.comfyCustomWorkflowJson]
  );

  const effectiveCatalog = inspection?.installedCatalog || pcCatalog;

  const applyCatalogDefaults = (cat: ComfyPcCatalog) => {
    setPcCatalog(cat);
    const nextCkpt =
      selectedCkpt && cat.checkpoints.includes(selectedCkpt)
        ? selectedCkpt
        : cat.checkpoints[0] || '';
    const nextUnet =
      selectedUnet && cat.unets.includes(selectedUnet)
        ? selectedUnet
        : cat.unets[0] || '';
    const nextClip =
      selectedClip && cat.clips.includes(selectedClip)
        ? selectedClip
        : cat.clips[0] || '';
    const nextVae =
      selectedVae && cat.vaes.includes(selectedVae)
        ? selectedVae
        : cat.vaes[0] || '';
    const nextClipType =
      selectedClipType && (cat.clipTypes.length === 0 || cat.clipTypes.includes(selectedClipType))
        ? selectedClipType
        : cat.clipTypes.find((t) => /flux2|qwen|lumina2|sd3/i.test(t)) ||
          cat.clipTypes[0] ||
          'flux2';

    setSelectedCkpt(nextCkpt);
    setSelectedUnet(nextUnet);
    setSelectedClip(nextClip);
    setSelectedVae(nextVae);
    setSelectedClipType(nextClipType);

    onUpdateSettings({
      comfyModelLoader: cat.checkpoints.length === 0 && cat.unets.length > 0 ? 'unet' : 'checkpoint',
      ...(nextCkpt || nextUnet
        ? {
            comfyModelName:
              cat.checkpoints.length > 0 ? nextCkpt : nextUnet,
          }
        : {}),
      ...(nextClip ? { comfyClipName: nextClip } : {}),
      ...(nextVae ? { comfyVaeName: nextVae } : {}),
      ...(nextClipType ? { comfyClipType: nextClipType } : {}),
    });
  };

  const handleLoadPcCatalog = async (): Promise<ComfyPcCatalog | null> => {
    setLoadingCatalog(true);
    setError(null);
    setNotice(null);
    try {
      const cat = await fetchComfyPcCatalog(settings);
      applyCatalogDefaults(cat);
      setNotice(
        `PC ComfyUI 모델 목록 불러옴 · 체크포인트 ${cat.checkpoints.length}개 · UNET ${cat.unets.length}개 · CLIP ${cat.clips.length}개 · VAE ${cat.vaes.length}개`
      );
      return cat;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'PC ComfyUI 서버에 연결하지 못했습니다. 주소와 --listen 옵션을 확인해 주세요.'
      );
      return null;
    } finally {
      setLoadingCatalog(false);
    }
  };

  const handleBuildRealTemplate = async (kind: 'sdxl' | 'dit') => {
    setError(null);
    let cat = effectiveCatalog;
    if (!cat) {
      cat = await handleLoadPcCatalog();
      if (!cat) return;
    }

    if (kind === 'sdxl') {
      const ckpt =
        (selectedCkpt && cat.checkpoints.includes(selectedCkpt)
          ? selectedCkpt
          : cat.checkpoints[0]) || '';
      if (!ckpt) {
        setError(
          'PC ComfyUI의 checkpoints 폴더에 설치된 모델이 없습니다. 분리 DiT 모델(UNET)을 사용 중이라면 [DiT / UNET 분리 로더] 버튼을 눌러주세요.'
        );
        return;
      }
      const json = buildComfyWorkflowTemplate('sdxl', {
        checkpoint: ckpt,
        prompt: settings.imgPositivePrompt || undefined,
        negativePrompt: settings.imgNegativePrompt || undefined,
        width: settings.imgWidth,
        height: settings.imgHeight,
        steps: settings.imgSteps,
        cfg: settings.imgCfgScale,
      });
      onUpdateSettings({
        comfyCustomWorkflowJson: json,
        comfyModelLoader: 'checkpoint',
        comfyModelName: ckpt,
      });
      setInspection(null);
      setFieldOverrides({});
      setNotice(`PC 실제 체크포인트(${ckpt})로 SDXL 워크플로우를 생성했습니다. 바로 실행할 수 있습니다.`);
    } else {
      const unet =
        (selectedUnet && cat.unets.includes(selectedUnet)
          ? selectedUnet
          : cat.unets[0]) || '';
      const clip =
        (selectedClip && cat.clips.includes(selectedClip)
          ? selectedClip
          : cat.clips[0]) || '';
      const vae =
        (selectedVae && cat.vaes.includes(selectedVae)
          ? selectedVae
          : cat.vaes[0]) || '';
      const clipType =
        (selectedClipType && (cat.clipTypes.length === 0 || cat.clipTypes.includes(selectedClipType))
          ? selectedClipType
          : cat.clipTypes[0]) || 'flux2';

      if (!unet) {
        setError(
          'PC ComfyUI의 diffusion_models / unet 폴더에 설치된 모델이 없습니다. 체크포인트 모델이라면 [SDXL / 체크포인트 기본]을 눌러주세요.'
        );
        return;
      }
      const json = buildComfyWorkflowTemplate('dit', {
        unet,
        clip,
        clipType,
        vae,
        prompt: settings.imgPositivePrompt || undefined,
        negativePrompt: settings.imgNegativePrompt || undefined,
        width: settings.imgWidth,
        height: settings.imgHeight,
        steps: settings.imgSteps,
        cfg: settings.imgCfgScale,
      });
      onUpdateSettings({
        comfyCustomWorkflowJson: json,
        comfyModelLoader: 'unet',
        comfyModelName: unet,
        comfyClipName: clip,
        comfyVaeName: vae,
        comfyClipType: clipType,
      });
      setInspection(null);
      setFieldOverrides({});
      setNotice(
        `PC 실제 모델(UNET: ${unet}${clip ? ` · CLIP: ${clip}` : ''}${vae ? ` · VAE: ${vae}` : ''})로 DiT 워크플로우를 생성했습니다.`
      );
    }
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      onUpdateSettings({ comfyCustomWorkflowJson: text });
      setSaveWfName(file.name.replace(/\.json$/i, ''));
      setInspection(null);
      setFieldOverrides({});
      setNotice(`워크플로우 파일(${file.name})을 불러왔습니다. 아래에서 이름으로 저장하거나 바로 실행할 수 있습니다.`);
      setError(null);
    } catch {
      setError('JSON 파일을 읽지 못했습니다.');
    }
  };

  const handleLoadLastUsedWorkflow = async () => {
    setLoadingLastWf(true);
    setError(null);
    setNotice(null);
    try {
      const last = await fetchLastUsedComfyWorkflow(settings);
      if (!last) {
        setError(
          'PC ComfyUI 최근 실행 기록(/history)에서 워크플로우를 찾지 못했습니다. PC ComfyUI에서 워크플로우를 한 번 실행한 뒤 다시 눌러주세요.'
        );
        return;
      }
      onUpdateSettings({
        comfyCustomWorkflowJson: last.workflowJson,
        comfySelectedWorkflowId: '__last__',
      });
      setInspection(null);
      setFieldOverrides({});
      setNotice(
        `PC 마지막 실행 워크플로우를 불러왔습니다 (${last.summary}). 채팅·스튜디오에서 모델/LoRA를 그대로 유지하고 프롬프트만 전달합니다.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'PC 마지막 실행 워크플로우를 불러오지 못했습니다.'
      );
    } finally {
      setLoadingLastWf(false);
    }
  };

  const handleSaveCurrentWorkflow = () => {
    const raw = (settings.comfyCustomWorkflowJson || '').trim();
    if (!raw || !parsedLocal.apiGraph) {
      setError(
        '저장할 API 형식 워크플로우 JSON이 필요합니다. [PC 마지막 실행 불러오기] 또는 [JSON 불러오기] 후 저장해 주세요.'
      );
      return;
    }
    const existing = settings.comfySavedWorkflows || [];
    const label = saveWfName.trim() || `워크플로우 #${existing.length + 1}`;
    const item: SavedComfyWorkflow = {
      id: `comfy-wf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: label,
      workflowJson: raw,
      updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    onUpdateSettings({
      comfySavedWorkflows: [item, ...existing],
      comfySelectedWorkflowId: item.id,
    });
    setSaveWfName('');
    setError(null);
    setNotice(
      `'${label}' 워크플로우를 저장하고 기본 실행 대상으로 선택했습니다. 모델·LoRA 설정을 유지하고 프롬프트만 전달합니다.`
    );
  };

  const handleSelectSavedWorkflow = (id: string) => {
    setError(null);
    if (id === '__last__') {
      onUpdateSettings({ comfySelectedWorkflowId: '__last__' });
      setNotice('PC ComfyUI 마지막 실행 워크플로우 자동 연결 모드로 전환했습니다.');
      return;
    }
    const found = (settings.comfySavedWorkflows || []).find((w) => w.id === id);
    if (!found) return;
    onUpdateSettings({
      comfySelectedWorkflowId: found.id,
      comfyCustomWorkflowJson: found.workflowJson,
    });
    setInspection(null);
    setFieldOverrides({});
    setNotice(`'${found.name}' 워크플로우를 선택했습니다.`);
  };

  const handleDeleteSavedWorkflow = (id: string) => {
    const remaining = (settings.comfySavedWorkflows || []).filter((w) => w.id !== id);
    onUpdateSettings({
      comfySavedWorkflows: remaining,
      ...(settings.comfySelectedWorkflowId === id ? { comfySelectedWorkflowId: '__last__' } : {}),
    });
  };

  const handleInspectOnPc = async () => {
    setInspecting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await inspectComfyWorkflowOnPc(
        settings,
        settings.comfyCustomWorkflowJson || ''
      );
      setInspection(res);
      if (res.installedCatalog) {
        setPcCatalog(res.installedCatalog);
      }
      if (res.error) {
        setError(res.error);
      } else {
        const initOverrides: Record<string, string | number> = {};
        for (const f of res.editableFields) {
          initOverrides[`${f.nodeId}.${f.inputKey}`] = f.value;
        }
        setFieldOverrides(initOverrides);
        setNotice(
          `PC ComfyUI 검사 완료 (${res.nodeCount}개 노드 · 누락 노드 ${res.missingNodes.length}개 · 누락 모델 ${res.missingModels.length}개${
            res.hasComfyManager ? ' · ComfyUI-Manager 자동설치 가능' : ''
          })`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'PC ComfyUI 서버에 연결하지 못했습니다. 주소와 --listen 옵션을 확인해 주세요.'
      );
    } finally {
      setInspecting(false);
    }
  };

  const handleInstallNode = async (item: ComfyMissingNodeItem) => {
    setInstallingId(`node-${item.classType}`);
    setError(null);
    try {
      const msg = await installComfyMissingNodeOnPc(settings, item);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '커스텀 노드 설치 실패');
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallModel = async (item: ComfyMissingModelItem) => {
    setInstallingId(`model-${item.fileName}`);
    setError(null);
    try {
      const msg = await installComfyMissingModelOnPc(settings, item);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '모델 자동 다운로드 실패');
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallAllMissing = async () => {
    if (!inspection) return;
    setInstallingAll(true);
    setError(null);
    let doneCount = 0;
    const errors: string[] = [];
    try {
      for (const n of inspection.missingNodes) {
        if (!n.installableViaManager) continue;
        try {
          await installComfyMissingNodeOnPc(settings, n);
          doneCount++;
        } catch (err) {
          errors.push(`${n.classType}: ${err instanceof Error ? err.message : '실패'}`);
        }
      }
      for (const m of inspection.missingModels) {
        if (!m.installableViaManager) continue;
        try {
          await installComfyMissingModelOnPc(settings, m);
          doneCount++;
        } catch (err) {
          errors.push(`${m.fileName}: ${err instanceof Error ? err.message : '실패'}`);
        }
      }
      if (errors.length > 0) {
        setError(`일부 항목 실패: ${errors.join(' / ')}`);
      }
      if (doneCount > 0) {
        setNotice(
          `총 ${doneCount}개 누락 노드/모델을 PC ComfyUI-Manager에 자동 설치했습니다. [PC ComfyUI 재시작] 후 다시 검사해 주세요.`
        );
      }
    } finally {
      setInstallingAll(false);
    }
  };

  const handleRebootPc = async () => {
    setRebooting(true);
    setError(null);
    try {
      await rebootComfyPcServer(settings);
      setNotice('PC ComfyUI 재시작을 요청했습니다. 약 10~20초 후 [PC 검사]를 다시 눌러주세요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '재시작 요청 실패');
    } finally {
      setRebooting(false);
    }
  };

  const handleRunOnPc = async () => {
    if (!parsedLocal.apiGraph) {
      setError(
        '실행 가능한 API 형식 워크플로우 JSON이 아닙니다. [PC 모델 불러오기] 후 템플릿을 생성하거나, ComfyUI PC에서 [Workflow → Export (API)]한 JSON을 불러와 주세요.'
      );
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runComfyWorkflowOnPc(
        settings,
        parsedLocal.apiGraph,
        fieldOverrides,
        ctrl.signal
      );
      const posField = inspection?.editableFields.find((f) => f.kind === 'positive');
      const posVal = posField
        ? String(fieldOverrides[`${posField.nodeId}.${posField.inputKey}`] ?? posField.value)
        : 'ComfyUI PC Workflow';
      onImageGenerated({
        id: `comfy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: res.dataUrl,
        prompt: posVal,
        negativePrompt: '',
        width: settings.imgWidth,
        height: settings.imgHeight,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: 'comfyui',
        createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      });
      setNotice('PC ComfyUI 워크플로우 실행 완료! 결과 이미지가 갤러리에 저장되었습니다.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('PC ComfyUI 실행을 중단했습니다.');
      } else {
        setError(err instanceof Error ? err.message : 'PC ComfyUI 실행 실패');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const getChoicesForEditableField = (inputKey: string): string[] | null => {
    if (!effectiveCatalog) return null;
    if (inputKey === 'ckpt_name' && effectiveCatalog.checkpoints.length > 0) {
      return effectiveCatalog.checkpoints;
    }
    if (inputKey === 'unet_name' && effectiveCatalog.unets.length > 0) {
      return effectiveCatalog.unets;
    }
    if (
      (inputKey === 'clip_name' || inputKey === 'clip_name1' || inputKey === 'clip_name2') &&
      effectiveCatalog.clips.length > 0
    ) {
      return effectiveCatalog.clips;
    }
    if (inputKey === 'vae_name' && effectiveCatalog.vaes.length > 0) {
      return effectiveCatalog.vaes;
    }
    if (inputKey === 'lora_name' && effectiveCatalog.loras.length > 0) {
      return effectiveCatalog.loras;
    }
    if (inputKey === 'sampler_name' && effectiveCatalog.samplers.length > 0) {
      return effectiveCatalog.samplers;
    }
    if (inputKey === 'scheduler' && effectiveCatalog.schedulers.length > 0) {
      return effectiveCatalog.schedulers;
    }
    return null;
  };

  const inputClass =
    'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none';

  const autoInstallableCount =
    (inspection?.missingNodes.filter((n) => n.installableViaManager).length || 0) +
    (inspection?.missingModels.filter((m) => m.installableViaManager).length || 0);

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportJsonFile}
      />

      {/* PC Connection & Real PC Model Picker */}
      <section className="kora-surface rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              ComfyChair 스타일 PC ComfyUI 워크플로우 원격 실행
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              PC ComfyUI에 실제로 설치된 체크포인트·UNET·CLIP·VAE 목록을 조회해 바로 워크플로우를 만들거나, Export(API) JSON을 불러와 원격 실행합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettingsApp}
            className="text-xs font-semibold text-[#3B9EFF] hover:underline whitespace-nowrap shrink-0"
          >
            ComfyUI 주소 · 인증키 설정
          </button>
        </div>

        <div className="space-y-2">
          <input
            type="text"
            inputMode="url"
            value={settings.comfyBaseUrl}
            onChange={(e) => onUpdateSettings({ comfyBaseUrl: e.target.value })}
            placeholder="100.119.78.6:8188 또는 도메인 (http/https 생략 가능)"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={loadingLastWf}
              onClick={() => void handleLoadLastUsedWorkflow()}
              className="w-full min-h-[40px] px-3 rounded-xl border border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <History className={`w-4 h-4 shrink-0 ${loadingLastWf ? 'animate-spin' : ''}`} />
              {loadingLastWf ? '최근 기록 조회 중...' : 'PC 마지막 실행 불러오기'}
            </button>
            <button
              type="button"
              disabled={loadingCatalog}
              onClick={() => void handleLoadPcCatalog()}
              className="w-full min-h-[40px] px-3 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Server className={`w-4 h-4 shrink-0 ${loadingCatalog ? 'animate-pulse' : ''}`} />
              {loadingCatalog ? 'PC 조회 중...' : 'PC 모델 불러오기'}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="kora-btn-glass w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <FileJson className="w-4 h-4 text-[#3B9EFF] shrink-0" />
              JSON 불러오기
            </button>
          </div>
        </div>

        {/* Saved Workflows Switcher (Prompt-only dispatch, preserves Model & LoRA) */}
        <div className="kora-glass-tile p-3.5 rounded-xl space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              워크플로우 선택 · 저장 목록 (모델·LoRA 설정 유지, 프롬프트만 전달)
            </p>
            <span className="text-[11px] font-mono text-slate-500">
              저장됨 {(settings.comfySavedWorkflows || []).length}개
            </span>
          </div>

          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => handleSelectSavedWorkflow('__last__')}
              className={`w-full min-h-[38px] px-3 py-2 rounded-xl border text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                (settings.comfySelectedWorkflowId || '__last__') === '__last__'
                  ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                  : 'kora-btn-glass text-slate-700 dark:text-slate-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <History className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">마지막 실행 워크플로우 자동 연결 (기본)</span>
              </span>
              {(settings.comfySelectedWorkflowId || '__last__') === '__last__' && (
                <Check className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            {(settings.comfySavedWorkflows || []).map((wf) => {
              const active = settings.comfySelectedWorkflowId === wf.id;
              return (
                <div
                  key={wf.id}
                  className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF]'
                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSavedWorkflow(wf.id)}
                    className="flex-1 min-w-0 text-left text-xs font-medium flex items-center gap-2 truncate"
                  >
                    <FileJson className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{wf.name}</span>
                    <span className="text-[10px] font-mono opacity-60 shrink-0 hidden sm:inline">
                      {wf.updatedAt}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {active && <Check className="w-3.5 h-3.5" />}
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedWorkflow(wf.id)}
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                      aria-label="워크플로우 삭제"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={saveWfName}
              onChange={(e) => setSaveWfName(e.target.value)}
              placeholder="현재 JSON을 저장할 이름 (예: 실사 LoRA, 애니 고화질)"
              className={inputClass}
            />
            <button
              type="button"
              disabled={!parsedLocal.apiGraph}
              onClick={handleSaveCurrentWorkflow}
              className="kora-btn-primary min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
              저장
            </button>
          </div>
        </div>

        {/* Real Installed PC Models Selector (Zero hardcoded fake names) */}
        {effectiveCatalog && (
          <div className="kora-glass-tile p-3.5 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                PC에 실제 설치된 모델 선택
              </p>
              <span className="text-[11px] font-mono text-slate-500">
                체크포인트 {effectiveCatalog.checkpoints.length} · UNET {effectiveCatalog.unets.length} · CLIP {effectiveCatalog.clips.length} · VAE {effectiveCatalog.vaes.length}
              </span>
            </div>

            {effectiveCatalog.checkpoints.length > 0 && (
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  체크포인트 (SDXL / Illustrious / NoobAI)
                </label>
                <select
                  value={selectedCkpt}
                  onChange={(e) => {
                    setSelectedCkpt(e.target.value);
                    onUpdateSettings({
                      comfyModelLoader: 'checkpoint',
                      comfyModelName: e.target.value,
                    });
                  }}
                  className={inputClass}
                >
                  {effectiveCatalog.checkpoints.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {effectiveCatalog.unets.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    UNET / DiT 확산 모델 (MOSS / FLUX / Z-Image)
                  </label>
                  <select
                    value={selectedUnet}
                    onChange={(e) => {
                      setSelectedUnet(e.target.value);
                      onUpdateSettings({
                        comfyModelLoader: 'unet',
                        comfyModelName: e.target.value,
                      });
                    }}
                    className={inputClass}
                  >
                    {effectiveCatalog.unets.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Text Encoder (CLIPLoader)
                  </label>
                  <select
                    value={selectedClip}
                    onChange={(e) => {
                      setSelectedClip(e.target.value);
                      onUpdateSettings({ comfyClipName: e.target.value });
                    }}
                    className={inputClass}
                  >
                    {effectiveCatalog.clips.length === 0 && (
                      <option value="">PC에 CLIP 파일 없음</option>
                    )}
                    {effectiveCatalog.clips.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    VAE (VAELoader)
                  </label>
                  <select
                    value={selectedVae}
                    onChange={(e) => {
                      setSelectedVae(e.target.value);
                      onUpdateSettings({ comfyVaeName: e.target.value });
                    }}
                    className={inputClass}
                  >
                    {effectiveCatalog.vaes.length === 0 && (
                      <option value="">PC에 VAE 파일 없음</option>
                    )}
                    {effectiveCatalog.vaes.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    CLIP Type
                  </label>
                  <select
                    value={selectedClipType}
                    onChange={(e) => {
                      setSelectedClipType(e.target.value);
                      onUpdateSettings({ comfyClipType: e.target.value });
                    }}
                    className={inputClass}
                  >
                    {(effectiveCatalog.clipTypes.length > 0
                      ? effectiveCatalog.clipTypes
                      : ['flux2', 'qwen_image', 'lumina2', 'sd3', 'stable_diffusion']
                    ).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Real-Model Template Builders + 1-tap Default Chat Tool button */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleBuildRealTemplate('sdxl')}
              className="kora-btn-glass w-full min-h-[40px] px-2.5 py-2 rounded-xl text-[11px] font-medium text-slate-700 dark:text-slate-200 text-center leading-tight flex items-center justify-center"
            >
              PC 체크포인트 기본 그래프
            </button>
            <button
              type="button"
              onClick={() => void handleBuildRealTemplate('dit')}
              className="kora-btn-glass w-full min-h-[40px] px-2.5 py-2 rounded-xl text-[11px] font-medium text-slate-700 dark:text-slate-200 text-center leading-tight flex items-center justify-center"
            >
              PC UNET·CLIP·VAE DiT 그래프
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onUpdateSettings({ imageBackend: 'comfyui' });
              setNotice(
                'ComfyUI (현재 워크플로우)를 기본 이미지 생성 툴로 지정했습니다. 이제 채팅창 [장면 생성]을 누르면 이 워크플로우로 자동 전송됩니다.'
              );
            }}
            className={`w-full min-h-[38px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
              settings.imageBackend === 'comfyui'
                ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            {settings.imageBackend === 'comfyui'
              ? '채팅 기본 생성 툴로 지정됨'
              : '채팅 기본 생성 툴로 지정'}
          </button>
        </div>

        <textarea
          rows={5}
          value={settings.comfyCustomWorkflowJson}
          onChange={(e) => onUpdateSettings({ comfyCustomWorkflowJson: e.target.value })}
          placeholder='위에서 [PC 모델 불러오기]로 자동 그래프를 만들거나, PC ComfyUI에서 [Export (API)]한 워크플로우 JSON을 붙여넣으세요...'
          spellCheck={false}
          className="kora-input w-full rounded-xl p-3 text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
        />

        {parsedLocal.format === 'ui_graph' && (
          <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              일반 UI 그래프 JSON이 감지되었습니다. 누락 노드 탐지는 가능하지만, 원격 이미지 생성까지 실행하려면 PC ComfyUI 설정에서 Dev Mode를 켠 뒤 <strong>Export (API)</strong> 형식 JSON을 사용해 주세요.
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={inspecting || !settings.comfyCustomWorkflowJson.trim()}
            onClick={() => void handleInspectOnPc()}
            className="w-full min-h-[44px] px-3 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <Wrench className={`w-4 h-4 shrink-0 ${inspecting ? 'animate-spin' : ''}`} />
            {inspecting ? 'PC 검사 중...' : 'PC 검사 · 누락 탐지'}
          </button>

          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="w-full min-h-[44px] px-3 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm"
            >
              <Square className="w-4 h-4 fill-current shrink-0" />
              실행 중단 ({String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
              {String(elapsedSec % 60).padStart(2, '0')})
            </button>
          ) : (
            <button
              type="button"
              disabled={!parsedLocal.apiGraph}
              onClick={() => void handleRunOnPc()}
              className="kora-btn-primary w-full min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Play className="w-4 h-4 shrink-0" />
              <span>
                PC ComfyUI<span className="hidden sm:inline">에서</span> 실행
              </span>
            </button>
          )}
        </div>

        {notice && (
          <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError(null)} className="text-rose-500 shrink-0">
              닫기
            </button>
          </div>
        )}
      </section>

      {/* Missing Custom Nodes & Missing Models Auto-Installer */}
      {inspection && (inspection.missingNodes.length > 0 || inspection.missingModels.length > 0) && (
        <section className="kora-surface rounded-2xl !border-amber-500/45 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                누락된 노드 ({inspection.missingNodes.length}) · 모델 ({inspection.missingModels.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {inspection.hasComfyManager
                  ? 'PC에 ComfyUI-Manager가 감지되었습니다. 원터치로 설치하거나 아래 편집란에서 PC에 설치된 다른 모델로 교체하세요.'
                  : '아래 빠른 파라미터 편집에서 PC에 이미 설치된 모델로 바로 교체할 수 있습니다.'}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full sm:w-auto">
              {autoInstallableCount > 0 && (
                <button
                  type="button"
                  disabled={installingAll}
                  onClick={() => void handleInstallAllMissing()}
                  className="kora-btn-primary w-full min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  {installingAll ? '일괄 설치 중...' : `자동 설치 가능 ${autoInstallableCount}개 모두 설치`}
                </button>
              )}
              {inspection.hasComfyManager && (
                <button
                  type="button"
                  disabled={rebooting}
                  onClick={() => void handleRebootPc()}
                  className="kora-btn-glass w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCw className={`w-3.5 h-3.5 shrink-0 ${rebooting ? 'animate-spin' : ''}`} />
                  PC ComfyUI 재시작
                </button>
              )}
            </div>
          </div>

          {/* Missing Custom Nodes List */}
          {inspection.missingNodes.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                누락 커스텀 노드
              </p>
              {inspection.missingNodes.map((node) => (
                <div
                  key={node.classType}
                  className="kora-glass-tile p-3 rounded-xl flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                      {node.classType}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 truncate">
                      {node.packageName || node.repoUrl || '매칭되는 ComfyUI-Manager 패키지 미발견'}
                    </p>
                  </div>
                  {node.installableViaManager ? (
                    <button
                      type="button"
                      disabled={installingId === `node-${node.classType}`}
                      onClick={() => void handleInstallNode(node)}
                      className="kora-btn-primary min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {installingId === `node-${node.classType}` ? '설치 중...' : 'PC에 자동 설치'}
                    </button>
                  ) : node.repoUrl ? (
                    <span className="text-[11px] font-mono text-[#3B9EFF] truncate max-w-[200px]">
                      {node.repoUrl}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {/* Missing Models List */}
          {inspection.missingModels.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                누락 모델 파일
              </p>
              {inspection.missingModels.map((mod) => (
                <div
                  key={`${mod.nodeId}-${mod.fileName}`}
                  className="kora-glass-tile p-3 rounded-xl flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                      {mod.fileName}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      저장 폴더: models/{mod.targetFolder} ({mod.classType})
                    </p>
                  </div>
                  {mod.installableViaManager ? (
                    <button
                      type="button"
                      disabled={installingId === `model-${mod.fileName}`}
                      onClick={() => void handleInstallModel(mod)}
                      className="kora-btn-primary min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {installingId === `model-${mod.fileName}` ? '받는 중...' : 'PC에 자동 다운로드'}
                    </button>
                  ) : (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">
                      아래 드롭다운에서 PC 모델로 교체 가능
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Auto-extracted Mobile Editable Inputs (with real PC model dropdowns) */}
      {inspection && inspection.editableFields.length > 0 && (
        <section className="kora-surface rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              워크플로우 빠른 파라미터 편집 ({inspection.editableFields.length}개 감지됨)
            </h3>
            <button
              type="button"
              onClick={() => {
                const next = { ...fieldOverrides };
                for (const f of inspection.editableFields) {
                  if (f.kind === 'seed') {
                    next[`${f.nodeId}.${f.inputKey}`] = Math.floor(Math.random() * 2147483647);
                  }
                }
                setFieldOverrides(next);
              }}
              className="text-xs font-medium text-[#3B9EFF] hover:underline flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              시드 무작위
            </button>
          </div>

          <div className="space-y-2.5">
            {inspection.editableFields.map((field) => {
              const compoundKey = `${field.nodeId}.${field.inputKey}`;
              const curVal = fieldOverrides[compoundKey] ?? field.value;
              const isMultiline =
                field.kind === 'positive' || field.kind === 'negative' || field.kind === 'text';
              const pcChoices = getChoicesForEditableField(field.inputKey);

              return (
                <div key={compoundKey} className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    #{field.nodeId} {field.nodeTitle} ·{' '}
                    <span className="font-mono text-[#3B9EFF]">{field.inputKey}</span>
                    {field.kind === 'positive'
                      ? ' (긍정 프롬프트)'
                      : field.kind === 'negative'
                        ? ' (네거티브)'
                        : ''}
                  </label>
                  {pcChoices && pcChoices.length > 0 ? (
                    <select
                      value={String(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({ ...prev, [compoundKey]: e.target.value }))
                      }
                      className={inputClass}
                    >
                      {!pcChoices.includes(String(curVal)) && (
                        <option value={String(curVal)}>
                          [PC에 없음] {String(curVal)}
                        </option>
                      )}
                      {pcChoices.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : isMultiline ? (
                    <textarea
                      rows={field.kind === 'positive' ? 3 : 2}
                      value={String(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({ ...prev, [compoundKey]: e.target.value }))
                      }
                      className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                  ) : typeof field.value === 'number' ? (
                    <input
                      type="number"
                      step={field.kind === 'cfg' ? '0.5' : '1'}
                      value={Number(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({
                          ...prev,
                          [compoundKey]: Number(e.target.value),
                        }))
                      }
                      className={inputClass}
                    />
                  ) : (
                    <input
                      type="text"
                      value={String(curVal)}
                      onChange={(e) =>
                        setFieldOverrides((prev) => ({ ...prev, [compoundKey]: e.target.value }))
                      }
                      className={inputClass}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
