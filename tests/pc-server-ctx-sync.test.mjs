import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import {
  buildServerLlmSettings,
  fetchPcServerEngineSettings,
  getPcServerCtxHint,
  resetPcServerCtxHintCacheForTest,
  syncPcServerCtxHints,
} from '../src/utils/pcServerClient.ts';
import { computeAdaptiveRagBudget } from '@rona/core-rag-ltm';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('PC 서버 ctx_size 영속화·자동 동기화 및 RAG 예산 반영', () => {
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    resetPcServerCtxHintCacheForTest(true);
  });

  afterEach(() => {
    resetPcServerCtxHintCacheForTest(true);
    globalThis.localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
  });

  it('설정 패널을 열지 않고 재시작한 상태에서도 localStorage 영속 캐시로 PC 서버 ctx_size가 요청과 RAG에 반영된다', async () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.50:8787',
      pcServerLlmModelId: 'llm:qwen3-32b.gguf',
      contextSize: 8192,
    };

    globalThis.fetch = async (url) => {
      assert.ok(String(url).includes('/api/engine/settings'));
      return new Response(
        JSON.stringify({
          ok: true,
          sdModelId: '',
          llmModelId: 'llm:qwen3-32b.gguf',
          sd: {},
          llm: { ctx_size: 32768 },
          sd_default: {},
          llm_default: { ctx_size: 16384 },
          sd_models: {},
          llm_models: { 'llm:qwen3-32b.gguf': { ctx_size: 32768 } },
          server: { llm_idle_timeout_sec: 300, sd_unload_grace_sec: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // 1) 최초 동기화
    await fetchPcServerEngineSettings(settings, { llmModelId: settings.pcServerLlmModelId });
    assert.equal(getPcServerCtxHint(settings), 32768);

    // 2) 앱 재시작 시뮬레이션: 메모리 캐시만 초기화하고 localStorage는 유지, 설정 패널 미진입
    resetPcServerCtxHintCacheForTest(false);

    const serverSettings = buildServerLlmSettings(settings);
    assert.equal(serverSettings.contextSize, 32768, '재시작 후에도 PC 서버 모델별 ctx_size(32768)가 복원되어야 함');

    // ChatWorkspace.runSoloUnifiedRag가 buildServerLlmSettings(settings)를 전달했을 때의 RAG 예산 확인
    const ragBudget = computeAdaptiveRagBudget(serverSettings, {
      scanDepth: 6,
      tokenBudget: 2048,
      recursiveScanning: true,
      fullWordMatching: false,
    });
    assert.ok(
      ragBudget.tokenBudget > 4800,
      `PC 서버 32K ctx_size가 RAG 예산에 반영되어야 함 (실제: ${ragBudget.tokenBudget})`
    );
  });

  it('초기 저장소가 비어 있어도 syncPcServerCtxHints 호출로 실제 PC 서버 ctx_size를 자동 동기화한다', async () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.51:8787',
      pcServerLlmModelId: 'llm:gemma4-27b.gguf',
      contextSize: 8192,
    };

    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls += 1;
      assert.ok(String(url).includes('/api/engine/settings'));
      return new Response(
        JSON.stringify({
          ok: true,
          sdModelId: '',
          llmModelId: 'llm:gemma4-27b.gguf',
          sd: {},
          llm: { ctx_size: 24576 },
          sd_default: {},
          llm_default: { ctx_size: 24576 },
          sd_models: {},
          llm_models: {},
          server: { llm_idle_timeout_sec: 300, sd_unload_grace_sec: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    assert.equal(buildServerLlmSettings(settings).contextSize, 8192);
    const synced = await syncPcServerCtxHints(settings, { llmModelId: settings.pcServerLlmModelId });
    assert.equal(synced, 24576);
    assert.equal(fetchCalls, 1);
    assert.equal(buildServerLlmSettings(settings).contextSize, 24576);
  });
});
