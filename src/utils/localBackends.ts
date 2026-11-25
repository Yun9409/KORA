import type { EngineSettings } from '../types/studio';
import { isNativeAndroidApp, KoraOnDevice } from './nativeBridge';

export interface BackendConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
}

export function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function deriveChatCompletionsUrl(rawUrl: string): string {
  const clean = normalizeUrl(rawUrl);
  if (!clean) return 'http://127.0.0.1:8080/v1/chat/completions';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/completions$/i.test(clean)) return clean;
  if (/\/models$/i.test(clean)) return clean.replace(/\/models$/i, '/chat/completions');
  if (/\/v\d+$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function deriveModelsUrl(rawUrl: string): string {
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

function createAbortError(): Error {
  const err = new Error('생성이 중단되었습니다.');
  err.name = 'AbortError';
  return err;
}

/**
 * CapacitorHttp's patched fetch on Android can reject AbortSignal.timeout().
 * Supports external AbortSignal cancellation on BOTH Web and Android APK.
 */
async function safeFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 15000,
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
        () => reject(new Error(`요청 시간 초과 (${Math.round(timeoutMs / 1000)}초)`)),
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
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function buildDirectRemoteHeaders(
  endpointUrl: string,
  token?: string
): Record<string, string> {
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
 * Tests any OpenAI-compatible LLM endpoint (OpenRouter, local llama.cpp, Ollama, LM Studio, custom HTTPS)
 * and fetches the live model list.
 */
export async function testLocalLlmConnection(
  baseUrl: string,
  accessToken?: string
): Promise<BackendConnectionResult> {
  const cleanBase = normalizeUrl(baseUrl);
  if (!cleanBase) {
    return {
      ok: false,
      latencyMs: 0,
      message: 'API 엔드포인트 URL을 먼저 입력해 주세요 (예: https://openrouter.ai/api/v1).',
    };
  }
  const modelsUrl = deriveModelsUrl(cleanBase);
  const start = performance.now();
  const isLocal = isLocalOrLanUrl(modelsUrl);
  const directMode = isLocal || isNativeAndroidApp();

  try {
    let models: string[] = [];

    if (directMode) {
      const headers = buildDirectRemoteHeaders(modelsUrl, accessToken);
      const res = await safeFetch(modelsUrl, { method: 'GET', headers }, 15000);
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`);
      }
      const data = (await res.json()) as {
        data?: Array<{ id?: string; name?: string }>;
        models?: Array<{ name?: string; id?: string }>;
      };
      if (Array.isArray(data.data)) {
        models = data.data.map((m) => m.id || m.name || '').filter(Boolean);
      } else if (Array.isArray(data.models)) {
        models = data.models.map((m) => m.name || m.id || '').filter(Boolean);
      }
    } else {
      const res = await safeFetch(
        '/api/llm/models',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modelsUrl,
            token: accessToken?.trim() || '',
          }),
        },
        15000
      );
      const data = (await res.json()) as { models?: string[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      models = data.models || [];
    }

    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `연결 성공 · 사용 가능한 모델 ${models.length}개를 불러왔습니다.`,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `연결 실패 (${err instanceof Error ? err.message : '응답 없음'})`,
    };
  }
}

/**
 * Unified chat sender supporting ALL 3 real runtimes + AbortSignal cancellation:
 * 1) litert_native -> Google AI Edge LiteRT-LM (.litertlm / .task) inside Android app
 * 2) llama_native  -> Embedded llama.cpp server (127.0.0.1:8080/v1) inside Android app
 * 3) api           -> OpenRouter or any OpenAI-compatible HTTP endpoint
 */
export async function sendLocalLlmChat(
  settings: EngineSettings,
  systemInstruction: string,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  // 1. Native Google AI Edge LiteRT-LM (.litertlm)
  if (settings.activeLlmRuntime === 'litert_native') {
    if (!isNativeAndroidApp()) {
      throw new Error('LiteRT-LM (.litertlm) 온디바이스 추론은 Android APK에서만 실행됩니다.');
    }
    const res = await new Promise<{ text: string; model: string; backend: string }>(
      (resolve, reject) => {
        const onAbort = () => {
          void KoraOnDevice.cancelLiteRtChat().catch(() => undefined);
          reject(createAbortError());
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        KoraOnDevice.chatLiteRt({
          systemInstruction,
          messages,
          temperature: settings.temperature,
          topP: settings.topP,
          topK: settings.topK,
        })
          .then((result) => {
            if (signal) signal.removeEventListener('abort', onAbort);
            if (signal?.aborted) {
              reject(createAbortError());
            } else {
              resolve(result);
            }
          })
          .catch((err) => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(err);
          });
      }
    );
    return {
      text: res.text || '',
      model: `${res.model} (LiteRT ${res.backend})`,
    };
  }

  // 2. Embedded llama.cpp (127.0.0.1:8080/v1) OR External API (OpenRouter / Custom)
  const targetBaseUrl =
    settings.activeLlmRuntime === 'llama_native'
      ? 'http://127.0.0.1:8080/v1'
      : settings.llmBaseUrl.trim();

  if (!targetBaseUrl) {
    throw new Error(
      '연결된 모델이 없습니다. 상단 모델 선택에서 로컬 모델(.gguf / .litertlm)을 실행하거나 설정에서 OpenRouter API를 연결해 주세요.'
    );
  }

  const completionsUrl = deriveChatCompletionsUrl(targetBaseUrl);
  const stopList = settings.stopStrings
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const isLocal = isLocalOrLanUrl(completionsUrl);
  const directMode = isLocal || isNativeAndroidApp();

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
    ...(isLocal
      ? {
          top_k: settings.topK,
          min_p: settings.minP,
          repeat_penalty: settings.repeatPenalty,
          repeat_last_n: settings.repeatPenaltyRange,
        }
      : {}),
  };

  if (directMode) {
    const headers = buildDirectRemoteHeaders(
      completionsUrl,
      settings.activeLlmRuntime === 'llama_native' ? undefined : settings.llmAccessToken
    );
    const res = await safeFetch(
      completionsUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      },
      120000,
      signal
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
    }
    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const text = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
    return {
      text,
      model:
        settings.activeLlmRuntime === 'llama_native'
          ? `${settings.llmModelName || data.model || 'llama.cpp'} (로컬 GGUF)`
          : data.model || settings.llmModelName,
    };
  }

  // Web preview remote HTTPS via Express proxy
  const res = await safeFetch(
    '/api/llm/chat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        completionsUrl,
        token: settings.llmAccessToken?.trim() || '',
        payload: body,
      }),
    },
    60000,
    signal
  );
  const data = (await res.json()) as { text?: string; model?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `원격 LLM API 오류 (HTTP ${res.status})`);
  }
  return {
    text: data.text ?? '',
    model: data.model || settings.llmModelName,
  };
}
