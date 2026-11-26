import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  FolderOpen,
  Layers,
  Play,
  Plus,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ActiveLoraItem, EngineSettings, LocalModel } from '../types/studio';
import {
  ALL_IMAGE_SAMPLERS,
  ALL_IMAGE_SCHEDULERS,
  combineImagePrompt,
  isFlux1AeVaeFileName,
  isLlmOnlyDitModelName,
  isMossOrFlux2ModelName,
  isStandaloneDitModelName,
  mapSamplerForBackend,
  mapSchedulerForBackend,
} from '../utils/imageBackends';
import { NumericInput } from './NumericInput';

interface ImageNodeGraphProps {
  settings: EngineSettings;
  models: LocalModel[];
  prompt: string;
  onChangePrompt: (v: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onPickSlotFile: (
    slot: 'image' | 'vae' | 'llm' | 't5xxl' | 'clip_l' | 'clip_g' | 'tokenizer' | 'lora'
  ) => Promise<void>;
  onOpenHub: () => void;
  onGenerate: () => Promise<void>;
  onSendToComfyChair: (jsonText: string) => void;
  generating: boolean;
  lifecycleStatus?: string | null;
  sdRunning: boolean;
}

type NodeKey = 'model' | 'companions' | 'lora' | 'prompt' | 'sampler' | 'output';

export const ImageNodeGraph: React.FC<ImageNodeGraphProps> = ({
  settings,
  models,
  prompt,
  onChangePrompt,
  onUpdateSettings,
  onPickSlotFile,
  onOpenHub,
  onGenerate,
  onSendToComfyChair,
  generating,
  lifecycleStatus,
  sdRunning,
}) => {
  const [selectedNode, setSelectedNode] = useState<NodeKey>('companions');
  const [copiedJson, setCopiedJson] = useState(false);
  const [showLegacyEncoders, setShowLegacyEncoders] = useState(false);

  const allLocalFiles = useMemo(
    () => models.filter((m) => Boolean(m.filePath)),
    [models]
  );

  const activeMainModel = useMemo(
    () =>
      allLocalFiles.find((m) => m.id === settings.activeLocalImageModelId) ||
      allLocalFiles.find((m) => m.category === 'image') ||
      null,
    [allLocalFiles, settings.activeLocalImageModelId]
  );

  const vaeModel = allLocalFiles.find((m) => m.id === settings.sdNativeVaeModelId);
  const llmEncModel = allLocalFiles.find((m) => m.id === settings.sdNativeLlmEncoderId);
  const t5Model = allLocalFiles.find((m) => m.id === settings.sdNativeT5xxlId);
  const clipLModel = allLocalFiles.find((m) => m.id === settings.sdNativeClipLId);
  const clipGModel = allLocalFiles.find((m) => m.id === settings.sdNativeClipGId);
  const localLoras = allLocalFiles.filter((m) => m.category === 'lora');

  const isStandaloneDit = Boolean(
    settings.sdNativeUseStandaloneDiffusion ||
      (activeMainModel && isStandaloneDitModelName(activeMainModel.fileName))
  );

  const isLlmOnlyModel = Boolean(
    activeMainModel && isLlmOnlyDitModelName(activeMainModel.fileName)
  );

  const hasIncompatibleMossVae = Boolean(
    activeMainModel &&
      isMossOrFlux2ModelName(activeMainModel.fileName) &&
      vaeModel &&
      isFlux1AeVaeFileName(vaeModel.fileName)
  );

  const missingCompanionWarning =
    isStandaloneDit &&
    !llmEncModel &&
    !t5Model &&
    !clipLModel;

  const missingVaeWarning = isStandaloneDit && !vaeModel;

  const buildComfyExportJson = (): string => {
    const mainFile = activeMainModel?.fileName || settings.comfyModelName || 'model.safetensors';
    const sampler = mapSamplerForBackend(settings.imgSampler, 'comfyui');
    const scheduler = mapSchedulerForBackend(settings.imgScheduler, 'comfyui');
    const seed = settings.imgSeed >= 0 ? settings.imgSeed : Math.floor(Math.random() * 2147483647);

    const graph: Record<string, unknown> = {};
    let modelRef: [string, number] = ['1', 0];
    let clipRef: [string, number] = ['1', 1];
    let vaeRef: [string, number] = ['1', 2];

    if (isStandaloneDit) {
      graph['1'] = {
        class_type: 'UNETLoader',
        inputs: { unet_name: mainFile, weight_dtype: 'default' },
        _meta: { title: 'Diffusion Model (DiT)' },
      };
      modelRef = ['1', 0];
      graph['2'] = {
        class_type: 'CLIPLoader',
        inputs: {
          clip_name: llmEncModel?.fileName || t5Model?.fileName || clipLModel?.fileName || 'qwen3_4b.safetensors',
          type: llmEncModel ? 'qwen_image' : 'flux',
        },
        _meta: { title: 'Text Encoder' },
      };
      clipRef = ['2', 0];
      graph['10'] = {
        class_type: 'VAELoader',
        inputs: { vae_name: vaeModel?.fileName || 'ae.safetensors' },
        _meta: { title: 'External VAE' },
      };
      vaeRef = ['10', 0];
    } else {
      graph['1'] = {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: mainFile },
        _meta: { title: 'Load Checkpoint' },
      };
      if (vaeModel) {
        graph['10'] = {
          class_type: 'VAELoader',
          inputs: { vae_name: vaeModel.fileName },
          _meta: { title: 'External VAE' },
        };
        vaeRef = ['10', 0];
      }
    }

    (settings.activeLoras || []).forEach((lora, idx) => {
      const id = String(20 + idx);
      graph[id] = {
        class_type: 'LoraLoader',
        inputs: {
          lora_name: lora.name.endsWith('.safetensors') ? lora.name : `${lora.name}.safetensors`,
          strength_model: lora.weight,
          strength_clip: lora.weight,
          model: modelRef,
          clip: clipRef,
        },
        _meta: { title: `LoRA: ${lora.name}` },
      };
      modelRef = [id, 0];
      clipRef = [id, 1];
    });

    graph['5'] = {
      class_type: 'EmptyLatentImage',
      inputs: { width: settings.imgWidth, height: settings.imgHeight, batch_size: 1 },
      _meta: { title: 'Latent Size' },
    };
    graph['6'] = {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: combineImagePrompt(settings.imgPromptPrefix || '', prompt),
        clip: clipRef,
      },
      _meta: { title: 'Positive Prompt' },
    };
    graph['7'] = {
      class_type: 'CLIPTextEncode',
      inputs: { text: settings.imgNegativePrompt.trim(), clip: clipRef },
      _meta: { title: 'Negative Prompt' },
    };
    graph['3'] = {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: settings.imgSteps,
        cfg: settings.imgCfgScale,
        sampler_name: sampler,
        scheduler,
        denoise: 1,
        model: modelRef,
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
      _meta: { title: 'KSampler' },
    };
    graph['8'] = {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: vaeRef },
      _meta: { title: 'VAE Decode' },
    };
    graph['9'] = {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'KoraStudio', images: ['8', 0] },
      _meta: { title: 'Save Output' },
    };

    return JSON.stringify(graph, null, 2);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(buildComfyExportJson());
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleAddLora = (name: string, filePath?: string, weight = 0.8) => {
    const clean = name.replace(/\.(safetensors|ckpt|gguf)$/i, '').trim();
    if (!clean) return;
    const exists = (settings.activeLoras || []).some(
      (l) => l.name.toLowerCase() === clean.toLowerCase()
    );
    if (exists) return;
    const item: ActiveLoraItem = {
      id: `lora-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      weight,
      filePath,
    };
    onUpdateSettings({ activeLoras: [...(settings.activeLoras || []), item] });
  };

  const handleUpdateLoraWeight = (id: string, weight: number) => {
    onUpdateSettings({
      activeLoras: (settings.activeLoras || []).map((l) =>
        l.id === id ? { ...l, weight } : l
      ),
    });
  };

  const handleRemoveLora = (id: string) => {
    onUpdateSettings({
      activeLoras: (settings.activeLoras || []).filter((l) => l.id !== id),
    });
  };

  const inputClass =
    'w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]';

  const nodeCard = (
    key: NodeKey,
    title: string,
    subtitle: string,
    summary: string,
    warn = false
  ) => {
    const active = selectedNode === key;
    return (
      <button
        type="button"
        onClick={() => setSelectedNode(key)}
        className={`w-full text-left rounded-2xl border p-3.5 transition-all relative ${
          active
            ? 'border-[#3B9EFF] bg-[#3B9EFF]/10 ring-2 ring-[#3B9EFF]/25'
            : warn
              ? 'border-amber-500/60 bg-amber-500/5 hover:border-amber-500'
              : 'border-slate-200 dark:border-[#252A36] bg-white dark:bg-[#13161E] hover:border-[#3B9EFF]/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {title}
          </span>
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              warn ? 'bg-amber-500' : active ? 'bg-[#3B9EFF]' : 'bg-emerald-500'
            }`}
          />
        </div>
        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
          {subtitle}
        </p>
        <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-1.5 truncate">
          {summary}
        </p>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#3B9EFF]" />
            Nightmare 스타일 터치 노드 그래프
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            각 노드를 탭해 MOSS · Anima · FLUX.2 · Z-Image의 텍스트 인코더, VAE, LoRA, 가속 파라미터를 직관적으로 연결합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5"
          >
            {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5 text-[#3B9EFF]" />}
            {copiedJson ? 'JSON 복사됨' : 'ComfyUI JSON 복사'}
          </button>
          <button
            type="button"
            onClick={() => onSendToComfyChair(buildComfyExportJson())}
            className="min-h-[38px] px-3 rounded-xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-xs font-semibold text-[#3B9EFF] hover:bg-[#3B9EFF]/15 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            PC ComfyUI로 전송
          </button>
        </div>
      </div>

      {/* Warning banner for incompatible FLUX.1 ae.safetensors on MOSS / FLUX.2 */}
      {hasIncompatibleMossVae && (
        <div className="rounded-2xl border border-rose-500/45 bg-rose-500/10 p-3.5 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <p className="font-semibold">
              VAE 아키텍처 불일치 감지: {vaeModel?.fileName} (16ch FLUX.1 VAE)
            </p>
            <p className="leading-relaxed opacity-90">
              MOSS-Image · FLUX.2는 32채널 <strong>flux2-vae.safetensors</strong>가 필요합니다. 기존 FLUX.1용 <code>ae.safetensors</code>를 연결하면 <code>cannot load component</code> 오류가 발생합니다.
            </p>
            <button
              type="button"
              onClick={onOpenHub}
              className="text-xs font-semibold text-[#3B9EFF] hover:underline"
            >
              [모델 · LoRA · GGUF 변환]에서 flux2-vae.safetensors 바로 받기 →
            </button>
          </div>
        </div>
      )}

      {/* Warning banner for standalone DiT models like MOSS / Anima / FLUX.2 */}
      {(missingCompanionWarning || missingVaeWarning) && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              단독 DiT 모델({activeMainModel?.fileName}) 감지됨 — 분리형 컴포넌트 연결 필요
            </p>
            <p className="leading-relaxed opacity-90">
              MOSS-Image · Anima · FLUX.2 · Z-Image 체크포인트에는 텍스트 인코더와 VAE가 내장되어 있지 않습니다. 아래 <strong>[텍스트 인코더 · VAE · Tokenizer]</strong> 노드에서 기기 파일을 선택하거나 <strong>[모델 · LoRA 허브]</strong>에서 바로 다운로드해 주세요.
            </p>
          </div>
        </div>
      )}

      {/* Visual Connected Node Graph Canvas (Touch-Friendly + SVG Bezier Wires) */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-slate-100/80 dark:bg-[#0D0F14] p-4 sm:p-5 relative overflow-x-auto">
        <div className="min-w-[300px] space-y-3">
          {/* Row 1: Loaders -> LoRA Stack */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 relative">
            {nodeCard(
              'model',
              '1. Diffusion / Checkpoint 로더',
              isStandaloneDit ? '--diffusion-model (단독 DiT)' : '-m (통합 체크포인트)',
              activeMainModel
                ? `${activeMainModel.fileName} (${(activeMainModel.sizeMB / 1024).toFixed(2)} GB)`
                : '모델 미선택 (탭하여 선택)',
              !activeMainModel
            )}
            {nodeCard(
              'companions',
              '2. Text Encoder · VAE · Tokenizer',
              `LLM:${llmEncModel ? '연결' : '없음'} · VAE:${vaeModel ? '연결' : '내장'}`,
              llmEncModel?.fileName ||
                t5Model?.fileName ||
                clipLModel?.fileName ||
                vaeModel?.fileName ||
                'MOSS/FLUX/Z-Image 분리 컴포넌트 선택',
              missingCompanionWarning || missingVaeWarning
            )}
            {nodeCard(
              'lora',
              '3. LoRA · Turbo 스택',
              `적용 중 ${(settings.activeLoras || []).length}개 · 모드 ${settings.sdNativeLoraApplyMode}`,
              (settings.activeLoras || []).length > 0
                ? settings.activeLoras.map((l) => `${l.name}:${l.weight}`).join(', ')
                : '4-Step / 8-Step Turbo 또는 스타일 LoRA 추가'
            )}
          </div>

          {/* SVG Flow Connector */}
          <div className="flex items-center justify-center py-0.5 pointer-events-none" aria-hidden="true">
            <svg width="100%" height="26" viewBox="0 0 600 26" preserveAspectRatio="none" className="max-w-2xl">
              <path d="M 100 0 C 100 16, 300 10, 300 26" fill="none" stroke="#3B9EFF" strokeWidth="2" strokeOpacity="0.6" />
              <path d="M 300 0 L 300 26" fill="none" stroke="#3B9EFF" strokeWidth="2" strokeOpacity="0.85" />
              <path d="M 500 0 C 500 16, 300 10, 300 26" fill="none" stroke="#3B9EFF" strokeWidth="2" strokeOpacity="0.6" />
            </svg>
          </div>

          {/* Row 2: Prompt -> KSampler -> Output & Acceleration */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {nodeCard(
              'prompt',
              '4. 프롬프트 조건화 (CLIP / LLM)',
              settings.imgPromptPrefix?.trim()
                ? 'Prefix + Positive + Negative (기억됨)'
                : 'Positive + Negative Conditioning',
              combineImagePrompt(settings.imgPromptPrefix || '', prompt) || '프롬프트를 입력하세요...'
            )}
            {nodeCard(
              'sampler',
              '5. KSampler · 해상도',
              `${settings.imgSampler} · ${settings.imgScheduler}`,
              `${settings.imgWidth}×${settings.imgHeight} · ${settings.imgSteps}스텝 · CFG ${settings.imgCfgScale}`
            )}
            {nodeCard(
              'output',
              '6. 가속 엔진 · 자동 로드/해제',
              `가속:${settings.sdNativeWeightType.toUpperCase()} · FA:${settings.sdNativeFlashAttn.toUpperCase()}`,
              sdRunning ? 'SD.cpp 실행 중' : '자동 모드 (생성 시 로드 → 완료 즉시 해제)'
            )}
          </div>
        </div>
      </div>

      {/* Selected Node Inspector Panel */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-4 sm:p-5 space-y-4">
        {selectedNode === 'model' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                노드 1: 메인 Diffusion / Checkpoint 모델
              </h3>
              <button
                type="button"
                onClick={() => void onPickSlotFile('image')}
                className="min-h-[36px] px-3 rounded-xl bg-[#3B9EFF]/12 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                기기 파일 선택
              </button>
            </div>
            <select
              value={settings.activeLocalImageModelId}
              onChange={(e) => {
                const chosen = allLocalFiles.find((m) => m.id === e.target.value);
                onUpdateSettings({
                  activeLocalImageModelId: e.target.value,
                  ...(chosen
                    ? { sdNativeUseStandaloneDiffusion: isStandaloneDitModelName(chosen.fileName) }
                    : {}),
                });
              }}
              className={inputClass}
            >
              <option value="">메인 모델 선택...</option>
              {allLocalFiles.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                </option>
              ))}
            </select>
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] cursor-pointer text-xs">
              <div>
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  단독 Diffusion 모델 모드 (--diffusion-model)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  MOSS-Image · Anima · FLUX.2 · Z-Image · Qwen-Image · Chroma 모델에 필수
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.sdNativeUseStandaloneDiffusion}
                onChange={(e) =>
                  onUpdateSettings({ sdNativeUseStandaloneDiffusion: e.target.checked })
                }
                className="w-4 h-4 accent-[#3B9EFF]"
              />
            </label>
          </div>
        )}

        {selectedNode === 'companions' && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              노드 2: 분리 컴포넌트 (Text Encoder · VAE · Tokenizer)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              모든 로컬 파일 목록에서 직접 고르거나 각 슬롯 우측 [파일] 버튼으로 안드로이드 저장소에서 바로 지정할 수 있습니다.
            </p>

            {/* LLM Text Encoder (--llm) for MOSS / Anima / Qwen-Image / Z-Image / FLUX.2 Klein */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                LLM 텍스트 인코더 (--llm · MOSS / Qwen3 / Z-Image / Anima / FLUX.2)
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={settings.sdNativeLlmEncoderId}
                  onChange={(e) => onUpdateSettings({ sdNativeLlmEncoderId: e.target.value })}
                  className={inputClass}
                >
                  <option value="">미지정 (내장 사용)</option>
                  {allLocalFiles.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void onPickSlotFile('llm')}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-[#3B9EFF] whitespace-nowrap shrink-0"
                >
                  파일
                </button>
              </div>
            </div>

            {/* External VAE (--vae) */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                외부 VAE (--vae · MOSS/FLUX.2는 flux2-vae.safetensors 필수)
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={settings.sdNativeVaeModelId}
                  onChange={(e) => onUpdateSettings({ sdNativeVaeModelId: e.target.value })}
                  className={inputClass}
                >
                  <option value="">체크포인트 내장 VAE 사용</option>
                  {allLocalFiles.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fileName} ({m.sizeMB} MB)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void onPickSlotFile('vae')}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-[#3B9EFF] whitespace-nowrap shrink-0"
                >
                  파일
                </button>
              </div>
            </div>

            {/* External Tokenizer + Flow Shift */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  외부 Tokenizer 경로 (--tokenizer · MOSS 필수, tokenizer.json)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={settings.sdNativeTokenizerPath}
                    onChange={(e) => onUpdateSettings({ sdNativeTokenizerPath: e.target.value })}
                    placeholder="/storage/emulated/0/Download/tokenizer.json"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => void onPickSlotFile('tokenizer')}
                    className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                  >
                    선택
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Flow Shift (--flow-shift · MOSS=5 / 0=자동)
                </label>
                <NumericInput
                  value={settings.sdNativeFlowShift}
                  allowFloat
                  min={0}
                  max={12}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ sdNativeFlowShift: v })}
                  className={inputClass}
                />
              </div>
            </div>

            {/* T5XXL / CLIP-L / CLIP-G collapsed automatically for MOSS / LLM-only DiT */}
            {isLlmOnlyModel && !showLegacyEncoders ? (
              <button
                type="button"
                onClick={() => setShowLegacyEncoders(true)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-dashed border-slate-300 dark:border-[#2A303D] text-xs text-slate-500 dark:text-slate-400 hover:border-[#3B9EFF] hover:text-[#3B9EFF] text-left"
              >
                MOSS-Image · LLM DiT 모델은 T5-XXL · CLIP-L · CLIP-G가 필요 없습니다 (FLUX.1 / SD3.5용 슬롯 보기)
              </button>
            ) : (
              <div className="space-y-2">
                {isLlmOnlyModel && (
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>FLUX.1 · Chroma · SD3.5 전용 슬롯 (MOSS는 미지정 유지)</span>
                    <button
                      type="button"
                      onClick={() => setShowLegacyEncoders(false)}
                      className="text-[#3B9EFF] hover:underline"
                    >
                      접기
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* T5XXL */}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      T5-XXL (--t5xxl · FLUX.1 / SD3.5)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={settings.sdNativeT5xxlId}
                        onChange={(e) => onUpdateSettings({ sdNativeT5xxlId: e.target.value })}
                        className={inputClass}
                      >
                        <option value="">미지정</option>
                        {allLocalFiles.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('t5xxl')}
                        className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                      >
                        파일
                      </button>
                    </div>
                  </div>

                  {/* CLIP-L */}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      CLIP-L (--clip_l)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={settings.sdNativeClipLId}
                        onChange={(e) => onUpdateSettings({ sdNativeClipLId: e.target.value })}
                        className={inputClass}
                      >
                        <option value="">미지정</option>
                        {allLocalFiles.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('clip_l')}
                        className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                      >
                        파일
                      </button>
                    </div>
                  </div>

                  {/* CLIP-G */}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      CLIP-G (--clip_g · SD3.5 / SDXL)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={settings.sdNativeClipGId}
                        onChange={(e) => onUpdateSettings({ sdNativeClipGId: e.target.value })}
                        className={inputClass}
                      >
                        <option value="">미지정</option>
                        {allLocalFiles.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fileName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('clip_g')}
                        className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A303D] text-xs font-semibold text-[#3B9EFF] shrink-0"
                      >
                        파일
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {selectedNode === 'lora' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                노드 3: LoRA · 4/8-Step Turbo 스택
              </h3>
              <button
                type="button"
                onClick={() => void onPickSlotFile('lora')}
                className="min-h-[36px] px-3 rounded-xl bg-[#3B9EFF]/12 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                로컬 LoRA 파일 선택
              </button>
            </div>

            {localLoras.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {localLoras.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => handleAddLora(l.name, l.filePath, 0.8)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]"
                  >
                    + {l.name}
                  </button>
                ))}
              </div>
            )}

            {(settings.activeLoras || []).length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                현재 연결된 LoRA가 없습니다. 위에서 로컬 LoRA를 선택하거나 [모델 · LoRA 허브]에서 바로 다운로드하세요.
              </p>
            ) : (
              <div className="space-y-2">
                {settings.activeLoras.map((lora) => (
                  <div
                    key={lora.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-[#252A36] bg-slate-50 dark:bg-[#161920] flex items-center gap-3"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold font-mono text-slate-800 dark:text-slate-100 truncate">
                        {lora.name}
                      </p>
                      <input
                        type="range"
                        min={-1}
                        max={2}
                        step={0.05}
                        value={lora.weight}
                        onChange={(e) =>
                          handleUpdateLoraWeight(lora.id, parseFloat(e.target.value))
                        }
                        className="w-full accent-[#3B9EFF] mt-1"
                      />
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#3B9EFF] w-10 text-right">
                      {lora.weight.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveLora(lora.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500"
                      aria-label="LoRA 제거"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                GGUF 양자화 모델 LoRA 적용 방식 (--lora-apply-mode)
              </label>
              <select
                value={settings.sdNativeLoraApplyMode}
                onChange={(e) =>
                  onUpdateSettings({
                    sdNativeLoraApplyMode: e.target.value as EngineSettings['sdNativeLoraApplyMode'],
                  })
                }
                className={inputClass}
              >
                <option value="at_runtime">at_runtime (권장 · Q4/Q8 GGUF에서 Turbo LoRA 호환)</option>
                <option value="auto">auto (자동 판단)</option>
                <option value="immediately">immediately (가중치 즉시 병합 · FP16 전용)</option>
              </select>
            </div>
          </div>
        )}

        {selectedNode === 'prompt' && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              노드 4: 프롬프트 조건화 (Prefix · Positive · Negative 자동 기억)
            </h3>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                프리픽스 프롬프트 (Prefix)
              </label>
              <textarea
                rows={2}
                value={settings.imgPromptPrefix || ''}
                onChange={(e) => onUpdateSettings({ imgPromptPrefix: e.target.value })}
                placeholder="공통 화풍·품질 태그 (자동 기억)..."
                className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                포지티브 프롬프트 (Positive)
              </label>
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => onChangePrompt(e.target.value)}
                placeholder="생성할 장면 또는 Danbooru 태그 입력..."
                className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                네거티브 프롬프트 (Negative)
              </label>
              <textarea
                rows={2}
                value={settings.imgNegativePrompt}
                onChange={(e) => onUpdateSettings({ imgNegativePrompt: e.target.value })}
                placeholder="네거티브 프롬프트..."
                className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
          </div>
        )}

        {selectedNode === 'sampler' && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Sliders className="w-4 h-4 text-[#3B9EFF]" />
              노드 5: KSampler · 해상도 · 스텝
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">가로</label>
                <NumericInput
                  value={settings.imgWidth}
                  min={256}
                  max={2048}
                  fallbackOnEmpty={1024}
                  onChange={(v) => onUpdateSettings({ imgWidth: v })}
                  className={inputClass}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">세로</label>
                <NumericInput
                  value={settings.imgHeight}
                  min={256}
                  max={2048}
                  fallbackOnEmpty={1024}
                  onChange={(v) => onUpdateSettings({ imgHeight: v })}
                  className={inputClass}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">스텝</label>
                <NumericInput
                  value={settings.imgSteps}
                  min={1}
                  max={100}
                  fallbackOnEmpty={24}
                  onChange={(v) => onUpdateSettings({ imgSteps: v })}
                  className={inputClass}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">CFG</label>
                <NumericInput
                  value={settings.imgCfgScale}
                  allowFloat
                  min={1}
                  max={30}
                  fallbackOnEmpty={5.5}
                  onChange={(v) => onUpdateSettings({ imgCfgScale: v })}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={settings.imgSampler}
                onChange={(e) => onUpdateSettings({ imgSampler: e.target.value })}
                className={inputClass}
              >
                {ALL_IMAGE_SAMPLERS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select
                value={settings.imgScheduler}
                onChange={(e) => onUpdateSettings({ imgScheduler: e.target.value })}
                className={inputClass}
              >
                {ALL_IMAGE_SCHEDULERS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {selectedNode === 'output' && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-[#3B9EFF]" />
              노드 6: 온디바이스 하드웨어 가속 · 메모리 최적화
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  실시간 양자화 로드 (--type · 대용량 FP16 메모리 절약)
                </label>
                <select
                  value={settings.sdNativeWeightType}
                  onChange={(e) =>
                    onUpdateSettings({
                      sdNativeWeightType: e.target.value as EngineSettings['sdNativeWeightType'],
                    })
                  }
                  className={inputClass}
                >
                  <option value="auto">자동 (원본 포맷 유지)</option>
                  <option value="q8_0">Q8_0 (RAM ~50% 절약 · 무손실급)</option>
                  <option value="q5_k">Q5_K (RAM ~62% 절약 · 고화질)</option>
                  <option value="q4_k">Q4_K (RAM ~70% 절약 · 모바일 권장)</option>
                  <option value="q4_0">Q4_0 (최대 압축 · 초저메모리)</option>
                  <option value="f16">F16 (반정밀도 원본)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Flash Attention (--flash-attn)
                </label>
                <select
                  value={settings.sdNativeFlashAttn}
                  onChange={(e) =>
                    onUpdateSettings({
                      sdNativeFlashAttn: e.target.value as EngineSettings['sdNativeFlashAttn'],
                    })
                  }
                  className={inputClass}
                >
                  <option value="auto">Auto (자동 가속)</option>
                  <option value="on">ON (강제 활성)</option>
                  <option value="off">OFF (호환성 모드)</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                <span>Diffusion FA 가속</span>
                <input
                  type="checkbox"
                  checked={settings.sdNativeDiffusionFa}
                  onChange={(e) => onUpdateSettings({ sdNativeDiffusionFa: e.target.checked })}
                  className="accent-[#3B9EFF]"
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                <span>VAE 타일링 (OOM 방지)</span>
                <input
                  type="checkbox"
                  checked={settings.sdNativeVaeTiling}
                  onChange={(e) => onUpdateSettings({ sdNativeVaeTiling: e.target.checked })}
                  className="accent-[#3B9EFF]"
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                <span>가중치 CPU 오프로드</span>
                <input
                  type="checkbox"
                  checked={settings.sdNativeOffloadCpu}
                  onChange={(e) => onUpdateSettings({ sdNativeOffloadCpu: e.target.checked })}
                  className="accent-[#3B9EFF]"
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#161920] cursor-pointer">
                <span>CLIP/LLM CPU 분리</span>
                <input
                  type="checkbox"
                  checked={settings.sdNativeClipOnCpu}
                  onChange={(e) => onUpdateSettings({ sdNativeClipOnCpu: e.target.checked })}
                  className="accent-[#3B9EFF]"
                />
              </label>
            </div>
          </div>
        )}

        {/* Quick Run Bar — Automatic On-Demand Load → Generate → Auto-Unload */}
        <div className="pt-2 border-t border-slate-100 dark:border-[#1E222B] flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={generating || !combineImagePrompt(settings.imgPromptPrefix || '', prompt)}
            onClick={() => void onGenerate()}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            {generating
              ? lifecycleStatus || '이미지 생성 중...'
              : '이 그래프로 이미지 생성 (자동 로드 → 완료 후 해제)'}
          </button>
        </div>
      </section>
    </div>
  );
};
