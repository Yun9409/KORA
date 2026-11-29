import type { EngineSettings, LocalModel } from '../types/studio';
import { normalizeUrl, parseExtraHeadersJson } from './localBackends';
import {
  detectImageMime,
  getEffectiveImageToken,
  resolveRemoteOrJsonCall,
  uint8ToBase64,
  type GenerateImageResult,
} from './imageBackends';

// ============================================================================
// 1. Nightmare-Style In-App Model, Companion (Text Encoder / VAE) & LoRA Hub
// ============================================================================

export interface HubDownloadItem {
  id: string;
  name: string;
  subtitle: string;
  source: 'huggingface' | 'civitai';
  category: LocalModel['category'];
  subdir: string;
  fileName: string;
  downloadUrl: string;
  sizeLabel: string;
  sizeMB?: number;
  baseArch: string;
  thumbnail?: string;
  triggerWords?: string[];
  autoSlot?: 'vae' | 'llm' | 't5xxl' | 'clip_l' | 'clip_g' | 'tokenizer' | 'image' | 'lora';
}

/**
 * Curated 2026 verified Hugging Face direct-download companion files & starter weights
 * (Includes MOSS-Image / Anima / FLUX.2 / Z-Image / Qwen-Image Text Encoders & VAEs)
 */
export const CURATED_ONDEVICE_PACKAGES: HubDownloadItem[] = [
  {
    id: 'curated-moss-flux2-vae',
    name: 'MOSS-Image / FLUX.2 전용 VAE (flux2-vae · 32ch)',
    subtitle: 'MOSS-Image · FLUX.2 필수 32채널 VAE (--vae) · 기존 FLUX.1 ae.safetensors 대체',
    source: 'huggingface',
    category: 'vae',
    subdir: 'vae',
    fileName: 'flux2-vae.safetensors',
    downloadUrl:
      'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/vae/flux2-vae.safetensors',
    sizeLabel: '321 MB',
    sizeMB: 321,
    baseArch: 'MOSS-Image / FLUX.2',
    autoSlot: 'vae',
  },
  {
    id: 'curated-moss-flux2-vae-small',
    name: 'MOSS-Image / FLUX.2 경량 VAE (flux2-vae_small)',
    subtitle: '메모리 절약형 MOSS-Image · FLUX.2 32채널 경량 VAE (--vae)',
    source: 'huggingface',
    category: 'vae',
    subdir: 'vae',
    fileName: 'flux2-vae_small.safetensors',
    downloadUrl:
      'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/vae/flux2-vae_small.safetensors',
    sizeLabel: '238 MB',
    sizeMB: 238,
    baseArch: 'MOSS-Image / FLUX.2',
    autoSlot: 'vae',
  },
  {
    id: 'curated-moss-tokenizer',
    name: 'MOSS-Image 전용 Tokenizer (tokenizer.json)',
    subtitle: 'MOSS-Image + Qwen3.5-9B 필수 외부 토크나이저 (--tokenizer)',
    source: 'huggingface',
    category: 'encoder',
    subdir: 'tokenizers',
    fileName: 'tokenizer.json',
    downloadUrl:
      'https://huggingface.co/OpenMOSS-Team/MOSS-Image-Base/resolve/main/tokenizer/tokenizer.json',
    sizeLabel: '19 MB',
    sizeMB: 19,
    baseArch: 'MOSS-Image',
    autoSlot: 'tokenizer',
  },
  {
    id: 'curated-qwen35-9b-encoder',
    name: 'Qwen3.5-9B Text Encoder (Q4_K_M · GGUF)',
    subtitle: 'MOSS-Image 공식 텍스트 인코더 (--llm · tokenizer.json과 함께 사용)',
    source: 'huggingface',
    category: 'encoder',
    subdir: 'encoders',
    fileName: 'Qwen3.5-9B-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf',
    sizeLabel: '5.29 GB',
    sizeMB: 5417,
    baseArch: 'MOSS-Image',
    autoSlot: 'llm',
  },
  {
    id: 'curated-qwen3-4b-encoder',
    name: 'Qwen3-4B Text Encoder (Q4_K_M · GGUF)',
    subtitle: 'Z-Image · Anima · FLUX.2 Klein 4B용 경량 텍스트 인코더 (--llm)',
    source: 'huggingface',
    category: 'encoder',
    subdir: 'encoders',
    fileName: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    sizeLabel: '2.50 GB',
    sizeMB: 2560,
    baseArch: 'Z-Image / Anima / FLUX.2 Klein',
    autoSlot: 'llm',
  },
  {
    id: 'curated-flux-ae-vae',
    name: 'FLUX.1 / Z-Image / Chroma 전용 AE VAE (16ch)',
    subtitle: 'FLUX.1 · Z-Image · Chroma 전용 16ch VAE (--vae · MOSS/FLUX.2에는 flux2-vae 사용)',
    source: 'huggingface',
    category: 'vae',
    subdir: 'vae',
    fileName: 'ae.safetensors',
    downloadUrl:
      'https://huggingface.co/Comfy-Org/Lumina_Image_2.0_Repackaged/resolve/main/split_files/vae/ae.safetensors',
    sizeLabel: '335 MB',
    sizeMB: 335,
    baseArch: 'FLUX.1 / Z-Image / Chroma',
    autoSlot: 'vae',
  },
  {
    id: 'curated-qwen-image-vae',
    name: 'Qwen-Image 2.1 전용 VAE (fp16)',
    subtitle: 'Qwen-Image 2.1 분리 VAE 디코더 (--vae)',
    source: 'huggingface',
    category: 'vae',
    subdir: 'vae',
    fileName: 'qwen_image_vae.safetensors',
    downloadUrl:
      'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/qwen_image_vae.safetensors',
    sizeLabel: '254 MB',
    sizeMB: 254,
    baseArch: 'Qwen-Image',
    autoSlot: 'vae',
  },
  {
    id: 'curated-t5xxl-q4km',
    name: 'T5-XXL v1.1 Text Encoder (Q4_K_M · GGUF)',
    subtitle: 'FLUX.1 · Chroma · SD 3.5용 경량화 T5 텍스트 인코더 (--t5xxl)',
    source: 'huggingface',
    category: 'encoder',
    subdir: 'encoders',
    fileName: 't5-v1_1-xxl-encoder-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/city96/t5-v1_1-xxl-encoder-gguf/resolve/main/t5-v1_1-xxl-encoder-Q4_K_M.gguf',
    sizeLabel: '2.90 GB',
    sizeMB: 2970,
    baseArch: 'FLUX.1 / Chroma / SD 3.5',
    autoSlot: 't5xxl',
  },
  {
    id: 'curated-clip-l',
    name: 'CLIP-L Text Encoder (fp16)',
    subtitle: 'FLUX.1 · SD 3.5 · SDXL 공용 CLIP-L 인코더 (--clip_l)',
    source: 'huggingface',
    category: 'encoder',
    subdir: 'encoders',
    fileName: 'clip_l.safetensors',
    downloadUrl:
      'https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/clip_l.safetensors',
    sizeLabel: '246 MB',
    sizeMB: 246,
    baseArch: 'FLUX.1 / SD 3.5 / SDXL',
    autoSlot: 'clip_l',
  },
  {
    id: 'curated-sdxl-vae',
    name: 'SDXL / Illustrious Fix FP16 VAE',
    subtitle: 'SDXL · Illustrious · NoobAI 색감/선명도 개선 VAE (--vae)',
    source: 'huggingface',
    category: 'vae',
    subdir: 'vae',
    fileName: 'sdxl_vae.safetensors',
    downloadUrl:
      'https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl_vae.safetensors',
    sizeLabel: '335 MB',
    sizeMB: 335,
    baseArch: 'SDXL / Illustrious',
    autoSlot: 'vae',
  },
  {
    id: 'curated-z-image-turbo-q4',
    name: 'Z-Image Turbo (Q4_K_M · GGUF)',
    subtitle: '모바일 최적화 8스텝 고속 고품질 DiT 모델 (Qwen3-4B + AE VAE 조합)',
    source: 'huggingface',
    category: 'image',
    subdir: 'checkpoints',
    fileName: 'z_image_turbo-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/leejet/Z-Image-Turbo-GGUF/resolve/main/z_image_turbo-Q4_K_M.gguf',
    sizeLabel: '3.79 GB',
    sizeMB: 3880,
    baseArch: 'Z-Image Turbo',
    autoSlot: 'image',
  },
];

export interface HuggingFaceRepoSearchItem {
  repoId: string;
  downloads: number;
  likes: number;
  tags: string[];
  lastModified: string;
}

export interface HuggingFaceRepoFile {
  path: string;
  size: number;
  downloadUrl: string;
}

export async function searchHuggingFaceModels(
  query: string,
  hfToken?: string,
  limit = 16
): Promise<HuggingFaceRepoSearchItem[]> {
  const q = query.trim() || 'gguf safetensors diffusion';
  const url = `https://huggingface.co/api/models?search=${encodeURIComponent(
    q
  )}&sort=downloads&direction=-1&limit=${limit}`;
  const res = await resolveRemoteOrJsonCall({
    targetUrl: url,
    method: 'GET',
    token: hfToken,
    timeoutMs: 15000,
  });
  const list = Array.isArray(res.data) ? res.data : [];
  return (list as Array<{
    id?: string;
    modelId?: string;
    downloads?: number;
    likes?: number;
    tags?: string[];
    lastModified?: string;
  }>)
    .map((item) => ({
      repoId: item.id || item.modelId || '',
      downloads: item.downloads || 0,
      likes: item.likes || 0,
      tags: item.tags || [],
      lastModified: (item.lastModified || '').slice(0, 10),
    }))
    .filter((x) => Boolean(x.repoId));
}

export async function fetchHuggingFaceRepoFiles(
  repoId: string,
  hfToken?: string
): Promise<HuggingFaceRepoFile[]> {
  const url = `https://huggingface.co/api/models/${repoId}/tree/main?recursive=true`;
  const res = await resolveRemoteOrJsonCall({
    targetUrl: url,
    method: 'GET',
    token: hfToken,
    timeoutMs: 15000,
  });
  const list = Array.isArray(res.data) ? res.data : [];
  return (list as Array<{ type?: string; path?: string; size?: number }>)
    .filter(
      (f) =>
        f.type === 'file' &&
        Boolean(f.path) &&
        /\.(safetensors|gguf|ckpt|json)$/i.test(f.path || '')
    )
    .map((f) => ({
      path: f.path || '',
      size: f.size || 0,
      downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${f.path}`,
    }))
    .sort((a, b) => a.size - b.size)
    .slice(0, 40);
}

export async function searchCivitaiModels(
  query: string,
  civitaiToken?: string,
  modelType: 'All' | 'Checkpoint' | 'LORA' | 'VAE' = 'All',
  limit = 16
): Promise<HubDownloadItem[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    sort: 'Highest Rated',
    nsfw: 'true',
  });
  if (query.trim()) {
    params.set('query', query.trim());
  }
  if (modelType !== 'All') {
    params.set('types', modelType);
  }
  const url = `https://civitai.com/api/v1/models?${params.toString()}`;
  const res = await resolveRemoteOrJsonCall({
    targetUrl: url,
    method: 'GET',
    token: civitaiToken,
    timeoutMs: 15000,
  });

  const items =
    (
      res.data as {
        items?: Array<{
          id?: number;
          name?: string;
          type?: string;
          modelVersions?: Array<{
            id?: number;
            name?: string;
            baseModel?: string;
            trainedWords?: string[];
            images?: Array<{ url?: string }>;
            files?: Array<{
              name?: string;
              sizeKB?: number;
              downloadUrl?: string;
              primary?: boolean;
            }>;
          }>;
        }>;
      }
    )?.items || [];

  const out: HubDownloadItem[] = [];
  for (const m of items) {
    const ver = m.modelVersions?.[0];
    if (!ver) continue;
    const primaryFile =
      ver.files?.find((f) => f.primary && f.downloadUrl) ||
      ver.files?.find((f) => f.downloadUrl);
    if (!primaryFile?.downloadUrl) continue;

    const rawType = (m.type || '').toUpperCase();
    const category: LocalModel['category'] =
      rawType === 'LORA' || rawType === 'LOCON'
        ? 'lora'
        : rawType === 'VAE'
          ? 'vae'
          : 'image';
    const subdir =
      category === 'lora' ? 'loras' : category === 'vae' ? 'vae' : 'checkpoints';
    const sizeMB = Math.max(1, Math.round((primaryFile.sizeKB || 0) / 1024));
    const sizeLabel =
      sizeMB >= 1024 ? `${(sizeMB / 1024).toFixed(2)} GB` : `${sizeMB} MB`;

    let dlUrl = primaryFile.downloadUrl;
    if (civitaiToken?.trim() && !dlUrl.includes('token=')) {
      dlUrl += `${dlUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(
        civitaiToken.trim()
      )}`;
    }

    out.push({
      id: `civitai-${m.id}-${ver.id}`,
      name: m.name || primaryFile.name || 'CivitAI Model',
      subtitle: `${rawType || 'Model'} · ${ver.baseModel || 'Unknown'} · ${ver.name || ''}`,
      source: 'civitai',
      category,
      subdir,
      fileName: primaryFile.name || `civitai_${ver.id}.safetensors`,
      downloadUrl: dlUrl,
      sizeLabel,
      sizeMB,
      baseArch: ver.baseModel || 'SDXL / Illustrious',
      thumbnail: ver.images?.[0]?.url,
      triggerWords: (ver.trainedWords || []).slice(0, 6),
      autoSlot: category === 'lora' ? 'lora' : category === 'vae' ? 'vae' : 'image',
    });
  }

  return out;
}

// ============================================================================
// 2. ComfyChair-Style PC ComfyUI JSON Workflow Analyzer, Auto-Installer & Runner
// ============================================================================

export type ComfyApiNode = {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
};

export type ComfyApiGraph = Record<string, ComfyApiNode>;

export interface ComfyEditableField {
  nodeId: string;
  nodeTitle: string;
  classType: string;
  inputKey: string;
  kind: 'positive' | 'negative' | 'seed' | 'steps' | 'cfg' | 'width' | 'height' | 'sampler' | 'scheduler' | 'model' | 'text';
  value: string | number;
}

export interface ComfyMissingNodeItem {
  classType: string;
  nodeIds: string[];
  packageName?: string;
  repoUrl?: string;
  installableViaManager: boolean;
}

export interface ComfyMissingModelItem {
  fileName: string;
  inputKey: string;
  nodeId: string;
  classType: string;
  targetFolder: string;
  downloadUrl?: string;
  modelType?: string;
  installableViaManager: boolean;
}

export interface ComfyPcCatalog {
  checkpoints: string[];
  unets: string[];
  clips: string[];
  clipTypes: string[];
  vaes: string[];
  loras: string[];
  samplers: string[];
  schedulers: string[];
}

export interface ComfyWorkflowInspection {
  format: 'api' | 'ui_graph' | 'invalid';
  nodeCount: number;
  hasComfyManager: boolean;
  editableFields: ComfyEditableField[];
  missingNodes: ComfyMissingNodeItem[];
  missingModels: ComfyMissingModelItem[];
  installedCheckpoints: string[];
  installedCatalog?: ComfyPcCatalog;
  error?: string;
}

function extractComfyChoiceList(
  objectInfo: Record<string, { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }>,
  nodeName: string,
  inputKey: string
): string[] {
  const node = objectInfo[nodeName];
  const def = node?.input?.required?.[inputKey] ?? node?.input?.optional?.[inputKey];
  return Array.isArray(def) && Array.isArray(def[0]) ? (def[0] as string[]) : [];
}

/**
 * Fetches real installed models, text encoders, VAEs, LoRAs, and samplers directly from PC ComfyUI `/object_info/*`
 */
export async function fetchComfyPcCatalog(
  settings: EngineSettings
): Promise<ComfyPcCatalog> {
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  const [ckptRes, unetRes, clipRes, vaeRes, loraRes, ksRes] = await Promise.all([
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/CheckpointLoaderSimple`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 12000,
    }),
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/UNETLoader`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 10000,
    }).catch(() => null),
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/CLIPLoader`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 10000,
    }).catch(() => null),
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/VAELoader`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 10000,
    }).catch(() => null),
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/LoraLoader`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 10000,
    }).catch(() => null),
    resolveRemoteOrJsonCall({
      targetUrl: `${base}/object_info/KSampler`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 10000,
    }).catch(() => null),
  ]);

  const merged: Record<
    string,
    { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }
  > = {
    ...((ckptRes.data as Record<string, never>) || {}),
    ...((unetRes?.data as Record<string, never>) || {}),
    ...((clipRes?.data as Record<string, never>) || {}),
    ...((vaeRes?.data as Record<string, never>) || {}),
    ...((loraRes?.data as Record<string, never>) || {}),
    ...((ksRes?.data as Record<string, never>) || {}),
  };

  return {
    checkpoints: extractComfyChoiceList(merged, 'CheckpointLoaderSimple', 'ckpt_name'),
    unets: extractComfyChoiceList(merged, 'UNETLoader', 'unet_name'),
    clips: extractComfyChoiceList(merged, 'CLIPLoader', 'clip_name'),
    clipTypes: extractComfyChoiceList(merged, 'CLIPLoader', 'type'),
    vaes: extractComfyChoiceList(merged, 'VAELoader', 'vae_name'),
    loras: extractComfyChoiceList(merged, 'LoraLoader', 'lora_name'),
    samplers: extractComfyChoiceList(merged, 'KSampler', 'sampler_name'),
    schedulers: extractComfyChoiceList(merged, 'KSampler', 'scheduler'),
  };
}

export interface ParsedComfyWorkflow {
  format: 'api' | 'ui_graph' | 'invalid';
  apiGraph: ComfyApiGraph | null;
  uiNodeTypes: string[];
  error?: string;
}

export function parseComfyWorkflowJson(rawJson: string): ParsedComfyWorkflow {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { format: 'invalid', apiGraph: null, uiNodeTypes: [], error: 'JSON 내용이 비어 있습니다.' };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { format: 'invalid', apiGraph: null, uiNodeTypes: [], error: '올바른 JSON 객체가 아닙니다.' };
    }

    // Wrapped `{ prompt: { ... } }` format
    if (parsed.prompt && typeof parsed.prompt === 'object' && !Array.isArray(parsed.prompt)) {
      const inner = parsed.prompt as Record<string, unknown>;
      const entries = Object.entries(inner).filter(
        ([, v]) => v && typeof v === 'object' && 'class_type' in (v as Record<string, unknown>)
      );
      if (entries.length > 0) {
        return {
          format: 'api',
          apiGraph: Object.fromEntries(entries) as ComfyApiGraph,
          uiNodeTypes: [],
        };
      }
    }

    // Standard ComfyUI API format (`{ "3": { class_type: "...", inputs: {...} } }`)
    const apiEntries = Object.entries(parsed).filter(
      ([, v]) => v && typeof v === 'object' && 'class_type' in (v as Record<string, unknown>)
    );
    if (apiEntries.length > 0) {
      return {
        format: 'api',
        apiGraph: Object.fromEntries(apiEntries) as ComfyApiGraph,
        uiNodeTypes: [],
      };
    }

    // Standard ComfyUI UI Graph format (`{ nodes: [...], links: [...] }`)
    if (Array.isArray(parsed.nodes)) {
      const types = (parsed.nodes as Array<{ type?: string }>)
        .map((n) => n.type || '')
        .filter(Boolean);
      return {
        format: 'ui_graph',
        apiGraph: null,
        uiNodeTypes: Array.from(new Set(types)),
      };
    }

    return {
      format: 'invalid',
      apiGraph: null,
      uiNodeTypes: [],
      error: 'ComfyUI 워크플로우 JSON 형식이 아닙니다 (API Export JSON을 권장합니다).',
    };
  } catch (err) {
    return {
      format: 'invalid',
      apiGraph: null,
      uiNodeTypes: [],
      error: `JSON 구문 오류: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function extractComfyEditableFields(graph: ComfyApiGraph): ComfyEditableField[] {
  const fields: ComfyEditableField[] = [];
  const entries = Object.entries(graph);

  // Detect positive vs negative CLIPTextEncode links from KSampler nodes
  const positiveNodeIds = new Set<string>();
  const negativeNodeIds = new Set<string>();
  for (const [, node] of entries) {
    const posRef = node.inputs?.positive;
    const negRef = node.inputs?.negative;
    if (Array.isArray(posRef) && typeof posRef[0] === 'string') {
      positiveNodeIds.add(posRef[0]);
    }
    if (Array.isArray(negRef) && typeof negRef[0] === 'string') {
      negativeNodeIds.add(negRef[0]);
    }
  }

  for (const [nodeId, node] of entries) {
    const title = node._meta?.title || node.class_type;
    const inputs = node.inputs || {};
    const lowerClass = node.class_type.toLowerCase();
    const lowerTitle = title.toLowerCase();

    for (const [key, val] of Object.entries(inputs)) {
      if (Array.isArray(val) || val === null || typeof val === 'object') continue;

      if (
        (key === 'text' || key === 'prompt' || key === 'clip_l' || key === 't5xxl') &&
        typeof val === 'string'
      ) {
        const isNeg =
          negativeNodeIds.has(nodeId) ||
          lowerTitle.includes('neg') ||
          lowerTitle.includes('부정');
        const isPos =
          positiveNodeIds.has(nodeId) ||
          lowerTitle.includes('pos') ||
          lowerTitle.includes('긍정') ||
          lowerClass.includes('textencode');
        fields.push({
          nodeId,
          nodeTitle: title,
          classType: node.class_type,
          inputKey: key,
          kind: isNeg ? 'negative' : isPos ? 'positive' : 'text',
          value: val,
        });
      } else if ((key === 'seed' || key === 'noise_seed') && typeof val === 'number') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'seed', value: val });
      } else if (key === 'steps' && typeof val === 'number') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'steps', value: val });
      } else if (key === 'cfg' && typeof val === 'number') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'cfg', value: val });
      } else if (key === 'width' && typeof val === 'number') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'width', value: val });
      } else if (key === 'height' && typeof val === 'number') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'height', value: val });
      } else if (key === 'sampler_name' && typeof val === 'string') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'sampler', value: val });
      } else if (key === 'scheduler' && typeof val === 'string') {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'scheduler', value: val });
      } else if (
        /^(ckpt_name|unet_name|lora_name|vae_name|clip_name|clip_name1|clip_name2|control_net_name|model_name)$/.test(
          key
        ) &&
        typeof val === 'string'
      ) {
        fields.push({ nodeId, nodeTitle: title, classType: node.class_type, inputKey: key, kind: 'model', value: val });
      }
    }
  }

  return fields;
}

const MODEL_INPUT_KEY_FOLDERS: Record<string, string> = {
  ckpt_name: 'checkpoints',
  unet_name: 'diffusion_models',
  lora_name: 'loras',
  vae_name: 'vae',
  clip_name: 'text_encoders',
  clip_name1: 'text_encoders',
  clip_name2: 'text_encoders',
  control_net_name: 'controlnet',
  model_name: 'upscale_models',
};

function normalizeModelBasename(name: string): string {
  return name.replace(/\\/g, '/').split('/').pop()?.toLowerCase() || name.toLowerCase();
}

/**
 * ComfyChair-style Preflight Inspector:
 * Checks PC ComfyUI `/object_info` + ComfyUI-Manager mappings to detect missing custom nodes & missing models
 */
export async function inspectComfyWorkflowOnPc(
  settings: EngineSettings,
  rawJson: string
): Promise<ComfyWorkflowInspection> {
  const parsed = parseComfyWorkflowJson(rawJson);
  if (parsed.format === 'invalid') {
    return {
      format: 'invalid',
      nodeCount: 0,
      hasComfyManager: false,
      editableFields: [],
      missingNodes: [],
      missingModels: [],
      installedCheckpoints: [],
      error: parsed.error,
    };
  }

  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  // 1. Fetch PC ComfyUI /object_info
  const objRes = await resolveRemoteOrJsonCall({
    targetUrl: `${base}/object_info`,
    method: 'GET',
    token,
    extraHeaders,
    timeoutMs: 20000,
  });

  const objectInfo = (objRes.data || {}) as Record<
    string,
    {
      input?: {
        required?: Record<string, unknown>;
        optional?: Record<string, unknown>;
      };
    }
  >;

  // Extract installed model catalogs directly from PC ComfyUI /object_info
  const installedCatalog: ComfyPcCatalog = {
    checkpoints: extractComfyChoiceList(objectInfo, 'CheckpointLoaderSimple', 'ckpt_name'),
    unets: extractComfyChoiceList(objectInfo, 'UNETLoader', 'unet_name'),
    clips: extractComfyChoiceList(objectInfo, 'CLIPLoader', 'clip_name'),
    clipTypes: extractComfyChoiceList(objectInfo, 'CLIPLoader', 'type'),
    vaes: extractComfyChoiceList(objectInfo, 'VAELoader', 'vae_name'),
    loras: extractComfyChoiceList(objectInfo, 'LoraLoader', 'lora_name'),
    samplers: extractComfyChoiceList(objectInfo, 'KSampler', 'sampler_name'),
    schedulers: extractComfyChoiceList(objectInfo, 'KSampler', 'scheduler'),
  };
  const installedCheckpoints = installedCatalog.checkpoints;

  // 2. Check ComfyUI-Manager mappings (PC first, then fallback to official GitHub registry)
  let hasComfyManager = false;
  let nodeRepoMap: Record<string, { repoUrl: string; title: string }> = {};
  let managerModels: Array<{
    filename?: string;
    name?: string;
    url?: string;
    type?: string;
    save_path?: string;
  }> = [];

  try {
    const mapRes = await resolveRemoteOrJsonCall({
      targetUrl: `${base}/customnode/getmappings?mode=local`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 8000,
    });
    if (mapRes.data && typeof mapRes.data === 'object') {
      hasComfyManager = true;
      for (const [repoUrl, val] of Object.entries(mapRes.data as Record<string, unknown>)) {
        if (Array.isArray(val) && Array.isArray(val[0])) {
          const title = (val[1] as { title_aux?: string })?.title_aux || repoUrl.split('/').pop() || repoUrl;
          for (const cls of val[0] as string[]) {
            nodeRepoMap[cls] = { repoUrl, title };
          }
        }
      }
    }
  } catch {
    // Try public ComfyUI-Manager extension-node-map.json fallback so user still sees exact GitHub links
    try {
      const ghMapRes = await resolveRemoteOrJsonCall({
        targetUrl:
          'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/extension-node-map.json',
        method: 'GET',
        timeoutMs: 8000,
      });
      if (ghMapRes.data && typeof ghMapRes.data === 'object') {
        for (const [repoUrl, val] of Object.entries(ghMapRes.data as Record<string, unknown>)) {
          if (Array.isArray(val) && Array.isArray(val[0])) {
            const title = (val[1] as { title_aux?: string })?.title_aux || repoUrl.split('/').pop() || repoUrl;
            for (const cls of val[0] as string[]) {
              nodeRepoMap[cls] = { repoUrl, title };
            }
          }
        }
      }
    } catch {
      // Ignore offline fallback
    }
  }

  // Fetch ComfyUI-Manager model list if Manager is available
  if (hasComfyManager) {
    try {
      const modRes = await resolveRemoteOrJsonCall({
        targetUrl: `${base}/externalmodel/getlist?mode=local`,
        method: 'GET',
        token,
        extraHeaders,
        timeoutMs: 8000,
      });
      const list = (modRes.data as { models?: typeof managerModels })?.models;
      if (Array.isArray(list)) managerModels = list;
    } catch {
      // Ignore if endpoint version differs
    }
  } else {
    try {
      const ghModRes = await resolveRemoteOrJsonCall({
        targetUrl:
          'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/model-list.json',
        method: 'GET',
        timeoutMs: 8000,
      });
      const list = (ghModRes.data as { models?: typeof managerModels })?.models;
      if (Array.isArray(list)) managerModels = list;
    } catch {
      // Ignore
    }
  }

  const missingNodesMap = new Map<string, ComfyMissingNodeItem>();
  const missingModels: ComfyMissingModelItem[] = [];

  if (parsed.format === 'ui_graph') {
    for (const cls of parsed.uiNodeTypes) {
      // Skip built-in LiteGraph UI-only utility nodes
      if (['Note', 'Reroute', 'PrimitiveNode', 'MarkdownNote'].includes(cls)) continue;
      if (!objectInfo[cls]) {
        const mapped = nodeRepoMap[cls];
        missingNodesMap.set(cls, {
          classType: cls,
          nodeIds: [],
          packageName: mapped?.title,
          repoUrl: mapped?.repoUrl,
          installableViaManager: hasComfyManager && Boolean(mapped?.repoUrl),
        });
      }
    }
    return {
      format: 'ui_graph',
      nodeCount: parsed.uiNodeTypes.length,
      hasComfyManager,
      editableFields: [],
      missingNodes: Array.from(missingNodesMap.values()),
      missingModels: [],
      installedCheckpoints,
      installedCatalog,
    };
  }

  const graph = parsed.apiGraph!;
  const editableFields = extractComfyEditableFields(graph);

  for (const [nodeId, node] of Object.entries(graph)) {
    const cls = node.class_type;
    const def = objectInfo[cls];

    if (!def) {
      const existing = missingNodesMap.get(cls);
      if (existing) {
        existing.nodeIds.push(nodeId);
      } else {
        const mapped = nodeRepoMap[cls];
        missingNodesMap.set(cls, {
          classType: cls,
          nodeIds: [nodeId],
          packageName: mapped?.title,
          repoUrl: mapped?.repoUrl,
          installableViaManager: hasComfyManager && Boolean(mapped?.repoUrl),
        });
      }
      continue;
    }

    // Check model loader inputs against allowed choices in PC ComfyUI /object_info
    const allInputDefs: Record<string, unknown> = {
      ...(def.input?.required || {}),
      ...(def.input?.optional || {}),
    };

    for (const [key, val] of Object.entries(node.inputs || {})) {
      if (typeof val !== 'string' || !val.trim()) continue;
      if (!(key in MODEL_INPUT_KEY_FOLDERS)) continue;

      const inputSchema = allInputDefs[key];
      const allowedList =
        Array.isArray(inputSchema) && Array.isArray(inputSchema[0])
          ? (inputSchema[0] as string[])
          : null;

      if (allowedList) {
        const wantedBase = normalizeModelBasename(val);
        const found = allowedList.some(
          (candidate) =>
            candidate === val || normalizeModelBasename(candidate) === wantedBase
        );
        if (!found) {
          const matchedRegistry = managerModels.find(
            (m) =>
              (m.filename && normalizeModelBasename(m.filename) === wantedBase) ||
              (m.name && m.name.toLowerCase().includes(wantedBase.replace(/\.\w+$/, '')))
          );
          const curatedMatch = CURATED_ONDEVICE_PACKAGES.find(
            (c) => normalizeModelBasename(c.fileName) === wantedBase
          );
          const downloadUrl = matchedRegistry?.url || curatedMatch?.downloadUrl;
          missingModels.push({
            fileName: val,
            inputKey: key,
            nodeId,
            classType: cls,
            targetFolder:
              matchedRegistry?.save_path || MODEL_INPUT_KEY_FOLDERS[key] || 'checkpoints',
            downloadUrl,
            modelType: matchedRegistry?.type || MODEL_INPUT_KEY_FOLDERS[key],
            installableViaManager: hasComfyManager && Boolean(downloadUrl),
          });
        }
      }
    }
  }

  return {
    format: 'api',
    nodeCount: Object.keys(graph).length,
    hasComfyManager,
    editableFields,
    missingNodes: Array.from(missingNodesMap.values()),
    missingModels,
    installedCheckpoints,
    installedCatalog,
  };
}

/**
 * Installs a missing custom node on PC ComfyUI via ComfyUI-Manager API
 */
export async function installComfyMissingNodeOnPc(
  settings: EngineSettings,
  item: ComfyMissingNodeItem
): Promise<string> {
  if (!item.repoUrl) {
    throw new Error(`'${item.classType}' 노드의 GitHub 저장소를 찾지 못했습니다.`);
  }
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  await resolveRemoteOrJsonCall({
    targetUrl: `${base}/customnode/install`,
    method: 'POST',
    token,
    extraHeaders,
    payload: {
      id: item.repoUrl,
      reference: item.repoUrl,
      files: [item.repoUrl],
      install_type: 'git-clone',
      title: item.packageName || item.classType,
      version: 'latest',
      selected_version: 'latest',
    },
    timeoutMs: 120000,
  });

  return `${item.packageName || item.classType} 설치 요청 완료 (설치 후 ComfyUI PC 재시작 필요)`;
}

/**
 * Installs a missing model on PC ComfyUI via ComfyUI-Manager API
 */
export async function installComfyMissingModelOnPc(
  settings: EngineSettings,
  item: ComfyMissingModelItem
): Promise<string> {
  if (!item.downloadUrl) {
    throw new Error(`'${item.fileName}'의 자동 다운로드 URL을 찾지 못했습니다.`);
  }
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  await resolveRemoteOrJsonCall({
    targetUrl: `${base}/model/install`,
    method: 'POST',
    token,
    extraHeaders,
    payload: {
      name: item.fileName,
      filename: item.fileName,
      url: item.downloadUrl,
      type: item.modelType || item.targetFolder,
      save_path: item.targetFolder,
      base: 'custom',
    },
    timeoutMs: 180000,
  });

  return `${item.fileName} PC 자동 다운로드 완료 (${item.targetFolder})`;
}

/**
 * Reboots PC ComfyUI via ComfyUI-Manager so newly installed custom nodes activate immediately
 */
export async function rebootComfyPcServer(settings: EngineSettings): Promise<void> {
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  await resolveRemoteOrJsonCall({
    targetUrl: `${base}/manager/reboot`,
    method: 'GET',
    token,
    extraHeaders,
    timeoutMs: 15000,
  }).catch(() => undefined);
}

/**
 * Runs a ComfyUI API JSON workflow on PC with mobile field overrides applied
 */
export async function runComfyWorkflowOnPc(
  settings: EngineSettings,
  graph: ComfyApiGraph,
  fieldOverrides: Record<string, string | number>,
  signal?: AbortSignal
): Promise<GenerateImageResult> {
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const token = getEffectiveImageToken(settings, 'comfyui');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  // Deep clone and apply user edits (`"${nodeId}.${inputKey}": value`)
  const cloned = JSON.parse(JSON.stringify(graph)) as ComfyApiGraph;
  let usedSeed = Math.floor(Math.random() * 2147483647);

  for (const [compoundKey, val] of Object.entries(fieldOverrides)) {
    const dotIdx = compoundKey.indexOf('.');
    if (dotIdx <= 0) continue;
    const nodeId = compoundKey.slice(0, dotIdx);
    const inputKey = compoundKey.slice(dotIdx + 1);
    if (cloned[nodeId]?.inputs) {
      if ((inputKey === 'seed' || inputKey === 'noise_seed') && Number(val) < 0) {
        cloned[nodeId].inputs[inputKey] = usedSeed;
      } else {
        cloned[nodeId].inputs[inputKey] = val;
        if (inputKey === 'seed' || inputKey === 'noise_seed') {
          usedSeed = Number(val);
        }
      }
    }
  }

  const clientId = `kora-chair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const submitRes = await resolveRemoteOrJsonCall({
    targetUrl: `${base}/prompt`,
    method: 'POST',
    token,
    extraHeaders,
    payload: { prompt: cloned, client_id: clientId },
    timeoutMs: 30000,
    signal,
  });

  const submitData = submitRes.data as {
    prompt_id?: string;
    error?: { message?: string; details?: string };
  };
  if (submitData?.error?.message) {
    throw new Error(`PC ComfyUI 오류: ${submitData.error.message} ${submitData.error.details || ''}`.trim());
  }

  const promptId = submitData?.prompt_id;
  if (!promptId) {
    throw new Error('PC ComfyUI가 prompt_id를 반환하지 않았습니다. 누락 노드나 모델이 없는지 확인해 주세요.');
  }

  const interruptPc = () => {
    void resolveRemoteOrJsonCall({
      targetUrl: `${base}/interrupt`,
      method: 'POST',
      token,
      extraHeaders,
      payload: {},
      timeoutMs: 5000,
    }).catch(() => {});
  };

  // Poll until finished, errored, or user cancels — zero artificial timeout
  while (true) {
    if (signal?.aborted) {
      interruptPc();
      const err = new Error('ComfyUI 실행이 취소되었습니다.');
      err.name = 'AbortError';
      throw err;
    }
    await new Promise((r) => setTimeout(r, 1200));
    if (signal?.aborted) {
      interruptPc();
      const err = new Error('ComfyUI 실행이 취소되었습니다.');
      err.name = 'AbortError';
      throw err;
    }

    const histRes = await resolveRemoteOrJsonCall({
      targetUrl: `${base}/history/${promptId}`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 20000,
      signal,
    });

    const record = (
      histRes.data as Record<
        string,
        {
          status?: {
            status_str?: string;
            completed?: boolean;
            messages?: Array<[string, Record<string, unknown>]>;
          };
          outputs?: Record<
            string,
            {
              images?: Array<{
                filename?: string;
                subfolder?: string;
                type?: string;
              }>;
            }
          >;
        }
      >
    )?.[promptId];

    if (record?.status?.status_str === 'error') {
      const errEntry = record.status.messages?.find(([tag]) => tag === 'execution_error');
      const detail = errEntry?.[1]?.exception_message;
      throw new Error(
        `PC ComfyUI 실행 오류: ${
          typeof detail === 'string' && detail ? detail.slice(0, 260) : 'PC ComfyUI 콘솔 로그를 확인해 주세요.'
        }`
      );
    }

    if (record?.outputs) {
      for (const nodeOut of Object.values(record.outputs)) {
        const imgMeta = nodeOut?.images?.[0];
        if (imgMeta?.filename) {
          const qs = new URLSearchParams({
            filename: imgMeta.filename,
            subfolder: imgMeta.subfolder || '',
            type: imgMeta.type || 'output',
          });
          const viewRes = await resolveRemoteOrJsonCall({
            targetUrl: `${base}/view?${qs.toString()}`,
            method: 'GET',
            token,
            extraHeaders,
            expectBinary: true,
            timeoutMs: 60000,
            signal,
          });
          if (viewRes.bytes && viewRes.bytes.length > 0) {
            const mime = detectImageMime(viewRes.bytes);
            return {
              dataUrl: `data:${mime};base64,${uint8ToBase64(viewRes.bytes)}`,
              seed: usedSeed,
              model: 'ComfyUI PC Workflow',
              backend: 'comfyui',
            };
          }
        }
      }
      if (record.status?.completed) {
        throw new Error('PC ComfyUI 실행은 완료되었지만 이미지 출력 노드가 없습니다.');
      }
    }
  }
}

export function buildComfyWorkflowTemplate(
  kind: 'sdxl' | 'dit',
  selection: {
    checkpoint?: string;
    unet?: string;
    clip?: string;
    clipType?: string;
    vae?: string;
    prompt?: string;
    negativePrompt?: string;
    width?: number;
    height?: number;
    steps?: number;
    cfg?: number;
  }
): string {
  const pos = (selection.prompt || 'masterpiece, best quality, anime illustration').trim();
  const neg = (selection.negativePrompt || 'lowres, bad anatomy, blurry, worst quality').trim();
  const width = selection.width || 832;
  const height = selection.height || 1216;

  if (kind === 'sdxl') {
    return JSON.stringify(
      {
        '4': {
          class_type: 'CheckpointLoaderSimple',
          inputs: { ckpt_name: selection.checkpoint || '' },
          _meta: { title: 'Load Checkpoint' },
        },
        '5': {
          class_type: 'EmptyLatentImage',
          inputs: { width, height, batch_size: 1 },
          _meta: { title: 'Empty Latent' },
        },
        '6': {
          class_type: 'CLIPTextEncode',
          inputs: { text: pos, clip: ['4', 1] },
          _meta: { title: 'Positive Prompt' },
        },
        '7': {
          class_type: 'CLIPTextEncode',
          inputs: { text: neg, clip: ['4', 1] },
          _meta: { title: 'Negative Prompt' },
        },
        '3': {
          class_type: 'KSampler',
          inputs: {
            seed: -1,
            steps: selection.steps || 28,
            cfg: selection.cfg || 5.5,
            sampler_name: 'euler_ancestral',
            scheduler: 'karras',
            denoise: 1,
            model: ['4', 0],
            positive: ['6', 0],
            negative: ['7', 0],
            latent_image: ['5', 0],
          },
          _meta: { title: 'KSampler' },
        },
        '8': {
          class_type: 'VAEDecode',
          inputs: { samples: ['3', 0], vae: ['4', 2] },
          _meta: { title: 'VAE Decode' },
        },
        '9': {
          class_type: 'SaveImage',
          inputs: { filename_prefix: 'KoraStudio', images: ['8', 0] },
          _meta: { title: 'Save Image' },
        },
      },
      null,
      2
    );
  }

  return JSON.stringify(
    {
      '1': {
        class_type: 'UNETLoader',
        inputs: { unet_name: selection.unet || '', weight_dtype: 'default' },
        _meta: { title: 'Load Diffusion Model' },
      },
      '2': {
        class_type: 'CLIPLoader',
        inputs: { clip_name: selection.clip || '', type: selection.clipType || 'flux2' },
        _meta: { title: 'Load Text Encoder' },
      },
      '3': {
        class_type: 'VAELoader',
        inputs: { vae_name: selection.vae || '' },
        _meta: { title: 'Load VAE' },
      },
      '4': {
        class_type: 'EmptySD3LatentImage',
        inputs: { width, height, batch_size: 1 },
        _meta: { title: 'Empty Latent' },
      },
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: pos, clip: ['2', 0] },
        _meta: { title: 'Positive Prompt' },
      },
      '7': {
        class_type: 'CLIPTextEncode',
        inputs: { text: neg, clip: ['2', 0] },
        _meta: { title: 'Negative Prompt' },
      },
      '8': {
        class_type: 'KSampler',
        inputs: {
          seed: -1,
          steps: selection.steps || 24,
          cfg: selection.cfg || 4.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1,
          model: ['1', 0],
          positive: ['6', 0],
          negative: ['7', 0],
          latent_image: ['4', 0],
        },
        _meta: { title: 'KSampler' },
      },
      '9': {
        class_type: 'VAEDecode',
        inputs: { samples: ['8', 0], vae: ['3', 0] },
        _meta: { title: 'VAE Decode' },
      },
      '10': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'KoraStudio_DiT', images: ['9', 0] },
        _meta: { title: 'Save Image' },
      },
    },
    null,
    2
  );
}
