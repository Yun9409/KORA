import express from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '25mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    freeChatAvailable: Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ),
  });
});

// Live HuggingFace Model Hub search proxy (avoids browser CORS issues)
app.get('/api/hub/huggingface', async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim() : '';
    const mirror = typeof req.query.mirror === 'string' ? req.query.mirror : 'huggingface';
    const limit = Math.min(Math.max(Number(req.query.limit) || 18, 1), 30);

    const searchTerms = [query, format && format !== 'all' ? format : '']
      .filter(Boolean)
      .join(' ')
      .trim();

    const params = new URLSearchParams({
      sort: 'downloads',
      direction: '-1',
      limit: String(limit),
      full: 'true',
    });
    if (searchTerms) {
      params.set('search', searchTerms);
    }

    const headerToken =
      typeof req.headers['x-hub-token'] === 'string' ? req.headers['x-hub-token'].trim() : '';
    const hfToken = headerToken || process.env.HF_TOKEN || '';

    const upstreamBase =
      mirror === 'hf-mirror' ? 'https://hf-mirror.com' : 'https://huggingface.co';
    const hfHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'KoraStudio-ModelHub/1.0',
    };
    if (hfToken) {
      hfHeaders.Authorization = `Bearer ${hfToken}`;
    }
    const response = await fetch(
      `https://huggingface.co/api/models?${params.toString()}`,
      {
        headers: hfHeaders,
        signal: AbortSignal.timeout(12000),
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({
        error: `HuggingFace API 오류 (${response.status})`,
      });
    }

    const rawModels = (await response.json()) as Array<{
      id?: string;
      modelId?: string;
      author?: string;
      downloads?: number;
      likes?: number;
      tags?: string[];
      pipeline_tag?: string;
      lastModified?: string;
      siblings?: Array<{ rfilename?: string; size?: number }>;
    }>;

    const items = rawModels.map((m) => {
      const repoId = m.id || m.modelId || '';
      const files = (m.siblings || [])
        .filter((f) => {
          const name = (f.rfilename || '').toLowerCase();
          return (
            name.endsWith('.gguf') ||
            name.endsWith('.safetensors') ||
            name.endsWith('.tflite') ||
            name.endsWith('.litertlm') ||
            name.endsWith('.task') ||
            name.endsWith('.bin') ||
            name.endsWith('.qnn')
          );
        })
        .slice(0, 8)
        .map((f) => ({
          filename: f.rfilename || '',
          sizeBytes: typeof f.size === 'number' ? f.size : null,
          downloadUrl: `${upstreamBase}/${repoId}/resolve/main/${encodeURIComponent(
            f.rfilename || ''
          ).replace(/%2F/g, '/')}`,
        }));

      const tags = m.tags || [];
      const lowerRepo = `${repoId} ${tags.join(' ')}`.toLowerCase();
      let detectedFormat: 'gguf' | 'safetensors' | 'litert' | 'qnn' = 'safetensors';
      if (lowerRepo.includes('gguf') || files.some((f) => f.filename.toLowerCase().endsWith('.gguf'))) {
        detectedFormat = 'gguf';
      } else if (
        lowerRepo.includes('litert') ||
        lowerRepo.includes('tflite') ||
        files.some((f) => f.filename.toLowerCase().endsWith('.litertlm') || f.filename.toLowerCase().endsWith('.tflite'))
      ) {
        detectedFormat = 'litert';
      } else if (lowerRepo.includes('qnn') || lowerRepo.includes('qualcomm')) {
        detectedFormat = 'qnn';
      }

      return {
        id: repoId,
        source: 'huggingface' as const,
        name: repoId.split('/').pop() || repoId,
        author: m.author || repoId.split('/')[0] || 'unknown',
        downloads: m.downloads ?? 0,
        likes: m.likes ?? 0,
        pipelineTag: m.pipeline_tag || 'model',
        detectedFormat,
        tags: tags.slice(0, 6),
        updatedAt: m.lastModified || null,
        repoUrl: `${upstreamBase}/${repoId}`,
        files,
      };
    });

    res.json({ items, mirror: upstreamBase });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'HuggingFace 검색에 실패했습니다.';
    res.status(502).json({ error: message });
  }
});

// Live Civitai Model Hub search proxy
app.get('/api/hub/civitai', async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const baseModel = typeof req.query.baseModel === 'string' ? req.query.baseModel.trim() : '';
    const nsfw = req.query.nsfw === 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 18, 1), 24);

    const params = new URLSearchParams({
      limit: String(limit),
      sort: 'Most Downloaded',
      nsfw: nsfw ? 'true' : 'false',
    });
    if (query) params.set('query', query);
    if (type && type !== 'all') params.set('types', type);
    if (baseModel && baseModel !== 'all') params.set('baseModels', baseModel);

    const civHeaderToken =
      typeof req.headers['x-hub-token'] === 'string' ? req.headers['x-hub-token'].trim() : '';
    const civToken = civHeaderToken || process.env.CIVITAI_TOKEN || '';
    const civHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'KoraStudio-ModelHub/1.0',
    };
    if (civToken) {
      civHeaders.Authorization = `Bearer ${civToken}`;
    }

    const response = await fetch(`https://civitai.com/api/v1/models?${params.toString()}`, {
      headers: civHeaders,
      signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) {
      return res.status(response.status).json({
        error: `Civitai API 오류 (${response.status})`,
      });
    }

    const data = (await response.json()) as {
      items?: Array<{
        id: number;
        name: string;
        type: string;
        creator?: { username?: string };
        stats?: { downloadCount?: number; thumbsUpCount?: number };
        tags?: string[];
        modelVersions?: Array<{
          id: number;
          name: string;
          baseModel?: string;
          trainedWords?: string[];
          files?: Array<{
            name: string;
            sizeKB?: number;
            downloadUrl?: string;
            metadata?: { format?: string; fp?: string; size?: string };
          }>;
          images?: Array<{ url?: string; nsfwLevel?: number }>;
        }>;
      }>;
    };

    const items = (data.items || []).map((m) => {
      const latest = m.modelVersions?.[0];
      const files = (latest?.files || []).slice(0, 4).map((f) => ({
        filename: f.name,
        sizeBytes: typeof f.sizeKB === 'number' ? Math.round(f.sizeKB * 1024) : null,
        downloadUrl: f.downloadUrl || `https://civitai.com/api/download/models/${latest?.id || m.id}`,
        format: f.metadata?.format || 'SafeTensor',
        fp: f.metadata?.fp || '',
      }));

      const safeImage = latest?.images?.find((img) => !img.nsfwLevel || img.nsfwLevel <= (nsfw ? 16 : 2));

      return {
        id: `civitai-${m.id}`,
        source: 'civitai' as const,
        name: m.name,
        author: m.creator?.username || 'Civitai Creator',
        modelType: m.type,
        baseModel: latest?.baseModel || 'Unknown',
        versionName: latest?.name || '',
        trainedWords: latest?.trainedWords?.slice(0, 6) || [],
        downloads: m.stats?.downloadCount ?? 0,
        likes: m.stats?.thumbsUpCount ?? 0,
        tags: (m.tags || []).slice(0, 6),
        previewUrl: safeImage?.url || null,
        repoUrl: `https://civitai.com/models/${m.id}`,
        files,
      };
    });

    res.json({ items });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Civitai 검색에 실패했습니다.';
    res.status(502).json({ error: message });
  }
});

// Optional built-in free-tier Gemini chat route (gemini-4-hydrogen only, server-side)
app.post('/api/chat/gemini', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error:
          '내장 무료 채팅 백엔드가 구성되지 않았습니다. 설정에서 로컬 llama.cpp / Ollama 엔드포인트를 연결해 주세요.',
      });
    }

    const { systemInstruction, messages } = req.body as {
      systemInstruction?: string;
      messages?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: '전송할 메시지가 비어 있습니다.' });
    }

    const contents = messages
      .filter((m) => m.role !== 'system' && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: systemInstruction ? { systemInstruction } : undefined,
    });

    res.json({
      text: response.text ?? '',
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '응답 생성 중 오류가 발생했습니다.';
    res.status(500).json({ error: message });
  }
});

// Optional prompt enhancement / Korean -> Danbooru tag translation using free-tier gemini-4-hydrogen
app.post('/api/prompt/enhance', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: '프롬프트 자동 보정을 위해 로컬 LLM 엔드포인트 또는 내장 무료 엔진이 필요합니다.',
      });
    }
    const { prompt, style } = req.body as { prompt?: string; style?: string };
    if (!prompt?.trim()) {
      return res.status(400).json({ error: '프롬프트를 입력해 주세요.' });
    }

    const modeHint =
      style === 'danbooru'
        ? 'Convert the user prompt into clean comma-separated Danbooru / SDXL / MOSS English tags. Return ONLY the tag list without explanation.'
        : 'Expand and refine the user prompt into a vivid English diffusion prompt suitable for Flux, Krea, MOSS, or Wan 2.2. Return ONLY the refined English prompt without explanation.';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction: modeHint,
      },
    });

    res.json({ enhanced: (response.text ?? '').trim() });
  } catch (err) {
    const message = err instanceof Error ? err.message : '프롬프트 변환 오류';
    res.status(500).json({ error: message });
  }
});

// Strict URL validation for remote HTTPS OpenAI-compatible API proxy (blocks loopback, private & metadata ranges)
function validatePublicHttpsUrl(rawUrl: string): URL {
  let candidate = (rawUrl || '').trim();
  if (candidate && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('올바른 엔드포인트 주소를 입력해 주세요.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('원격 프록시는 HTTPS 주소만 허용됩니다. 로컬 주소는 기기에서 직접 연결됩니다.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host.startsWith('[') ||
    host.includes(':')
  ) {
    throw new Error('허용되지 않는 호스트 주소입니다.');
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    const isBlocked =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127);
    if (isBlocked) {
      throw new Error('내부/사설 IP 주소는 원격 프록시로 호출할 수 없습니다.');
    }
  }
  return parsed;
}

function sanitizeSafeExtraHeaders(raw?: Record<string, unknown>): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const blocked = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanK = k.trim();
    if (!cleanK || blocked.has(cleanK.toLowerCase())) continue;
    if (typeof v === 'string' && !/[\r\n]/.test(v)) {
      out[cleanK] = v;
    }
  }
  return out;
}

function buildRemoteHeaders(
  parsedUrl: URL,
  token?: string,
  extraHeaders?: Record<string, unknown>
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'KoraStudio/1.0',
  };
  const resolvedToken =
    token?.trim() ||
    (parsedUrl.hostname.endsWith('openrouter.ai') ? process.env.OPENROUTER_API_KEY || '' : '');
  if (resolvedToken) {
    headers.Authorization = `Bearer ${resolvedToken}`;
  }
  if (parsedUrl.hostname.endsWith('openrouter.ai')) {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://kora-studio.local';
    headers['X-Title'] = 'Kora Studio';
  }
  Object.assign(headers, sanitizeSafeExtraHeaders(extraHeaders));
  return headers;
}

// Remote OpenAI-compatible / OpenRouter model list fetcher
app.post('/api/llm/models', async (req, res) => {
  try {
    const { modelsUrl, token, extraHeaders } = req.body as {
      modelsUrl?: string;
      token?: string;
      extraHeaders?: Record<string, unknown>;
    };
    if (!modelsUrl || typeof modelsUrl !== 'string') {
      return res.status(400).json({ error: '모델 목록 조회 URL이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(modelsUrl);
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      headers: buildRemoteHeaders(parsed, token, extraHeaders),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return res.status(response.status).json({
        error: `원격 API 오류 (${response.status}): ${errText.slice(0, 180)}`,
      });
    }
    const data = (await response.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        architecture?: { output_modalities?: string[] };
      }>;
    };
    const models = (data.data || []).map((m) => m.id || '').filter(Boolean);
    res.json({ models, rawData: data.data || [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : '원격 모델 목록 조회에 실패했습니다.';
    res.status(502).json({ error: message });
  }
});

// Remote OpenAI-compatible / OpenRouter chat completions proxy
app.post('/api/llm/chat', async (req, res) => {
  try {
    const { completionsUrl, token, extraHeaders, payload } = req.body as {
      completionsUrl?: string;
      token?: string;
      extraHeaders?: Record<string, unknown>;
      payload?: Record<string, unknown>;
    };
    if (!completionsUrl || typeof completionsUrl !== 'string' || !payload) {
      return res.status(400).json({ error: '엔드포인트 URL과 요청 본문이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(completionsUrl);
    const response = await fetch(parsed.toString(), {
      method: 'POST',
      headers: buildRemoteHeaders(parsed, token, extraHeaders),
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return res.status(response.status).json({
        error: `원격 채팅 API 오류 (${response.status}): ${errText.slice(0, 220)}`,
      });
    }
    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    res.json({
      text: data.choices?.[0]?.message?.content ?? '',
      model: data.model || String(payload.model || 'remote-llm'),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '원격 채팅 호출 중 오류가 발생했습니다.';
    res.status(502).json({ error: message });
  }
});

// Remote HTTPS Image Generation Proxy (supports OpenRouter, NovelAI V5/V4.5 binary ZIP, OpenAI Images, Gemini REST, Custom HTTPS APIs)
app.post('/api/image/proxy', async (req, res) => {
  try {
    const {
      targetUrl,
      method = 'POST',
      token,
      extraHeaders,
      payload,
      expectBinary,
    } = req.body as {
      targetUrl?: string;
      method?: 'GET' | 'POST';
      token?: string;
      extraHeaders?: Record<string, unknown>;
      payload?: Record<string, unknown>;
      expectBinary?: boolean;
    };
    if (!targetUrl || typeof targetUrl !== 'string') {
      return res.status(400).json({ error: '이미지 API 엔드포인트 URL이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(targetUrl);
    const headers = buildRemoteHeaders(parsed, token, extraHeaders);
    if (expectBinary) {
      headers.Accept = '*/*';
    }
    const upperMethod = method === 'GET' ? 'GET' : 'POST';
    const response = await fetch(parsed.toString(), {
      method: upperMethod,
      headers,
      body: upperMethod === 'POST' && payload ? JSON.stringify(payload) : undefined,
      redirect: 'follow',
      signal: AbortSignal.timeout(1_800_000),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return res.status(response.status).json({
        error: `이미지 API 오류 (HTTP ${response.status}): ${errText.slice(0, 240)}`,
      });
    }
    const contentType = response.headers.get('content-type') || '';
    if (
      expectBinary ||
      contentType.includes('zip') ||
      contentType.includes('octet-stream') ||
      contentType.startsWith('image/')
    ) {
      const arrayBuf = await response.arrayBuffer();
      const base64 = Buffer.from(arrayBuf).toString('base64');
      return res.json({
        isBinary: true,
        contentType,
        base64,
      });
    }
    const jsonData = await response.json();
    res.json({ isBinary: false, contentType, data: jsonData });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : '원격 이미지 API 호출 중 오류가 발생했습니다.';
    res.status(502).json({ error: message });
  }
});

// Direct Android APK status & download route (served from /releases/KoraStudio-debug.apk outside dist/public)
const APK_RELEASE_PATH = path.resolve(__dirname, 'releases', 'KoraStudio-debug.apk');

app.get('/api/apk/status', (_req, res) => {
  try {
    if (!fs.existsSync(APK_RELEASE_PATH)) {
      return res.json({ available: false, sizeBytes: 0, updatedAt: null });
    }
    const stat = fs.statSync(APK_RELEASE_PATH);
    res.json({
      available: true,
      filename: 'KoraStudio.apk',
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    });
  } catch {
    res.json({ available: false, sizeBytes: 0, updatedAt: null });
  }
});

app.get('/api/apk/download', (_req, res) => {
  if (!fs.existsSync(APK_RELEASE_PATH)) {
    return res.status(404).json({ error: '아직 빌드된 APK 파일이 없습니다.' });
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="KoraStudio.apk"');
  res.sendFile(APK_RELEASE_PATH);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kora Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
