import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Link2,
  RefreshCw,
  Server,
  ShieldCheck,
  Sliders,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type { EngineSettings, HardwareBackend, KvQuantType } from '../types/studio';
import {
  testComfyConnection,
  testForgeConnection,
  testLocalLlmConnection,
  type BackendConnectionResult,
} from '../utils/localBackends';
import {
  detectRuntimeEnvironment,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { estimateKvCacheMB } from '../utils/fileParsers';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onClearHistory: () => void;
  onClearCache: () => void;
  messageCount: number;
  modelCount: number;
}

const KV_QUANT_OPTIONS: KvQuantType[] = [
  'f32',
  'f16',
  'bf16',
  'q8_0',
  'q5_0',
  'q5_1',
  'q4_0',
  'q4_1',
  'iq4_nl',
];

const ACCEL_OPTIONS: Array<{ id: HardwareBackend; label: string }> = [
  { id: 'none', label: '없음 (CPU)' },
  { id: 'opencl', label: 'OpenCL (GPU)' },
  { id: 'vulkan', label: 'Vulkan (GPU)' },
  { id: 'qnn', label: 'Qualcomm QNN (NPU)' },
  { id: 'litert', label: 'LiteRT (AI Edge)' },
];

export const EngineSettingsView: React.FC<EngineSettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onClearCache,
  messageCount,
  modelCount,
}) => {
  const [section, setSection] = useState<
    'connections' | 'sampling' | 'hardware' | 'prompt' | 'storage_engine'
  >('connections');

  const [llmTest, setLlmTest] = useState<BackendConnectionResult | null>(null);
  const [forgeTest, setForgeTest] = useState<BackendConnectionResult | null>(null);
  const [comfyTest, setComfyTest] = useState<BackendConnectionResult | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [llmModelFilter, setLlmModelFilter] = useState('');
  const [revealToken, setRevealToken] = useState(false);
  const [revealLlmKey, setRevealLlmKey] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const runtimeEnv = detectRuntimeEnvironment();
  const isNative = isNativeAndroidApp();
  const kvEstMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheQuant);
  const [deviceStatus, setDeviceStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [loadingDeviceStatus, setLoadingDeviceStatus] = useState(false);

  const refreshDeviceStatus = async () => {
    if (!isNative) return;
    setLoadingDeviceStatus(true);
    try {
      const st = await KoraOnDevice.getEngineStatus();
      setDeviceStatus(st);
    } catch {
      // ignore on web
    } finally {
      setLoadingDeviceStatus(false);
    }
  };

  useEffect(() => {
    if (!isNative) return;
    void refreshDeviceStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative]);

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const runTest = async (kind: 'llm' | 'forge' | 'comfy') => {
    setTestingKey(kind);
    try {
      if (kind === 'llm') {
        const res = await testLocalLlmConnection(
          settings.llmBaseUrl,
          settings.llmAccessToken
        );
        setLlmTest(res);
        if (res.ok && res.models) {
          onUpdateSettings({
            llmFetchedModels: res.models,
            useBuiltInFreeChat: false,
            ...(res.models[0] && !res.models.includes(settings.llmModelName)
              ? { llmModelName: res.models[0] }
              : {}),
          });
        }
      } else if (kind === 'forge') {
        const res = await testForgeConnection(
          settings.forgeUrl,
          settings.forgeAccessToken
        );
        setForgeTest(res);
        if (res.ok) {
          onUpdateSettings({
            forgeFetchedModels: res.models || [],
            forgeFetchedLoras: res.loras || [],
          });
        }
      } else {
        const res = await testComfyConnection(
          settings.comfyUrl,
          settings.comfyAccessToken
        );
        setComfyTest(res);
        if (res.ok) {
          onUpdateSettings({
            comfyFetchedModels: res.models || [],
            comfyFetchedLoras: res.loras || [],
            comfyFetchedVaes: res.vaes || [],
            comfyFetchedClips: res.clips || [],
            comfyInstalledNodes: res.installedNodes || [],
            comfyManagerAvailable: Boolean(res.managerAvailable),
          });
        }
      }
    } finally {
      setTestingKey(null);
    }
  };

  const updateBigMoe = (patch: Partial<EngineSettings['bigMoe']>) =>
    onUpdateSettings({ bigMoe: { ...settings.bigMoe, ...patch } });

  const filteredLlmModels = settings.llmFetchedModels.filter(
    (m) =>
      !llmModelFilter.trim() ||
      m.toLowerCase().includes(llmModelFilter.trim().toLowerCase())
  );

  const llamaCliPreview = [
    `llama-server -m "${settings.llmModelName}"`,
    `--host 0.0.0.0 --port 8080 -c ${settings.contextSize} -t ${settings.nThreads} -b ${settings.nBatch}`,
    `-ngl ${settings.hardwareBackend === 'none' ? 0 : settings.gpuOffloadLayers}`,
    settings.flashAttention ? '-fa on' : '-fa off',
    `-ctk ${settings.kvCacheQuant} -ctv ${settings.kvCacheQuant}`,
    settings.noMmap || (settings.bigMoe.enabled && settings.bigMoe.ioMode === 'direct_io')
      ? '--no-mmap'
      : '',
    settings.bigMoe.enabled
      ? `-ot "${settings.bigMoe.tensorOverridePattern || 'blk\\..*\\.ffn_.*_exps=CPU'}"`
      : '',
    settings.bigMoe.enabled && settings.bigMoe.mode === 'manual'
      ? `# BigMoe 수동: RAM캐시 ${settings.bigMoe.ramBudgetGB.toFixed(1)}GB · 상주레이어 ${settings.bigMoe.expertCacheLayers} · 프리페치 ${settings.bigMoe.prefetchThreads}T · I/O ${settings.bigMoe.ioMode}`
      : settings.bigMoe.enabled
        ? `# BigMoe 자동 스케줄링 (모바일 ${settings.mobileStorageBudgetGB.toFixed(1)}GB 예산 기준)`
        : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      <input
        ref={backupInputRef}
        type="file"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const text = await f.text();
          onImportBackup(text);
          e.target.value = '';
        }}
      />

      <div className="max-w-5xl mx-auto p-4 lg:p-6 pb-24 md:pb-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              엔진 · 가속 · 로컬 API 상세 설정
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              런타임 환경: {runtimeEnv.label}
              {deviceStatus
                ? ` · 여유 저장소 ${deviceStatus.freeStorageGB.toFixed(1)}GB · 가용 RAM ${deviceStatus.freeRamGB.toFixed(1)}/${deviceStatus.totalRamGB.toFixed(1)}GB`
                : ''}
            </p>
          </div>
          <div className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630]">
            <button
              type="button"
              onClick={() => onUpdateSettings({ theme: 'dark' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                settings.theme === 'dark'
                  ? 'bg-[#3B9EFF] text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              다크
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ theme: 'light' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                settings.theme === 'light'
                  ? 'bg-[#3B9EFF] text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              라이트
            </button>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'connections' as const, label: '로컬 API · Forge · ComfyUI', icon: Link2 },
            { id: 'hardware' as const, label: 'CPU · 가속 · BigMoe · RAG', icon: Cpu },
            { id: 'sampling' as const, label: '샘플링 · DRY · XTC', icon: Sliders },
            { id: 'prompt' as const, label: '프롬프트 포맷', icon: Terminal },
            { id: 'storage_engine' as const, label: '저장소 · 내장 엔진', icon: Smartphone },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  section === tab.id
                    ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                    : 'bg-white dark:bg-[#14161C] border-slate-200 dark:border-[#222630] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: UNIFIED API CONNECTIONS (OpenAI / OpenRouter / llama.cpp / Ollama / Forge / ComfyUI) */}
        {section === 'connections' && (
          <div className="space-y-4">
            {/* Unified Chat API Card (No rigid provider dropdown — Endpoint URL + Key + Live Model Dropdown) */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    채팅 API 연결 (통합 엔드포인트 URL · 모델 자동 조회)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    프로바이더 구분 없이 llama.cpp, Ollama, OpenRouter(/api/v1/chat/completions) 등 OpenAI 호환 URL만 입력하면 등록된 모델 목록을 드롭다운으로 불러옵니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => runTest('llm')}
                  disabled={testingKey === 'llm'}
                  className="h-9 px-3.5 rounded-lg bg-[#3B9EFF] text-white hover:bg-[#2B8EF0] text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingKey === 'llm' ? 'animate-spin' : ''}`} />
                  연결 · 모델 불러오기
                </button>
              </div>

              {/* Quick Endpoint Fill Chips */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500 dark:text-slate-400 mr-1">빠른 주소 입력:</span>
                {[
                  {
                    label: 'llama.cpp (8080)',
                    url: 'http://127.0.0.1:8080/v1/chat/completions',
                  },
                  {
                    label: 'Ollama (11434)',
                    url: 'http://127.0.0.1:11434/v1/chat/completions',
                  },
                  {
                    label: 'OpenRouter (/api/v1/chat/completions)',
                    url: 'https://openrouter.ai/api/v1/chat/completions',
                  },
                  {
                    label: 'LM Studio (1234)',
                    url: 'http://127.0.0.1:1234/v1/chat/completions',
                  },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        llmBaseUrl: preset.url,
                        useBuiltInFreeChat: false,
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono transition-colors ${
                      settings.llmBaseUrl === preset.url
                        ? 'bg-[#3B9EFF]/15 border-[#3B9EFF] text-[#3B9EFF]'
                        : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    엔드포인트 URL
                  </label>
                  <input
                    type="text"
                    value={settings.llmBaseUrl}
                    onChange={(e) => onUpdateSettings({ llmBaseUrl: e.target.value })}
                    placeholder="https://openrouter.ai/api/v1/chat/completions 또는 http://127.0.0.1:8080/v1"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    API 키 / Bearer 토큰 (OpenRouter 등 원격 인증용 · 자동 저장됨)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type={revealLlmKey ? 'text' : 'password'}
                      value={settings.llmAccessToken}
                      onChange={(e) => {
                        const val = e.target.value;
                        onUpdateSettings({
                          llmAccessToken: val,
                          ...(val.trim() ? { useBuiltInFreeChat: false } : {}),
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void runTest('llm');
                        }
                      }}
                      placeholder="OpenRouter는 sk-or-... 입력 후 [연결 · 모델 불러오기] 클릭"
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setRevealLlmKey((v) => !v)}
                      className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] flex items-center justify-center text-slate-500 hover:text-[#3B9EFF]"
                      aria-label={revealLlmKey ? 'API 키 숨기기' : 'API 키 표시'}
                    >
                      {revealLlmKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {llmTest && (
                <p
                  className={`text-xs font-mono px-3 py-2 rounded-lg ${
                    llmTest.ok
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {llmTest.message} ({llmTest.latencyMs}ms)
                </p>
              )}

              {/* Dynamic Fetched Model Dropdown + Optional Search Filter */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    모델 선택 드롭다운 (감지됨: {settings.llmFetchedModels.length}개)
                  </label>
                  {settings.llmFetchedModels.length > 10 && (
                    <input
                      type="text"
                      value={llmModelFilter}
                      onChange={(e) => setLlmModelFilter(e.target.value)}
                      placeholder="모델명 필터 (예: claude, qwen, deepseek, free)..."
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs text-slate-900 dark:text-slate-100 w-full sm:w-60"
                    />
                  )}
                </div>

                {settings.llmFetchedModels.length > 0 ? (
                  <select
                    value={settings.llmModelName}
                    onChange={(e) =>
                      onUpdateSettings({
                        llmModelName: e.target.value,
                        useBuiltInFreeChat: false,
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                  >
                    {!filteredLlmModels.includes(settings.llmModelName) && settings.llmModelName && (
                      <option value={settings.llmModelName}>
                        {settings.llmModelName} (현재 선택)
                      </option>
                    )}
                    {filteredLlmModels.map((modelId) => (
                      <option key={modelId} value={modelId}>
                        {modelId}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={settings.llmModelName}
                      onChange={(e) => onUpdateSettings({ llmModelName: e.target.value })}
                      placeholder="직접 입력하거나 위 [연결 · 모델 불러오기]를 눌러 드롭다운을 채우세요"
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.useBuiltInFreeChat}
                        onChange={(e) =>
                          onUpdateSettings({ useBuiltInFreeChat: e.target.checked })
                        }
                        className="accent-[#3B9EFF] w-4 h-4"
                      />
                      <span>미연결 시 내장 무료 테스트 채팅 사용</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.rememberTokens}
                        onChange={(e) =>
                          onUpdateSettings({ rememberTokens: e.target.checked })
                        }
                        className="accent-[#3B9EFF] w-4 h-4"
                      />
                      <span>앱에 API 키·토큰 자동 저장 (기기 암호화 보관)</span>
                    </label>
                  </div>
                  {(settings.llmAccessToken ||
                    settings.forgeAccessToken ||
                    settings.comfyAccessToken ||
                    settings.hfToken ||
                    settings.civitaiToken) && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          llmAccessToken: '',
                          forgeAccessToken: '',
                          comfyAccessToken: '',
                          hfToken: '',
                          civitaiToken: '',
                        })
                      }
                      className="text-[11px] text-rose-500 hover:underline whitespace-nowrap"
                    >
                      저장된 토큰 모두 지우기
                    </button>
                  )}
                </div>
              </div>

            </section>

            {/* Forge & ComfyUI Local Image/Video Bridge */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  이미지 · 비디오 API 연결 (Forge · ComfyUI · sd.cpp)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  연결 확인을 누르면 서버에 등록된 체크포인트·UNET·GGUF·LoRA 목록을 자동으로 가져와 이미지/비디오 탭 드롭다운에 표시합니다.
                </p>
              </div>

              <div className="space-y-3">
                {/* Forge */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Stable Diffusion WebUI Forge (/sdapi/v1/txt2img)
                    </span>
                    <button
                      type="button"
                      onClick={() => runTest('forge')}
                      disabled={testingKey === 'forge'}
                      className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2C3240] text-xs font-medium text-[#3B9EFF] hover:bg-[#3B9EFF]/10"
                    >
                      {testingKey === 'forge' ? '불러오는 중...' : '연결 · 모델 불러오기'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={settings.forgeUrl}
                      onChange={(e) => onUpdateSettings({ forgeUrl: e.target.value })}
                      placeholder="http://127.0.0.1:7860"
                      className="sm:col-span-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="password"
                      value={settings.forgeAccessToken}
                      onChange={(e) => onUpdateSettings({ forgeAccessToken: e.target.value })}
                      placeholder="인증 토큰 (선택)"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {settings.forgeFetchedModels.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-500">
                        감지된 Forge 체크포인트 ({settings.forgeFetchedModels.length}개 · LoRA{' '}
                        {settings.forgeFetchedLoras.length}개)
                      </span>
                      <select
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                        defaultValue={settings.forgeFetchedModels[0]}
                      >
                        {settings.forgeFetchedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                    <span className="truncate">
                      권장 실행 플래그: --api --listen --cors-allow-origins=*
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('forge-flag', '--api --listen --cors-allow-origins=*')
                      }
                      className="text-[#3B9EFF] shrink-0"
                    >
                      {copiedId === 'forge-flag' ? '복사됨' : '복사'}
                    </button>
                  </div>
                  {forgeTest && (
                    <p
                      className={`text-xs font-mono ${
                        forgeTest.ok ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {forgeTest.message}
                    </p>
                  )}
                </div>

                {/* ComfyUI */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      ComfyUI (/prompt + WebSocket /ws + /object_info 누락 노드 진단)
                    </span>
                    <button
                      type="button"
                      onClick={() => runTest('comfy')}
                      disabled={testingKey === 'comfy'}
                      className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2C3240] text-xs font-medium text-[#3B9EFF] hover:bg-[#3B9EFF]/10"
                    >
                      {testingKey === 'comfy' ? '스캔 중...' : '연결 · 모델/노드 스캔'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={settings.comfyUrl}
                      onChange={(e) => onUpdateSettings({ comfyUrl: e.target.value })}
                      placeholder="http://127.0.0.1:8188"
                      className="sm:col-span-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="password"
                      value={settings.comfyAccessToken}
                      onChange={(e) => onUpdateSettings({ comfyAccessToken: e.target.value })}
                      placeholder="인증 토큰 (선택)"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {settings.comfyFetchedModels.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-500">
                        감지된 ComfyUI 모델 ({settings.comfyFetchedModels.length}개 · 설치 노드{' '}
                        {settings.comfyInstalledNodes.length}개
                        {settings.comfyManagerAvailable ? ' · ComfyUI-Manager 지원' : ''})
                      </span>
                      <select
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                        defaultValue={settings.comfyFetchedModels[0]}
                      >
                        {settings.comfyFetchedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                    <span className="truncate">
                      권장 실행 플래그: python main.py --listen 0.0.0.0 --enable-cors-header
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          'comfy-flag',
                          'python main.py --listen 0.0.0.0 --enable-cors-header'
                        )
                      }
                      className="text-[#3B9EFF] shrink-0"
                    >
                      {copiedId === 'comfy-flag' ? '복사됨' : '복사'}
                    </button>
                  </div>
                  {comfyTest && (
                    <p
                      className={`text-xs font-mono ${
                        comfyTest.ok ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {comfyTest.message}
                    </p>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: CPU / HARDWARE ACCELERATION / BIGMOEONEDGE / LTM RAG */}
        {section === 'hardware' && (
          <div className="space-y-4">
            {/* Hardware Acceleration */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                하드웨어 가속 백엔드 (Vulkan · OpenCL · Qualcomm QNN · LiteRT)
              </h2>
              <div className="flex flex-wrap gap-2">
                {ACCEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ hardwareBackend: opt.id })}
                    className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      settings.hardwareBackend === opt.id
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    오프로딩할 레이어 수 (n_gpu_layers)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={settings.gpuOffloadLayers}
                    onChange={(e) =>
                      onUpdateSettings({ gpuOffloadLayers: Number(e.target.value) || 0 })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    비전 / Omni 모델 하드웨어 가속
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['none', 'gpu', 'npu'] as const).map((vb) => (
                      <button
                        key={vb}
                        type="button"
                        onClick={() => onUpdateSettings({ visionBackend: vb })}
                        className={`h-10 rounded-xl text-xs font-semibold border ${
                          settings.visionBackend === vb
                            ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                            : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {vb === 'none' ? '없음' : vb.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    모바일 여유공간 상한 ({settings.mobileStorageBudgetGB.toFixed(1)} GB)
                  </label>
                  <input
                    type="range"
                    min={6}
                    max={16}
                    step={0.5}
                    value={settings.mobileStorageBudgetGB}
                    onChange={(e) =>
                      onUpdateSettings({ mobileStorageBudgetGB: Number(e.target.value) })
                    }
                    className="studio-slider w-full mt-3"
                  />
                </div>
              </div>
            </section>

            {/* KV Cache Quantization */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  KV 캐시 양자화
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#3B9EFF]">
                  예상 점유: ~{kvEstMB} MB (ctx {settings.contextSize})
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {KV_QUANT_OPTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onUpdateSettings({ kvCacheQuant: q })}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-mono font-semibold border transition-colors ${
                      settings.kvCacheQuant === q
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </section>

            {/* CPU, Memory & BigMoeOnEdge / LTM RAG */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                CPU · 메모리 · 경량 서빙 최적화 (BigMoeOnEdge · llm-ltm · llama.cpp-omni)
              </h2>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(
                  [
                    ['nThreads', 'N Threads', 1, 16],
                    ['nBatch', 'N Batch', 64, 4096],
                    ['contextSize', 'Context 길이', 1024, 32768],
                    ['maxTokens', '최대 출력 토큰', 128, 4096],
                  ] as const
                ).map(([field, label, min, max]) => (
                  <div key={field}>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      {label}
                    </label>
                    <input
                      type="number"
                      min={min}
                      max={max}
                      value={settings[field]}
                      onChange={(e) =>
                        onUpdateSettings({ [field]: Number(e.target.value) || min })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    label: 'Flash Attention 활성화',
                    desc: '메모리 대역폭과 장문 컨텍스트 RAM 점유를 대폭 절감합니다.',
                    checked: settings.flashAttention,
                    onChange: (v: boolean) => onUpdateSettings({ flashAttention: v }),
                  },
                  {
                    label: 'CPU Repack 활성화',
                    desc: '모바일 ARM NEON/DotProd 명령어에 맞게 Q4 가중치를 재배치합니다.',
                    checked: settings.cpuRepack,
                    onChange: (v: boolean) => onUpdateSettings({ cpuRepack: v }),
                  },
                  {
                    label: 'MMap 사용 안 함 (--no-mmap)',
                    desc: '기본값(끔)을 유지하면 스토리지 페이징으로 RAM 피크를 억제합니다.',
                    checked: settings.noMmap,
                    onChange: (v: boolean) => onUpdateSettings({ noMmap: v }),
                  },
                  {
                    label: 'BigMoeOnEdge 전문가 오프로딩',
                    desc: 'MoE 모델의 희소 FFN 전문가를 플래시/CPU로 스트리밍해 RAM보다 큰 모델을 8~12GB 폰에서 구동합니다.',
                    checked: settings.bigMoe.enabled,
                    onChange: (v: boolean) => updateBigMoe({ enabled: v }),
                  },
                  {
                    label: 'llm-ltm 로컬 장기 메모리 RAG',
                    desc: '전체 대화를 컨텍스트에 쌓지 않고 관련 기억만 검색 주입해 KV 캐시를 절약합니다.',
                    checked: settings.ltmRagEnabled,
                    onChange: (v: boolean) => onUpdateSettings({ ltmRagEnabled: v }),
                  },
                  {
                    label: 'llama.cpp-omni 음성·비전 파이프라인',
                    desc: '멀티모달 오디오/이미지 프로젝터를 필요 시에만 온디맨드 로드합니다.',
                    checked: settings.omniAudioEnabled,
                    onChange: (v: boolean) => onUpdateSettings({ omniAudioEnabled: v }),
                  },
                ].map((item) => (
                  <label
                    key={item.label}
                    className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#171A21] cursor-pointer"
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {item.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={(e) => item.onChange(e.target.checked)}
                      className="accent-[#3B9EFF] w-4 h-4 mt-0.5 shrink-0"
                    />
                  </label>
                ))}
              </div>

              {/* BigMoeOnEdge Detailed Offloading Configuration */}
              {settings.bigMoe.enabled && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-[#3B9EFF]/35 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        BigMoeOnEdge 오프로딩 세부 설정
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        자동 스케줄링은 기기 RAM에 맞춰 전문가 캐시·스트리밍을 자동 최적화하며, 수동 모드에서 캐시·I/O·텐서 패턴을 직접 조정할 수 있습니다.
                      </p>
                    </div>
                    <div className="inline-flex p-0.5 rounded-lg bg-slate-200 dark:bg-[#101218]">
                      {(
                        [
                          ['auto', '자동 스케줄링 (권장)'],
                          ['manual', '수동 세부 조정'],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateBigMoe({ mode: m })}
                          className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                            settings.bigMoe.mode === m
                              ? 'bg-[#3B9EFF] text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {settings.bigMoe.mode === 'auto' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#242934]">
                        <p className="text-[11px] text-slate-500">자동 전문가 RAM 캐시</p>
                        <p className="font-mono font-semibold text-[#3B9EFF] mt-0.5 tabular-nums">
                          가용 RAM의 ~50% 동적 할당
                        </p>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#242934]">
                        <p className="text-[11px] text-slate-500">플래시 스트리밍 I/O</p>
                        <p className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                          mmap 비동기 프리페치
                        </p>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#12141A] border border-slate-200 dark:border-[#242934]">
                        <p className="text-[11px] text-slate-500">오프로딩 대상 텐서</p>
                        <p className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                          {settings.bigMoe.tensorOverridePattern}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            RAM 전문가 캐시 상한 ({settings.bigMoe.ramBudgetGB.toFixed(1)} GB)
                          </label>
                          <input
                            type="range"
                            min={1.5}
                            max={10.0}
                            step={0.5}
                            value={settings.bigMoe.ramBudgetGB}
                            onChange={(e) =>
                              updateBigMoe({ ramBudgetGB: Number(e.target.value) })
                            }
                            className="studio-slider w-full mt-2"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            RAM 상주 MoE 레이어 수
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={32}
                            value={settings.bigMoe.expertCacheLayers}
                            onChange={(e) =>
                              updateBigMoe({
                                expertCacheLayers: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            전문가 프리페치 스레드
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={8}
                            value={settings.bigMoe.prefetchThreads}
                            onChange={(e) =>
                              updateBigMoe({
                                prefetchThreads: Math.max(1, Number(e.target.value) || 2),
                              })
                            }
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            플래시 스토리지 I/O 방식
                          </label>
                          <select
                            value={settings.bigMoe.ioMode}
                            onChange={(e) =>
                              updateBigMoe({
                                ioMode: e.target.value as EngineSettings['bigMoe']['ioMode'],
                              })
                            }
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="mmap">mmap 페이징 스트리밍 (기본)</option>
                            <option value="direct_io">Direct I/O (OS 캐시 우회)</option>
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            텐서 오프로딩 정규식 (--override-tensor)
                          </label>
                          <input
                            type="text"
                            value={settings.bigMoe.tensorOverridePattern}
                            onChange={(e) =>
                              updateBigMoe({ tensorOverridePattern: e.target.value })
                            }
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] font-mono text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-500">패턴 프리셋:</span>
                        {[
                          { label: 'Qwen3 / Mixtral MoE', val: 'blk\\..*\\.ffn_.*_exps=CPU' },
                          { label: '상위 8레이어만 GPU', val: 'blk\\.([8-9]|[1-9][0-9])\\.ffn_.*_exps=CPU' },
                          { label: '전체 FFN CPU 오프로딩', val: 'blk\\..*\\.ffn_.*=CPU' },
                        ].map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => updateBigMoe({ tensorOverridePattern: p.val })}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Generated llama-server command */}
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0C0F] border border-slate-200 dark:border-[#222630] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    현재 설정 기반 llama.cpp 최적화 실행 명령
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('llama-cmd', llamaCliPreview)}
                    className="text-[#3B9EFF] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    {copiedId === 'llama-cmd' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === 'llama-cmd' ? '복사됨' : '복사'}
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all">
                  {llamaCliPreview}
                </pre>
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: SAMPLING, XTC & DRY REPETITION CONTROL (Layla full parity) */}
        {section === 'sampling' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                샘플링 및 XTC
              </h2>
              {(
                [
                  ['temperature', 'Temperature', 0.05],
                  ['topP', 'Top P', 0.01],
                  ['topK', 'Top K', 1],
                  ['minP', 'Min P', 0.01],
                  ['typicalP', 'Typical P', 0.05],
                  ['xtcProbability', 'XTC 확률', 0.05],
                  ['xtcThreshold', 'XTC 임계값', 0.05],
                ] as const
              ).map(([field, label, step]) => (
                <div key={field} className="flex items-center justify-between gap-4">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {label}
                  </label>
                  <input
                    type="number"
                    step={step}
                    value={settings[field]}
                    onChange={(e) =>
                      onUpdateSettings({ [field]: Number(e.target.value) })
                    }
                    className="w-28 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-right text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              ))}
            </section>

            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                반복 제어 (DRY & Repeat Penalty)
              </h2>
              {(
                [
                  ['repeatPenalty', '반복 페널티', 0.01],
                  ['dryMultiplier', 'DRY 배수', 0.05],
                  ['dryBase', 'DRY 기본값', 0.05],
                  ['dryAllowedLength', 'DRY 허용 길이', 1],
                  ['repeatPenaltyRange', '반복 페널티 범위', 64],
                  ['dryPenaltyRange', 'DRY 페널티 범위', 64],
                ] as const
              ).map(([field, label, step]) => (
                <div key={field} className="flex items-center justify-between gap-4">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {label}
                  </label>
                  <input
                    type="number"
                    step={step}
                    value={settings[field]}
                    onChange={(e) =>
                      onUpdateSettings({ [field]: Number(e.target.value) })
                    }
                    className="w-28 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono tabular-nums text-right text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              ))}
            </section>
          </div>
        )}

        {/* TAB 4: PROMPT FORMATTING (Layla Prompt Editor parity) */}
        {section === 'prompt' && (
          <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  프롬프트 포맷팅 및 템플릿
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  ChatML, Llama 3, Gemma 등 로컬 GGUF/LiteRT 모델별 시스템 래퍼와 중지 구문을 설정합니다.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
                <span>생각 유지 (&lt;think&gt;)</span>
                <input
                  type="checkbox"
                  checked={settings.keepThinking}
                  onChange={(e) => onUpdateSettings({ keepThinking: e.target.checked })}
                  className="accent-[#3B9EFF] w-4 h-4"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(
                [
                  ['systemPromptStart', '시스템 프롬프트 시작'],
                  ['systemPromptEnd', '시스템 프롬프트 끝'],
                  ['inputPrefix', '입력 접두사'],
                  ['inputSuffix', '입력 접미사'],
                  ['stopStrings', '중지 구문 (줄바꿈 구분)'],
                  ['contextPrefix', '컨텍스트 접두사'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    {label}
                  </label>
                  <textarea
                    rows={2}
                    value={settings[field]}
                    onChange={(e) => onUpdateSettings({ [field]: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-2.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 5: STORAGE, EMBEDDED ON-DEVICE ENGINE & BACKUP */}
        {section === 'storage_engine' && (
          <div className="space-y-4">
            {/* Embedded On-Device Native Engine Status (llama.cpp + sd.cpp) */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#3B9EFF]" />
                    내장 온디바이스 추론 엔진 상태 (llama.cpp · sd.cpp)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    외부 앱 없이 이 앱 자체에서 GGUF LLM 채팅과 Stable Diffusion/Flux 이미지 생성·양자화를 단독 실행합니다.
                  </p>
                </div>
                {isNative && (
                  <button
                    type="button"
                    onClick={() => void refreshDeviceStatus()}
                    disabled={loadingDeviceStatus}
                    className="h-9 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingDeviceStatus ? 'animate-spin' : ''}`} />
                    기기 상태 갱신
                  </button>
                )}
              </div>

              {isNative && deviceStatus ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                      <p className="text-[11px] text-slate-500">내장 llama.cpp (LLM)</p>
                      <p className={`text-xs font-mono font-semibold mt-1 ${deviceStatus.hasLlamaBinary ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {deviceStatus.hasLlamaBinary
                          ? deviceStatus.llamaRunning
                            ? '실행 중 (8080)'
                            : '내장됨 (대기)'
                          : '바이너리 없음'}
                      </p>
                      {deviceStatus.llamaRunning && deviceStatus.llamaLoadedModel && (
                        <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                          {deviceStatus.llamaLoadedModel}
                        </p>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                      <p className="text-[11px] text-slate-500">내장 sd.cpp (이미지·양자화)</p>
                      <p className={`text-xs font-mono font-semibold mt-1 ${deviceStatus.hasSdBinary ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {deviceStatus.hasSdBinary
                          ? deviceStatus.sdRunning
                            ? '추론 실행 중'
                            : '내장됨 (준비 완료)'
                          : '바이너리 없음'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                      <p className="text-[11px] text-slate-500">실제 기기 여유 저장공간</p>
                      <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                        {deviceStatus.freeStorageGB.toFixed(2)} GB / {deviceStatus.totalStorageGB.toFixed(1)} GB
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36]">
                      <p className="text-[11px] text-slate-500">실제 기기 RAM · CPU</p>
                      <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                        {deviceStatus.freeRamGB.toFixed(1)} / {deviceStatus.totalRamGB.toFixed(1)} GB · {deviceStatus.cpuCores}코어
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await KoraOnDevice.requestStoragePermission();
                        setTimeout(() => void refreshDeviceStatus(), 800);
                      }}
                      className={`h-9 px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                        deviceStatus.hasAllFilesAccess
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-[#3B9EFF] bg-[#3B9EFF] text-white'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {deviceStatus.hasAllFilesAccess
                        ? '모든 파일 접근 권한 허용됨'
                        : '모든 파일 접근 권한 허용 (Download 모델 스캔용)'}
                    </button>

                    {deviceStatus.llamaRunning && (
                      <button
                        type="button"
                        onClick={async () => {
                          await KoraOnDevice.stopLlamaServer();
                          await refreshDeviceStatus();
                        }}
                        className="h-9 px-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Square className="w-3.5 h-3.5" />
                        내장 llama.cpp 서버 중지
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#171A21] border border-slate-200 dark:border-[#262B36] text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {isNative
                    ? '기기 엔진 상태를 불러오는 중입니다...'
                    : '현재 웹 미리보기 환경입니다. Android 기기에 설치된 앱에서는 내장 ARM64 llama.cpp 및 stable-diffusion.cpp 엔진 상태와 실제 기기 RAM·여유 저장공간이 여기에 실시간 표시됩니다.'}
                </div>
              )}
            </section>

            {/* Storage & Download Mirror */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#3B9EFF]" />
                모델 저장 폴더 및 다운로드 미러
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ storageLocation: 'private' })}
                  className={`p-3.5 rounded-xl border text-left ${
                    settings.storageLocation === 'private'
                      ? 'bg-[#3B9EFF]/10 border-[#3B9EFF]'
                      : 'border-slate-200 dark:border-[#262B36]'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    앱 전용 저장소 (Private)
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Android/data/com.korastudio.app/files
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ storageLocation: 'shared_download' })}
                  className={`p-3.5 rounded-xl border text-left ${
                    settings.storageLocation === 'shared_download'
                      ? 'bg-[#3B9EFF]/10 border-[#3B9EFF]'
                      : 'border-slate-200 dark:border-[#262B36]'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    공용 Download 폴더 (기기 모델 공유)
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Download/KoraStudio (중복 다운로드 방지)
                  </p>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
                  다운로드 소스:
                </span>
                {(
                  [
                    ['huggingface', 'Hugging Face (huggingface.co)'],
                    ['hf-mirror', 'hf-mirror.com'],
                    ['custom', '커스텀 미러'],
                  ] as const
                ).map(([src, label]) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => onUpdateSettings({ downloadSource: src })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      settings.downloadSource === src
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>

            {/* Local Network LAN API */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                    원격 LAN API 인증 토큰 (선택)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    외부 PC나 다른 기기의 sd.cpp LAN 서버에 연결할 때 사용할 Bearer 토큰을 설정합니다.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.lanApiEnabled}
                  onChange={(e) => onUpdateSettings({ lanApiEnabled: e.target.checked })}
                  className="accent-[#3B9EFF] w-5 h-5 mt-0.5 shrink-0"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type={revealToken ? 'text' : 'password'}
                  value={settings.lanApiToken}
                  onChange={(e) => onUpdateSettings({ lanApiToken: e.target.value })}
                  placeholder="외부 LAN 서버 인증 토큰 입력 (필요 시)"
                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] font-mono text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setRevealToken((v) => !v)}
                  className="h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {revealToken ? '숨기기' : '표시'}
                </button>
                <button
                  type="button"
                  onClick={() => copyText('lan-token', settings.lanApiToken)}
                  className="h-10 px-3.5 rounded-xl bg-[#3B9EFF] text-white text-xs font-semibold"
                >
                  {copiedId === 'lan-token' ? '복사됨' : '토큰 복사'}
                </button>
              </div>
            </section>

            {/* Backup / Restore / Danger Zone */}
            <section className="rounded-2xl bg-white dark:bg-[#14161C] border border-slate-200 dark:border-[#222630] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Server className="w-4 h-4 text-[#3B9EFF]" />
                백업 · 복원 및 저장소 정리
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={onExportBackup}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#262B36] hover:border-[#3B9EFF] text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4 text-[#3B9EFF]" />
                  전체 데이터 백업
                </button>
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#262B36] hover:border-[#3B9EFF] text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-4 h-4 text-[#3B9EFF]" />
                  백업에서 가져오기
                </button>
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/15 text-xs font-semibold text-rose-500 flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  대화 기록 삭제 ({messageCount})
                </button>
                <button
                  type="button"
                  onClick={onClearCache}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/15 text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  임시 캐시 정리 ({modelCount} 모델)
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
