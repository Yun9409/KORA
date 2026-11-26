import { unzipSync } from 'fflate';
import type {
  CustomImageApiProtocol,
  EngineSettings,
  ImageBackendMode,
} from '../types/studio';
import {
  deriveChatCompletionsUrl,
  deriveModelsUrl,
  isLocalOrLanUrl,
  normalizeUrl,
  parseExtraHeadersJson,
  sanitizeBearerToken,
  sendLocalLlmChat,
} from './localBackends';
import { isNativeAndroidApp } from './nativeBridge';

export interface GenerateImageParams {
  prompt: string;
  negativePrompt?: string;
  initImageDataUrl?: string;
  signal?: AbortSignal;
}

export interface GenerateImageResult {
  dataUrl: string;
  seed: number;
  model: string;
  backend: ImageBackendMode;
}

export interface ImageBackendProbeResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
  samplers?: string[];
}

/**
 * Verified 2026-11 latest OpenRouter multimodal image generation models
 */
export const LATEST_OPENROUTER_IMAGE_MODELS = [
  {
    id: 'google/gemini-nano-banana-2.1',
    label: 'Google: Nano Banana 2.1 (2026.10 최신)',
  },
  {
    id: 'google/gemini-3.1-flash-image',
    label: 'Google: Nano Banana 2 · Gemini 3.1 Flash Image',
  },
  {
    id: 'google/gemini-3.1-flash-lite-image',
    label: 'Google: Nano Banana 2 Lite · Gemini 3.1 Flash Lite Image',
  },
  {
    id: 'google/gemini-3-pro-image',
    label: 'Google: Nano Banana Pro · Gemini 3 Pro Image',
  },
  {
    id: 'openai/gpt-5.4-image-2',
    label: 'OpenAI: GPT-5.4 Image 2',
  },
  {
    id: 'openai/gpt-5-image',
    label: 'OpenAI: GPT-5 Image',
  },
  {
    id: 'openai/gpt-5-image-mini',
    label: 'OpenAI: GPT-5 Image Mini',
  },
];

/**
 * Verified 2026 NovelAI Diffusion V5 & V4.5 official API model IDs
 */
export const LATEST_NOVELAI_MODELS = [
  { id: 'nai-diffusion-5-full', label: 'NovelAI Diffusion V5 Full (최신 · 다국어/자연어)' },
  {
    id: 'nai-diffusion-5-full-medium',
    label: 'NovelAI Diffusion V5 Medium (14스텝 고속)',
  },
  { id: 'nai-diffusion-5-curated', label: 'NovelAI Diffusion V5 Curated' },
  { id: 'nai-diffusion-4-5-full', label: 'NovelAI Diffusion V4.5 Full' },
  { id: 'nai-diffusion-4-5-curated', label: 'NovelAI Diffusion V4.5 Curated' },
];

/**
 * Verified 2026 Custom / OpenAI-Compatible / Gemini REST presets ("기타" quick templates)
 */
export const CUSTOM_IMAGE_API_TEMPLATES: Array<{
  label: string;
  url: string;
  protocol: CustomImageApiProtocol;
  sampleModel: string;
}> = [
  {
    label: 'OpenAI 공식',
    url: 'https://api.openai.com/v1/images/generations',
    protocol: 'openai_images',
    sampleModel: 'gpt-image-2.6-sunburst',
  },
  {
    label: 'Together AI (Flux 2 / Qwen-Image 2.1 / Z-Image)',
    url: 'https://api.together.xyz/v1/images/generations',
    protocol: 'openai_images',
    sampleModel: 'black-forest-labs/FLUX.2-pro',
  },
  {
    label: 'Google Gemini / Imagen REST',
    url: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'gemini_rest',
    sampleModel: 'gemini-3.1-flash-image-preview',
  },
  {
    label: 'xAI Grok Image',
    url: 'https://api.x.ai/v1/images/generations',
    protocol: 'openai_images',
    sampleModel: 'grok-2-image',
  },
  {
    label: '원격 SD WebUI (RunPod / Tunnel)',
    url: 'https://your-tunnel-host.example/sdapi/v1/txt2img',
    protocol: 'sdapi',
    sampleModel: '',
  },
  {
    label: '기타 (완전 직접 입력)',
    url: '',
    protocol: 'openai_images',
    sampleModel: '',
  },
];

function createAbortError(): Error {
  const err = new Error('이미지 생성이 취소되었습니다.');
  err.name = 'AbortError';
  return err;
}

async function imageFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 180000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }
  if (isNativeAndroidApp()) {
    const { signal: _ignored, ...cleanInit } = init;
    void _ignored;
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`이미지 생성 시간 초과 (${Math.round(timeoutMs / 1000)}초)`)),
        timeoutMs
      );
      const onAbort = () => {
        clearTimeout(timer);
        reject(createAbortError());
      };
      if (externalSignal) {
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }
      fetch(url, cleanInit)
        .then((res) => {
          clearTimeout(timer);
          if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
          resolve(res);
        })
        .catch((err) => {
          clearTimeout(timer);
          if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
          reject(err);
        });
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) throw createAbortError();
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function detectImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  ) {
    return 'image/webp';
  }
  return 'image/png';
}

function stripDataUrlPrefix(dataUrl: string): string {
  return dataUrl.replace(/^data:[^;]+;base64,/, '');
}

function ensureDataUrl(rawBase64OrUrl: string, fallbackMime = 'image/png'): string {
  const trimmed = rawBase64OrUrl.trim();
  if (trimmed.startsWith('data:image/')) return trimmed;
  return `data:${fallbackMime};base64,${trimmed}`;
}

async function resolveRemoteOrJsonCall(options: {
  targetUrl: string;
  method?: 'GET' | 'POST';
  token?: string;
  extraHeaders?: Record<string, string>;
  payload?: Record<string, unknown>;
  expectBinary?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ isBinary: boolean; contentType: string; data?: unknown; bytes?: Uint8Array }> {
  const {
    targetUrl,
    method = 'POST',
    token,
    extraHeaders = {},
    payload,
    expectBinary = false,
    timeoutMs = 180000,
    signal,
  } = options;

  const isLocal = isLocalOrLanUrl(targetUrl);
  const direct = isLocal || isNativeAndroidApp();

  if (direct) {
    const headers: Record<string, string> = {
      Accept: expectBinary ? '*/*' : 'application/json',
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    };
    const cleanToken = sanitizeBearerToken(token);
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`;
    }
    if (targetUrl.toLowerCase().includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://kora-studio.local';
      headers['X-Title'] = 'Kora Studio';
    }
    Object.assign(headers, extraHeaders);

    const res = await imageFetch(
      targetUrl,
      {
        method,
        headers,
        body: method === 'POST' && payload ? JSON.stringify(payload) : undefined,
      },
      timeoutMs,
      signal
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 220)}` : ''}`);
    }

    const ct = res.headers.get('content-type') || '';
    if (
      expectBinary ||
      ct.includes('zip') ||
      ct.includes('octet-stream') ||
      ct.startsWith('image/')
    ) {
      const buf = new Uint8Array(await res.arrayBuffer());
      return { isBinary: true, contentType: ct, bytes: buf };
    }

    const json = await res.json();
    return { isBinary: false, contentType: ct, data: json };
  }

  // Web preview remote HTTPS via /api/image/proxy
  const proxyRes = await imageFetch(
    '/api/image/proxy',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl,
        method,
        token: sanitizeBearerToken(token),
        extraHeaders,
        payload,
        expectBinary,
      }),
    },
    timeoutMs,
    signal
  );

  const proxyJson = (await proxyRes.json()) as {
    isBinary?: boolean;
    contentType?: string;
    base64?: string;
    data?: unknown;
    error?: string;
  };
  if (!proxyRes.ok) {
    throw new Error(proxyJson.error || `HTTP ${proxyRes.status}`);
  }
  if (proxyJson.isBinary && proxyJson.base64) {
    return {
      isBinary: true,
      contentType: proxyJson.contentType || 'application/octet-stream',
      bytes: base64ToUint8(proxyJson.base64),
    };
  }
  return {
    isBinary: false,
    contentType: proxyJson.contentType || 'application/json',
    data: proxyJson.data,
  };
}

function resolveAspectRatioString(width: number, height: number): string {
  const ratio = width / Math.max(1, height);
  if (Math.abs(ratio - 1) < 0.08) return '1:1';
  if (Math.abs(ratio - 3 / 4) < 0.08) return '3:4';
  if (Math.abs(ratio - 4 / 3) < 0.08) return '4:3';
  if (Math.abs(ratio - 9 / 16) < 0.08) return '9:16';
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(ratio - 2 / 3) < 0.08) return '2:3';
  if (Math.abs(ratio - 3 / 2) < 0.08) return '3:2';
  return '1:1';
}

function resolveSeed(seed: number): number {
  if (seed >= 0 && Number.isFinite(seed)) return Math.floor(seed);
  return Math.floor(Math.random() * 2147483647);
}

/**
 * Extracts an image URL or base64 data URL from an OpenRouter / multimodal chat completion response
 */
async function extractImageFromChatMultimodalResponse(
  rawData: unknown,
  signal?: AbortSignal
): Promise<string | null> {
  const data = rawData as {
    choices?: Array<{
      message?: {
        images?: Array<{
          type?: string;
          image_url?: { url?: string };
          url?: string;
          b64_json?: string;
        }>;
        content?:
          | string
          | Array<{
              type?: string;
              image_url?: { url?: string };
              text?: string;
              url?: string;
            }>;
      };
    }>;
  };

  const msg = data?.choices?.[0]?.message;
  if (!msg) return null;

  if (Array.isArray(msg.images) && msg.images.length > 0) {
    const first = msg.images[0];
    const url = first.image_url?.url || first.url || '';
    if (url.startsWith('data:image/')) return url;
    if (first.b64_json) return ensureDataUrl(first.b64_json);
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return await fetchRemoteImageAsDataUrl(url, signal);
    }
  }

  if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      const pUrl = part.image_url?.url || part.url || '';
      if (pUrl.startsWith('data:image/')) return pUrl;
      if (pUrl.startsWith('http://') || pUrl.startsWith('https://')) {
        return await fetchRemoteImageAsDataUrl(pUrl, signal);
      }
    }
  }

  if (typeof msg.content === 'string') {
    const dataMatch = msg.content.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
    if (dataMatch) return dataMatch[0];
    const mdUrlMatch = msg.content.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
    if (mdUrlMatch?.[1]) {
      return await fetchRemoteImageAsDataUrl(mdUrlMatch[1], signal);
    }
  }

  return null;
}

async function fetchRemoteImageAsDataUrl(
  imageUrl: string,
  signal?: AbortSignal
): Promise<string> {
  if (imageUrl.startsWith('data:image/')) return imageUrl;
  const res = await resolveRemoteOrJsonCall({
    targetUrl: imageUrl,
    method: 'GET',
    expectBinary: true,
    timeoutMs: 60000,
    signal,
  });
  if (res.bytes && res.bytes.length > 0) {
    const mime = detectImageMime(res.bytes);
    return `data:${mime};base64,${uint8ToBase64(res.bytes)}`;
  }
  return imageUrl;
}

/**
 * 1. SD WebUI / Forge / On-Device sd.cpp (`/sdapi/v1/txt2img` & `/sdapi/v1/img2img`)
 */
async function generateViaSdApi(
  baseOrFullUrl: string,
  settings: EngineSettings,
  params: GenerateImageParams,
  backendTag: ImageBackendMode,
  token?: string,
  extraHeaders?: Record<string, string>
): Promise<GenerateImageResult> {
  const clean = normalizeUrl(baseOrFullUrl) || 'http://127.0.0.1:8081';
  const isImg2Img = Boolean(params.initImageDataUrl);
  let targetUrl = clean;
  if (!/\/sdapi\/v1\/(txt2img|img2img)$/i.test(clean)) {
    const root = clean.replace(/\/sdapi\/v1.*$/i, '');
    targetUrl = `${root}/sdapi/v1/${isImg2Img ? 'img2img' : 'txt2img'}`;
  } else if (isImg2Img && /\/txt2img$/i.test(clean)) {
    targetUrl = clean.replace(/\/txt2img$/i, '/img2img');
  }

  const usedSeed = resolveSeed(settings.imgSeed);
  const payload: Record<string, unknown> = {
    prompt: params.prompt.trim(),
    negative_prompt: (params.negativePrompt ?? settings.imgNegativePrompt).trim(),
    width: Math.max(256, Math.round(settings.imgWidth / 8) * 8),
    height: Math.max(256, Math.round(settings.imgHeight / 8) * 8),
    steps: Math.max(1, settings.imgSteps),
    cfg_scale: settings.imgCfgScale,
    distilled_cfg_scale: settings.imgDistilledCfg,
    sampler_name: settings.imgSampler || 'Euler a',
    scheduler: settings.imgScheduler || 'automatic',
    seed: usedSeed,
    batch_size: 1,
  };

  if (backendTag === 'forge' && settings.forgeModelName.trim()) {
    payload.override_settings = {
      sd_model_checkpoint: settings.forgeModelName.trim(),
    };
  }

  if (isImg2Img && params.initImageDataUrl) {
    payload.init_images = [stripDataUrlPrefix(params.initImageDataUrl)];
    payload.denoising_strength = settings.imgDenoisingStrength;
  }

  const res = await resolveRemoteOrJsonCall({
    targetUrl,
    method: 'POST',
    token,
    extraHeaders,
    payload,
    timeoutMs: 300000,
    signal: params.signal,
  });

  const data = res.data as {
    images?: string[];
    info?: string;
    parameters?: { seed?: number };
  };
  const firstImg = data?.images?.[0];
  if (!firstImg) {
    throw new Error('SD API 응답에 생성된 이미지(images[0])가 없습니다.');
  }

  let actualSeed = usedSeed;
  if (typeof data?.info === 'string') {
    try {
      const parsedInfo = JSON.parse(data.info) as { seed?: number };
      if (typeof parsedInfo.seed === 'number') actualSeed = parsedInfo.seed;
    } catch {
      // Ignore info parse failure
    }
  }

  const bytes = base64ToUint8(firstImg);
  const mime = detectImageMime(bytes);
  return {
    dataUrl: ensureDataUrl(firstImg, mime),
    seed: actualSeed,
    model:
      backendTag === 'sd_native'
        ? 'sd.cpp (온디바이스)'
        : settings.forgeModelName || 'SD WebUI / Forge',
    backend: backendTag,
  };
}

/**
 * 2. OpenRouter / Chat Multimodal (`/v1/chat/completions` with `modalities: ['image', 'text']`)
 */
async function generateViaChatMultimodal(
  baseUrl: string,
  modelName: string,
  token: string,
  extraHeaders: Record<string, string>,
  settings: EngineSettings,
  params: GenerateImageParams,
  backendTag: ImageBackendMode
): Promise<GenerateImageResult> {
  const completionsUrl = deriveChatCompletionsUrl(
    baseUrl || 'https://openrouter.ai/api/v1'
  );
  const cleanToken = sanitizeBearerToken(token);
  if (!cleanToken && completionsUrl.toLowerCase().includes('openrouter.ai')) {
    throw new Error(
      'OpenRouter API 키가 비어 있습니다. 이미지 전용 API 키를 입력하거나 [API · 설정]에 OpenRouter 키를 저장해 주세요.'
    );
  }

  const usedSeed = resolveSeed(settings.imgSeed);
  const aspectRatio = resolveAspectRatioString(settings.imgWidth, settings.imgHeight);
  const fullPrompt =
    params.negativePrompt && params.negativePrompt.trim()
      ? `${params.prompt.trim()}\n\n[Avoid / Negative]: ${params.negativePrompt.trim()}`
      : params.prompt.trim();

  const userContent = params.initImageDataUrl
    ? [
        { type: 'text', text: fullPrompt },
        { type: 'image_url', image_url: { url: params.initImageDataUrl } },
      ]
    : fullPrompt;

  const payload: Record<string, unknown> = {
    model: modelName.trim() || 'google/gemini-nano-banana-2.1',
    messages: [{ role: 'user', content: userContent }],
    modalities: ['image', 'text'],
    image_config: {
      aspect_ratio: aspectRatio,
    },
    seed: usedSeed,
  };

  const res = await resolveRemoteOrJsonCall({
    targetUrl: completionsUrl,
    method: 'POST',
    token: cleanToken,
    extraHeaders,
    payload,
    timeoutMs: 180000,
    signal: params.signal,
  });

  const dataUrl = await extractImageFromChatMultimodalResponse(res.data, params.signal);
  if (!dataUrl) {
    const fallbackText =
      (
        res.data as {
          choices?: Array<{ message?: { content?: string } }>;
        }
      )?.choices?.[0]?.message?.content || '';
    throw new Error(
      `선택한 모델(${modelName})이 이미지를 반환하지 않았습니다.${
        fallbackText ? ` 응답: ${String(fallbackText).slice(0, 140)}` : ''
      }`
    );
  }

  return {
    dataUrl,
    seed: usedSeed,
    model: modelName || 'google/gemini-nano-banana-2.1',
    backend: backendTag,
  };
}

/**
 * 3. NovelAI Diffusion V5 & V4.5 (`https://image.novelai.net/ai/generate-image`, returns ZIP)
 */
async function generateViaNovelAi(
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  const token = sanitizeBearerToken(settings.imageAccessToken);
  if (!token) {
    throw new Error(
      'NovelAI Persistent API 토큰(pst-...)을 이미지 API 키 입력란에 입력해 주세요.'
    );
  }

  const rawBase = normalizeUrl(settings.novelAiBaseUrl || 'https://image.novelai.net');
  const targetUrl = /\/ai\/generate-image$/i.test(rawBase)
    ? rawBase
    : `${rawBase}/ai/generate-image`;

  const model = settings.novelAiModel.trim() || 'nai-diffusion-5-full';
  const isV5 = model.includes('-5-') || model.endsWith('-5');
  const isMedium = model.includes('-medium');
  const usedSeed = Math.floor(Math.random() * 4294967295);
  const effectiveSeed = settings.imgSeed >= 0 ? Math.floor(settings.imgSeed) : usedSeed;

  // NovelAI requires multiples of 64
  const width = Math.max(512, Math.min(2048, Math.round(settings.imgWidth / 64) * 64));
  const height = Math.max(512, Math.min(2048, Math.round(settings.imgHeight / 64) * 64));
  const steps = isMedium ? 14 : Math.max(1, Math.min(50, settings.imgSteps));

  const naiSamplerMap: Record<string, string> = {
    euler_a: 'k_euler_ancestral',
    'Euler a': 'k_euler_ancestral',
    euler: 'k_euler',
    Euler: 'k_euler',
    dpmpp_2s_a: 'k_dpmpp_2s_ancestral',
    dpmpp_2m: 'k_dpmpp_2m',
    dpmpp_2m_sde: 'k_dpmpp_2m_sde',
    dpmpp_sde: 'k_dpmpp_sde',
  };
  const sampler =
    naiSamplerMap[settings.imgSampler] ||
    (settings.imgSampler.startsWith('k_') ? settings.imgSampler : 'k_euler_ancestral');

  const negText = (params.negativePrompt ?? settings.imgNegativePrompt).trim();
  const promptText = params.prompt.trim();

  const parameters: Record<string, unknown> = {
    params_version: isV5 ? 4 : 3,
    width,
    height,
    scale: settings.imgCfgScale,
    sampler,
    steps,
    n_samples: 1,
    ucPreset: 0,
    qualityToggle: true,
    seed: effectiveSeed,
    noise_schedule:
      settings.imgScheduler === 'karras' ||
      settings.imgScheduler === 'exponential' ||
      settings.imgScheduler === 'polyexponential'
        ? settings.imgScheduler
        : 'karras',
    negative_prompt: negText,
    v4_prompt: {
      caption: {
        base_caption: promptText,
        char_captions: [],
      },
      use_coords: false,
      use_order: true,
    },
    v4_negative_prompt: {
      caption: {
        base_caption: negText,
        char_captions: [],
      },
    },
  };

  let action = 'generate';
  if (params.initImageDataUrl) {
    action = 'img2img';
    parameters.image = stripDataUrlPrefix(params.initImageDataUrl);
    parameters.strength = settings.imgDenoisingStrength;
    parameters.noise = 0.0;
    parameters.extra_noise_seed = effectiveSeed;
  }

  const res = await resolveRemoteOrJsonCall({
    targetUrl,
    method: 'POST',
    token,
    extraHeaders: parseExtraHeadersJson(settings.customImageExtraHeadersJson),
    payload: {
      input: promptText,
      model,
      action,
      parameters,
    },
    expectBinary: true,
    timeoutMs: 180000,
    signal: params.signal,
  });

  if (!res.bytes || res.bytes.length === 0) {
    throw new Error('NovelAI 응답 데이터가 비어 있습니다.');
  }

  // NovelAI returns a PK ZIP archive (`0x50 0x4B`) containing image_0.png / image_0.webp
  if (res.bytes[0] === 0x50 && res.bytes[1] === 0x4b) {
    const archive = unzipSync(res.bytes);
    const firstKey = Object.keys(archive)[0];
    if (!firstKey || !archive[firstKey]) {
      throw new Error('NovelAI ZIP 응답에서 이미지를 찾을 수 없습니다.');
    }
    const imgBytes = archive[firstKey];
    const mime = detectImageMime(imgBytes);
    return {
      dataUrl: `data:${mime};base64,${uint8ToBase64(imgBytes)}`,
      seed: effectiveSeed,
      model,
      backend: 'novelai',
    };
  }

  // Direct PNG/WebP response (some reverse proxies unwrap the zip automatically)
  const mime = detectImageMime(res.bytes);
  return {
    dataUrl: `data:${mime};base64,${uint8ToBase64(res.bytes)}`,
    seed: effectiveSeed,
    model,
    backend: 'novelai',
  };
}

/**
 * 4. OpenAI Images Compatible (`/v1/images/generations` — OpenAI GPT Image 2.6, Together FLUX.2 / Qwen-Image 2.1 / Z-Image, xAI, Custom)
 */
async function generateViaOpenAiImages(
  rawUrl: string,
  modelName: string,
  token: string,
  extraHeaders: Record<string, string>,
  settings: EngineSettings,
  params: GenerateImageParams,
  backendTag: ImageBackendMode
): Promise<GenerateImageResult> {
  const clean = normalizeUrl(rawUrl);
  if (!clean) {
    throw new Error('이미지 생성 엔드포인트 URL을 입력해 주세요.');
  }
  const targetUrl = /\/images\/(generations|edits)$/i.test(clean)
    ? clean
    : /\/v\d+$/i.test(clean)
      ? `${clean}/images/generations`
      : `${clean}/v1/images/generations`;

  const usedSeed = resolveSeed(settings.imgSeed);
  const width = Math.max(256, Math.round(settings.imgWidth / 8) * 8);
  const height = Math.max(256, Math.round(settings.imgHeight / 8) * 8);
  const isOfficialOpenAi = targetUrl.toLowerCase().includes('api.openai.com');

  const payload: Record<string, unknown> = {
    prompt: params.prompt.trim(),
    n: 1,
    size: `${width}x${height}`,
    ...(modelName.trim() ? { model: modelName.trim() } : {}),
  };

  if (!isOfficialOpenAi) {
    // Open-weight & Together / SiliconFlow / sd.cpp / LocalAI extensions
    payload.width = width;
    payload.height = height;
    payload.steps = settings.imgSteps;
    payload.seed = usedSeed;
    payload.response_format = 'b64_json';
    if (params.negativePrompt ?? settings.imgNegativePrompt) {
      payload.negative_prompt = (params.negativePrompt ?? settings.imgNegativePrompt).trim();
    }
    if (params.initImageDataUrl) {
      payload.image_url = params.initImageDataUrl;
    }
  }

  const res = await resolveRemoteOrJsonCall({
    targetUrl,
    method: 'POST',
    token,
    extraHeaders,
    payload,
    timeoutMs: 180000,
    signal: params.signal,
  });

  const data = res.data as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const item = data?.data?.[0];
  if (!item) {
    throw new Error('이미지 API 응답에 data[0] 결과가 없습니다.');
  }

  let dataUrl = '';
  if (item.b64_json) {
    const bytes = base64ToUint8(item.b64_json);
    dataUrl = ensureDataUrl(item.b64_json, detectImageMime(bytes));
  } else if (item.url) {
    dataUrl = await fetchRemoteImageAsDataUrl(item.url, params.signal);
  } else {
    throw new Error('이미지 응답에서 b64_json 또는 url을 찾을 수 없습니다.');
  }

  return {
    dataUrl,
    seed: usedSeed,
    model: modelName || 'images/generations',
    backend: backendTag,
  };
}

/**
 * 5. Google Gemini / Imagen Native REST (`/v1beta/models/{model}:generateContent` or `:predict`)
 */
async function generateViaGeminiRest(
  rawBaseUrl: string,
  modelName: string,
  token: string,
  extraHeaders: Record<string, string>,
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  const cleanKey = sanitizeBearerToken(token);
  if (!cleanKey) {
    throw new Error('Google Gemini / Imagen API 키를 이미지 API 키 입력란에 입력해 주세요.');
  }
  const base = normalizeUrl(
    rawBaseUrl || 'https://generativelanguage.googleapis.com/v1beta'
  );
  const model = (modelName.trim() || 'gemini-3.1-flash-image-preview').replace(
    /^models\//,
    ''
  );
  const usedSeed = resolveSeed(settings.imgSeed);
  const aspectRatio = resolveAspectRatioString(settings.imgWidth, settings.imgHeight);

  if (model.toLowerCase().startsWith('imagen-')) {
    const targetUrl = `${base}/models/${model}:predict`;
    const res = await resolveRemoteOrJsonCall({
      targetUrl,
      method: 'POST',
      extraHeaders: {
        'x-goog-api-key': cleanKey,
        ...extraHeaders,
      },
      payload: {
        instances: [{ prompt: params.prompt.trim() }],
        parameters: {
          sampleCount: 1,
          aspectRatio,
        },
      },
      timeoutMs: 120000,
      signal: params.signal,
    });
    const pred = (
      res.data as {
        predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
      }
    )?.predictions?.[0];
    if (!pred?.bytesBase64Encoded) {
      throw new Error('Imagen API가 이미지를 반환하지 않았습니다.');
    }
    return {
      dataUrl: ensureDataUrl(pred.bytesBase64Encoded, pred.mimeType || 'image/png'),
      seed: usedSeed,
      model,
      backend: 'custom_api',
    };
  }

  const targetUrl = `${base}/models/${model}:generateContent`;
  const parts: Array<Record<string, unknown>> = [{ text: params.prompt.trim() }];
  if (params.initImageDataUrl) {
    const mimeMatch = params.initImageDataUrl.match(/^data:([^;]+);base64,/);
    parts.push({
      inlineData: {
        mimeType: mimeMatch?.[1] || 'image/png',
        data: stripDataUrlPrefix(params.initImageDataUrl),
      },
    });
  }

  const res = await resolveRemoteOrJsonCall({
    targetUrl,
    method: 'POST',
    extraHeaders: {
      'x-goog-api-key': cleanKey,
      ...extraHeaders,
    },
    payload: {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio },
      },
    },
    timeoutMs: 120000,
    signal: params.signal,
  });

  const cands = (
    res.data as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    }
  )?.candidates;
  const imgPart = cands?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!imgPart?.inlineData?.data) {
    throw new Error(`Gemini REST(${model}) 응답에서 이미지 데이터를 찾지 못했습니다.`);
  }
  return {
    dataUrl: ensureDataUrl(
      imgPart.inlineData.data,
      imgPart.inlineData.mimeType || 'image/png'
    ),
    seed: usedSeed,
    model,
    backend: 'custom_api',
  };
}

/**
 * 6. ComfyUI (`/prompt` + `/history/{id}` + `/view` — supports standard Checkpoint workflow & Custom API JSON)
 */
async function generateViaComfyUi(
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);
  const token = sanitizeBearerToken(settings.imageAccessToken);
  const usedSeed = resolveSeed(settings.imgSeed);
  const width = Math.max(256, Math.round(settings.imgWidth / 8) * 8);
  const height = Math.max(256, Math.round(settings.imgHeight / 8) * 8);
  const negText = (params.negativePrompt ?? settings.imgNegativePrompt).trim();

  let promptGraph: Record<string, unknown>;

  if (settings.comfyCustomWorkflowJson.trim()) {
    const rawTpl = settings.comfyCustomWorkflowJson
      .replace(/\{\{prompt\}\}/g, JSON.stringify(params.prompt.trim()).slice(1, -1))
      .replace(/\{\{negative_prompt\}\}/g, JSON.stringify(negText).slice(1, -1))
      .replace(/"\{\{seed\}\}"|\{\{seed\}\}/g, String(usedSeed))
      .replace(/"\{\{width\}\}"|\{\{width\}\}/g, String(width))
      .replace(/"\{\{height\}\}"|\{\{height\}\}/g, String(height))
      .replace(/"\{\{steps\}\}"|\{\{steps\}\}/g, String(settings.imgSteps))
      .replace(/"\{\{cfg\}\}"|\{\{cfg\}\}/g, String(settings.imgCfgScale));
    promptGraph = JSON.parse(rawTpl) as Record<string, unknown>;
  } else {
    let ckptName = settings.comfyModelName.trim();
    if (!ckptName) {
      const probe = await testImageBackendConnection(settings);
      if (probe.models && probe.models.length > 0) {
        ckptName = probe.models[0];
      } else {
        throw new Error(
          'ComfyUI 체크포인트 모델을 선택하거나 [연결 확인 · 모델 불러오기]를 먼저 실행해 주세요.'
        );
      }
    }

    const comfySamplerMap: Record<string, string> = {
      'Euler a': 'euler_ancestral',
      euler_a: 'euler_ancestral',
      Euler: 'euler',
      euler: 'euler',
      dpmpp_2m: 'dpmpp_2m',
      dpmpp_2m_sde: 'dpmpp_2m_sde',
      dpmpp_sde: 'dpmpp_sde',
      ddim: 'ddim',
      uni_pc: 'uni_pc',
    };
    const samplerName = comfySamplerMap[settings.imgSampler] || 'euler_ancestral';
    const scheduler =
      settings.imgScheduler && settings.imgScheduler !== 'automatic'
        ? settings.imgScheduler
        : 'normal';

    promptGraph = {
      '3': {
        inputs: {
          seed: usedSeed,
          steps: Math.max(1, settings.imgSteps),
          cfg: settings.imgCfgScale,
          sampler_name: samplerName,
          scheduler,
          denoise: 1,
          model: ['4', 0],
          positive: ['6', 0],
          negative: ['7', 0],
          latent_image: ['5', 0],
        },
        class_type: 'KSampler',
      },
      '4': {
        inputs: { ckpt_name: ckptName },
        class_type: 'CheckpointLoaderSimple',
      },
      '5': {
        inputs: { width, height, batch_size: 1 },
        class_type: 'EmptyLatentImage',
      },
      '6': {
        inputs: { text: params.prompt.trim(), clip: ['4', 1] },
        class_type: 'CLIPTextEncode',
      },
      '7': {
        inputs: { text: negText, clip: ['4', 1] },
        class_type: 'CLIPTextEncode',
      },
      '8': {
        inputs: { samples: ['3', 0], vae: ['4', 2] },
        class_type: 'VAEDecode',
      },
      '9': {
        inputs: { filename_prefix: 'KoraStudio', images: ['8', 0] },
        class_type: 'SaveImage',
      },
    };
  }

  const submitRes = await resolveRemoteOrJsonCall({
    targetUrl: `${base}/prompt`,
    method: 'POST',
    token,
    extraHeaders,
    payload: { prompt: promptGraph },
    timeoutMs: 30000,
    signal: params.signal,
  });

  const promptId = (submitRes.data as { prompt_id?: string })?.prompt_id;
  if (!promptId) {
    throw new Error('ComfyUI가 prompt_id를 반환하지 않았습니다.');
  }

  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if (params.signal?.aborted) throw createAbortError();
    await new Promise((r) => setTimeout(r, 1200));

    const histRes = await resolveRemoteOrJsonCall({
      targetUrl: `${base}/history/${promptId}`,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 15000,
      signal: params.signal,
    });

    const record = (
      histRes.data as Record<
        string,
        {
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
            timeoutMs: 45000,
            signal: params.signal,
          });
          if (viewRes.bytes && viewRes.bytes.length > 0) {
            const mime = detectImageMime(viewRes.bytes);
            return {
              dataUrl: `data:${mime};base64,${uint8ToBase64(viewRes.bytes)}`,
              seed: usedSeed,
              model: settings.comfyModelName || 'ComfyUI Workflow',
              backend: 'comfyui',
            };
          }
        }
      }
    }
  }

  throw new Error('ComfyUI 이미지 생성 대기 시간 초과 (240초)');
}

/**
 * Unified Image Generation Dispatcher across all 6 backends
 */
export async function generateStudioImage(
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  if (!params.prompt.trim()) {
    throw new Error('생성할 이미지 프롬프트를 입력해 주세요.');
  }

  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  switch (settings.imageBackend) {
    case 'sd_native':
      return generateViaSdApi(
        'http://127.0.0.1:8081',
        settings,
        params,
        'sd_native'
      );

    case 'openrouter': {
      const effectiveToken =
        sanitizeBearerToken(settings.imageAccessToken) ||
        sanitizeBearerToken(settings.llmAccessToken);
      return generateViaChatMultimodal(
        settings.openRouterImageBaseUrl || 'https://openrouter.ai/api/v1',
        settings.openRouterImageModel || 'google/gemini-nano-banana-2.1',
        effectiveToken,
        extraHeaders,
        settings,
        params,
        'openrouter'
      );
    }

    case 'novelai':
      return generateViaNovelAi(settings, params);

    case 'forge':
      return generateViaSdApi(
        settings.forgeBaseUrl || 'http://127.0.0.1:7860',
        settings,
        params,
        'forge',
        settings.imageAccessToken,
        extraHeaders
      );

    case 'comfyui':
      return generateViaComfyUi(settings, params);

    case 'custom_api': {
      const effectiveToken =
        sanitizeBearerToken(settings.imageAccessToken) ||
        sanitizeBearerToken(settings.llmAccessToken);
      const proto = settings.customImageApiProtocol || 'openai_images';
      if (proto === 'chat_multimodal') {
        return generateViaChatMultimodal(
          settings.customImageApiUrl,
          settings.customImageApiModel,
          effectiveToken,
          extraHeaders,
          settings,
          params,
          'custom_api'
        );
      }
      if (proto === 'sdapi') {
        return generateViaSdApi(
          settings.customImageApiUrl,
          settings,
          params,
          'custom_api',
          effectiveToken,
          extraHeaders
        );
      }
      if (proto === 'gemini_rest') {
        return generateViaGeminiRest(
          settings.customImageApiUrl,
          settings.customImageApiModel,
          effectiveToken,
          extraHeaders,
          settings,
          params
        );
      }
      return generateViaOpenAiImages(
        settings.customImageApiUrl,
        settings.customImageApiModel,
        effectiveToken,
        extraHeaders,
        settings,
        params,
        'custom_api'
      );
    }
  }
}

/**
 * Probes the active image backend and fetches available live models / checkpoints / samplers
 */
export async function testImageBackendConnection(
  settings: EngineSettings
): Promise<ImageBackendProbeResult> {
  const start = performance.now();
  const extraHeaders = parseExtraHeadersJson(settings.customImageExtraHeadersJson);

  try {
    if (settings.imageBackend === 'sd_native') {
      const res = await resolveRemoteOrJsonCall({
        targetUrl: 'http://127.0.0.1:8081/sdapi/v1/samplers',
        method: 'GET',
        timeoutMs: 8000,
      });
      const samplers = Array.isArray(res.data)
        ? (res.data as Array<{ name?: string }>)
            .map((s) => s.name || '')
            .filter(Boolean)
        : [];
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `온디바이스 stable-diffusion.cpp 연결됨 (127.0.0.1:8081 · 샘플러 ${samplers.length}개)`,
        samplers,
      };
    }

    if (settings.imageBackend === 'openrouter') {
      const modelsUrl = deriveModelsUrl(
        settings.openRouterImageBaseUrl || 'https://openrouter.ai/api/v1'
      );
      const token =
        sanitizeBearerToken(settings.imageAccessToken) ||
        sanitizeBearerToken(settings.llmAccessToken);
      const res = await resolveRemoteOrJsonCall({
        targetUrl: modelsUrl,
        method: 'GET',
        token,
        extraHeaders,
        timeoutMs: 12000,
      });
      const raw = res.data as {
        data?: Array<{
          id?: string;
          architecture?: { output_modalities?: string[] };
        }>;
      };
      const all = raw?.data || [];
      const imgModels = all
        .filter((m) => (m.architecture?.output_modalities || []).includes('image'))
        .map((m) => m.id || '')
        .filter(Boolean);
      const list =
        imgModels.length > 0
          ? imgModels
          : all.map((m) => m.id || '').filter(Boolean);
      return {
        ok: Boolean(token),
        latencyMs: Math.round(performance.now() - start),
        message: token
          ? `연결 확인됨 · 실시간 이미지 생성 모델 ${list.length}개 조회 완료`
          : `실시간 이미지 모델 ${list.length}개 조회됨 — 생성하려면 API 키(sk-or-v1-...)를 입력해 주세요.`,
        models: list,
      };
    }

    if (settings.imageBackend === 'novelai') {
      const token = sanitizeBearerToken(settings.imageAccessToken);
      if (!token) {
        return {
          ok: false,
          latencyMs: 0,
          message: 'NovelAI Persistent API 토큰(pst-...)을 입력해 주세요.',
          models: LATEST_NOVELAI_MODELS.map((m) => m.id),
        };
      }
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `NovelAI 토큰 확인됨 (${token.slice(0, 6)}... · V5 / V4.5 사용 가능)`,
        models: LATEST_NOVELAI_MODELS.map((m) => m.id),
      };
    }

    if (settings.imageBackend === 'forge') {
      const base = normalizeUrl(settings.forgeBaseUrl || 'http://127.0.0.1:7860').replace(
        /\/sdapi\/v1.*$/i,
        ''
      );
      const res = await resolveRemoteOrJsonCall({
        targetUrl: `${base}/sdapi/v1/sd-models`,
        method: 'GET',
        token: settings.imageAccessToken,
        extraHeaders,
        timeoutMs: 10000,
      });
      const models = Array.isArray(res.data)
        ? (res.data as Array<{ title?: string; model_name?: string }>)
            .map((m) => m.title || m.model_name || '')
            .filter(Boolean)
        : [];
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `SD WebUI / Forge 연결 성공 · 체크포인트 ${models.length}개 조회됨`,
        models,
      };
    }

    if (settings.imageBackend === 'comfyui') {
      const base = normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188');
      const res = await resolveRemoteOrJsonCall({
        targetUrl: `${base}/object_info/CheckpointLoaderSimple`,
        method: 'GET',
        token: settings.imageAccessToken,
        extraHeaders,
        timeoutMs: 10000,
      });
      const info = res.data as {
        CheckpointLoaderSimple?: {
          input?: { required?: { ckpt_name?: [string[]] } };
        };
      };
      const ckpts =
        info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `ComfyUI 연결 성공 · 체크포인트 ${ckpts.length}개 조회됨`,
        models: ckpts,
      };
    }

    // custom_api
    const customUrl = normalizeUrl(settings.customImageApiUrl);
    if (!customUrl) {
      return {
        ok: false,
        latencyMs: 0,
        message: '커스텀 API 엔드포인트 URL을 입력해 주세요.',
      };
    }
    const token =
      sanitizeBearerToken(settings.imageAccessToken) ||
      sanitizeBearerToken(settings.llmAccessToken);

    if (settings.customImageApiProtocol === 'sdapi') {
      const root = customUrl.replace(/\/sdapi\/v1.*$/i, '');
      const res = await resolveRemoteOrJsonCall({
        targetUrl: `${root}/sdapi/v1/sd-models`,
        method: 'GET',
        token,
        extraHeaders,
        timeoutMs: 12000,
      });
      const models = Array.isArray(res.data)
        ? (res.data as Array<{ title?: string; model_name?: string }>)
            .map((m) => m.title || m.model_name || '')
            .filter(Boolean)
        : [];
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `커스텀 SDAPI 연결 성공 · 모델 ${models.length}개`,
        models,
      };
    }

    if (settings.customImageApiProtocol === 'gemini_rest') {
      const base = customUrl || 'https://generativelanguage.googleapis.com/v1beta';
      const res = await resolveRemoteOrJsonCall({
        targetUrl: `${base}/models`,
        method: 'GET',
        extraHeaders: {
          ...(token ? { 'x-goog-api-key': token } : {}),
          ...extraHeaders,
        },
        timeoutMs: 12000,
      });
      const models = (
        (res.data as { models?: Array<{ name?: string }> })?.models || []
      )
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter((n) => /image|imagen/i.test(n));
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `Gemini / Imagen 엔드포인트 연결됨 · 이미지 모델 ${models.length}개`,
        models,
      };
    }

    const modelsUrl = deriveModelsUrl(
      customUrl.replace(/\/images\/(generations|edits)$/i, '')
    );
    const res = await resolveRemoteOrJsonCall({
      targetUrl: modelsUrl,
      method: 'GET',
      token,
      extraHeaders,
      timeoutMs: 12000,
    });
    const raw = res.data as { data?: Array<{ id?: string }> };
    const models = (raw?.data || []).map((m) => m.id || '').filter(Boolean);
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `커스텀 API 연결 성공 · 모델 ${models.length}개 조회됨`,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `연결 확인 실패 (${err instanceof Error ? err.message : '응답 없음'})`,
    };
  }
}

/**
 * Uses the user's active shared LLM (OpenRouter / Custom API / On-Device llama.cpp / LiteRT-LM)
 * to convert Korean natural prompts into English Danbooru tags or natural diffusion prompts.
 */
export async function enhanceImagePromptWithLlm(
  settings: EngineSettings,
  rawPrompt: string,
  style: 'natural' | 'danbooru'
): Promise<string> {
  const systemInstruction =
    style === 'danbooru'
      ? 'You are an expert anime/illustration prompt engineer for NovelAI Diffusion V5, Illustrious XL, and NoobAI. Convert the user input into clean, comma-separated English Danbooru tags (subject, appearance, outfit, pose, camera angle, background, lighting, quality tags). Output ONLY the comma-separated English tags with zero commentary.'
      : 'You are an expert visual prompt director for 2026 diffusion models (FLUX.2, Nano Banana 2.1, GPT-5.4 Image, Qwen-Image 2.1, Z-Image Turbo). Translate and enrich the user input into a concise, vivid English visual description covering subject, composition, lighting, atmosphere, and texture. Output ONLY the English prompt with zero commentary.';

  const res = await sendLocalLlmChat(settings, systemInstruction, [
    { role: 'user', content: rawPrompt.trim() },
  ]);
  return res.text.replace(/^["'`]+|["'`]+$/g, '').trim();
}
