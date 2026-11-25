import type {
  EngineSettings,
  ImageGenConfig,
  LocalModel,
  VideoGenConfig,
} from '../types/studio';

export interface BackendConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
  loras?: string[];
  vaes?: string[];
  clips?: string[];
  installedNodes?: string[];
  managerAvailable?: boolean;
}

export interface ComfyWorkflowPreset {
  id: string;
  name: string;
  category: 'image' | 'video';
  description: string;
  recommendedModelHint: string;
  requiredCustomNodes: string[];
}

export interface MissingComfyNodeInfo {
  classType: string;
  packageName: string;
  repoUrl: string;
  gitCloneCmd: string;
}

export interface ComfyProgressUpdate {
  step: number;
  totalSteps: number;
  nodeId?: string;
  statusText?: string;
}

export const COMFY_WORKFLOW_PRESETS: ComfyWorkflowPreset[] = [
  {
    id: 'flux2_turbo_gguf',
    name: 'Flux 2 / Klein Turbo (GGUF + 4/8스텝 LoRA)',
    category: 'image',
    description: 'UnetLoaderGGUF + LoraLoaderModelOnly + VAEDecodeTiled · 8~10GB 모바일/저VRAM 최적화',
    recommendedModelHint: 'flux2_klein_4b_q4_k_m.gguf',
    requiredCustomNodes: ['UnetLoaderGGUF'],
  },
  {
    id: 'krea2_turbo',
    name: 'Krea 2 / Flux Diffusion (UNETLoader + Guidance)',
    category: 'image',
    description: 'UNETLoader + FluxGuidance + KSampler · safetensors/FP8 모델 직접 실행',
    recommendedModelHint: 'krea2_turbo.safetensors',
    requiredCustomNodes: ['FluxGuidance'],
  },
  {
    id: 'moss_image_5b',
    name: 'MOSS-Image 5B 경량 워크플로우 (GGUF + Tiled VAE)',
    category: 'image',
    description: 'UnetLoaderGGUF + CLIPTextEncode + VAEDecodeTiled · 저메모리 고화질 출력',
    recommendedModelHint: 'moss_miaomiao_turbo4_q4_k_m.gguf',
    requiredCustomNodes: ['UnetLoaderGGUF'],
  },
  {
    id: 'sdxl_lora_hires',
    name: 'SDXL / Illustrious 체크포인트 + LoRA + 2-Pass Hires',
    category: 'image',
    description: '기본 내장 노드만 사용 (CheckpointLoaderSimple + LatentUpscale) · 커스텀 노드 불필요',
    recommendedModelHint: 'sdxl_checkpoint.safetensors',
    requiredCustomNodes: [],
  },
  {
    id: 'wan22_t2v',
    name: 'Wan 2.2 Turbo T2V (텍스트→비디오 GGUF)',
    category: 'video',
    description: 'UnetLoaderGGUF + EmptyHunyuanLatentVideo + VHS_VideoCombine (MP4 출력)',
    recommendedModelHint: 'wan2.2_turbo_1.3b_q4_k_m.gguf',
    requiredCustomNodes: ['UnetLoaderGGUF', 'VHS_VideoCombine'],
  },
  {
    id: 'wan22_i2v',
    name: 'Wan 2.2 I2V (이미지→비디오)',
    category: 'video',
    description: 'LoadImage + WanImageToVideo + VHS_VideoCombine',
    recommendedModelHint: 'wan2.2_i2v_q4_k_m.gguf',
    requiredCustomNodes: ['UnetLoaderGGUF', 'VHS_VideoCombine'],
  },
  {
    id: 'minimax_h3',
    name: 'MiniMax H3 오디오 포함 비디오',
    category: 'video',
    description: '비디오 프레임 + 오디오 동시 결합 워크플로우',
    recommendedModelHint: 'minimax_h3_q4_k_m.gguf',
    requiredCustomNodes: ['UnetLoaderGGUF', 'VHS_VideoCombine'],
  },
];

export const COMFY_CUSTOM_NODE_REGISTRY: Record<
  string,
  { packageName: string; repoUrl: string }
> = {
  UnetLoaderGGUF: {
    packageName: 'ComfyUI-GGUF (city96)',
    repoUrl: 'https://github.com/city96/ComfyUI-GGUF',
  },
  DualCLIPLoaderGGUF: {
    packageName: 'ComfyUI-GGUF (city96)',
    repoUrl: 'https://github.com/city96/ComfyUI-GGUF',
  },
  CLIPLoaderGGUF: {
    packageName: 'ComfyUI-GGUF (city96)',
    repoUrl: 'https://github.com/city96/ComfyUI-GGUF',
  },
  VHS_VideoCombine: {
    packageName: 'ComfyUI-VideoHelperSuite',
    repoUrl: 'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite',
  },
  PulidFluxModelLoader: {
    packageName: 'ComfyUI_PuLID_Flux_ll',
    repoUrl: 'https://github.com/lldacing/ComfyUI_PuLID_Flux_ll',
  },
  ApplyPulidFlux: {
    packageName: 'ComfyUI_PuLID_Flux_ll',
    repoUrl: 'https://github.com/lldacing/ComfyUI_PuLID_Flux_ll',
  },
  WanImageToVideo: {
    packageName: 'ComfyUI-WanVideoWrapper',
    repoUrl: 'https://github.com/kijai/ComfyUI-WanVideoWrapper',
  },
  FluxGuidance: {
    packageName: 'ComfyUI Core (최신 업데이트 필요)',
    repoUrl: 'https://github.com/comfyanonymous/ComfyUI',
  },
};

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Joins optional prompt prefix and main prompt cleanly without double commas
 */
export function combinePromptWithPrefix(prefix: string | undefined, main: string): string {
  const p = (prefix || '').trim().replace(/,+\s*$/, '');
  const m = main.trim().replace(/^,+\s*/, '');
  if (!p) return m;
  if (!m) return p;
  return `${p}, ${m}`;
}

/**
 * Smart OpenAI-compatible URL derivation:
 * Supports both base URLs (http://127.0.0.1:8080/v1) and full completion URLs
 * (https://openrouter.ai/api/v1/chat/completions)
 */
export function deriveChatCompletionsUrl(rawUrl: string): string {
  const clean = normalizeUrl(rawUrl);
  if (!clean) return 'http://127.0.0.1:8080/v1/chat/completions';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v\d+$/i.test(clean)) return `${clean}/chat/completions`;
  if (/\/api\/v\d+$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function deriveModelsListUrl(rawUrl: string): string {
  const clean = normalizeUrl(rawUrl);
  if (!clean) return 'http://127.0.0.1:8080/v1/models';
  if (/\/models$/i.test(clean)) return clean;
  if (/\/chat\/completions$/i.test(clean)) {
    return clean.replace(/\/chat\/completions$/i, '/models');
  }
  if (/\/completions$/i.test(clean)) {
    return clean.replace(/\/completions$/i, '/models');
  }
  if (/\/v\d+$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

export function isLocalOrLanUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      /^192\.168\./.test(h) ||
      /^10\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
    );
  } catch {
    return true;
  }
}

/**
 * Tests connection to Stable Diffusion WebUI Forge (/sdapi/v1/sd-models & /sdapi/v1/loras)
 */
export async function testForgeConnection(
  forgeUrl: string,
  accessToken?: string
): Promise<BackendConnectionResult> {
  const base = normalizeUrl(forgeUrl);
  const start = performance.now();
  const headers: Record<string, string> = {};
  if (accessToken?.trim()) {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
  }
  try {
    const res = await safeFetch(`${base}/sdapi/v1/sd-models`, { headers }, 5500);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const rawModels = (await res.json()) as Array<{ title?: string; model_name?: string }>;
    const models = rawModels.map((m) => m.title || m.model_name || '').filter(Boolean);

    let loras: string[] = [];
    try {
      const loraRes = await safeFetch(`${base}/sdapi/v1/loras`, { headers }, 4000);
      if (loraRes.ok) {
        const rawLoras = (await loraRes.json()) as Array<{ name?: string; alias?: string }>;
        loras = rawLoras.map((l) => l.name || l.alias || '').filter(Boolean);
      }
    } catch {
      // Optional
    }

    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Forge 연결 성공 · 체크포인트 ${models.length}개, LoRA ${loras.length}개 불러옴`,
      models,
      loras,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `Forge 연결 실패 (${err instanceof Error ? err.message : 'CORS 또는 서버 미실행'}). --api --cors-allow-origins=* 옵션을 확인하세요.`,
    };
  }
}

/**
 * Generates an image directly using local Stable Diffusion WebUI Forge API (/sdapi/v1/txt2img or img2img)
 */
export async function generateWithForge(
  forgeUrl: string,
  config: ImageGenConfig,
  model?: LocalModel,
  accessToken?: string
): Promise<{ imageUrl: string; seed: number; info?: string }> {
  const base = normalizeUrl(forgeUrl);
  const activeLoraTags = config.loras
    .filter((l) => l.enabled)
    .map((l) => `<lora:${l.name.replace(/\.safetensors$/i, '')}:${l.weight}>`)
    .join(' ');

  const combinedPositive = combinePromptWithPrefix(config.promptPrefix, config.prompt);
  const fullPrompt = [combinedPositive, activeLoraTags].filter(Boolean).join(', ');
  const fullNegative = combinePromptWithPrefix(config.negativePrefix, config.negativePrompt);
  const endpoint = config.img2imgDataUrl ? '/sdapi/v1/img2img' : '/sdapi/v1/txt2img';

  const payload: Record<string, unknown> = {
    prompt: fullPrompt,
    negative_prompt: fullNegative,
    width: config.width,
    height: config.height,
    steps: config.steps,
    cfg_scale: config.cfgScale,
    seed: config.seedLocked ? config.seed : -1,
    sampler_name: config.sampler === '기본값' ? 'Euler' : config.sampler,
    scheduler: config.scheduler === '기본값' ? 'Automatic' : config.scheduler,
    enable_hr: config.hiresFix.enabled,
    hr_scale: config.hiresFix.scale,
    hr_second_pass_steps: config.hiresFix.steps,
    denoising_strength: config.img2imgDataUrl
      ? config.denoisingStrength
      : config.hiresFix.denoise,
  };

  if (config.img2imgDataUrl) {
    payload.init_images = [config.img2imgDataUrl];
  }

  const targetModelName = config.selectedServerModel || model?.fileName;
  if (targetModelName) {
    payload.override_settings = {
      sd_model_checkpoint: targetModelName,
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken?.trim()) {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
  }

  const res = await fetch(`${base}${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Forge 생성 실패 (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as { images?: string[]; info?: string };
  if (!data.images?.[0]) {
    throw new Error('Forge 응답에 생성된 이미지가 없습니다.');
  }

  let returnedSeed = config.seed;
  if (data.info) {
    try {
      const parsedInfo = JSON.parse(data.info) as { seed?: number };
      if (typeof parsedInfo.seed === 'number') returnedSeed = parsedInfo.seed;
    } catch {
      // Ignore non-JSON info
    }
  }

  return {
    imageUrl: `data:image/png;base64,${data.images[0]}`,
    seed: returnedSeed,
    info: data.info,
  };
}

/**
 * Tests connection to ComfyUI (/system_stats + full /object_info for installed nodes, models, LoRAs & ComfyUI-Manager)
 */
export async function testComfyConnection(
  comfyUrl: string,
  accessToken?: string
): Promise<BackendConnectionResult> {
  const base = normalizeUrl(comfyUrl);
  const start = performance.now();
  const headers: Record<string, string> = {};
  if (accessToken?.trim()) {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
  }
  try {
    const res = await safeFetch(`${base}/system_stats`, { headers }, 5500);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const modelSet = new Set<string>();
    const loraSet = new Set<string>();
    const vaeSet = new Set<string>();
    const clipSet = new Set<string>();
    let installedNodes: string[] = [];

    try {
      const infoRes = await safeFetch(`${base}/object_info`, { headers }, 8000);
      if (infoRes.ok) {
        const infoObj = (await infoRes.json()) as Record<
          string,
          { input?: { required?: Record<string, [unknown]> } }
        >;
        installedNodes = Object.keys(infoObj);

        const pushList = (list: unknown, target: Set<string>) => {
          if (Array.isArray(list)) {
            for (const item of list) {
              if (typeof item === 'string' && item.trim()) target.add(item);
            }
          }
        };

        pushList(infoObj.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0], modelSet);
        pushList(infoObj.UNETLoader?.input?.required?.unet_name?.[0], modelSet);
        pushList(infoObj.UnetLoaderGGUF?.input?.required?.unet_name?.[0], modelSet);
        pushList(infoObj.DiffusionModelLoader?.input?.required?.model_name?.[0], modelSet);

        pushList(infoObj.LoraLoader?.input?.required?.lora_name?.[0], loraSet);
        pushList(infoObj.LoraLoaderModelOnly?.input?.required?.lora_name?.[0], loraSet);

        pushList(infoObj.VAELoader?.input?.required?.vae_name?.[0], vaeSet);

        pushList(infoObj.CLIPLoader?.input?.required?.clip_name?.[0], clipSet);
        pushList(infoObj.CLIPLoaderGGUF?.input?.required?.clip_name?.[0], clipSet);
        pushList(infoObj.DualCLIPLoader?.input?.required?.clip_name1?.[0], clipSet);
        pushList(infoObj.DualCLIPLoader?.input?.required?.clip_name2?.[0], clipSet);
        pushList(infoObj.DualCLIPLoaderGGUF?.input?.required?.clip_name1?.[0], clipSet);
        pushList(infoObj.DualCLIPLoaderGGUF?.input?.required?.clip_name2?.[0], clipSet);
      }
    } catch {
      // Fallback: try CheckpointLoaderSimple only if full /object_info timed out
      try {
        const ckptRes = await safeFetch(`${base}/object_info/CheckpointLoaderSimple`, { headers }, 4000);
        if (ckptRes.ok) {
          const obj = (await ckptRes.json()) as {
            CheckpointLoaderSimple?: { input?: { required?: { ckpt_name?: [string[]] } } };
          };
          for (const m of obj.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || []) {
            modelSet.add(m);
          }
        }
      } catch {
        // Optional
      }
    }

    // Check if ComfyUI-Manager is available for remote missing node installs
    let managerAvailable = false;
    try {
      const mgrRes = await safeFetch(`${base}/manager/version`, { headers }, 2500);
      managerAvailable = mgrRes.ok;
    } catch {
      managerAvailable = false;
    }

    const models = Array.from(modelSet);
    const loras = Array.from(loraSet);
    const vaes = Array.from(vaeSet);
    const clips = Array.from(clipSet);

    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `ComfyUI 연결 성공 · 모델 ${models.length} · VAE ${vaes.length} · CLIP/T5 ${clips.length} · 노드 ${installedNodes.length}개${managerAvailable ? ' · Manager 감지됨' : ''}`,
      models,
      loras,
      vaes,
      clips,
      installedNodes,
      managerAvailable,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `ComfyUI 연결 실패 (${err instanceof Error ? err.message : 'CORS 또는 서버 미실행'}). --enable-cors-header 옵션을 확인하세요.`,
    };
  }
}

/**
 * Injects current prompt/negative/steps/cfg/seed/resolution into a user-uploaded custom ComfyUI API JSON workflow
 */
function injectIntoCustomWorkflow(
  rawJson: string,
  opts: {
    positive: string;
    negative: string;
    width: number;
    height: number;
    steps: number;
    cfg: number;
    seed: number;
    sampler: string;
    scheduler: string;
    modelFile?: string;
  }
): Record<string, unknown> {
  const parsed = JSON.parse(rawJson) as Record<
    string,
    { class_type?: string; inputs?: Record<string, unknown> }
  >;
  let positiveAssigned = false;

  for (const node of Object.values(parsed)) {
    if (!node || typeof node !== 'object' || !node.inputs) continue;
    const ct = node.class_type || '';

    if (ct === 'CLIPTextEncode' && typeof node.inputs.text === 'string') {
      if (!positiveAssigned) {
        node.inputs.text = opts.positive;
        positiveAssigned = true;
      } else {
        node.inputs.text = opts.negative;
      }
    } else if (ct === 'KSampler' || ct === 'KSamplerAdvanced') {
      if ('seed' in node.inputs) node.inputs.seed = opts.seed;
      if ('noise_seed' in node.inputs) node.inputs.noise_seed = opts.seed;
      if ('steps' in node.inputs) node.inputs.steps = opts.steps;
      if ('cfg' in node.inputs) node.inputs.cfg = opts.cfg;
      if ('sampler_name' in node.inputs && opts.sampler !== '기본값') {
        node.inputs.sampler_name = opts.sampler;
      }
      if ('scheduler' in node.inputs && opts.scheduler !== '기본값') {
        node.inputs.scheduler = opts.scheduler;
      }
    } else if (ct === 'EmptyLatentImage' || ct === 'EmptySD3LatentImage') {
      node.inputs.width = opts.width;
      node.inputs.height = opts.height;
    } else if (opts.modelFile) {
      if (ct === 'CheckpointLoaderSimple' && 'ckpt_name' in node.inputs) {
        node.inputs.ckpt_name = opts.modelFile;
      } else if ((ct === 'UnetLoaderGGUF' || ct === 'UNETLoader') && 'unet_name' in node.inputs) {
        node.inputs.unet_name = opts.modelFile;
      }
    }
  }
  return parsed;
}

/**
 * Builds an authentic ComfyUI API prompt graph JSON from selected ComfyChair preset or custom JSON
 */
export function buildComfyApiWorkflow(
  config: ImageGenConfig,
  model?: LocalModel
): Record<string, unknown> {
  const seed = config.seedLocked
    ? config.seed
    : Math.floor(Math.random() * 2147483647);
  const fullPositive = combinePromptWithPrefix(config.promptPrefix, config.prompt);
  const fullNegative = combinePromptWithPrefix(config.negativePrefix, config.negativePrompt);
  const ckptName =
    config.selectedServerModel || model?.fileName || 'flux2_klein_4b_q4_k_m.gguf';
  const activeLoras = config.loras.filter((l) => l.enabled && l.fileName.trim());
  const samplerName = config.sampler === '기본값' ? 'euler' : config.sampler;
  const schedulerName = config.scheduler === '기본값' ? 'sgm_uniform' : config.scheduler;

  const chainModelOnlyLoras = (
    wf: Record<string, unknown>,
    baseModelRef: [string, number]
  ): [string, number] => {
    let ref = baseModelRef;
    activeLoras.forEach((lora, idx) => {
      const nodeId = `lora_${idx + 1}`;
      wf[nodeId] = {
        class_type: 'LoraLoaderModelOnly',
        inputs: {
          lora_name: lora.fileName,
          strength_model: lora.weight,
          model: ref,
        },
      };
      ref = [nodeId, 0];
    });
    return ref;
  };

  // Custom uploaded ComfyUI API JSON workflow
  if (config.comfyWorkflowPresetId === 'custom_json' && config.customComfyWorkflowJson) {
    try {
      return injectIntoCustomWorkflow(config.customComfyWorkflowJson, {
        positive: fullPositive,
        negative: fullNegative,
        width: config.width,
        height: config.height,
        steps: config.steps,
        cfg: config.cfgScale,
        seed,
        sampler: samplerName,
        scheduler: schedulerName,
        modelFile: ckptName,
      });
    } catch {
      // Fall through to structured builder if JSON malformed
    }
  }

  const presetId = config.comfyWorkflowPresetId || 'flux2_turbo_gguf';

  // SDXL Checkpoint + Multi-LoRA Chain + Optional 2-Pass Hires (Pure Core ComfyUI nodes!)
  if (presetId === 'sdxl_lora_hires') {
    const wf: Record<string, unknown> = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: ckptName },
      },
    };

    let modelRef: [string, number] = ['1', 0];
    let clipRef: [string, number] = ['1', 1];
    activeLoras.forEach((lora, idx) => {
      const nodeId = `lora_${idx + 1}`;
      wf[nodeId] = {
        class_type: 'LoraLoader',
        inputs: {
          lora_name: lora.fileName,
          strength_model: lora.weight,
          strength_clip: lora.weight,
          model: modelRef,
          clip: clipRef,
        },
      };
      modelRef = [nodeId, 0];
      clipRef = [nodeId, 1];
    });

    wf['2'] = {
      class_type: 'CLIPTextEncode',
      inputs: { text: fullPositive, clip: clipRef },
    };
    wf['3'] = {
      class_type: 'CLIPTextEncode',
      inputs: { text: fullNegative, clip: clipRef },
    };
    wf['4'] = {
      class_type: 'EmptyLatentImage',
      inputs: { width: config.width, height: config.height, batch_size: 1 },
    };
    wf['5'] = {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: config.steps,
        cfg: config.cfgScale,
        sampler_name: samplerName,
        scheduler: schedulerName,
        denoise: config.img2imgDataUrl ? config.denoisingStrength : 1.0,
        model: modelRef,
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0],
      },
    };

    let finalLatentRef: [string, number] = ['5', 0];
    if (config.hiresFix.enabled) {
      wf['9'] = {
        class_type: 'LatentUpscaleBy',
        inputs: {
          upscale_method: 'bislerp',
          scale_by: config.hiresFix.scale,
          samples: ['5', 0],
        },
      };
      wf['10'] = {
        class_type: 'KSampler',
        inputs: {
          seed: seed + 1,
          steps: config.hiresFix.steps,
          cfg: config.cfgScale,
          sampler_name: samplerName,
          scheduler: schedulerName,
          denoise: config.hiresFix.denoise,
          model: modelRef,
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['9', 0],
        },
      };
      finalLatentRef = ['10', 0];
    }

    wf['6'] = {
      class_type: config.vaeTiling.enabled === 'on' ? 'VAEDecodeTiled' : 'VAEDecode',
      inputs:
        config.vaeTiling.enabled === 'on'
          ? {
              samples: finalLatentRef,
              vae: ['1', 2],
              tile_size: 512,
              overlap: Number(config.vaeTiling.overlap) || 64,
            }
          : { samples: finalLatentRef, vae: ['1', 2] },
    };
    wf['7'] = {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'KoraStudio_SDXL', images: ['6', 0] },
    };
    return wf;
  }

  const ditVae = config.ditComponents?.vae?.trim() || 'ae.safetensors';
  const ditClip1 = config.ditComponents?.clipL?.trim() || 'clip_l.safetensors';
  const ditClip2 = config.ditComponents?.t5xxl?.trim() || 't5xxl_fp8_e4m3fn.safetensors';
  const isClipGguf =
    ditClip1.toLowerCase().endsWith('.gguf') || ditClip2.toLowerCase().endsWith('.gguf');

  // Krea 2 / Flux Diffusion (UNETLoader + FluxGuidance + User-selected DualCLIP & VAE + Multi-LoRA)
  if (presetId === 'krea2_turbo') {
    const wf: Record<string, unknown> = {
      '1': {
        class_type: 'UNETLoader',
        inputs: { unet_name: ckptName, weight_dtype: 'fp8_e4m3fn' },
      },
      '11': {
        class_type: isClipGguf ? 'DualCLIPLoaderGGUF' : 'DualCLIPLoader',
        inputs: {
          clip_name1: ditClip1,
          clip_name2: ditClip2,
          type: 'flux',
        },
      },
      '12': {
        class_type: 'VAELoader',
        inputs: { vae_name: ditVae },
      },
      '2': {
        class_type: 'CLIPTextEncode',
        inputs: { text: fullPositive, clip: ['11', 0] },
      },
      '13': {
        class_type: 'FluxGuidance',
        inputs: {
          conditioning: ['2', 0],
          guidance: Number(config.advancedSampling.distilledGuidance) || 3.5,
        },
      },
      '3': {
        class_type: 'CLIPTextEncode',
        inputs: { text: fullNegative, clip: ['11', 0] },
      },
      '4': {
        class_type: 'EmptyLatentImage',
        inputs: { width: config.width, height: config.height, batch_size: 1 },
      },
    };
    const modelRef = chainModelOnlyLoras(wf, ['1', 0]);
    wf['5'] = {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: config.steps,
        cfg: config.cfgScale,
        sampler_name: samplerName,
        scheduler: schedulerName,
        denoise: config.img2imgDataUrl ? config.denoisingStrength : 1.0,
        model: modelRef,
        positive: ['13', 0],
        negative: ['3', 0],
        latent_image: ['4', 0],
      },
    };
    wf['6'] = {
      class_type: config.vaeTiling.enabled === 'on' ? 'VAEDecodeTiled' : 'VAEDecode',
      inputs:
        config.vaeTiling.enabled === 'on'
          ? {
              samples: ['5', 0],
              vae: ['12', 0],
              tile_size: 512,
              overlap: Number(config.vaeTiling.overlap) || 64,
            }
          : { samples: ['5', 0], vae: ['12', 0] },
    };
    wf['7'] = {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'KoraStudio_Krea', images: ['6', 0] },
    };
    return wf;
  }

  // Default: Flux 2 / MOSS GGUF + Separate Text Encoders & VAE + Multi-LoRA + VAEDecodeTiled
  const isGguf =
    ckptName.toLowerCase().endsWith('.gguf') ||
    presetId === 'flux2_turbo_gguf' ||
    presetId === 'moss_image_5b';

  const workflow: Record<string, unknown> = {
    '1': {
      class_type: isGguf ? 'UnetLoaderGGUF' : 'CheckpointLoaderSimple',
      inputs: isGguf ? { unet_name: ckptName } : { ckpt_name: ckptName },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: fullPositive, clip: isGguf ? ['11', 0] : ['1', 1] },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: fullNegative, clip: isGguf ? ['11', 0] : ['1', 1] },
    },
    '4': {
      class_type: 'EmptyLatentImage',
      inputs: { width: config.width, height: config.height, batch_size: 1 },
    },
  };

  if (isGguf) {
    workflow['11'] = {
      class_type: isClipGguf ? 'DualCLIPLoaderGGUF' : 'DualCLIPLoader',
      inputs: {
        clip_name1: ditClip1,
        clip_name2: ditClip2,
        type: 'flux',
      },
    };
    workflow['12'] = {
      class_type: 'VAELoader',
      inputs: { vae_name: ditVae },
    };
  }

  const finalModelRef = chainModelOnlyLoras(workflow, ['1', 0]);

  workflow['5'] = {
    class_type: 'KSampler',
    inputs: {
      seed,
      steps: config.steps,
      cfg: config.cfgScale,
      sampler_name: samplerName,
      scheduler: schedulerName,
      denoise: config.img2imgDataUrl ? config.denoisingStrength : 1.0,
      model: finalModelRef,
      positive: ['2', 0],
      negative: ['3', 0],
      latent_image: ['4', 0],
    },
  };
  workflow['6'] = {
    class_type: config.vaeTiling.enabled === 'on' ? 'VAEDecodeTiled' : 'VAEDecode',
    inputs:
      config.vaeTiling.enabled === 'on'
        ? {
            samples: ['5', 0],
            vae: isGguf ? ['12', 0] : ['1', 2],
            tile_size: 512,
            overlap: Number(config.vaeTiling.overlap) || 64,
          }
        : { samples: ['5', 0], vae: isGguf ? ['12', 0] : ['1', 2] },
  };
  workflow['7'] = {
    class_type: 'SaveImage',
    inputs: { filename_prefix: 'KoraStudio', images: ['6', 0] },
  };

  return workflow;
}

export function buildComfyVideoWorkflow(
  config: VideoGenConfig,
  model?: LocalModel
): Record<string, unknown> {
  const seed = config.seedLocked
    ? config.seed
    : Math.floor(Math.random() * 2147483647);
  const fullPositive = combinePromptWithPrefix(config.promptPrefix, config.prompt);
  const targetModel =
    config.selectedServerModel || model?.fileName || 'wan2.2_turbo_1.3b_q4_k_m.gguf';
  const videoVae = config.ditComponents?.vae?.trim() || 'wan_2.1_vae.safetensors';
  const videoTextEnc =
    config.ditComponents?.t5xxl?.trim() || 'umt5_xxl_fp8_e4m3fn_scaled.safetensors';
  const isTextEncGguf = videoTextEnc.toLowerCase().endsWith('.gguf');

  const workflow: Record<string, unknown> = {
    '1': {
      class_type: 'UnetLoaderGGUF',
      inputs: { unet_name: targetModel },
    },
    '11': {
      class_type: isTextEncGguf ? 'CLIPLoaderGGUF' : 'CLIPLoader',
      inputs: { clip_name: videoTextEnc, type: 'wan' },
    },
    '12': {
      class_type: 'VAELoader',
      inputs: { vae_name: videoVae },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: fullPositive, clip: ['11', 0] },
    },
    '3':
      config.mode === 'i2v' || config.comfyWorkflowPresetId === 'wan22_i2v'
        ? {
            class_type: 'WanImageToVideo',
            inputs: {
              width: config.width,
              height: config.height,
              length: config.lengthFrames,
              batch_size: 1,
            },
          }
        : {
            class_type: 'EmptyHunyuanLatentVideo',
            inputs: {
              width: config.width,
              height: config.height,
              length: config.lengthFrames,
              batch_size: 1,
            },
          },
  };

  let videoModelRef: [string, number] = ['1', 0];
  config.loras
    .filter((l) => l.enabled && l.fileName.trim())
    .forEach((lora, idx) => {
      const nodeId = `lora_${idx + 1}`;
      workflow[nodeId] = {
        class_type: 'LoraLoaderModelOnly',
        inputs: {
          lora_name: lora.fileName,
          strength_model: lora.weight,
          model: videoModelRef,
        },
      };
      videoModelRef = [nodeId, 0];
    });

  workflow['4'] = {
    class_type: 'KSampler',
    inputs: {
      seed,
      steps: config.steps,
      cfg: config.cfgScale,
      sampler_name: config.sampler === '기본값' ? 'res_multistep' : config.sampler,
      scheduler: config.scheduler === '기본값' ? 'simple' : config.scheduler,
      denoise: 1.0,
      model: videoModelRef,
      positive: ['2', 0],
      latent_image: ['3', 0],
    },
  };
  workflow['6'] = {
    class_type: 'VAEDecodeTiled',
    inputs: {
      samples: ['4', 0],
      vae: ['12', 0],
      tile_size: 256,
      overlap: 64,
    },
  };
  workflow['5'] = {
    class_type: 'VHS_VideoCombine',
    inputs: {
      frame_rate: config.fps,
      format: 'video/h264-mp4',
      audio_enabled: config.withAudio,
      images: ['6', 0],
    },
  };

  return workflow;
}

/**
 * Inspects a ComfyUI API workflow against PC ComfyUI's /object_info node catalog (ComfyChair feature)
 */
export function detectMissingComfyNodes(
  workflow: Record<string, unknown>,
  installedNodes: string[]
): MissingComfyNodeInfo[] {
  if (!installedNodes || installedNodes.length === 0) return [];
  const installedSet = new Set(installedNodes);
  const missingTypes = new Set<string>();

  for (const node of Object.values(workflow)) {
    if (node && typeof node === 'object' && 'class_type' in node) {
      const ct = String((node as { class_type?: string }).class_type || '');
      if (ct && !installedSet.has(ct)) {
        missingTypes.add(ct);
      }
    }
  }

  return Array.from(missingTypes).map((classType) => {
    const known = COMFY_CUSTOM_NODE_REGISTRY[classType];
    const repoUrl =
      known?.repoUrl || `https://github.com/search?q=ComfyUI+${encodeURIComponent(classType)}`;
    return {
      classType,
      packageName: known?.packageName || `커스텀 노드 (${classType})`,
      repoUrl,
      gitCloneCmd: known
        ? `cd ComfyUI/custom_nodes && git clone ${known.repoUrl}.git`
        : `# ComfyUI-Manager에서 "${classType}" 검색 후 설치`,
    };
  });
}

/**
 * Triggers remote missing-node installation via PC's ComfyUI-Manager API
 */
export async function installComfyCustomNode(
  comfyUrl: string,
  repoUrl: string,
  accessToken?: string
): Promise<{ ok: boolean; message: string }> {
  const base = normalizeUrl(comfyUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken?.trim()) {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
  }

  try {
    const res = await safeFetch(
      `${base}/customnode/install`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          reference: repoUrl,
          files: [repoUrl],
          install_type: 'git-clone',
          js_path: '.',
        }),
      },
      25000
    );
    if (res.ok) {
      return {
        ok: true,
        message: 'ComfyUI-Manager로 노드 설치 요청을 완료했습니다. PC의 ComfyUI를 재시작한 뒤 연결 확인을 다시 눌러주세요.',
      };
    }
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      message: `ComfyUI-Manager 설치 응답 오류 (${res.status}): ${errText.slice(0, 120) || '수동 git clone 명령을 사용하세요.'}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `PC에 ComfyUI-Manager가 없거나 접근할 수 없습니다 (${err instanceof Error ? err.message : '연결 실패'}). 아래 git clone 명령을 PC 터미널에서 실행해 주세요.`,
    };
  }
}

/**
 * Queues a prompt workflow on ComfyUI (POST /prompt) + attaches WebSocket (/ws?client_id=...)
 * for real-time Step X/Y progress + fetches output from /history/{prompt_id} & /view
 */
export async function generateWithComfyUI(
  comfyUrl: string,
  workflow: Record<string, unknown>,
  onProgress?: (update: ComfyProgressUpdate) => void,
  accessToken?: string
): Promise<{ mediaUrl: string; isVideo: boolean; promptId: string }> {
  const base = normalizeUrl(comfyUrl);
  const clientId = `kora-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // Attach real-time WebSocket progress listener if supported by host
  let ws: WebSocket | null = null;
  let wsExecutionError: string | null = null;
  try {
    const wsUrl = `${base.replace(/^http/i, 'ws')}/ws?client_id=${encodeURIComponent(clientId)}`;
    ws = new WebSocket(wsUrl);
    ws.onmessage = (evt) => {
      if (typeof evt.data !== 'string') return;
      try {
        const msg = JSON.parse(evt.data) as {
          type?: string;
          data?: {
            value?: number;
            max?: number;
            node?: string | null;
            exception_message?: string;
          };
        };
        if (msg.type === 'progress' && msg.data?.value && msg.data?.max) {
          onProgress?.({
            step: msg.data.value,
            totalSteps: msg.data.max,
            nodeId: msg.data.node || undefined,
          });
        } else if (msg.type === 'executing' && msg.data?.node) {
          onProgress?.({
            step: 1,
            totalSteps: 1,
            nodeId: msg.data.node,
            statusText: `노드 #${msg.data.node} 실행 중`,
          });
        } else if (msg.type === 'execution_error' && msg.data?.exception_message) {
          wsExecutionError = msg.data.exception_message;
        }
      } catch {
        // Ignore binary preview frames or malformed messages
      }
    };
  } catch {
    ws = null;
  }

  const closeWs = () => {
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessToken?.trim()) {
      headers.Authorization = `Bearer ${accessToken.trim()}`;
    }

    const queueRes = await fetch(`${base}/prompt`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    });

    if (!queueRes.ok) {
      const errText = await queueRes.text().catch(() => '');
      throw new Error(
        `ComfyUI 대기열 등록 실패 (${queueRes.status}): ${errText.slice(0, 220)}`
      );
    }

    const { prompt_id } = (await queueRes.json()) as { prompt_id: string };

    // Poll /history/{prompt_id} up to 120s
    for (let i = 0; i < 80; i++) {
      if (wsExecutionError) {
        throw new Error(`ComfyUI 노드 실행 오류: ${wsExecutionError}`);
      }
      await new Promise((r) => setTimeout(r, 1500));
      const histRes = await fetch(`${base}/history/${prompt_id}`, { headers });
      if (!histRes.ok) continue;
      const hist = (await histRes.json()) as Record<
        string,
        {
          outputs?: Record<
            string,
            {
              images?: Array<{ filename: string; subfolder: string; type: string }>;
              gifs?: Array<{ filename: string; subfolder: string; type: string }>;
            }
          >;
        }
      >;
      const entry = hist[prompt_id];
      if (entry?.outputs) {
        for (const nodeOut of Object.values(entry.outputs)) {
          const vid = nodeOut.gifs?.[0];
          if (vid) {
            const qs = new URLSearchParams({
              filename: vid.filename,
              subfolder: vid.subfolder || '',
              type: vid.type || 'output',
            });
            return {
              mediaUrl: `${base}/view?${qs.toString()}`,
              isVideo: true,
              promptId: prompt_id,
            };
          }
          const img = nodeOut.images?.[0];
          if (img) {
            const qs = new URLSearchParams({
              filename: img.filename,
              subfolder: img.subfolder || '',
              type: img.type || 'output',
            });
            return {
              mediaUrl: `${base}/view?${qs.toString()}`,
              isVideo: false,
              promptId: prompt_id,
            };
          }
        }
      }
    }

    throw new Error('ComfyUI 생성 시간 초과 (120초). PC 서버 로그를 확인하세요.');
  } finally {
    closeWs();
  }
}

function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/**
 * CapacitorHttp's patched fetch on Android can reject AbortSignal.timeout().
 * Use Promise.race timeout in native mode and standard AbortController on web.
 */
async function safeFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  if (isCapacitorNative()) {
    const { signal: _ignored, ...cleanInit } = init;
    void _ignored;
    return Promise.race([
      fetch(url, cleanInit),
      new Promise<Response>((_, reject) =>
        setTimeout(() => reject(new Error(`요청 시간 초과 (${Math.round(timeoutMs / 1000)}초)`)), timeoutMs)
      ),
    ]);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function buildDirectRemoteHeaders(endpointUrl: string, token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (endpointUrl.toLowerCase().includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://kora-studio.local';
    headers['X-Title'] = 'Kora Studio';
  }
  return headers;
}

/**
 * Tests connection & fetches model list from ANY OpenAI-compatible endpoint
 * (llama.cpp, Ollama, OpenRouter /api/v1/chat/completions, custom API)
 */
export async function testLocalLlmConnection(
  endpointUrl: string,
  accessToken?: string
): Promise<BackendConnectionResult> {
  const modelsUrl = deriveModelsListUrl(endpointUrl);
  const start = performance.now();
  try {
    let models: string[] = [];
    const directMode = isLocalOrLanUrl(modelsUrl) || isCapacitorNative();

    if (directMode) {
      const res = await safeFetch(
        modelsUrl,
        {
          method: 'GET',
          headers: buildDirectRemoteHeaders(modelsUrl, accessToken),
        },
        15000
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`);
      }
      const data = (await res.json()) as {
        data?: Array<{ id?: string; name?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      };
      const list = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
          ? data.models
          : [];
      models = list.map((m) => m.id || m.name || '').filter(Boolean);
    } else {
      const res = await safeFetch(
        '/api/llm/models',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ modelsUrl, token: accessToken?.trim() || '' }),
        },
        15000
      );
      const data = (await res.json()) as { models?: string[]; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      models = data.models || [];
    }

    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `API 연결 성공 · 사용 가능 모델 ${models.length}개 불러옴 (${modelsUrl})`,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `API 연결 실패 (${err instanceof Error ? err.message : '응답 없음'}). 엔드포인트 URL과 키/실행 상태를 확인하세요.`,
    };
  }
}

/**
 * Sends a chat completion request to ANY OpenAI-compatible endpoint URL
 * (Local llama.cpp / Ollama directly, Capacitor APK native HTTP directly, or Web Remote HTTPS via /api/llm/chat)
 */
export async function sendLocalLlmChat(
  settings: EngineSettings,
  systemInstruction: string,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
): Promise<{ text: string; model: string }> {
  const completionsUrl = deriveChatCompletionsUrl(settings.llmBaseUrl);
  const stopList = settings.stopStrings
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const isLocal = isLocalOrLanUrl(completionsUrl);
  const directMode = isLocal || isCapacitorNative();
  const body: Record<string, unknown> = {
    model: settings.llmModelName || 'local-gguf-model',
    messages: [
      ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
      ...messages,
    ],
    temperature: settings.temperature,
    top_p: settings.topP,
    max_tokens: settings.maxTokens,
    ...(stopList.length > 0 ? { stop: stopList } : {}),
    // Include llama.cpp specific advanced sampling flags only for local/LAN servers
    ...(isLocal
      ? {
          top_k: settings.topK,
          min_p: settings.minP,
          repeat_penalty: settings.repeatPenalty,
          repeat_last_n: settings.repeatPenaltyRange,
          dry_multiplier: settings.dryMultiplier,
          dry_base: settings.dryBase,
          dry_allowed_length: settings.dryAllowedLength,
          dry_penalty_last_n: settings.dryPenaltyRange,
          xtc_probability: settings.xtcProbability,
          xtc_threshold: settings.xtcThreshold,
        }
      : {}),
  };

  if (directMode) {
    const res = await safeFetch(
      completionsUrl,
      {
        method: 'POST',
        headers: buildDirectRemoteHeaders(completionsUrl, settings.llmAccessToken),
        body: JSON.stringify(body),
      },
      90000
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`LLM API 오류 (${res.status}): ${errText.slice(0, 180)}`);
    }

    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    return {
      text: data.choices?.[0]?.message?.content ?? '',
      model: data.model || settings.llmModelName || 'local-llm',
    };
  }

  // Web browser remote HTTPS endpoint proxy (e.g. OpenRouter https://openrouter.ai/api/v1/chat/completions)
  const proxyRes = await fetch('/api/llm/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      completionsUrl,
      token: settings.llmAccessToken?.trim() || '',
      payload: body,
    }),
  });
  const data = (await proxyRes.json()) as { text?: string; model?: string; error?: string };
  if (!proxyRes.ok) {
    throw new Error(data.error || `원격 API 오류 (${proxyRes.status})`);
  }
  return {
    text: data.text ?? '',
    model: data.model || settings.llmModelName || 'remote-llm',
  };
}

/**
 * Generates exact reproducible CLI commands for merging 4-step / 8-step Turbo LoRA
 * and quantizing large .safetensors (Flux, Krea, MOSS, Qwen Image) into Q4_K_M / QNN / LiteRT
 */
export function buildConversionPipelineCommands(opts: {
  sourceFile: string;
  baseArch: string;
  turboLoraName: string;
  turboSteps: 4 | 8;
  turboStrength: number;
  targetQuant: string;
  reuseSharedBase: boolean;
  accelerator: string;
}): string {
  const outBase = opts.sourceFile
    .replace(/\.(safetensors|gguf)$/i, '')
    .replace(/\s+/g, '_');
  const quantLower = opts.targetQuant.toLowerCase();

  if (opts.targetQuant === 'W4A16') {
    return [
      `# 1단계: ${opts.baseArch} + ${opts.turboSteps}스텝 터보 LoRA 가중치 병합`,
      `python merge_turbo_lora.py --base "${opts.sourceFile}" --lora "${opts.turboLoraName}" --alpha ${opts.turboStrength} --out "${outBase}_turbo${opts.turboSteps}.safetensors"`,
      ``,
      `# 2단계: Qualcomm QNN HTP (NPU) W4A16 컨텍스트 바이너리 컴파일`,
      `qnn-onnx-converter --input_network "${outBase}_turbo${opts.turboSteps}.onnx" --quantization_overrides w4a16_htp.json`,
      `qnn-context-binary-generator --model "${outBase}_w4a16.so" --backend libQnnHtp.so --binary_file "${outBase}_turbo${opts.turboSteps}_qnn_w4a16.bin"`,
    ].join('\n');
  }

  if (opts.targetQuant === 'INT4') {
    return [
      `# 1단계: ${opts.baseArch} + ${opts.turboSteps}스텝 터보 LoRA 병합`,
      `python merge_turbo_lora.py --base "${opts.sourceFile}" --lora "${opts.turboLoraName}" --alpha ${opts.turboStrength} --out "${outBase}_turbo${opts.turboSteps}.safetensors"`,
      ``,
      `# 2단계: LiteRT (AI Edge) INT4 온디바이스 변환 (공용 TextEncoder/VAE 재사용)`,
      `ai-edge-torch-convert --checkpoint "${outBase}_turbo${opts.turboSteps}.safetensors" --quantize int4_block32 --output "${outBase}_turbo${opts.turboSteps}_int4.litertlm"`,
    ].join('\n');
  }

  return [
    `# 1단계: ${opts.baseArch} Safetensors + ${opts.turboSteps}스텝 터보 LoRA 병합 및 ${opts.targetQuant} GGUF 변환 (sd.cpp)`,
    `sd-cli -M convert \\`,
    `  -m "${opts.sourceFile}" \\`,
    `  --lora-model-dir "./loras" \\`,
    `  --lora-merge "${opts.turboLoraName}:${opts.turboStrength}" \\`,
    `  --type ${quantLower} \\`,
    `  ${opts.reuseSharedBase ? '--reuse-shared-base-components \\' : '\\'}`,
    `  -o "${outBase}_turbo${opts.turboSteps}_${quantLower}.gguf"`,
    ``,
    `# 2단계: 대형 DiT 분리 컴포넌트 (VAE + CLIP-L + T5-XXL/LLM) 지정 추론 (${opts.accelerator.toUpperCase()})`,
    `sd-cli --diffusion-model "${outBase}_turbo${opts.turboSteps}_${quantLower}.gguf" \\`,
    `  --vae "./shared_pool/ae.safetensors" \\`,
    `  --clip_l "./shared_pool/clip_l.safetensors" \\`,
    `  --t5xxl "./shared_pool/t5xxl_q4_k_m.gguf" \\`,
    `  --steps ${opts.turboSteps} --cfg-scale 1.0 --vae-tiling --offload-to-cpu --clip-on-cpu`,
  ].join('\n');
}
