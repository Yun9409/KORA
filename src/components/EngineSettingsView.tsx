import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Eye,
  EyeOff,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { testLocalLlmConnection } from '../utils/localBackends';
import { CollapsibleBlock } from './CollapsibleBlock';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onClearHistory: () => void;
  onClearSavedTokens: () => void;
  messageCount: number;
  modelCount: number;
}

const API_PRESETS = [
  { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { label: '로컬 llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  { label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
];

export const EngineSettingsView: React.FC<EngineSettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onClearSavedTokens,
  messageCount,
  modelCount,
}) => {
  const [openBlocks, setOpenBlocks] = useState({
    api: true,
    ondevice: false,
    sampling: false,
    backup: false,
  });
  const [showToken, setShowToken] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const allOpen = Object.values(openBlocks).every(Boolean);

  const toggleAllBlocks = () => {
    const next = !allOpen;
    setOpenBlocks({
      api: next,
      ondevice: next,
      sampling: next,
      backup: next,
    });
  };

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = settings.llmFetchedModels || [];
    if (!q) return list;
    return list.filter((m) => m.toLowerCase().includes(q));
  }, [settings.llmFetchedModels, modelSearch]);

  const handleTestAndFetchModels = async () => {
    setTestingApi(true);
    setApiNotice(null);
    setApiError(null);
    try {
      const res = await testLocalLlmConnection(
        settings.llmBaseUrl,
        settings.llmAccessToken
      );
      if (res.ok) {
        const fetched = res.models || [];
        onUpdateSettings({
          llmFetchedModels: fetched,
          activeLlmRuntime: 'api',
          useBuiltInFreeChat: false,
          ...(fetched.length > 0 && !fetched.includes(settings.llmModelName)
            ? { llmModelName: fetched[0] }
            : {}),
        });
        setApiNotice(`${res.message} (${res.latencyMs}ms)`);
      } else {
        setApiError(res.message);
      }
    } finally {
      setTestingApi(false);
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      onImportBackup(text);
      setBackupNotice(`백업 파일(${file.name})을 복원했습니다.`);
      setTimeout(() => setBackupNotice(null), 4000);
    } catch {
      setBackupNotice('백업 파일을 읽지 못했습니다.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0B0C0F]">
      {/* Omit accept so Android file picker never disables .json */}
      <input
        ref={backupInputRef}
        type="file"
        className="hidden"
        onChange={handleImportBackupFile}
      />

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-4 pb-10">
        {/* Top Control Row */}
        <div className="flex items-center justify-between gap-3 px-1">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              API · 엔진 설정
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              필요한 설정 블럭만 펼쳐서 조정할 수 있습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAllBlocks}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#12141A] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {allOpen ? (
              <>
                <ChevronsDownUp className="w-3.5 h-3.5" />
                모두 접기
              </>
            ) : (
              <>
                <ChevronsUpDown className="w-3.5 h-3.5" />
                모두 펼치기
              </>
            )}
          </button>
        </div>

        {/* Block 1: API Connection (OpenRouter / Custom OpenAI-compatible) */}
        <CollapsibleBlock
          title="API 연결 (OpenRouter · OpenAI 호환)"
          subtitle={
            settings.llmBaseUrl
              ? `${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]} · ${
                  settings.llmModelName || '모델 미선택'
                }`
              : '엔드포인트 미설정'
          }
          open={openBlocks.api}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, api: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* Quick Provider Presets */}
            <div className="flex flex-wrap gap-1.5">
              {API_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onUpdateSettings({ llmBaseUrl: preset.url })}
                  className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    settings.llmBaseUrl.trim().replace(/\/+$/, '') === preset.url
                      ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF]'
                      : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]/60'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Base URL */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                API 엔드포인트 URL
              </label>
              <input
                type="url"
                value={settings.llmBaseUrl}
                onChange={(e) => onUpdateSettings({ llmBaseUrl: e.target.value })}
                placeholder="https://openrouter.ai/api/v1"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>

            {/* API Key / Token */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  API 키 (OpenRouter / Bearer 토큰)
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.rememberTokens}
                    onChange={(e) =>
                      onUpdateSettings({ rememberTokens: e.target.checked })
                    }
                    className="accent-[#3B9EFF]"
                  />
                  기기에 안전하게 저장
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={settings.llmAccessToken}
                  onChange={(e) =>
                    onUpdateSettings({ llmAccessToken: e.target.value })
                  }
                  placeholder="sk-or-v1-..."
                  autoComplete="off"
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="h-11 w-11 shrink-0 flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-500 hover:text-[#3B9EFF]"
                  aria-label={showToken ? '토큰 숨기기' : '토큰 보기'}
                >
                  {showToken ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Fetch Models Button */}
            <button
              type="button"
              disabled={testingApi || !settings.llmBaseUrl.trim()}
              onClick={() => void handleTestAndFetchModels()}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${testingApi ? 'animate-spin' : ''}`} />
              {testingApi ? '모델 목록 조회 중...' : '연결 확인 · 모델 목록 불러오기'}
            </button>

            {apiNotice && (
              <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>{apiNotice}</span>
              </div>
            )}
            {apiError && (
              <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}

            {/* Active API Model Selector */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  사용할 API 모델 ({settings.llmFetchedModels.length}개 불러옴)
                </label>
              </div>

              {settings.llmFetchedModels.length > 10 && (
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="모델 이름 필터 (예: claude, gemini, deepseek, free)..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
              )}

              <select
                value={settings.llmModelName}
                disabled={settings.llmFetchedModels.length === 0 && !settings.llmModelName}
                onChange={(e) =>
                  onUpdateSettings({
                    llmModelName: e.target.value,
                    activeLlmRuntime: 'api',
                    useBuiltInFreeChat: false,
                  })
                }
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF] disabled:opacity-50"
              >
                {settings.llmFetchedModels.length === 0 && !settings.llmModelName && (
                  <option value="">
                    먼저 위에서 [연결 확인 · 모델 목록 불러오기]를 눌러주세요
                  </option>
                )}
                {settings.llmModelName &&
                  !filteredModels.includes(settings.llmModelName) && (
                    <option value={settings.llmModelName}>{settings.llmModelName}</option>
                  )}
                {filteredModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={settings.llmModelName}
                onChange={(e) =>
                  onUpdateSettings({
                    llmModelName: e.target.value,
                    activeLlmRuntime: 'api',
                  })
                }
                placeholder="또는 모델 ID 직접 입력 (예: google/gemini-2.5-flash)"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
          </div>
        </CollapsibleBlock>

        {/* Block 2: On-Device Engine (LiteRT-LM & llama.cpp) */}
        <CollapsibleBlock
          title="온디바이스 엔진 (LiteRT-LM · llama.cpp)"
          subtitle={`LiteRT ${settings.liteRtBackend.toUpperCase()} · 컨텍스트 ${settings.contextSize} · 스레드 ${settings.nThreads}`}
          open={openBlocks.ondevice}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, ondevice: v }))}
        >
          <div className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                LiteRT-LM (.litertlm) 가속기 백엔드
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ liteRtBackend: 'gpu' })}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    settings.liteRtBackend === 'gpu'
                      ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                      : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  GPU 우선 (자동 CPU 폴백)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ liteRtBackend: 'cpu' })}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    settings.liteRtBackend === 'cpu'
                      ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                      : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  CPU 전용 (호환성 우선)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex justify-between">
                  <span>컨텍스트 크기</span>
                  <span className="font-mono tabular-nums">{settings.contextSize}</span>
                </label>
                <select
                  value={settings.contextSize}
                  onChange={(e) =>
                    onUpdateSettings({ contextSize: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {[2048, 4096, 8192, 16384, 32768].map((v) => (
                    <option key={v} value={v}>
                      {v} tokens
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex justify-between">
                  <span>최대 출력 토큰</span>
                  <span className="font-mono tabular-nums">{settings.maxTokens}</span>
                </label>
                <input
                  type="number"
                  min={128}
                  max={8192}
                  step={128}
                  value={settings.maxTokens}
                  onChange={(e) =>
                    onUpdateSettings({
                      maxTokens: Math.max(128, Number(e.target.value) || 1024),
                    })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex justify-between">
                  <span>CPU 스레드 수</span>
                  <span className="font-mono tabular-nums">{settings.nThreads}</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={settings.nThreads}
                  onChange={(e) =>
                    onUpdateSettings({
                      nThreads: Math.min(12, Math.max(1, Number(e.target.value) || 4)),
                    })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>
        </CollapsibleBlock>

        {/* Block 3: Sampling Parameters */}
        <CollapsibleBlock
          title="LLM 추론 · 샘플링 파라미터"
          subtitle={`Temp ${settings.temperature} · Top-P ${settings.topP} · Top-K ${settings.topK}`}
          open={openBlocks.sampling}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sampling: v }))}
        >
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Temperature</span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={settings.temperature}
                  onChange={(e) =>
                    onUpdateSettings({ temperature: Number(e.target.value) })
                  }
                  className="w-full accent-[#3B9EFF]"
                />
              </label>

              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Top-P</span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.topP.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.01}
                  value={settings.topP}
                  onChange={(e) => onUpdateSettings({ topP: Number(e.target.value) })}
                  className="w-full accent-[#3B9EFF]"
                />
              </label>

              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Top-K</span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.topK}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={settings.topK}
                  onChange={(e) => onUpdateSettings({ topK: Number(e.target.value) })}
                  className="w-full accent-[#3B9EFF]"
                />
              </label>

              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Min-P (로컬)</span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.minP.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={settings.minP}
                  onChange={(e) => onUpdateSettings({ minP: Number(e.target.value) })}
                  className="w-full accent-[#3B9EFF]"
                />
              </label>

              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Repeat Penalty</span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.repeatPenalty.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={1.5}
                  step={0.02}
                  value={settings.repeatPenalty}
                  onChange={(e) =>
                    onUpdateSettings({ repeatPenalty: Number(e.target.value) })
                  }
                  className="w-full accent-[#3B9EFF]"
                />
              </label>

              <label className="space-y-1.5 block">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300">
                    Repeat Penalty 범위
                  </span>
                  <span className="font-mono tabular-nums text-[#3B9EFF]">
                    {settings.repeatPenaltyRange}
                  </span>
                </div>
                <input
                  type="range"
                  min={16}
                  max={512}
                  step={16}
                  value={settings.repeatPenaltyRange}
                  onChange={(e) =>
                    onUpdateSettings({ repeatPenaltyRange: Number(e.target.value) })
                  }
                  className="w-full accent-[#3B9EFF]"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                중단 문자열 (줄바꿈으로 구분)
              </label>
              <textarea
                rows={2}
                value={settings.stopStrings}
                onChange={(e) => onUpdateSettings({ stopStrings: e.target.value })}
                placeholder="예: &#10;사용자:&#10;###"
                className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
          </div>
        </CollapsibleBlock>

        {/* Block 4: Backup & Data Management */}
        <CollapsibleBlock
          title="백업 · 데이터 관리"
          subtitle={`대화 ${messageCount}건 · 등록 모델 ${modelCount}개`}
          open={openBlocks.backup}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, backup: v }))}
        >
          <div className="space-y-3 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onExportBackup}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4 text-[#3B9EFF]" />
                JSON 백업 내보내기 (토큰 제외)
              </button>
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4 text-[#3B9EFF]" />
                JSON 백업 복원
              </button>
            </div>

            {backupNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">
                {backupNotice}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-[#1E222B]">
              <button
                type="button"
                onClick={onClearHistory}
                className="min-h-[40px] px-3.5 rounded-xl border border-rose-500/35 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-500/10 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                전체 대화 기록 초기화
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearSavedTokens();
                  setApiNotice('기기에 저장된 API 토큰을 삭제했습니다.');
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] text-slate-600 dark:text-slate-300 text-xs font-medium hover:border-rose-500 hover:text-rose-500"
              >
                저장된 API 키 삭제
              </button>
            </div>
          </div>
        </CollapsibleBlock>
      </div>
    </div>
  );
};
