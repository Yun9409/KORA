import type { EngineSettings } from '../types/studio';
import {
  getLocalLlmAuthPort,
  getLocalLlmAuthToken,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
} from './nativeBridge';
import {
  buildNormalizedRemoteSamplingPayload,
  normalizeMinP,
  normalizePenalty,
  normalizeRepetitionPenalty,
  normalizeTemperature,
  normalizeTopP,
} from './presetUtils';
import {
  getActiveAiCoreRuntimeInfo,
  getActiveLlamaRuntimeInfo,
  getActiveLiteRtRuntimeInfo,
  getEffectiveContextSizeForRuntime,
  registerActiveLocalLlmController,
  unregisterActiveLocalLlmController,
} from './onDeviceLifecycle';
import { sanitizeOptionalMlKitSessionId } from './mlKitGenAiService';

export type AiCoreErrorCode =
  | 'BACKGROUND_USE_BLOCKED'
  | 'BUSY'
  | 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED'
  | 'SAFETY'
  | 'UNAVAILABLE'
  | 'REQUEST_TOO_LARGE'
  | 'NOT_ENOUGH_DISK_SPACE'
  | 'CANCELLED'
  | 'RESPONSE_ERROR'
  | 'INVALID_INPUT_IMAGE'
  | 'UNKNOWN';

export class AiCoreError extends Error {
  readonly code: AiCoreErrorCode;
  constructor(code: AiCoreErrorCode, message: string) {
    super(message);
    this.name = 'AiCoreError';
    this.code = code;
  }
}

export function extractAiCoreErrorCode(err: unknown): AiCoreErrorCode {
  if (err instanceof AiCoreError) return err.code;
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toUpperCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (rawCode === 'BACKGROUND_USE_BLOCKED' || msg.includes('포그라운드') || msg.includes('background_use_blocked')) {
    return 'BACKGROUND_USE_BLOCKED';
  }
  if (rawCode === 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED' || msg.includes('배터리 사용 할당량') || msg.includes('quota')) {
    return 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED';
  }
  if (rawCode === 'BUSY' || msg.includes('다른 요청을 처리 중') || msg.includes('busy')) {
    return 'BUSY';
  }
  if (rawCode === 'SAFETY' || msg.includes('안전 필터') || msg.includes('safety')) {
    return 'SAFETY';
  }
  if (rawCode === 'REQUEST_TOO_LARGE' || msg.includes('토큰 한도') || msg.includes('request_too_large')) {
    return 'REQUEST_TOO_LARGE';
  }
  if (rawCode === 'NOT_ENOUGH_DISK_SPACE' || msg.includes('저장 공간')) {
    return 'NOT_ENOUGH_DISK_SPACE';
  }
  if (rawCode === 'CANCELLED' || (err instanceof Error && err.name === 'AbortError')) {
    return 'CANCELLED';
  }
  if (
    rawCode === 'UNAVAILABLE' ||
    msg.includes('사용할 수 없습니다') ||
    msg.includes('다운로드되지 않았습니다') ||
    msg.includes('aicore')
  ) {
    return 'UNAVAILABLE';
  }
  if (rawCode === 'INVALID_INPUT_IMAGE') return 'INVALID_INPUT_IMAGE';
  if (rawCode === 'RESPONSE_ERROR') return 'RESPONSE_ERROR';
  return 'UNKNOWN';
}

export interface BackendConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
}

const httpPreferredOrigins = new Set<string>();
const httpsPreferredOrigins = new Set<string>();

export function clearRuntimeHttpCache(): void {
  httpPreferredOrigins.clear();
  httpsPreferredOrigins.clear();
}

const STRICT_HTTPS_HOSTS = [
  'openrouter.ai',
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'image.novelai.net',
  'api.novelai.net',
  'api.anthropic.com',
  'api.x.ai',
  'api.together.xyz',
  'api.deepseek.com',
  'api.groq.com',
  'huggingface.co',
  'civitai.com',
  'github.com',
  'api.github.com',
];

function looksLikePrivateOrPlainHttpTarget(hostAndPath: string): boolean {
  const hostPort = hostAndPath.split('/')[0].trim().toLowerCase();
  const host = hostPort.replace(/:\d+$/, '');
  const portMatch = hostPort.match(/:(\d{2,5})$/);
  const port = portMatch ? Number(portMatch[1]) : null;

  if (port === 443) return false;
  if (port !== null && port !== 80) {
    // Explicit non-443 custom port (8188, 7860, 8080, 11434, 1234, 5000, etc.) -> plain HTTP by default
    return true;
  }

  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.home') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  );
}

/**
 * Smart protocol-less URL normalizer:
 * - Works cleanly even if the user omits `http://` or `https://`
 * - LAN / Tailscale / loopback / raw IPv4 / custom ports (:8188, :7860, :11434...) -> `http://`
 * - Public domains (openrouter.ai, api.openai.com, *.trycloudflare.com, *.ts.net) -> `https://`
 */
export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL((url || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeUrl(url: string): string {
  let trimmed = (url || '').trim().replace(/\s+/g, '').replace(/\/+$/, '');
  if (!trimmed) return '';
  // Fix accidental double scheme typos like "https://http://100.x.x.x:8188"
  trimmed = trimmed.replace(/^(https?:\/\/)+(https?:\/\/)/i, '$2');
  const candidate = !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? `${looksLikePrivateOrPlainHttpTarget(trimmed) ? 'http' : 'https'}://${trimmed}`
    : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return candidate;
  } catch {
    return '';
  }
}

export function isPrivateOrLocalCleartextAllowed(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const h = parsed.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '[::1]' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      h.endsWith('.lan') ||
      h.endsWith('.home') ||
      h.endsWith('.home.arpa') ||
      h.endsWith('.internal') ||
      h.endsWith('.ts.net')
    ) {
      return true;
    }
    const parts = h.split('.');
    if (parts.length === 4) {
      const a = Number(parts[0]);
      const b = Number(parts[1]);
      const c = Number(parts[2]);
      const d = Number(parts[3]);
      if (
        [a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)
      ) {
        return false;
      }
      if (a === 10 || a === 127) return true;
      if (a === 192 && b === 168) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function canDowngradeToHttp(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return isPrivateOrLocalCleartextAllowed(rawUrl);
  } catch {
    return false;
  }
}

export function canUpgradeToHttps(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isTlsProtocolMismatchError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('unable to parse tls packet header') ||
    msg.includes('wrong_version_number') ||
    msg.includes('wrong version number') ||
    msg.includes('not an ssl/tls record') ||
    msg.includes('err_ssl_protocol_error') ||
    msg.includes('sslhandshakeexception') ||
    msg.includes('sslexception') ||
    msg.includes('tls handshake') ||
    msg.includes('err_ssl')
  );
}

export function isPlainHttpNetworkFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('empty_response') ||
    msg.includes('cleartext') ||
    msg.includes('plain http request was sent to https') ||
    msg.includes('sent an http request to an https')
  );
}

export async function isPlainHttpToHttpsPortResponse(res: Response): Promise<boolean> {
  if (res.status === 497) return true;
  if (res.status !== 400) return false;
  try {
    const snippet = (await res.clone().text()).slice(0, 512).toLowerCase();
    return (
      snippet.includes('plain http request was sent to https') ||
      snippet.includes('sent an http request to an https') ||
      snippet.includes('speaking plain http to an ssl-enabled server')
    );
  } catch {
    return false;
  }
}

export function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const h = parsed.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function isKoraLocalLlmLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const h = parsed.hostname.toLowerCase();
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '::1' && h !== '[::1]') return false;
    const expectedPort = String(getLocalLlmAuthPort() || 8080);
    const actualPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    return actualPort === expectedPort;
  } catch {
    return false;
  }
}

export function getNativeWebViewFetch(): typeof fetch | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { CapacitorWebFetch?: typeof fetch };
  return typeof w.CapacitorWebFetch === 'function' ? w.CapacitorWebFetch.bind(window) : null;
}

export function resolveEffectiveHttpUrl(rawUrl: string): string {
  try {
    const parsed = new URL(normalizeUrl(rawUrl));
    const hostKey = parsed.host.toLowerCase();
    if (parsed.protocol === 'https:' && httpPreferredOrigins.has(hostKey)) {
      parsed.protocol = 'http:';
      return parsed.toString();
    }
    if (parsed.protocol === 'http:' && httpsPreferredOrigins.has(hostKey)) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function buildHttpFallbackUrl(rawUrl: string): string | null {
  if (!canDowngradeToHttp(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    parsed.protocol = 'http:';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildHttpsUpgradeUrl(rawUrl: string): string | null {
  if (!canUpgradeToHttps(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function recordHttpFallbackForOrigin(rawUrl: string): string | null {
  if (!canDowngradeToHttp(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    const hostKey = parsed.host.toLowerCase();
    httpsPreferredOrigins.delete(hostKey);
    httpPreferredOrigins.add(hostKey);
    parsed.protocol = 'http:';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function recordHttpsUpgradeForOrigin(rawUrl: string): string | null {
  if (!canUpgradeToHttps(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    const hostKey = parsed.host.toLowerCase();
    httpPreferredOrigins.delete(hostKey);
    httpsPreferredOrigins.add(hostKey);
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return null;
  }
}

function isOpenRouterEndpoint(rawUrl: string): boolean {
  try {
    const host = new URL(normalizeUrl(rawUrl) || rawUrl).hostname.toLowerCase();
    return host === 'openrouter.ai' || host.endsWith('.openrouter.ai');
  } catch {
    return false;
  }
}

export function deriveChatCompletionsUrl(rawUrl: string): string {
  const clean = normalizeUrl(rawUrl);
  if (!clean) return 'http://127.0.0.1:8080/v1/chat/completions';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/completions$/i.test(clean)) return clean;
  if (/\/models$/i.test(clean)) return clean.replace(/\/models$/i, '/chat/completions');
  if (/\/(?:v\d+(?:beta|alpha)?|openai|v1beta\/openai)$/i.test(clean)) {
    return `${clean}/chat/completions`;
  }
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
  if (/\/(?:v\d+(?:beta|alpha)?|openai|v1beta\/openai)$/i.test(clean)) {
    return `${clean}/models`;
  }
  return `${clean}/v1/models`;
}

const DEFAULT_SAMPLERS_ORDER =
  'penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature';

export function isLocalOrLanUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(normalizeUrl(rawUrl));
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      h.endsWith('.lan') ||
      h.endsWith('.home') ||
      h.endsWith('.internal') ||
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
 * Supports external AbortSignal cancellation on BOTH Web and Android APK,
 * plus automatic bidirectional HTTPS <-> HTTP fallback when protocol is omitted or mismatched.
 */
async function safeFetchOnce(
  url: string,
  init: RequestInit,
  timeoutMs = 15000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  if (isNativeAndroidApp()) {
    if (url.toLowerCase().startsWith('http://') && !isPrivateOrLocalCleartextAllowed(url)) {
      throw new Error('공개 인터넷 주소는 HTTPS(https://)만 허용됩니다. 사설 LAN/Tailscale 주소만 HTTP 연결이 가능합니다.');
    }
    // For local on-device loopback servers (llama-server / LiteRT bridge / local SD), use WebView's
    // unpatched fetch with a real AbortController so cancellation/timeout actually closes the TCP socket
    // and frees llama.cpp's `--parallel 1` slot immediately!
    const webViewFetch = isLoopbackHttpUrl(url) ? getNativeWebViewFetch() : null;
    if (webViewFetch) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      try {
        return await webViewFetch(url, { ...init, signal: controller.signal });
      } catch (err) {
        if (externalSignal?.aborted) {
          throw createAbortError();
        }
        if (controller.signal.aborted) {
          throw new Error(`요청 시간 초과 (${Math.round(timeoutMs / 1000)}초)`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      }
    }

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

async function safeFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 15000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const effectiveUrl = resolveEffectiveHttpUrl(url);
  try {
    const res = await safeFetchOnce(effectiveUrl, init, timeoutMs, externalSignal);
    // Only upgrade HTTP -> HTTPS when the reverse proxy explicitly reports plain HTTP sent to an HTTPS port
    if (effectiveUrl.startsWith('http://') && (await isPlainHttpToHttpsPortResponse(res))) {
      const upgraded = buildHttpsUpgradeUrl(effectiveUrl);
      if (upgraded) {
        const retryRes = await safeFetchOnce(upgraded, init, timeoutMs, externalSignal);
        recordHttpsUpgradeForOrigin(effectiveUrl);
        return retryRes;
      }
    }
    return res;
  } catch (err) {
    if (!externalSignal?.aborted) {
      if (effectiveUrl.startsWith('https://') && isTlsProtocolMismatchError(err)) {
        const fallbackUrl = buildHttpFallbackUrl(effectiveUrl);
        if (fallbackUrl) {
          const retryRes = await safeFetchOnce(fallbackUrl, init, timeoutMs, externalSignal);
          recordHttpFallbackForOrigin(effectiveUrl);
          return retryRes;
        }
      } else if (effectiveUrl.startsWith('http://') && isPlainHttpNetworkFailure(err)) {
        const upgradedUrl = buildHttpsUpgradeUrl(effectiveUrl);
        if (upgradedUrl) {
          const retryRes = await safeFetchOnce(upgradedUrl, init, timeoutMs, externalSignal);
          recordHttpsUpgradeForOrigin(effectiveUrl);
          return retryRes;
        }
      }
    }
    throw err;
  }
}

export function sanitizeBearerToken(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^bearer\s+/i, '')
    .replace(/[\r\n\t]+/g, '')
    .trim();
}

export function parseExtraHeadersJson(rawJson?: string): Record<string, string> {
  if (!rawJson || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson.trim()) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const cleanK = k.trim();
      if (cleanK && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        out[cleanK] = String(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function resolveLoopbackToken(endpointUrl: string, token?: string): Promise<string | undefined> {
  const clean = sanitizeBearerToken(token);
  if (clean) return clean;
  if (isNativeAndroidApp() && isLoopbackHttpUrl(endpointUrl)) {
    if (isKoraLocalLlmLoopbackUrl(endpointUrl)) {
      const cached = getLocalLlmAuthToken();
      if (cached) return cached;
    }
    try {
      const parsedEndpoint = new URL(endpointUrl);
      const st = await KoraOnDevice.getEngineStatus();
      let llmPort: number | undefined;
      if (st?.llamaBaseUrl) {
        try {
          const p = Number(new URL(st.llamaBaseUrl).port);
          if (Number.isFinite(p) && p > 0) llmPort = p;
        } catch {
          // ignore
        }
      }
      if (st?.localApiToken) {
        setLocalLlmAuthToken(st.localApiToken, llmPort);
        if (isKoraLocalLlmLoopbackUrl(endpointUrl)) {
          return st.localApiToken;
        }
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

export function getWebProxyAuthHeaders(): Record<string, string> {
  try {
    const envObj = (
      import.meta as ImportMeta & { env?: Record<string, string | undefined> }
    ).env;
    const lsToken =
      typeof localStorage !== 'undefined' ? localStorage.getItem('kora_server_token') : '';
    const token = (envObj?.VITE_KORA_SERVER_TOKEN || lsToken || '').trim();
    return token ? { 'x-kora-token': token } : {};
  } catch {
    return {};
  }
}

function buildDirectRemoteHeaders(
  endpointUrl: string,
  token?: string,
  extraHeadersJson?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const fallbackLocalToken =
    isNativeAndroidApp() && isKoraLocalLlmLoopbackUrl(endpointUrl) ? getLocalLlmAuthToken() : '';
  const cleanToken = sanitizeBearerToken(token) || fallbackLocalToken;
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  if (isOpenRouterEndpoint(endpointUrl)) {
    headers['HTTP-Referer'] = 'https://kora-studio.local';
    headers['X-Title'] = 'Kora Studio';
  }
  Object.assign(headers, parseExtraHeadersJson(extraHeadersJson));
  return headers;
}

export async function testLocalLlmConnection(
  baseUrl: string,
  accessToken?: string,
  extraHeadersJson?: string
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
      const effectiveToken = await resolveLoopbackToken(modelsUrl, accessToken);
      const headers = buildDirectRemoteHeaders(modelsUrl, effectiveToken, extraHeadersJson);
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
          headers: {
            'Content-Type': 'application/json',
            ...getWebProxyAuthHeaders(),
          },
          body: JSON.stringify({
            modelsUrl,
            token: sanitizeBearerToken(accessToken),
            extraHeaders: parseExtraHeadersJson(extraHeadersJson),
          }),
        },
        15000
      );
      const rawText = await res.text();
      let data: { models?: string[]; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 140)}`);
      }
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      models = data.models || [];
    }

    const cleanToken = sanitizeBearerToken(accessToken);
    const isOpenRouter = isOpenRouterEndpoint(modelsUrl);

    if (isOpenRouter) {
      if (!cleanToken) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          message:
            'OpenRouter 모델 목록은 조회되었으나 API 키가 비어 있습니다. OpenRouter API 키(sk-or-v1-...)를 입력해야 채팅을 보낼 수 있습니다.',
          models,
        };
      }
      if (directMode) {
        try {
          const authRes = await safeFetch(
            'https://openrouter.ai/api/v1/auth/key',
            {
              method: 'GET',
              headers: buildDirectRemoteHeaders('https://openrouter.ai/api/v1/auth/key', cleanToken),
            },
            10000
          );
          if (authRes.status === 401 || authRes.status === 403) {
            return {
              ok: false,
              latencyMs: Math.round(performance.now() - start),
              message:
                'OpenRouter API 키 인증 실패 (HTTP 401). 키가 올바른지(sk-or-v1-...) 또는 만료되지 않았는지 확인해 주세요.',
              models,
            };
          }
        } catch {
          // Ignore transient auth-check timeout if models fetch succeeded
        }
      }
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

export interface LlmStreamUpdate {
  content: string;
  thinking: string;
  isThinking: boolean;
  tokensPerSec?: number;
}

export interface LlmChatResult {
  text: string;
  thinking?: string;
  model: string;
}

/**
 * Splits reasoning/thinking traces from character dialogue, supporting BOTH:
 * - Separate `reasoning_content` / `reasoning` fields (llama.cpp --jinja, DeepSeek-R1, OpenRouter)
 * - Inline `<think>...</think>` or `<thought>...</thought>` tags (including unclosed tags during live streaming)
 */
export function extractThinkingAndContent(
  rawContent: string,
  externalReasoning = ''
): LlmStreamUpdate {
  const trimmedExternal = externalReasoning ? externalReasoning.trim() : '';
  const remainingInitial = rawContent || '';

  // Fast path: skip regex scans completely when no XML-like tag exists in rawContent
  if (remainingInitial.indexOf('<') === -1) {
    const content = remainingInitial.trimStart();
    return {
      content,
      thinking: trimmedExternal,
      isThinking: Boolean(trimmedExternal && !content.trim()),
    };
  }

  const thinkingParts: string[] = [];
  if (trimmedExternal) {
    thinkingParts.push(trimmedExternal);
  }

  let remaining = remainingInitial;
  let isThinking = false;

  // 0. Handle orphan closing </think> or </thought> when template pre-filled the opening tag
  if (remaining.includes('</')) {
    const orphanCloseMatch = remaining.match(/^([\s\S]*?)<\/(think|thought)>\s*([\s\S]*)$/i);
    if (orphanCloseMatch && !/<(think|thought)>/i.test(orphanCloseMatch[1])) {
      const clean = (orphanCloseMatch[1] || '').trim();
      if (clean) thinkingParts.push(clean);
      remaining = orphanCloseMatch[3] || '';
    }
  }

  // 1. Extract all completed <think>...</think> and <thought>...</thought> blocks
  const closedRe = /<(think|thought)>([\s\S]*?)<\/\1>/gi;
  remaining = remaining.replace(closedRe, (_m, _tag, inner: string) => {
    const clean = (inner || '').trim();
    if (clean) thinkingParts.push(clean);
    return '';
  });

  // 2. Check for an unclosed <think> or <thought> tag while streaming
  const openMatch = remaining.match(/<(think|thought)>([\s\S]*)$/i);
  if (openMatch && typeof openMatch.index === 'number') {
    const partialThink = (openMatch[2] || '').trim();
    if (partialThink) thinkingParts.push(partialThink);
    remaining = remaining.slice(0, openMatch.index);
    isThinking = true;
  } else if (trimmedExternal && !remaining.trim()) {
    // Model is currently streaming reasoning_content before any final answer tokens arrive
    isThinking = true;
  }

  return {
    content: remaining.replace(/^\s+/, ''),
    thinking: thinkingParts.join('\n\n'),
    isThinking,
  };
}

function stripThinkingIfDisabled(raw: string, keepThinking: boolean): string {
  if (keepThinking) return raw;
  return raw.replace(/<(think|thought)>[\s\S]*?<\/\1>\s*/gi, '').trim();
}

/**
 * Estimates BPE token count for mixed Korean/Japanese/Chinese + ASCII/English text
 * using a zero-allocation charCode scan.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0xf900 && code <= 0xfaff)
    ) {
      cjkCount++;
    }
  }
  const otherCount = len - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.78 + otherCount * 0.28));
}

/**
 * Gemma 4 / LiteRT-LM SentencePiece Korean-safe token estimator (~1.25 tok per Hangul/CJK char)
 * matching native `estimateLiteRtTokens` so 4K-fixed `.litertlm` inputs never overflow KV cache.
 */
export function estimateLiteRtTextTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0xf900 && code <= 0xfaff)
    ) {
      cjkCount++;
    }
  }
  const otherCount = len - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.25 + otherCount * 0.35));
}

function splitProtectedSystemRules(text: string): { body: string; protectedTail: string } {
  const clean = (text || '').trim();
  if (!clean) return { body: '', protectedTail: '' };
  const ruleMarkers = [
    '[출력 형식 및 문체 규칙]',
    '[출력 형식]',
    '[배치 및 중첩 금지 원칙]',
    '[사용자(USER) 사칭 및 대리 서술 절대 금지 원칙]',
    '[USER 사칭 방지]',
    '[USER 사칭 금지]',
  ];
  const paragraphs = clean.split(/\n{2,}/);
  const bodyParts: string[] = [];
  const protectedParts: string[] = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (ruleMarkers.some((marker) => trimmed.startsWith(marker))) {
      protectedParts.push(trimmed);
    } else {
      bodyParts.push(trimmed);
    }
  }
  return {
    body: bodyParts.join('\n\n'),
    protectedTail: protectedParts.join('\n\n'),
  };
}

function compactTextToTokenBudget(
  text: string,
  maxTokens: number,
  estimator: (s: string) => number = estimateTextTokens
): string {
  if (!text || estimator(text) <= maxTokens) return text;
  if (maxTokens <= 48) {
    const ratio = maxTokens / Math.max(1, estimator(text));
    return text.slice(0, Math.max(60, Math.floor(text.length * ratio * 0.85)));
  }
  const headTok = Math.floor(maxTokens * 0.6);
  const tailTok = Math.floor(maxTokens * 0.32);
  const totalTok = estimator(text);
  const headChars = Math.max(120, Math.floor((text.length * headTok) / totalTok));
  const tailChars = Math.max(80, Math.floor((text.length * tailTok) / totalTok));
  if (headChars + tailChars >= text.length) return text;
  let head = text.slice(0, headChars);
  let tail = text.slice(text.length - tailChars);
  const res = `${head.trimEnd()}\n\n[...컨텍스트 한도 초과로 중간 요약 생략...]\n\n${tail.trimStart()}`;
  return estimator(res) <= maxTokens
    ? res
    : res.slice(0, Math.max(120, Math.floor((res.length * maxTokens) / estimator(res))));
}

export interface LlmChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  images?: string[];
}

/**
 * Downscales and compresses an attached image File to a JPEG data URL
 * suitable for on-device Vision (mmproj / LiteRT-LM) and Vision APIs.
 */
export function compressImageFileToDataUrl(
  file: File,
  maxSide = 1280,
  quality = 0.86
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (!raw) {
        reject(new Error('이미지 데이터가 비어 있습니다.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width || 1024;
          const h = img.naturalHeight || img.height || 1024;
          const scale = Math.min(1, maxSide / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(raw);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(raw);
        }
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });
}

export interface ContextBudgetFitResult {
  systemInstruction: string;
  messages: LlmChatMessage[];
  trimmedCount: number;
  systemCompacted: boolean;
  estimatedInputTokens: number;
  inputBudget: number;
  effectiveContextSize: number;
  reserveTokens: number;
}

/**
 * Trims older turns (optionally preserving the opening message) and compacts oversized system prompts
 * so total input tokens always stay within (contextSize - reserveTokens) across all runtimes.
 */
export function fitMessagesToContextBudget(
  systemInstruction: string,
  messages: LlmChatMessage[],
  settings: Pick<
    EngineSettings,
    | 'contextSize'
    | 'contextReserveTokens'
    | 'contextOverflowStrategy'
    | 'contextKeepFirstMessage'
  > &
    Partial<Pick<EngineSettings, 'activeLlmRuntime' | 'liteRtContextSize'>>,
  options?: { budgetScale?: number }
): ContextBudgetFitResult {
  const effectiveContextSize = getEffectiveContextSizeForRuntime({
    activeLlmRuntime: settings.activeLlmRuntime || 'api',
    contextSize: settings.contextSize,
    liteRtContextSize: settings.liteRtContextSize,
  });
  const isLiteRtRuntime = settings.activeLlmRuntime === 'litert_native';
  const isAiCoreRuntime = settings.activeLlmRuntime === 'aicore';
  const isCompactNative = isLiteRtRuntime || isAiCoreRuntime;
  const tokenEstimator = isCompactNative ? estimateLiteRtTextTokens : estimateTextTokens;
  const rawReserve = Math.max(
    isAiCoreRuntime
      ? 1024
      : isLiteRtRuntime && effectiveContextSize <= 4096
        ? 1650
        : 256,
    Math.round(settings.contextReserveTokens ?? 1024)
  );
  const reserveTokens = Math.min(rawReserve, Math.floor(effectiveContextSize * 0.55));
  const nativeSafetyScale = isAiCoreRuntime
    ? 0.92
    : isLiteRtRuntime
      ? effectiveContextSize <= 4096
        ? 0.94
        : 0.9
      : 1;
  const scale = (options?.budgetScale ?? 1) * nativeSafetyScale;
  const computedInputBudget = Math.max(
    512,
    Math.floor((effectiveContextSize - reserveTokens - 96) * scale)
  );
  const inputBudget = isAiCoreRuntime
    ? Math.min(2800, computedInputBudget)
    : isLiteRtRuntime && effectiveContextSize <= 4096
      ? Math.min(2300, computedInputBudget)
      : computedInputBudget;
  const strategy = settings.contextOverflowStrategy || 'smart_trim';

  const msgTokens = messages.map(
    (m) => tokenEstimator(m.content) + 6 + (m.images?.length || 0) * 256
  );
  const rawSysTokens = systemInstruction.trim()
    ? tokenEstimator(systemInstruction) + 8
    : 0;
  const totalRaw = rawSysTokens + msgTokens.reduce((a, b) => a + b, 0);

  const bypassTrim =
    strategy === 'off' &&
    scale >= 1 &&
    !isAiCoreRuntime &&
    !(isLiteRtRuntime && effectiveContextSize <= 4096);
  if (bypassTrim || totalRaw <= inputBudget || messages.length === 0) {
    return {
      systemInstruction,
      messages,
      trimmedCount: 0,
      systemCompacted: false,
      estimatedInputTokens: totalRaw,
      inputBudget,
      effectiveContextSize,
      reserveTokens,
    };
  }

  let nextSystem = systemInstruction;
  let systemCompacted = false;
  let sysTokens = rawSysTokens;
  const lastMsgTok = msgTokens[msgTokens.length - 1] || 0;
  const maxSysFraction =
    isLiteRtRuntime && effectiveContextSize <= 4096
      ? 0.5
      : strategy === 'compact_system'
        ? 0.55
        : 0.68;
  const maxSysCap = Math.max(256, Math.floor(inputBudget * maxSysFraction));

  if (sysTokens + Math.min(lastMsgTok, Math.floor(inputBudget * 0.35)) > inputBudget || (strategy === 'compact_system' && sysTokens > maxSysCap)) {
    const allowedSys = Math.min(maxSysCap, Math.max(256, inputBudget - Math.min(lastMsgTok + 128, Math.floor(inputBudget * 0.45))));
    if (sysTokens > allowedSys) {
      const { body, protectedTail } = splitProtectedSystemRules(systemInstruction);
      if (protectedTail) {
        const protectedTok = tokenEstimator(protectedTail) + 4;
        if (protectedTok < allowedSys - 64 && body) {
          const compactedBody = compactTextToTokenBudget(
            body,
            Math.max(64, allowedSys - protectedTok),
            tokenEstimator
          );
          nextSystem = compactedBody ? `${compactedBody}\n\n${protectedTail}` : protectedTail;
        } else {
          nextSystem = compactTextToTokenBudget(systemInstruction, allowedSys, tokenEstimator);
        }
      } else {
        nextSystem = compactTextToTokenBudget(systemInstruction, allowedSys, tokenEstimator);
      }
      sysTokens = tokenEstimator(nextSystem) + 8;
      systemCompacted = true;
    }
  }

  const remainingBudget = Math.max(128, inputBudget - sysTokens);
  const lastIdx = messages.length - 1;
  const keepFirst =
    settings.contextKeepFirstMessage === true &&
    messages.length > 2 &&
    msgTokens[0] + Math.min(msgTokens[lastIdx], Math.floor(remainingBudget * 0.65)) <=
      remainingBudget * 0.85;

  const pickedIndices = new Set<number>();
  let used = 0;

  if (keepFirst) {
    pickedIndices.add(0);
    used += msgTokens[0];
  }

  // Always reserve the latest turn first (truncating only in extreme single-message overflow)
  const lastMsg = messages[lastIdx];
  let adjustedLastMsg = lastMsg;
  if (used + msgTokens[lastIdx] > remainingBudget) {
    adjustedLastMsg = {
      ...lastMsg,
      content: compactTextToTokenBudget(
        lastMsg.content,
        Math.max(96, remainingBudget - used - 6),
        tokenEstimator
      ),
    };
    used += tokenEstimator(adjustedLastMsg.content) + 6;
  } else {
    used += msgTokens[lastIdx];
  }
  pickedIndices.add(lastIdx);

  // Fill remaining budget from most recent turns backwards
  const stopIdx = keepFirst ? 1 : 0;
  for (let i = lastIdx - 1; i >= stopIdx; i--) {
    if (used + msgTokens[i] <= remainingBudget) {
      pickedIndices.add(i);
      used += msgTokens[i];
    } else if (messages[i].role !== 'system') {
      // Stop walking backward on first non-system turn that overflows to preserve contiguous recency
      break;
    }
  }

  const kept: LlmChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (pickedIndices.has(i)) {
      kept.push(i === lastIdx ? adjustedLastMsg : messages[i]);
    }
  }

  return {
    systemInstruction: nextSystem,
    messages: kept,
    trimmedCount: Math.max(0, messages.length - kept.length),
    systemCompacted,
    estimatedInputTokens: sysTokens + used,
    inputBudget,
    effectiveContextSize,
    reserveTokens,
  };
}

/**
 * Unified chat sender supporting ALL 3 real runtimes + real-time SSE streaming + thinking separation:
 * 1) litert_native -> Google AI Edge LiteRT-LM (.litertlm / .task) inside Android app
 * 2) llama_native  -> Embedded llama.cpp server (127.0.0.1:8080/v1) inside Android app
 * 3) api           -> OpenRouter or any OpenAI-compatible HTTP endpoint
 */
export interface SendLlmChatOptions {
  /** Request structured JSON object output when supported by the endpoint/model */
  jsonMode?: boolean;
  /** Optional JSON schema string for structured output guidance */
  responseJsonSchema?: string;
  /** Optional multi-turn session ID for Android AICore Prompt API */
  aiCoreSessionId?: string;
  /** Display name of the currently active local model (so remote settings.llmModelName never leaks) */
  activeLocalModelName?: string;
}

function stripLocalModelExt(name?: string): string {
  return (name || '')
    .trim()
    .replace(/\.(gguf|litertlm|task)$/i, '')
    .trim();
}

export function resolveLocalExecutionModelLabel(
  settings: Pick<EngineSettings, 'activeLlmRuntime' | 'llmModelName'>,
  serverModel?: string,
  explicitLocalName?: string
): string {
  if (settings.activeLlmRuntime === 'litert_native') {
    const info = getActiveLiteRtRuntimeInfo();
    const base =
      stripLocalModelExt(explicitLocalName) ||
      stripLocalModelExt(serverModel) ||
      stripLocalModelExt(info?.modelName) ||
      'LiteRT-LM';
    const backend = info?.backend || '';
    return backend ? `${base} (LiteRT ${backend})` : `${base} (LiteRT)`;
  }
  if (settings.activeLlmRuntime === 'llama_native') {
    const info = getActiveLlamaRuntimeInfo();
    const base =
      stripLocalModelExt(explicitLocalName) ||
      stripLocalModelExt(info?.modelName) ||
      stripLocalModelExt(serverModel) ||
      'llama.cpp';
    const backend = info?.backend || '';
    const shortBackend = backend.includes('Hexagon')
      ? 'Hexagon'
      : backend.includes('OpenCL')
        ? 'OpenCL'
        : backend.includes('Vulkan')
          ? 'Vulkan'
          : backend.includes('CPU')
            ? 'CPU'
            : '';
    return shortBackend ? `${base} (GGUF · ${shortBackend})` : `${base} (로컬 GGUF)`;
  }
  if (settings.activeLlmRuntime === 'aicore') {
    const info = getActiveAiCoreRuntimeInfo();
    const base = stripLocalModelExt(serverModel) || stripLocalModelExt(info?.modelName) || 'Gemini Nano';
    return `${base} (AICore)`;
  }
  return (serverModel || settings.llmModelName || '').trim();
}

async function runWithTrackedLocalLlmSignal<T>(
  settings: EngineSettings,
  externalSignal: AbortSignal | undefined,
  fn: (effSignal: AbortSignal | undefined) => Promise<T>
): Promise<T> {
  const isTrackedNative =
    isNativeAndroidApp() &&
    (settings.activeLlmRuntime === 'llama_native' ||
      settings.activeLlmRuntime === 'litert_native' ||
      settings.activeLlmRuntime === 'aicore');
  if (!isTrackedNative) {
    return fn(externalSignal);
  }
  const localCtrl = new AbortController();
  const onExternalAbort = () => {
    if (!localCtrl.signal.aborted) localCtrl.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      localCtrl.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  registerActiveLocalLlmController(localCtrl);
  try {
    return await fn(localCtrl.signal);
  } finally {
    unregisterActiveLocalLlmController(localCtrl);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Unified local / OpenAI-compatible LLM chat request (streaming + non-streaming)
 * Supports llama.cpp, LM Studio, Ollama, LiteRT-LM (.litertlm), Android AICore (Gemini Nano), OpenRouter, etc.
 */
export async function sendLocalLlmChat(
  settings: EngineSettings,
  systemInstruction: string,
  messages: LlmChatMessage[],
  signal?: AbortSignal,
  userPersonaName?: string,
  onStream?: (update: LlmStreamUpdate) => void,
  options?: SendLlmChatOptions
): Promise<LlmChatResult> {
  return runWithTrackedLocalLlmSignal(settings, signal, (effSignal) =>
    sendLocalLlmChatImpl(
      settings,
      systemInstruction,
      messages,
      effSignal,
      userPersonaName,
      onStream,
      options
    )
  );
}

async function sendLocalLlmChatImpl(
  settings: EngineSettings,
  systemInstruction: string,
  messages: LlmChatMessage[],
  signal?: AbortSignal,
  userPersonaName?: string,
  onStream?: (update: LlmStreamUpdate) => void,
  options?: SendLlmChatOptions
): Promise<LlmChatResult> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  let fitted = fitMessagesToContextBudget(systemInstruction, messages, settings);

  // 1. Native Google AI Edge LiteRT-LM (.litertlm)
  if (settings.activeLlmRuntime === 'litert_native') {
    if (!isNativeAndroidApp()) {
      throw new Error('LiteRT-LM (.litertlm) 온디바이스 추론은 Android APK에서만 실행됩니다.');
    }
    const liteRtTimeoutMs =
      Math.max(30, Math.min(600, Math.round(settings.requestTimeoutSec ?? 180))) * 1000;
    const allowLiteRtStream = settings.streamEnabled !== false;
    const liteRtStops = settings.stopStrings
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const invokeLiteRt = (fit: ContextBudgetFitResult) =>
      new Promise<{ text: string; model: string; backend: string }>((resolve, reject) => {
        const requestId = `ltrt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let accRaw = '';
        let listenerHandle: { remove: () => Promise<void> } | null = null;
        let disposed = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        const cleanup = () => {
          if (disposed) return;
          disposed = true;
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (signal) signal.removeEventListener('abort', onAbort);
          if (listenerHandle) {
            void listenerHandle.remove().catch(() => undefined);
            listenerHandle = null;
          }
        };
        const onAbort = () => {
          cleanup();
          void KoraOnDevice.cancelLiteRtChat().catch(() => undefined);
          reject(createAbortError());
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        timeoutId = setTimeout(() => {
          cleanup();
          void KoraOnDevice.cancelLiteRtChat().catch(() => undefined);
          reject(new Error(`LiteRT-LM 응답 시간 초과 (${Math.round(liteRtTimeoutMs / 1000)}초)`));
        }, liteRtTimeoutMs);

        const sysTrimmed = fit.systemInstruction.trim();
        let liteRtMsgs = fit.messages;
        if (settings.systemRoleMode === 'merge_user' && sysTrimmed) {
          const sysPrefix = `[System Instructions]\n${sysTrimmed}`;
          const firstUserIdx = fit.messages.findIndex((m) => m.role === 'user');
          if (firstUserIdx >= 0) {
            liteRtMsgs = fit.messages.map((m, idx) =>
              idx === firstUserIdx ? { ...m, content: `${sysPrefix}\n\n${m.content}` } : m
            );
          } else {
            liteRtMsgs = [{ role: 'user', content: sysPrefix }, ...fit.messages];
          }
        }
        const liteRtSys =
          settings.systemRoleMode === 'merge_user' ? '' : fit.systemInstruction;

        const startCall = () => {
          if (disposed || signal?.aborted) {
            cleanup();
            reject(createAbortError());
            return;
          }
          const liteTemp = Number.isFinite(settings.temperature)
            ? Math.max(0, Math.min(1.5, normalizeTemperature(settings.temperature) ?? 0.8))
            : 0.8;
          const liteTopP =
            Number.isFinite(settings.topP) && settings.topP > 0
              ? Math.max(0.1, Math.min(0.98, normalizeTopP(settings.topP) ?? 0.95))
              : 0.95;
          const liteTopK =
            Number.isFinite(settings.topK) && settings.topK > 0
              ? Math.max(1, Math.min(128, Math.round(settings.topK)))
              : 64;
          const normRep = normalizeRepetitionPenalty(settings.repeatPenalty);
          const liteRepeatPenalty =
            normRep !== undefined ? Math.max(1.0, Math.min(1.5, normRep)) : 1.1;
          const liteRepeatRange =
            Number.isFinite(settings.repeatPenaltyRange) && settings.repeatPenaltyRange > 0
              ? Math.max(16, Math.min(1024, Math.round(settings.repeatPenaltyRange)))
              : 128;
          const litePresencePenalty = normalizePenalty(settings.presencePenalty) ?? 0;
          const liteFrequencyPenalty = normalizePenalty(settings.frequencyPenalty) ?? 0;
          KoraOnDevice.chatLiteRt({
            systemInstruction: liteRtSys,
            messages: liteRtMsgs,
            temperature: liteTemp,
            topP: liteTopP,
            topK: liteTopK === 1 && liteTemp > 0.05 ? 40 : liteTopK,
            seed: settings.seed,
            repeatPenalty: liteRepeatPenalty,
            repeatPenaltyRange: liteRepeatRange,
            presencePenalty: litePresencePenalty,
            frequencyPenalty: liteFrequencyPenalty,
            requestId: onStream && allowLiteRtStream ? requestId : '',
          })
            .then((result) => {
              cleanup();
              if (signal?.aborted) {
                reject(createAbortError());
              } else {
                resolve(result);
              }
            })
            .catch((err) => {
              cleanup();
              reject(err);
            });
        };
        if (onStream && allowLiteRtStream && typeof KoraOnDevice.addListener === 'function') {
          let firstTokenAtMs: number | null = null;
          let firstTokenEst = 0;
          KoraOnDevice.addListener('liteRtChunk', (ev) => {
            if (disposed || ev?.requestId !== requestId) return;
            if (ev.replace && typeof ev.text === 'string') {
              accRaw = ev.text.replace(/\uFFFD/g, '');
            } else if (ev.delta) {
              accRaw += ev.delta.replace(/\uFFFD/g, '');
            } else {
              return;
            }
            if (firstTokenAtMs === null && accRaw.length > 0) {
              firstTokenAtMs = performance.now();
              firstTokenEst = estimateLiteRtTextTokens(accRaw);
            }
            let tokensPerSec: number | undefined;
            if (firstTokenAtMs !== null) {
              const elapsedSec = (performance.now() - firstTokenAtMs) / 1000;
              if (elapsedSec >= 0.25) {
                const decodedTok = Math.max(1, estimateLiteRtTextTokens(accRaw) - firstTokenEst);
                tokensPerSec = Math.round((decodedTok / elapsedSec) * 10) / 10;
              }
            }
            const parsed = extractThinkingAndContent(accRaw);
            onStream({
              content: parsed.content,
              thinking: parsed.thinking,
              isThinking: parsed.isThinking,
              tokensPerSec,
            });
          })
            .then((handle) => {
              if (disposed) {
                void handle.remove().catch(() => undefined);
                return;
              }
              listenerHandle = handle;
              startCall();
            })
            .catch(() => {
              startCall();
            });
        } else {
          startCall();
        }
      });

    let res: { text: string; model: string; backend: string };
    try {
      res = await invokeLiteRt(fitted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!signal?.aborted && /context|token|max_?num|out_of_range|exceed|too long|length/i.test(msg)) {
        const tighter = fitMessagesToContextBudget(systemInstruction, messages, settings, {
          budgetScale: 0.62,
        });
        res = await invokeLiteRt(tighter);
      } else {
        throw err;
      }
    }
    let rawLiteRtText = (res.text || '').replace(/\uFFFD/g, '');
    for (const stop of liteRtStops) {
      const idx = rawLiteRtText.indexOf(stop);
      if (idx >= 0) {
        rawLiteRtText = rawLiteRtText.slice(0, idx);
      }
    }
    const parsedLiteRt = extractThinkingAndContent(rawLiteRtText);
    return {
      text: parsedLiteRt.content || rawLiteRtText,
      thinking: parsedLiteRt.thinking || undefined,
      model: resolveLocalExecutionModelLabel(
        settings,
        res.model,
        options?.activeLocalModelName
      ),
    };
  }

  // 1b. Android AICore (Gemini Nano / ML Kit GenAI Prompt API)
  if (settings.activeLlmRuntime === 'aicore') {
    if (!isNativeAndroidApp()) {
      throw new AiCoreError(
        'UNAVAILABLE',
        'Android AICore (Gemini Nano) 온디바이스 추론은 Android APK에서만 실행됩니다.'
      );
    }
    const aiCoreTimeoutMs =
      Math.max(30, Math.min(300, Math.round(settings.requestTimeoutSec ?? 180))) * 1000;
    const allowStream = settings.streamEnabled !== false;

    const invokeAiCore = (fit: ContextBudgetFitResult) =>
      new Promise<{ text: string; thinking?: string; model: string }>((resolve, reject) => {
        const requestId = `aicore-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let accText = '';
        let accThought = '';
        let listenerHandle: { remove: () => Promise<void> } | null = null;
        let disposed = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
          if (disposed) return;
          disposed = true;
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (signal) signal.removeEventListener('abort', onAbort);
          if (listenerHandle) {
            void listenerHandle.remove().catch(() => undefined);
            listenerHandle = null;
          }
        };
        const onAbort = () => {
          cleanup();
          void KoraOnDevice.cancelAiCoreGeneration().catch(() => undefined);
          reject(createAbortError());
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        timeoutId = setTimeout(() => {
          cleanup();
          void KoraOnDevice.cancelAiCoreGeneration().catch(() => undefined);
          reject(new AiCoreError('BUSY', `AICore 응답 시간 초과 (${Math.round(aiCoreTimeoutMs / 1000)}초)`));
        }, aiCoreTimeoutMs);

        const startCall = () => {
          if (disposed || signal?.aborted) {
            cleanup();
            reject(createAbortError());
            return;
          }
          const aiTemp = Number.isFinite(settings.temperature)
            ? Math.max(0, Math.min(2.0, normalizeTemperature(settings.temperature) ?? 0.7))
            : 0.7;
          const aiTopP =
            Number.isFinite(settings.topP) && settings.topP > 0
              ? Math.max(0.05, Math.min(1.0, normalizeTopP(settings.topP) ?? 0.95))
              : 0.95;
          const aiTopK =
            Number.isFinite(settings.topK) && settings.topK > 0
              ? Math.max(1, Math.min(128, Math.round(settings.topK)))
              : 40;
          const aiMaxOut =
            settings.maxTokens > 0
              ? Math.max(64, Math.min(4096, Math.round(settings.maxTokens)))
              : 1024;

          const safeAiCoreSessionId = sanitizeOptionalMlKitSessionId(options?.aiCoreSessionId);

          KoraOnDevice.generateAiCoreStream({
            systemInstruction: fit.systemInstruction.trim(),
            messages: fit.messages,
            temperature: aiTemp,
            topP: aiTopP,
            topK: aiTopK,
            seed: settings.seed,
            maxOutputTokens: aiMaxOut,
            requestId: onStream && allowStream ? requestId : '',
            sessionId: safeAiCoreSessionId,
            enableSessionCacheWrite: Boolean(safeAiCoreSessionId),
            jsonMode: Boolean(options?.jsonMode),
            responseJsonSchema: options?.responseJsonSchema || undefined,
          })
            .then((result) => {
              cleanup();
              if (signal?.aborted) {
                reject(createAbortError());
              } else {
                resolve(result);
              }
            })
            .catch((err) => {
              cleanup();
              if (signal?.aborted) {
                reject(createAbortError());
                return;
              }
              const code = extractAiCoreErrorCode(err);
              if (code === 'CANCELLED') {
                reject(createAbortError());
                return;
              }
              const msg = err instanceof Error ? err.message : String(err || 'AICore 추론 오류');
              reject(new AiCoreError(code, msg));
            });
        };

        if (onStream && allowStream && typeof KoraOnDevice.addListener === 'function') {
          let firstTokenAtMs: number | null = null;
          let firstTokenEst = 0;
          KoraOnDevice.addListener('aiCoreChunk', (ev) => {
            if (disposed || ev?.requestId !== requestId) return;
            if (ev.thought) accThought += ev.thought;
            if (ev.delta) accText += ev.delta;
            if (!ev.delta && !ev.thought) return;

            if (firstTokenAtMs === null && accText.length > 0) {
              firstTokenAtMs = performance.now();
              firstTokenEst = estimateLiteRtTextTokens(accText);
            }
            let tokensPerSec: number | undefined;
            if (firstTokenAtMs !== null) {
              const elapsedSec = (performance.now() - firstTokenAtMs) / 1000;
              if (elapsedSec >= 0.25) {
                const decodedTok = Math.max(1, estimateLiteRtTextTokens(accText) - firstTokenEst);
                tokensPerSec = Math.round((decodedTok / elapsedSec) * 10) / 10;
              }
            }
            const parsed = extractThinkingAndContent(accText, accThought);
            onStream({
              content: parsed.content,
              thinking: parsed.thinking,
              isThinking: parsed.isThinking,
              tokensPerSec,
            });
          })
            .then((handle) => {
              if (disposed) {
                void handle.remove().catch(() => undefined);
                return;
              }
              listenerHandle = handle;
              startCall();
            })
            .catch(() => startCall());
        } else {
          startCall();
        }
      });

    let aiRes: { text: string; thinking?: string; model: string };
    try {
      aiRes = await invokeAiCore(fitted);
    } catch (err) {
      const code = extractAiCoreErrorCode(err);
      if (!signal?.aborted && code === 'REQUEST_TOO_LARGE') {
        const tighter = fitMessagesToContextBudget(systemInstruction, messages, settings, {
          budgetScale: 0.6,
        });
        aiRes = await invokeAiCore(tighter);
      } else {
        throw err;
      }
    }

    const parsedAi = extractThinkingAndContent(aiRes.text || '', aiRes.thinking || '');
    return {
      text: parsedAi.content || aiRes.text || '',
      thinking: parsedAi.thinking || undefined,
      model: resolveLocalExecutionModelLabel(settings, aiRes.model),
    };
  }

  // 2. Embedded llama.cpp (127.0.0.1:8080/v1) OR External API (OpenRouter / LM Studio / Ollama / Custom)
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
  const stopSet = new Set<string>(
    settings.stopStrings
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  // Prevent local/open models from hallucinating the user's next turn or leaking chat template markers
  if (settings.autoStopRoleTurns) {
    stopSet.add('<|im_end|>');
    stopSet.add('<|eot_id|>');
    stopSet.add('<end_of_turn>');
    stopSet.add('</s>');
    const uName = (userPersonaName || settings.userPersonaName || '').trim();
    if (uName && uName.length >= 2) {
      stopSet.add(`\n${uName}:`);
    }
  }
  const stopList = Array.from(stopSet).slice(0, 16);

  const isLocal = isLocalOrLanUrl(completionsUrl);
  const directMode = isLocal || isNativeAndroidApp();

  // Format system instruction & multimodal image attachments according to selected systemRoleMode
  const toOpenAiContent = (m: LlmChatMessage, textOverride?: string): unknown => {
    const textVal = textOverride !== undefined ? textOverride : m.content;
    if (m.role !== 'user' || !m.images || m.images.length === 0) return textVal;
    const parts: Array<Record<string, unknown>> = [
      { type: 'text', text: textVal?.trim() || '이미지를 보고 자연스럽게 반응해 주세요.' },
    ];
    for (const imgUrl of m.images) {
      if (imgUrl) {
        parts.push({ type: 'image_url', image_url: { url: imgUrl } });
      }
    }
    return parts;
  };

  const mergeConsecutiveStrictMessages = (
    items: Array<{ role: string; content: unknown }>
  ): Array<{ role: string; content: unknown }> => {
    const mergeContents = (a: unknown, b: unknown): unknown => {
      if (typeof a === 'string' && typeof b === 'string') {
        return a && b ? `${a}\n\n${b}` : a || b;
      }
      const toParts = (val: unknown): Array<Record<string, unknown>> =>
        Array.isArray(val)
          ? (val as Array<Record<string, unknown>>)
          : typeof val === 'string' && val
            ? [{ type: 'text', text: val }]
            : [];
      return [...toParts(a), ...toParts(b)];
    };
    const merged: Array<{ role: string; content: unknown }> = [];
    for (const entry of items) {
      const role = entry.role === 'system' ? 'user' : entry.role;
      const last = merged[merged.length - 1];
      if (last && last.role === role) {
        last.content = mergeContents(last.content, entry.content);
      } else {
        merged.push({ role, content: entry.content });
      }
    }
    return merged;
  };

  const buildFormattedMessages = (fit: ContextBudgetFitResult) => {
    const out: Array<{ role: string; content: unknown }> = [];
    if (fit.systemInstruction.trim()) {
      if (settings.systemRoleMode === 'merge_user') {
        let merged = false;
        for (const m of fit.messages) {
          if (!merged && m.role === 'user') {
            out.push({
              role: 'user',
              content: toOpenAiContent(
                m,
                `[시스템 지침]\n${fit.systemInstruction.trim()}\n\n---\n\n${m.content}`
              ),
            });
            merged = true;
          } else {
            out.push({
              role: m.role === 'system' ? 'user' : m.role,
              content: toOpenAiContent(m),
            });
          }
        }
        if (!merged) {
          out.push({ role: 'user', content: fit.systemInstruction.trim() });
        }
        return mergeConsecutiveStrictMessages(out);
      } else if (isLocal) {
        // Local GGUF templates (Gemma 4, Llama, Qwen) expect a single leading system/developer message.
        // Fold any mid-dialog role:'system' entries (depthPrompt, authorNote, situation notice) cleanly into it.
        const midSysBlocks: string[] = [];
        const dialogMessages: LlmChatMessage[] = [];
        for (const m of fit.messages) {
          if (m.role === 'system') {
            const clean = (m.content || '').trim();
            if (clean) midSysBlocks.push(clean);
          } else {
            dialogMessages.push(m);
          }
        }
        const { body: sysBody, protectedTail } = splitProtectedSystemRules(fit.systemInstruction);
        const mergedSysParts = [
          sysBody,
          ...midSysBlocks,
          protectedTail,
        ].filter((p) => Boolean(p && p.trim()));
        out.push({
          role: settings.systemRoleMode === 'developer' ? 'developer' : 'system',
          content: mergedSysParts.join('\n\n'),
        });
        for (const m of dialogMessages) {
          out.push({ role: m.role, content: toOpenAiContent(m) });
        }
      } else {
        out.push({
          role: settings.systemRoleMode === 'developer' ? 'developer' : 'system',
          content: fit.systemInstruction.trim(),
        });
        for (const m of fit.messages) {
          out.push({ role: m.role, content: toOpenAiContent(m) });
        }
      }
    } else {
      for (const m of fit.messages) {
        out.push({ role: m.role, content: toOpenAiContent(m) });
      }
      if (settings.systemRoleMode === 'merge_user') {
        return mergeConsecutiveStrictMessages(out);
      }
    }
    return out;
  };

  const formattedMessages = buildFormattedMessages(fitted);

  const samplerSeq = settings.samplersOrder
    .split(/[;,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const remoteSampling = !isLocal
    ? buildNormalizedRemoteSamplingPayload(settings, {
        includeExtended: isOpenRouterEndpoint(completionsUrl),
      })
    : null;

  const localFrequencyPenalty = isLocal ? normalizePenalty(settings.frequencyPenalty) : undefined;
  const localPresencePenalty = isLocal ? normalizePenalty(settings.presencePenalty) : undefined;

  const requestModelName =
    settings.activeLlmRuntime === 'llama_native'
      ? stripLocalModelExt(options?.activeLocalModelName) ||
        stripLocalModelExt(getActiveLlamaRuntimeInfo()?.modelName) ||
        'local-gguf-model'
      : settings.llmModelName || 'local-gguf-model';

  const wantLocalThinking = options?.jsonMode ? false : settings.enableThinking !== false;

  const body: Record<string, unknown> = {
    model: requestModelName,
    messages: formattedMessages,
    ...(remoteSampling
      ? remoteSampling
      : {
          ...(Number.isFinite(settings.temperature)
            ? {
                temperature:
                  settings.temperature > 5
                    ? (normalizeTemperature(settings.temperature) ?? 0.8)
                    : Math.max(0, settings.temperature),
              }
            : {}),
          ...(Number.isFinite(settings.topP) && settings.topP > 0
            ? {
                top_p:
                  settings.topP > 1
                    ? (normalizeTopP(settings.topP) ?? 0.95)
                    : settings.topP,
              }
            : {}),
          ...(localFrequencyPenalty !== undefined && localFrequencyPenalty !== 0
            ? { frequency_penalty: localFrequencyPenalty }
            : {}),
          ...(localPresencePenalty !== undefined && localPresencePenalty !== 0
            ? { presence_penalty: localPresencePenalty }
            : {}),
        }),
    ...(settings.seed >= 0 ? { seed: settings.seed } : {}),
    ...(stopList.length > 0 ? { stop: stopList } : {}),
    ...((!isLocal || wantLocalThinking) && settings.reasoningEffort !== 'auto'
      ? { reasoning_effort: settings.reasoningEffort }
      : {}),
  };

  // Max output tokens: leave headroom within context window, respecting reserveTokens
  const remainingForOutput = Math.max(
    fitted.reserveTokens,
    fitted.effectiveContextSize - fitted.estimatedInputTokens - 48
  );
  const safeMaxFallback = Math.min(6144, Math.max(512, remainingForOutput));
  if (isLocal) {
    if (settings.maxTokens > 0) {
      const localMaxTok = Math.max(1, Math.round(settings.maxTokens));
      body.max_tokens = localMaxTok;
      body.n_predict = localMaxTok;
    } else {
      body.n_predict = safeMaxFallback;
    }
  }

  // Full llama.cpp / LM Studio / Unsloth local inference & sampler extensions
  const normalizedSamplers = (settings.samplersOrder || '').trim();
  const isThinkingCapableModel =
    /(qwen3|qwen-?4|deepseek|qwq|r1|think|reason|glm-?4|kimi|gemma-?4|nemotron|gpt-oss)/i.test(
      requestModelName
    );
  if (isLocal) {
    body.cache_prompt = settings.cachePrompt;
    if (!wantLocalThinking) {
      body.reasoning_budget = 0;
      body.chat_template_kwargs = {
        enable_thinking: false,
      };
    } else if (settings.useJinja !== false && isThinkingCapableModel) {
      body.chat_template_kwargs = {
        enable_thinking: true,
      };
    }
    if (settings.topK > 0) body.top_k = Math.round(settings.topK);
    if (settings.minP > 0) {
      body.min_p = settings.minP > 1 ? (normalizeMinP(settings.minP) ?? 0.05) : settings.minP;
    }
    if (settings.typicalP > 0 && settings.typicalP < 1) body.typical_p = settings.typicalP;
    if (settings.topNSigma > 0) body.top_n_sigma = settings.topNSigma;
    if (Number.isFinite(settings.repeatPenalty) && settings.repeatPenalty > 0) {
      body.repeat_penalty =
        settings.repeatPenalty > 10
          ? (normalizeRepetitionPenalty(settings.repeatPenalty) ?? 1)
          : settings.repeatPenalty;
    }
    body.repeat_last_n = settings.repeatPenaltyRange;

    if (settings.dynatempRange > 0) {
      body.dynatemp_range = settings.dynatempRange;
      body.dynatemp_exponent = settings.dynatempExponent;
    }
    if (settings.dryMultiplier > 0) {
      body.dry_multiplier = settings.dryMultiplier;
      body.dry_base = settings.dryBase;
      body.dry_allowed_length = settings.dryAllowedLength;
      body.dry_penalty_last_n = settings.dryPenaltyLastN;
    }
    if (settings.xtcProbability > 0) {
      body.xtc_probability = settings.xtcProbability;
      body.xtc_threshold = settings.xtcThreshold;
    }
    if (settings.mirostat > 0) {
      body.mirostat = settings.mirostat;
      body.mirostat_tau = settings.mirostatTau;
      body.mirostat_eta = settings.mirostatEta;
    }
    if (samplerSeq.length > 0 && normalizedSamplers !== DEFAULT_SAMPLERS_ORDER) {
      body.samplers = samplerSeq;
    }
  }

  if (options?.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const buildJsonModeFallbackBody = (
    baseBody: Record<string, unknown>,
    errText: string
  ): Record<string, unknown> => {
    const next: Record<string, unknown> = { ...baseBody };
    delete next.response_format;
    if (/max_tokens|max_completion_tokens|n_predict/i.test(errText)) {
      if (typeof next.max_tokens === 'number' && next.max_tokens > 4096) {
        next.max_tokens = 4096;
      }
      if (typeof next.n_predict === 'number' && next.n_predict > 4096) {
        next.n_predict = 4096;
      }
    }
    return next;
  };

  const buildMinimalOpenAiBody = (): Record<string, unknown> => ({
    model: body.model,
    messages: body.messages,
    ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
    ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
    ...(isLocal && !wantLocalThinking
      ? { chat_template_kwargs: { enable_thinking: false } }
      : {}),
    max_tokens:
      typeof body.max_tokens === 'number' && body.max_tokens > 0
        ? body.max_tokens
        : Math.min(4096, safeMaxFallback),
  });

  const initialTimeoutMs =
    Math.max(30, Math.min(600, Math.round(settings.requestTimeoutSec ?? 180))) * 1000;
  const streamIdleMs =
    Math.max(15, Math.min(300, Math.round(settings.streamIdleTimeoutSec ?? 90))) * 1000;
  const allowStreaming = settings.streamEnabled !== false;

  if (directMode) {
    const cleanToken =
      settings.activeLlmRuntime === 'llama_native'
        ? ''
        : sanitizeBearerToken(settings.llmAccessToken);

    if (
      settings.activeLlmRuntime !== 'llama_native' &&
      !isLocal &&
      /openrouter\.ai|api\.openai\.com|api\.anthropic\.com/i.test(completionsUrl) &&
      !cleanToken
    ) {
      throw new Error(
        'API 키가 설정되어 있지 않습니다. [설정 → 모델 · API]에서 OpenRouter/API 키를 입력하고 저장해 주세요.'
      );
    }

    const effectiveToken = await resolveLoopbackToken(completionsUrl, cleanToken || undefined);
    const headers = buildDirectRemoteHeaders(
      completionsUrl,
      effectiveToken,
      settings.llmExtraHeadersJson
    );

    // Real-time SSE streaming path (eliminates multi-minute frozen wait on Qwen3.5-9B / thinking models!)
    if (onStream && allowStreaming) {
      const streamFetch = getNativeWebViewFetch() || fetch;
      const streamUrl = resolveEffectiveHttpUrl(completionsUrl);
      if (
        isNativeAndroidApp() &&
        streamUrl.toLowerCase().startsWith('http://') &&
        !isPrivateOrLocalCleartextAllowed(streamUrl)
      ) {
        throw new Error(
          '공개 인터넷 주소는 HTTPS(https://)만 허용됩니다. 사설 LAN/Tailscale 주소만 HTTP 연결이 가능합니다.'
        );
      }
      const streamController = new AbortController();
      const onExternalAbort = () => streamController.abort();
      if (signal) {
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
      let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(
        () => streamController.abort(),
        initialTimeoutMs
      );
      const resetIdleTimer = (ms = streamIdleMs) => {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => streamController.abort(), ms);
      };

      let receivedAnyChunk = false;
      let isHttpErrorStatus = false;
      let rawContentAcc = '';
      let reasoningAcc = '';
      let resolvedModel = '';
      let fellBackToNonStream = false;

      try {
        let res = await streamFetch(streamUrl, {
          method: 'POST',
          headers: { ...headers, Accept: 'text/event-stream, application/json' },
          body: JSON.stringify({ ...body, stream: true }),
          signal: streamController.signal,
        });

        if (isLocal && (res.status === 400 || res.status === 500)) {
          const firstErrBody = await res.clone().text().catch(() => '');
          resetIdleTimer(initialTimeoutMs);
          if (/exceed_context_size|exceeds the available context|n_ctx|too many tokens|maximum context/i.test(firstErrBody)) {
            const tighter = fitMessagesToContextBudget(systemInstruction, messages, settings, {
              budgetScale: 0.62,
            });
            const tighterBody: Record<string, unknown> = {
              ...body,
              messages: buildFormattedMessages(tighter),
              stream: true,
            };
            res = await streamFetch(streamUrl, {
              method: 'POST',
              headers: { ...headers, Accept: 'text/event-stream, application/json' },
              body: JSON.stringify(tighterBody),
              signal: streamController.signal,
            });
          } else {
            res = await streamFetch(streamUrl, {
              method: 'POST',
              headers: { ...headers, Accept: 'text/event-stream, application/json' },
              body: JSON.stringify({ ...buildMinimalOpenAiBody(), stream: true }),
              signal: streamController.signal,
            });
          }
        } else if (options?.jsonMode && (res.status === 400 || res.status === 422)) {
          const firstErrBody = await res.clone().text().catch(() => '');
          resetIdleTimer(initialTimeoutMs);
          res = await streamFetch(streamUrl, {
            method: 'POST',
            headers: { ...headers, Accept: 'text/event-stream, application/json' },
            body: JSON.stringify({
              ...buildJsonModeFallbackBody(body, firstErrBody),
              stream: true,
            }),
            signal: streamController.signal,
          });
        } else if (!isLocal && (res.status === 400 || res.status === 422)) {
          resetIdleTimer(initialTimeoutMs);
          res = await streamFetch(streamUrl, {
            method: 'POST',
            headers: { ...headers, Accept: 'text/event-stream, application/json' },
            body: JSON.stringify({ ...buildMinimalOpenAiBody(), stream: true }),
            signal: streamController.signal,
          });
        }

        if (!res.ok) {
          isHttpErrorStatus = true;
          const errText = await res.text().catch(() => '');
          if (res.status === 401) {
            throw new Error(
              `API 인증 실패 (HTTP 401) — [설정]에서 API 키가 정상 저장되었는지 확인해 주세요. (${errText.slice(0, 140)})`
            );
          }
          throw new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
        }

        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (res.body && !ctype.includes('application/json')) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let sseBuf = '';
          let lastEmitAt = 0;
          let pendingEmitTimer: ReturnType<typeof setTimeout> | null = null;
          let hasNewDelta = false;
          let firstTokenAtMs: number | null = null;
          let firstTokenEst = 0;
          let sseDeltaCount = 0;
          let serverTimingsTps: number | undefined = undefined;
          const STREAM_EMIT_INTERVAL_MS = 40;

          const computeLiveDecodeTps = (): number | undefined => {
            if (serverTimingsTps !== undefined && serverTimingsTps > 0) {
              return serverTimingsTps;
            }
            if (firstTokenAtMs === null) return undefined;
            const elapsedSec = (performance.now() - firstTokenAtMs) / 1000;
            if (elapsedSec < 0.25 || sseDeltaCount < 2) return undefined;
            const estTotal = estimateTextTokens(rawContentAcc + reasoningAcc);
            const decodedTokens = isLocal
              ? Math.max(sseDeltaCount - 1, estTotal - firstTokenEst)
              : Math.max(1, estTotal - firstTokenEst);
            return decodedTokens > 0
              ? Math.round((decodedTokens / elapsedSec) * 10) / 10
              : undefined;
          };

          const clearPendingEmit = () => {
            if (pendingEmitTimer !== null) {
              clearTimeout(pendingEmitTimer);
              pendingEmitTimer = null;
            }
          };

          const emitNow = (force = false) => {
            if (force) {
              clearPendingEmit();
              lastEmitAt = Date.now();
              onStream({
                ...extractThinkingAndContent(rawContentAcc, reasoningAcc),
                tokensPerSec: computeLiveDecodeTps(),
              });
              return;
            }
            const now = Date.now();
            const elapsed = now - lastEmitAt;
            if (elapsed >= STREAM_EMIT_INTERVAL_MS) {
              clearPendingEmit();
              lastEmitAt = now;
              onStream({
                ...extractThinkingAndContent(rawContentAcc, reasoningAcc),
                tokensPerSec: computeLiveDecodeTps(),
              });
            } else if (pendingEmitTimer === null) {
              pendingEmitTimer = setTimeout(() => {
                pendingEmitTimer = null;
                lastEmitAt = Date.now();
                onStream({
                  ...extractThinkingAndContent(rawContentAcc, reasoningAcc),
                  tokensPerSec: computeLiveDecodeTps(),
                });
              }, STREAM_EMIT_INTERVAL_MS - elapsed);
            }
          };

          const processSseLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line || line.startsWith(':')) return;
            if (!line.startsWith('data:')) return;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') return;
            type SseDeltaEvent = {
              error?: { message?: string } | string;
              model?: string;
              timings?: {
                predicted_per_second?: number;
                predicted_n?: number;
                predicted_ms?: number;
              };
              choices?: Array<{
                delta?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  reasoning?: string | null;
                };
                text?: string | null;
              }>;
            };
            let parsedEvt: SseDeltaEvent | null = null;
            try {
              parsedEvt = JSON.parse(payloadStr) as SseDeltaEvent;
            } catch {
              // Ignore partial/keepalive JSON line
            }
            if (parsedEvt !== null) {
              const evt: SseDeltaEvent = parsedEvt;
              if (evt.error) {
                const errMsg =
                  typeof evt.error === 'string'
                    ? evt.error
                    : evt.error.message || 'SSE 스트림 오류가 발생했습니다.';
                throw new Error(errMsg);
              }
              if (evt.model && !resolvedModel) resolvedModel = evt.model;
              if (evt.timings) {
                if (
                  typeof evt.timings.predicted_per_second === 'number' &&
                  Number.isFinite(evt.timings.predicted_per_second) &&
                  evt.timings.predicted_per_second > 0
                ) {
                  serverTimingsTps = Math.round(evt.timings.predicted_per_second * 10) / 10;
                } else if (
                  typeof evt.timings.predicted_n === 'number' &&
                  typeof evt.timings.predicted_ms === 'number' &&
                  evt.timings.predicted_n > 0 &&
                  evt.timings.predicted_ms > 0
                ) {
                  serverTimingsTps =
                    Math.round(((evt.timings.predicted_n * 1000) / evt.timings.predicted_ms) * 10) /
                    10;
                }
              }
              const ch = evt.choices?.[0];
              const d = ch?.delta;
              let gotTokenDelta = false;
              if (d?.reasoning_content) {
                reasoningAcc += d.reasoning_content;
                hasNewDelta = true;
                gotTokenDelta = true;
              } else if (d?.reasoning) {
                reasoningAcc += d.reasoning;
                hasNewDelta = true;
                gotTokenDelta = true;
              }
              if (typeof d?.content === 'string' && d.content.length > 0) {
                rawContentAcc += d.content;
                hasNewDelta = true;
                gotTokenDelta = true;
              } else if (typeof ch?.text === 'string' && ch.text.length > 0) {
                rawContentAcc += ch.text;
                hasNewDelta = true;
                gotTokenDelta = true;
              }
              if (gotTokenDelta) {
                sseDeltaCount += 1;
                if (firstTokenAtMs === null) {
                  firstTokenAtMs = performance.now();
                  firstTokenEst = estimateTextTokens(rawContentAcc + reasoningAcc);
                }
              }
            }
          };

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              receivedAnyChunk = true;
              resetIdleTimer(streamIdleMs);
              sseBuf += decoder.decode(value, { stream: true });

              let lineStart = 0;
              let nlIdx = sseBuf.indexOf('\n');
              if (nlIdx !== -1) {
                hasNewDelta = false;
                while (nlIdx !== -1) {
                  let lineEnd = nlIdx;
                  if (lineEnd > lineStart && sseBuf.charCodeAt(lineEnd - 1) === 13) {
                    lineEnd--;
                  }
                  if (lineEnd > lineStart) {
                    processSseLine(sseBuf.slice(lineStart, lineEnd));
                  }
                  lineStart = nlIdx + 1;
                  nlIdx = sseBuf.indexOf('\n', lineStart);
                }
                sseBuf = sseBuf.slice(lineStart);
                if (hasNewDelta) {
                  emitNow(false);
                }
              }
            }

            // Flush trailing UTF-8 bytes and final SSE line at EOF
            sseBuf += decoder.decode();
            if (sseBuf.trim()) {
              let start = 0;
              let nlIdx = sseBuf.indexOf('\n');
              while (nlIdx !== -1) {
                processSseLine(sseBuf.slice(start, nlIdx));
                start = nlIdx + 1;
                nlIdx = sseBuf.indexOf('\n', start);
              }
              if (start < sseBuf.length) {
                processSseLine(sseBuf.slice(start));
              }
              sseBuf = '';
            }
          } finally {
            clearPendingEmit();
          }

          const finalParsed = extractThinkingAndContent(rawContentAcc, reasoningAcc);
          onStream({ ...finalParsed, isThinking: false, tokensPerSec: computeLiveDecodeTps() });
          return {
            text: finalParsed.content,
            thinking: finalParsed.thinking || undefined,
            model: resolveLocalExecutionModelLabel(
              settings,
              resolvedModel,
              options?.activeLocalModelName
            ),
          };
        } else {
          // Server ignored stream:true and returned standard JSON
          const data = (await res.json()) as {
            model?: string;
            choices?: Array<{
              message?: { content?: string; reasoning_content?: string; reasoning?: string };
              text?: string;
            }>;
          };
          const msgObj = data.choices?.[0]?.message;
          const rawContent = msgObj?.content ?? data.choices?.[0]?.text ?? '';
          const reasoning = (msgObj?.reasoning_content || msgObj?.reasoning || '').trim();
          const finalParsed = extractThinkingAndContent(rawContent, reasoning);
          onStream({ ...finalParsed, isThinking: false });
          return {
            text: finalParsed.content,
            thinking: finalParsed.thinking || undefined,
            model: resolveLocalExecutionModelLabel(
              settings,
              data.model,
              options?.activeLocalModelName
            ),
          };
        }
      } catch (err) {
        if (signal?.aborted) {
          throw createAbortError();
        }
        if (streamController.signal.aborted) {
          throw new Error('응답 생성 시간 초과 (잠시 후 다시 시도해 주세요)');
        }
        if (!receivedAnyChunk && !isHttpErrorStatus && isNativeAndroidApp()) {
          if (isLoopbackHttpUrl(streamUrl)) {
            const st = await KoraOnDevice.getEngineStatus().catch(() => null);
            if (settings.activeLlmRuntime === 'llama_native' && st && !st.llamaRunning) {
              throw new Error(
                `내장 llama.cpp 서버가 응답 생성 중 종료되었습니다.${
                  st.llamaLogTail ? ` (로그: ${st.llamaLogTail.slice(-260)})` : ''
                }`
              );
            }
            fellBackToNonStream = true;
          } else {
            fellBackToNonStream = true;
          }
        } else {
          throw err;
        }
      } finally {
        if (idleTimer !== null) clearTimeout(idleTimer);
        if (signal) signal.removeEventListener('abort', onExternalAbort);
      }

      if (!fellBackToNonStream) {
        return {
          text: '',
          model: resolveLocalExecutionModelLabel(
            settings,
            undefined,
            options?.activeLocalModelName
          ),
        };
      }
    }

    let res = await safeFetch(
      completionsUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      },
      initialTimeoutMs,
      signal
    );
    if (isLocal && (res.status === 400 || res.status === 500)) {
      const firstErrBody = await res.clone().text().catch(() => '');
      if (/exceed_context_size|exceeds the available context|n_ctx|too many tokens|maximum context/i.test(firstErrBody)) {
        const tighter = fitMessagesToContextBudget(systemInstruction, messages, settings, {
          budgetScale: 0.62,
        });
        res = await safeFetch(
          completionsUrl,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ ...body, messages: buildFormattedMessages(tighter) }),
          },
          initialTimeoutMs,
          signal
        );
      } else {
        res = await safeFetch(
          completionsUrl,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(buildMinimalOpenAiBody()),
          },
          initialTimeoutMs,
          signal
        );
      }
    } else if (res.status === 400 || res.status === 422) {
      const firstErrBody = await res.clone().text().catch(() => '');
      const fallbackBody = options?.jsonMode
        ? buildJsonModeFallbackBody(body, firstErrBody)
        : buildMinimalOpenAiBody();
      res = await safeFetch(
        completionsUrl,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(fallbackBody),
        },
        initialTimeoutMs,
        signal
      );
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 401) {
        throw new Error(
          `API 인증 실패 (HTTP 401) — [설정]에서 API 키가 정상 저장되었는지 확인해 주세요. (${errText.slice(0, 140)})`
        );
      }
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
    }
    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{
        message?: { content?: string; reasoning_content?: string; reasoning?: string };
        text?: string;
      }>;
    };
    const msgObj = data.choices?.[0]?.message;
    const rawContent = msgObj?.content ?? data.choices?.[0]?.text ?? '';
    const reasoning = (msgObj?.reasoning_content || msgObj?.reasoning || '').trim();
    const parsed = extractThinkingAndContent(rawContent, reasoning);
    const finalText =
      options?.jsonMode && !parsed.content.trim()
        ? (rawContent || reasoning).trim()
        : parsed.content;
    onStream?.({ ...parsed, content: finalText, isThinking: false });
    return {
      text: finalText,
      thinking: parsed.thinking || undefined,
      model: resolveLocalExecutionModelLabel(
        settings,
        data.model,
        options?.activeLocalModelName
      ),
    };
  }

  // Web preview remote HTTPS via Express proxy
  const sendViaProxy = async (payloadBody: Record<string, unknown>) => {
    const proxyRes = await safeFetch(
      '/api/llm/chat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getWebProxyAuthHeaders(),
        },
        body: JSON.stringify({
          completionsUrl,
          token: sanitizeBearerToken(settings.llmAccessToken),
          extraHeaders: parseExtraHeadersJson(settings.llmExtraHeadersJson),
          payload: payloadBody,
        }),
      },
      initialTimeoutMs,
      signal
    );
    const rawText = await proxyRes.text();
    let proxyData: { text?: string; reasoning?: string; model?: string; error?: string } = {};
    try {
      proxyData = rawText ? (JSON.parse(rawText) as typeof proxyData) : {};
    } catch {
      proxyData = { error: rawText.slice(0, 220) };
    }
    return { proxyRes, proxyData };
  };

  let { proxyRes: res, proxyData: data } = await sendViaProxy(body);
  if (!res.ok && (res.status === 400 || res.status === 422)) {
    ({ proxyRes: res, proxyData: data } = await sendViaProxy(
      options?.jsonMode
        ? buildJsonModeFallbackBody(body, data.error || '')
        : buildMinimalOpenAiBody()
    ));
  }
  if (!res.ok) {
    throw new Error(data.error || `원격 LLM API 오류 (HTTP ${res.status})`);
  }
  const parsedProxy = extractThinkingAndContent(data.text ?? '', data.reasoning ?? '');
  const finalProxyText =
    options?.jsonMode && !parsedProxy.content.trim()
      ? (data.text ?? data.reasoning ?? '').trim()
      : parsedProxy.content;
  onStream?.({ ...parsedProxy, content: finalProxyText, isThinking: false });
  return {
    text: finalProxyText,
    thinking: parsedProxy.thinking || undefined,
    model: data.model || settings.llmModelName,
  };
}

/**
 * Multimodal Vision LLM request (OpenAI-compatible `image_url` format)
 * Used for RPG Maker screen/picture OCR + bounding-box translation overlay.
 */
export async function sendVisionLlmPrompt(
  settings: EngineSettings,
  systemInstruction: string,
  userPrompt: string,
  imageDataUrl: string,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  return runWithTrackedLocalLlmSignal(settings, signal, (effSignal) =>
    sendVisionLlmPromptImpl(settings, systemInstruction, userPrompt, imageDataUrl, effSignal)
  );
}

async function sendVisionLlmPromptImpl(
  settings: EngineSettings,
  systemInstruction: string,
  userPrompt: string,
  imageDataUrl: string,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (settings.activeLlmRuntime === 'litert_native') {
    if (!isNativeAndroidApp()) {
      throw new Error('LiteRT-LM (.litertlm) 온디바이스 비전 추론은 Android APK에서만 실행됩니다.');
    }
    const res = await new Promise<{ text: string; model: string; backend: string }>(
      (resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          void KoraOnDevice.cancelLiteRtChat().catch(() => {});
          reject(createAbortError());
        };
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          void KoraOnDevice.cancelLiteRtChat().catch(() => {});
          reject(new Error('LiteRT-LM 비전 추론 시간이 초과되었습니다 (90초).'));
        }, 90000);
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        KoraOnDevice.chatLiteRt({
          systemInstruction: systemInstruction.trim(),
          messages: [
            {
              role: 'user',
              content: userPrompt,
              images: [imageDataUrl],
            },
          ],
          temperature: 0.15,
          topP: 0.9,
          topK: 40,
        }).then(
          (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(val);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      }
    );
    const parsed = extractThinkingAndContent(res.text || '');
    return {
      text: parsed.content || (res.text || ''),
      model: `${res.model} (LiteRT ${res.backend})`,
    };
  }

  if (settings.activeLlmRuntime === 'aicore') {
    if (!isNativeAndroidApp()) {
      throw new AiCoreError(
        'UNAVAILABLE',
        'Android AICore (Gemini Nano) 온디바이스 비전 추론은 Android APK에서만 실행됩니다.'
      );
    }
    const res = await new Promise<{ text: string; thinking?: string; model: string }>(
      (resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          void KoraOnDevice.cancelAiCoreGeneration().catch(() => {});
          reject(createAbortError());
        };
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          void KoraOnDevice.cancelAiCoreGeneration().catch(() => {});
          reject(new AiCoreError('BUSY', 'AICore 비전 추론 시간이 초과되었습니다 (90초).'));
        }, 90000);
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        KoraOnDevice.generateAiCoreStream({
          systemInstruction: systemInstruction.trim(),
          messages: [
            {
              role: 'user',
              content: userPrompt,
              images: [imageDataUrl],
            },
          ],
          temperature: 0.15,
          topP: 0.9,
          topK: 40,
          maxOutputTokens: 1024,
        }).then(
          (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(val);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            const code = extractAiCoreErrorCode(err);
            reject(
              code === 'CANCELLED'
                ? createAbortError()
                : new AiCoreError(code, err instanceof Error ? err.message : String(err))
            );
          }
        );
      }
    );
    const parsed = extractThinkingAndContent(res.text || '', res.thinking || '');
    return {
      text: parsed.content || (res.text || ''),
      model: `${res.model || 'Gemini Nano'} (AICore)`,
    };
  }

  const targetBaseUrl =
    settings.activeLlmRuntime === 'llama_native'
      ? 'http://127.0.0.1:8080/v1'
      : settings.llmBaseUrl.trim();

  if (!targetBaseUrl) {
    throw new Error(
      '연결된 AI 모델이 없습니다. 로컬 비전 GGUF + mmproj 파일을 추가하거나 [설정 → 모델 · API]에서 비전 지원 API를 연결해 주세요.'
    );
  }

  const completionsUrl = deriveChatCompletionsUrl(targetBaseUrl);
  const isLocal = isLocalOrLanUrl(completionsUrl);
  const directMode = isLocal || isNativeAndroidApp();

  const visionRequestModel =
    settings.activeLlmRuntime === 'llama_native'
      ? stripLocalModelExt(getActiveLlamaRuntimeInfo()?.modelName) || 'local-vision-model'
      : settings.llmModelName || 'local-vision-model';

  const body: Record<string, unknown> = {
    model: visionRequestModel,
    temperature: 0.15,
    max_tokens: 2048,
    ...(isLocal ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    messages: [
      ...(systemInstruction.trim()
        ? [{ role: 'system', content: systemInstruction.trim() }]
        : []),
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          {
            type: 'image_url',
            image_url: { url: imageDataUrl },
          },
        ],
      },
    ],
  };

  if (directMode) {
    const cleanToken =
      settings.activeLlmRuntime === 'llama_native'
        ? ''
        : sanitizeBearerToken(settings.llmAccessToken);
    if (
      settings.activeLlmRuntime !== 'llama_native' &&
      !isLocal &&
      /openrouter\.ai|api\.openai\.com|api\.anthropic\.com/i.test(completionsUrl) &&
      !cleanToken
    ) {
      throw new Error(
        'API 키가 설정되어 있지 않습니다. [설정 → 모델 · API]에서 비전 모델 API 키를 입력해 주세요.'
      );
    }
    const effectiveToken = await resolveLoopbackToken(completionsUrl, cleanToken || undefined);
    const headers = buildDirectRemoteHeaders(
      completionsUrl,
      effectiveToken,
      settings.llmExtraHeadersJson
    );
    const res = await safeFetch(
      completionsUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      },
      settings.activeLlmRuntime === 'llama_native' ? 180000 : 90000,
      signal
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (
        settings.activeLlmRuntime === 'llama_native' &&
        /mmproj|image|multimodal|not supported|clip/i.test(errText)
      ) {
        throw new Error(
          `로컬 비전 처리 실패 (HTTP ${res.status}): 사용 중인 GGUF 모델과 짝이 맞는 mmproj(.gguf) 파일이 선택되었는지 확인해 주세요. (${errText.slice(0, 140)})`
        );
      }
      throw new Error(
        `비전 모델 응답 오류 (HTTP ${res.status}): ${errText.slice(0, 180)}`
      );
    }
    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const rawContent = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
    return {
      text: stripThinkingIfDisabled(rawContent, false),
      model:
        settings.activeLlmRuntime === 'llama_native'
          ? `${stripLocalModelExt(getActiveLlamaRuntimeInfo()?.modelName) || stripLocalModelExt(data.model) || 'llama.cpp'} (로컬 비전)`
          : data.model || settings.llmModelName,
    };
  }

  const res = await safeFetch(
    '/api/llm/chat',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getWebProxyAuthHeaders(),
      },
      body: JSON.stringify({
        completionsUrl,
        token: sanitizeBearerToken(settings.llmAccessToken),
        extraHeaders: parseExtraHeadersJson(settings.llmExtraHeadersJson),
        payload: body,
      }),
    },
    Math.max(30, Math.min(600, Math.round(settings.requestTimeoutSec ?? 180))) * 1000,
    signal
  );
  const rawText = await res.text();
  let data: { text?: string; reasoning?: string; model?: string; error?: string } = {};
  try {
    data = rawText ? (JSON.parse(rawText) as typeof data) : {};
  } catch {
    data = { error: rawText.slice(0, 220) };
  }
  if (!res.ok) {
    throw new Error(data.error || `비전 모델 API 오류 (HTTP ${res.status})`);
  }
  return {
    text: stripThinkingIfDisabled(data.text ?? '', false),
    model: data.model || settings.llmModelName,
  };
}

