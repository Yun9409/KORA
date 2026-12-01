import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  ChatTemplatePreset,
  EngineSettings,
  KvCacheQuantType,
  LocalModel,
  RisuPreset,
} from '../types/studio';
import { DEFAULT_ENGINE_SETTINGS } from '../data/defaults';
import { estimateKvCacheMB, parseRisuPresetFile } from '../utils/fileParsers';
import {
  sanitizeBearerToken,
  testLocalLlmConnection,
} from '../utils/localBackends';
import {
  CUSTOM_IMAGE_API_TEMPLATES,
  testImageBackendConnection,
} from '../utils/imageBackends';
import {
  buildStartLlamaParams,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import { CollapsibleBlock } from './CollapsibleBlock';
import { LocalModelsView } from './LocalModelsView';
import { NumericInput } from './NumericInput';

export type SettingsSectionTab = 'inference' | 'system' | 'advanced';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  onUpdatePreset: (preset: RisuPreset) => void;
  onDeletePreset: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onClearHistory: () => void;
  onClearSavedTokens: () => void;
  onOpenChat: () => void;
  onOpenImageStudio: () => void;
  initialSection?: SettingsSectionTab;
  messageCount: number;
  modelCount: number;
}

const API_PRESETS = [
  { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { label: 'OpenAI', url: 'https://api.openai.com/v1' },
  { label: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { label: 'Together AI', url: 'https://api.together.xyz/v1' },
  { label: 'xAI (Grok)', url: 'https://api.x.ai/v1' },
  { label: '로컬 llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  { label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { label: '기타 (직접 입력)', url: '' },
];

const KV_CACHE_TYPES: Array<{ value: KvCacheQuantType; label: string }> = [
  { value: 'f16', label: 'F16 (무손실 표준 · 기본)' },
  { value: 'bf16', label: 'BF16 (BFloat16)' },
  { value: 'q8_0', label: 'Q8_0 (권장 · 메모리 약 47% 절감)' },
  { value: 'q5_1', label: 'Q5_1 (고품질 압축)' },
  { value: 'q5_0', label: 'Q5_0 (중간 압축)' },
  { value: 'q4_1', label: 'Q4_1 (고압축)' },
  { value: 'q4_0', label: 'Q4_0 (최대 압축 · 메모리 약 72% 절감)' },
  { value: 'iq4_nl', label: 'IQ4_NL (비선형 4비트 · Unsloth 권장)' },
  { value: 'f32', label: 'F32 (32비트 원본)' },
];

const CHAT_TEMPLATE_PRESETS: Array<{ value: ChatTemplatePreset; label: string }> = [
  { value: 'auto', label: '자동 (GGUF 내장 메타데이터 템플릿 사용)' },
  { value: 'chatml', label: 'ChatML (Qwen / Yi / Hermes 표준)' },
  { value: 'llama3', label: 'Llama 3 / 3.1 / 3.3 Instruct' },
  { value: 'gemma', label: 'Gemma 2 / 3 / 4 (<start_of_turn>)' },
  { value: 'deepseek3', label: 'DeepSeek V3 / R1' },
  { value: 'mistral-v3', label: 'Mistral v3 / Nemo' },
  { value: 'command-r', label: 'Cohere Command-R' },
  { value: 'phi3', label: 'Microsoft Phi-3' },
  { value: 'phi4', label: 'Microsoft Phi-4' },
  { value: 'zephyr', label: 'Zephyr' },
  { value: 'vicuna', label: 'Vicuna' },
  { value: 'custom', label: '커스텀 Jinja2 템플릿 직접 입력' },
];

export const EngineSettingsView: React.FC<EngineSettingsViewProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onClearSavedTokens,
  onOpenChat,
  onOpenImageStudio,
  initialSection,
  messageCount,
  modelCount,
}) => {
  const isNative = isNativeAndroidApp();
  const [activeSection, setActiveSection] = useState<SettingsSectionTab>(
    initialSection || 'inference'
  );
  useEffect(() => {
    if (initialSection) setActiveSection(initialSection);
  }, [initialSection]);

  const [openBlocks, setOpenBlocks] = useState({
    localModels: true,
    api: true,
    imageApi: true,
    systemPrefs: true,
    risuPreset: true,
    backup: true,
    loader: true,
    template: false,
    samplingBasic: true,
    samplingAdv: false,
  });
  const [showToken, setShowToken] = useState(false);
  const [showImageTokens, setShowImageTokens] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [testingImageApi, setTestingImageApi] = useState(false);
  const [imageApiNotice, setImageApiNotice] = useState<string | null>(null);
  const [imageApiError, setImageApiError] = useState<string | null>(null);
  const [reloadingLocal, setReloadingLocal] = useState(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [loaderNotice, setLoaderNotice] = useState<string | null>(null);
  const [loaderError, setLoaderError] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [customPresetName, setCustomPresetName] = useState('');
  const [showCustomHeaders, setShowCustomHeaders] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const risupInputRef = useRef<HTMLInputElement>(null);
  const baseUrlInputRef = useRef<HTMLInputElement>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId) || presets[0] || null,
    [presets, activePresetId]
  );

  const handleImportGlobalRisuPreset = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPresetNotice(null);
    setPresetError(null);
    try {
      const parsed = await parseRisuPresetFile(file);
      onAddPreset(parsed);
      onSelectPreset(parsed.id);
      setPresetNotice(
        `전역 프리셋 "${parsed.name}"을 불러와 기본 채팅과 캐릭터 공방에 적용했습니다.`
      );
    } catch (err) {
      setPresetError(
        err instanceof Error ? err.message : 'RisuP 프리셋 파일을 읽지 못했습니다.'
      );
    }
  };

  const handleCreateCustomRisuPreset = () => {
    const fresh: RisuPreset = {
      id: `preset-${Date.now()}`,
      name: `사용자 프리셋 ${presets.length + 1}`,
      sourceFormat: 'json',
      description: '기본 채팅과 캐릭터 공방에서 공용으로 사용하는 프리셋',
      systemTemplate: '',
      postHistory: '',
      toggles: [],
      regexScripts: [],
    };
    onAddPreset(fresh);
    onSelectPreset(fresh.id);
    setPresetNotice(`새 전역 프리셋 "${fresh.name}"을 만들었습니다.`);
    setPresetError(null);
  };

  useEffect(() => {
    if (!isNative) return;
    void KoraOnDevice.getEngineStatus()
      .then((s) => setEngineStatus(s))
      .catch(() => {});
  }, [isNative]);

  const sectionBlockKeys: Record<SettingsSectionTab, Array<keyof typeof openBlocks>> = {
    inference: ['localModels', 'api', 'imageApi'],
    system: ['systemPrefs', 'risuPreset', 'backup'],
    advanced: ['samplingBasic', 'loader', 'template', 'samplingAdv'],
  };

  const currentKeys = sectionBlockKeys[activeSection];
  const allOpen = currentKeys.every((k) => openBlocks[k]);

  const toggleAllBlocks = () => {
    const next = !allOpen;
    setOpenBlocks((prev) => {
      const updated = { ...prev };
      for (const k of currentKeys) {
        updated[k] = next;
      }
      return updated;
    });
  };

  const activeLocalModel = useMemo(
    () =>
      models.find(
        (m) => m.id === settings.activeLocalModelId && Boolean(m.filePath)
      ) || null,
    [models, settings.activeLocalModelId]
  );

  const estimatedKvMB = useMemo(() => {
    const kMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeK) / 2;
    const vMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeV) / 2;
    return Math.max(16, Math.round(kMB + vMB));
  }, [settings.contextSize, settings.kvCacheTypeK, settings.kvCacheTypeV]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = settings.llmFetchedModels || [];
    if (!q) return list;
    return list.filter((m) => m.toLowerCase().includes(q));
  }, [settings.llmFetchedModels, modelSearch]);

  const syncTokenFromInput = (rawValue?: string) => {
    const val = rawValue ?? tokenInputRef.current?.value ?? '';
    if (val !== settings.llmAccessToken) {
      onUpdateSettings({ llmAccessToken: val });
    }
  };

  const handleTestAndFetchModels = async () => {
    // Always read live DOM input values first so Android WebView / Samsung Keyboard
    // clipboard pastes or IME commits are NEVER lost or overwritten on re-render.
    const rawUrl = baseUrlInputRef.current?.value ?? settings.llmBaseUrl;
    const rawToken = tokenInputRef.current?.value ?? settings.llmAccessToken;
    const effectiveUrl = rawUrl.trim();
    const effectiveToken = sanitizeBearerToken(rawToken);

    if (rawUrl !== settings.llmBaseUrl || effectiveToken !== settings.llmAccessToken) {
      onUpdateSettings({
        ...(rawUrl !== settings.llmBaseUrl ? { llmBaseUrl: effectiveUrl } : {}),
        ...(effectiveToken !== settings.llmAccessToken
          ? { llmAccessToken: effectiveToken }
          : {}),
      });
    }

    setTestingApi(true);
    setApiNotice(null);
    setApiError(null);
    try {
      const res = await testLocalLlmConnection(
        effectiveUrl,
        effectiveToken,
        settings.llmExtraHeadersJson
      );
      if (res.ok) {
        const fetched = res.models || [];
        onUpdateSettings({
          llmBaseUrl: effectiveUrl,
          llmAccessToken: effectiveToken,
          llmFetchedModels: fetched,
          activeLlmRuntime: 'api',
          useBuiltInFreeChat: false,
          ...(fetched.length > 0 && !fetched.includes(settings.llmModelName)
            ? { llmModelName: fetched[0] }
            : {}),
        });
        setApiNotice(`${res.message} (${res.latencyMs}ms)`);
      } else {
        // Still keep any fetched models & the live token intact
        if (res.models && res.models.length > 0) {
          onUpdateSettings({ llmFetchedModels: res.models });
        }
        setApiError(res.message);
      }
    } finally {
      setTestingApi(false);
    }
  };

  const handleReloadActiveLocalModel = async () => {
    if (!isNative || !activeLocalModel?.filePath) return;
    setReloadingLocal(true);
    setLoaderNotice(null);
    setLoaderError(null);
    try {
      const isLiteRt =
        activeLocalModel.format === 'LITERT' ||
        /\.(litertlm|task)$/i.test(activeLocalModel.fileName);
      if (isLiteRt) {
        const res = await KoraOnDevice.loadLiteRtModel({
          modelPath: activeLocalModel.filePath,
          backend: settings.liteRtBackend,
          maxTokens: settings.contextSize,
          threads: settings.nThreads,
        });
        setLoaderNotice(
          `LiteRT-LM 설정 적용 완료: ${res.modelName} (${res.backend} · 컨텍스트 ${settings.contextSize})`
        );
      } else {
        const res = await KoraOnDevice.startLlamaServer(
          buildStartLlamaParams(activeLocalModel.filePath, settings)
        );
        const backendNote = res.backend ? ` · 가속: ${res.backend}` : '';
        setLoaderNotice(
          `llama.cpp 재시작 완료: ${res.modelName}${backendNote} (K:${settings.kvCacheTypeK} / V:${settings.kvCacheTypeV} · FA:${settings.flashAttn} · ctx:${settings.contextSize})`
        );
        void KoraOnDevice.getEngineStatus()
          .then((s) => setEngineStatus(s))
          .catch(() => {});
      }
    } catch (err) {
      setLoaderError(
        err instanceof Error ? err.message : '로컬 모델 재시작에 실패했습니다.'
      );
    } finally {
      setReloadingLocal(false);
    }
  };

  const handleResetSamplingDefaults = () => {
    onUpdateSettings({
      maxTokens: DEFAULT_ENGINE_SETTINGS.maxTokens,
      temperature: DEFAULT_ENGINE_SETTINGS.temperature,
      dynatempRange: DEFAULT_ENGINE_SETTINGS.dynatempRange,
      dynatempExponent: DEFAULT_ENGINE_SETTINGS.dynatempExponent,
      topP: DEFAULT_ENGINE_SETTINGS.topP,
      topK: DEFAULT_ENGINE_SETTINGS.topK,
      minP: DEFAULT_ENGINE_SETTINGS.minP,
      typicalP: DEFAULT_ENGINE_SETTINGS.typicalP,
      topNSigma: DEFAULT_ENGINE_SETTINGS.topNSigma,
      repeatPenalty: DEFAULT_ENGINE_SETTINGS.repeatPenalty,
      repeatPenaltyRange: DEFAULT_ENGINE_SETTINGS.repeatPenaltyRange,
      frequencyPenalty: DEFAULT_ENGINE_SETTINGS.frequencyPenalty,
      presencePenalty: DEFAULT_ENGINE_SETTINGS.presencePenalty,
      dryMultiplier: DEFAULT_ENGINE_SETTINGS.dryMultiplier,
      dryBase: DEFAULT_ENGINE_SETTINGS.dryBase,
      dryAllowedLength: DEFAULT_ENGINE_SETTINGS.dryAllowedLength,
      dryPenaltyLastN: DEFAULT_ENGINE_SETTINGS.dryPenaltyLastN,
      xtcProbability: DEFAULT_ENGINE_SETTINGS.xtcProbability,
      xtcThreshold: DEFAULT_ENGINE_SETTINGS.xtcThreshold,
      mirostat: DEFAULT_ENGINE_SETTINGS.mirostat,
      mirostatTau: DEFAULT_ENGINE_SETTINGS.mirostatTau,
      mirostatEta: DEFAULT_ENGINE_SETTINGS.mirostatEta,
      seed: DEFAULT_ENGINE_SETTINGS.seed,
      samplersOrder: DEFAULT_ENGINE_SETTINGS.samplersOrder,
      autoStopRoleTurns: DEFAULT_ENGINE_SETTINGS.autoStopRoleTurns,
      stopStrings: DEFAULT_ENGINE_SETTINGS.stopStrings,
    });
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

  const handleClearAppCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setBackupNotice(null);
    try {
      let clearedCaches = 0;
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
        clearedCaches = keys.length;
      }
      if (isNative) {
        const res = await KoraOnDevice.clearAppCache();
        setBackupNotice(
          `앱 캐시를 삭제했습니다 (${res.freedMB.toFixed(2)} MB 확보${
            clearedCaches > 0 ? ` · 웹 캐시 ${clearedCaches}개 정리` : ''
          } · 대화 기록과 API 키는 유지됨).`
        );
      } else {
        setBackupNotice(
          `웹 캐시를 삭제했습니다${
            clearedCaches > 0 ? ` (${clearedCaches}개 정리)` : ''
          } · 대화 기록과 API 키는 유지됩니다.`
        );
      }
      setTimeout(() => setBackupNotice(null), 5000);
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : '캐시 삭제 중 오류가 발생했습니다.'
      );
    } finally {
      setClearingCache(false);
    }
  };

  const numInputClass =
    'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <input
        ref={backupInputRef}
        type="file"
        className="hidden"
        onChange={handleImportBackupFile}
      />

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-4 pb-12">
        {/* Top Control Row */}
        <div className="flex items-center justify-between gap-3 px-1">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              설정
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              추론 설정(로컬 모델 · API), 시스템 설정, 고급 채팅 파라미터를 한곳에서 관리합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAllBlocks}
            className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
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

        {/* 3-Tab Liquid Glass Switcher: 추론 설정 / 시스템 설정 / 고급 설정 */}
        <div className="kora-surface inline-flex items-center gap-1 p-1 rounded-2xl overflow-x-auto max-w-full">
          {(
            [
              { id: 'inference', label: '추론 설정', icon: Cpu },
              { id: 'system', label: '시스템 설정', icon: Settings },
              { id: 'advanced', label: '고급 설정', icon: Sliders },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const selected = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`relative z-0 min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  selected
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="settings-section-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="kora-glass-pill absolute inset-0 rounded-xl -z-10"
                  />
                )}
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* INFERENCE TAB — Local Models Management */}
        {activeSection === 'inference' && (
          <CollapsibleBlock
            title="로컬 모델 관리 (LLM · 이미지)"
            subtitle={`등록된 로컬 모델 ${models.length}개`}
            open={openBlocks.localModels}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, localModels: v }))}
          >
            <div className="pt-2">
              <LocalModelsView
                embedded
                models={models}
                onAddModel={onAddModel}
                onUpdateModel={onUpdateModel}
                onDeleteModel={onDeleteModel}
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onOpenChat={onOpenChat}
                onOpenImageStudio={onOpenImageStudio}
              />
            </div>
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — Core App & Theme Preferences */}
        {activeSection === 'system' && (
          <CollapsibleBlock
            title="시스템 환경 · 기본 설정"
            subtitle={`테마: ${settings.theme === 'dark' ? '다크' : '라이트'} · 기본 사용자: ${settings.userPersonaName || '사용자'}`}
            open={openBlocks.systemPrefs}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, systemPrefs: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    화면 테마
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'light' })}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        settings.theme === 'light'
                          ? 'border-[#3B9EFF] bg-[#3B9EFF]/14 text-[#2B8AEF] dark:text-[#78C2FF]'
                          : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                      라이트
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'dark' })}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        settings.theme === 'dark'
                          ? 'border-[#3B9EFF] bg-[#3B9EFF]/14 text-[#2B8AEF] dark:text-[#78C2FF]'
                          : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5 text-slate-400" />
                      다크
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    기본 사용자 이름
                  </label>
                  <input
                    type="text"
                    value={settings.userPersonaName}
                    onChange={(e) =>
                      onUpdateSettings({ userPersonaName: e.target.value })
                    }
                    placeholder="사용자"
                    className="kora-input w-full h-[42px] px-3 rounded-xl text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/40 dark:bg-white/[0.03] cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    API 토큰 기기에 안전하게 보관
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    해제하면 앱 종료 시 저장된 API 키가 기기에서 자동으로 지워집니다.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.rememberTokens}
                  onChange={(e) =>
                    onUpdateSettings({ rememberTokens: e.target.checked })
                  }
                  className="accent-[#3B9EFF] w-4 h-4 shrink-0"
                />
              </label>
            </div>
          </CollapsibleBlock>
        )}

        {/* Block 1: API Connection (Inference Tab) */}
        {activeSection === 'inference' && (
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
            <div className="flex flex-wrap gap-1.5">
              {API_PRESETS.map((preset) => {
                const normalizedCurrent = settings.llmBaseUrl.trim().replace(/\/+$/, '');
                const isKnownPreset = API_PRESETS.some(
                  (p) => p.url && p.url === normalizedCurrent
                );
                const isSelected = preset.url
                  ? normalizedCurrent === preset.url
                  : Boolean(normalizedCurrent) && !isKnownPreset;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      if (preset.url) {
                        onUpdateSettings({ llmBaseUrl: preset.url });
                      } else {
                        onUpdateSettings({ llmBaseUrl: '' });
                        setTimeout(() => baseUrlInputRef.current?.focus(), 0);
                      }
                    }}
                    className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF]'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]/60'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {(settings.customLlmApiPresets || []).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {settings.customLlmApiPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="inline-flex items-center rounded-lg border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          llmBaseUrl: cp.baseUrl,
                          ...(cp.modelName ? { llmModelName: cp.modelName } : {}),
                          llmExtraHeadersJson: cp.extraHeadersJson || '',
                          activeLlmRuntime: 'api',
                        })
                      }
                      className="min-h-[32px] px-2.5 text-[11px] font-semibold text-[#3B9EFF] whitespace-nowrap"
                    >
                      {cp.name}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          customLlmApiPresets: (
                            settings.customLlmApiPresets || []
                          ).filter((x) => x.id !== cp.id),
                        })
                      }
                      className="min-h-[32px] px-1.5 text-slate-400 hover:text-rose-500"
                      aria-label="커스텀 API 프리셋 삭제"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  API 엔드포인트 URL (모든 OpenAI 호환 / 리버스 프록시 / 자체 서버 주소 입력 가능)
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomHeaders((v) => !v)}
                  className="text-[11px] font-medium text-[#3B9EFF] hover:underline whitespace-nowrap"
                >
                  {showCustomHeaders ? '추가 헤더 닫기' : '커스텀 헤더 / 프리셋 저장'}
                </button>
              </div>
              <input
                ref={baseUrlInputRef}
                type="text"
                inputMode="url"
                value={settings.llmBaseUrl}
                onChange={(e) => onUpdateSettings({ llmBaseUrl: e.target.value })}
                onInput={(e) =>
                  onUpdateSettings({ llmBaseUrl: e.currentTarget.value })
                }
                placeholder="openrouter.ai/api/v1 또는 IP:포트 (http/https 생략 가능)"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>

            {(showCustomHeaders || Boolean(settings.llmExtraHeadersJson?.trim())) && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50/70 dark:bg-[#151820] space-y-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    추가 커스텀 HTTP 헤더 JSON (선택 · 특수 게이트웨이/프록시용)
                  </label>
                  <input
                    type="text"
                    value={settings.llmExtraHeadersJson || ''}
                    onChange={(e) =>
                      onUpdateSettings({ llmExtraHeadersJson: e.target.value })
                    }
                    placeholder='{"X-Custom-Header": "value"}'
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customPresetName}
                    onChange={(e) => setCustomPresetName(e.target.value)}
                    placeholder="현재 주소·모델을 내 프리셋 버튼으로 저장 (별칭 입력)"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleanUrl = (
                        baseUrlInputRef.current?.value ?? settings.llmBaseUrl
                      ).trim();
                      if (!cleanUrl) {
                        setApiError('저장할 엔드포인트 URL을 먼저 입력해 주세요.');
                        return;
                      }
                      const name =
                        customPresetName.trim() ||
                        cleanUrl.replace(/^https?:\/\//, '').split('/')[0] ||
                        '커스텀 API';
                      onUpdateSettings({
                        customLlmApiPresets: [
                          {
                            id: `cllm-${Date.now()}`,
                            name,
                            baseUrl: cleanUrl,
                            modelName: settings.llmModelName.trim(),
                            extraHeadersJson: (
                              settings.llmExtraHeadersJson || ''
                            ).trim(),
                          },
                          ...(settings.customLlmApiPresets || []),
                        ],
                      });
                      setCustomPresetName('');
                      setApiNotice(`내 커스텀 API 프리셋 '${name}' 저장 완료`);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    프리셋 저장
                  </button>
                </div>
              </div>
            )}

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
                  ref={tokenInputRef}
                  type={showToken ? 'text' : 'password'}
                  value={settings.llmAccessToken}
                  onChange={(e) => syncTokenFromInput(e.target.value)}
                  onInput={(e) => syncTokenFromInput(e.currentTarget.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text');
                    if (pasted) {
                      setTimeout(() => syncTokenFromInput(), 0);
                    }
                  }}
                  onBlur={() => syncTokenFromInput()}
                  placeholder="sk-or-v1-..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
                <button
                  type="button"
                  onClick={() => {
                    syncTokenFromInput();
                    setShowToken((v) => !v);
                  }}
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
              {(() => {
                const cleaned = sanitizeBearerToken(settings.llmAccessToken);
                if (!cleaned) return null;
                const masked =
                  cleaned.length > 12
                    ? `${cleaned.slice(0, 8)}...${cleaned.slice(-4)}`
                    : `${cleaned.slice(0, 3)}***`;
                return (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1">
                    <Check className="w-3 h-3 shrink-0" />
                    <span>
                      키 입력 확인됨 ({masked} · {cleaned.length}자)
                    </span>
                  </p>
                );
              })()}
            </div>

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

            <div className="space-y-2 pt-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                사용할 API 모델 ({settings.llmFetchedModels.length}개 불러옴)
              </label>

              {settings.llmFetchedModels.length > 10 && (
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="모델 이름 필터 (예: claude, gemini, deepseek, qwen)..."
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
                placeholder="또는 모델 ID 직접 입력 (예: google/gemini-3.1-pro-preview, anthropic/claude-sonnet-4.5, deepseek/deepseek-v3.2)"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 1A: Global RisuP Preset (System Tab) */}
        {activeSection === 'system' && (
        <CollapsibleBlock
          title="RisuP 프리셋 (전역 · 채팅 · 캐릭터 공방 연동)"
          subtitle={
            activePreset
              ? `활성: ${activePreset.name} (${activePreset.sourceFormat}) · 보유 ${presets.length}개`
              : '기본 프리셋'
          }
          open={openBlocks.risuPreset}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, risuPreset: v }))}
        >
          <div className="space-y-3.5 pt-2">
            <input
              ref={risupInputRef}
              type="file"
              accept=".risup,.risupreset,.json"
              onChange={(e) => void handleImportGlobalRisuPreset(e)}
              className="hidden"
            />
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              여기서 선택하거나 불러온 <code className="font-mono">.risup</code> 프리셋은{' '}
              <strong className="text-slate-700 dark:text-slate-200">기본 채팅</strong>과{' '}
              <strong className="text-slate-700 dark:text-slate-200">캐릭터 · 로어북 공방</strong>에
              동시에 적용됩니다.
            </p>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={activePreset?.id || ''}
                onChange={(e) => {
                  onSelectPreset(e.target.value);
                  setPresetNotice('전역 활성 프리셋을 변경했습니다.');
                  setPresetError(null);
                }}
                aria-label="전역 RisuP 프리셋 선택"
                className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sourceFormat})
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => risupInputRef.current?.click()}
                  className="h-11 px-3.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  .risup 가져오기
                </button>
                <button
                  type="button"
                  onClick={handleCreateCustomRisuPreset}
                  className="h-11 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  새 프리셋
                </button>
                {presets.length > 1 && activePreset && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeletePreset(activePreset.id);
                      setPresetNotice(`"${activePreset.name}" 프리셋을 삭제했습니다.`);
                    }}
                    className="h-11 w-11 rounded-xl border border-slate-200 dark:border-[#262B36] text-slate-400 hover:text-rose-500 hover:border-rose-500/50 flex items-center justify-center"
                    aria-label="선택된 프리셋 삭제"
                    title="선택된 프리셋 삭제"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {presetNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">
                {presetNotice}
              </p>
            )}
            {presetError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{presetError}</p>
            )}

            {activePreset && (
              <div className="rounded-xl border border-slate-200/80 dark:border-[#232734] bg-slate-50/70 dark:bg-[#151821] p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      프리셋 이름
                    </label>
                    <input
                      type="text"
                      value={activePreset.name}
                      onChange={(e) =>
                        onUpdatePreset({ ...activePreset, name: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                      <p className="flex items-center gap-1">
                        <Sliders className="w-3 h-3 text-[#3B9EFF]" />
                        프롬프트 블록 {activePreset.promptBlocks?.length || 0} · 토글{' '}
                        {
                          (activePreset.toggles || []).filter(
                            (t) =>
                              t.kind !== 'divider' &&
                              t.kind !== 'group' &&
                              t.kind !== 'caption'
                          ).length
                        }{' '}
                        · 정규식 {activePreset.regexScripts?.length || 0}
                      </p>
                      {activePreset.samplingOverrides && (
                        <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {activePreset.samplingOverrides.temperature !== undefined
                            ? `Temp ${activePreset.samplingOverrides.temperature} `
                            : ''}
                          {activePreset.samplingOverrides.topP !== undefined
                            ? `TopP ${activePreset.samplingOverrides.topP} `
                            : ''}
                          {activePreset.samplingOverrides.repeatPenalty !== undefined
                            ? `Rep ${activePreset.samplingOverrides.repeatPenalty}`
                            : ''}
                        </p>
                      )}
                    </div>
                    {activePreset.samplingOverrides && (
                      <button
                        type="button"
                        onClick={() => {
                          const ov = activePreset.samplingOverrides;
                          if (!ov) return;
                          onUpdateSettings({
                            ...(ov.temperature !== undefined
                              ? { temperature: ov.temperature }
                              : {}),
                            ...(ov.topP !== undefined ? { topP: ov.topP } : {}),
                            ...(ov.repeatPenalty !== undefined
                              ? { repeatPenalty: ov.repeatPenalty }
                              : {}),
                          });
                          setPresetNotice(
                            '프리셋의 샘플링 값을 전역 샘플링 설정에 반영했습니다.'
                          );
                        }}
                        className="h-9 px-2.5 rounded-lg border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-[#3B9EFF] text-[11px] font-semibold whitespace-nowrap shrink-0"
                      >
                        샘플링 전역 반영
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    시스템 템플릿 (System Prompt)
                  </label>
                  <textarea
                    rows={3}
                    value={activePreset.systemTemplate}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        systemTemplate: e.target.value,
                      })
                    }
                    placeholder="비워두면 프리셋 내장 프롬프트 블록이나 기본 지침을 사용합니다."
                    className="w-full rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    글로벌 노트 · 포스트 히스토리 (Post-History)
                  </label>
                  <textarea
                    rows={2}
                    value={activePreset.postHistory}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        postHistory: e.target.value,
                      })
                    }
                    placeholder="대화 및 생성 지시 끝에 덧붙일 공통 규칙을 입력하세요."
                    className="w-full rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                  />
                </div>

                {activePreset.toggles.some(
                  (t) =>
                    t.kind !== 'divider' &&
                    t.kind !== 'group' &&
                    t.kind !== 'caption'
                ) && (
                  <div className="pt-2 border-t border-slate-200/70 dark:border-[#232734] space-y-2">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      프리셋 토글 옵션
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                      {activePreset.toggles
                        .filter(
                          (t) =>
                            t.kind !== 'divider' &&
                            t.kind !== 'group' &&
                            t.kind !== 'caption'
                        )
                        .map((t) => {
                          const updateToggle = (
                            patch: Partial<RisuPreset['toggles'][number]>,
                            valForMap?: string
                          ) => {
                            const nextToggles = activePreset.toggles.map((item) =>
                              item.id === t.id ? { ...item, ...patch } : item
                            );
                            const nextValues = {
                              ...(activePreset.toggleValues || {}),
                              ...(t.key && valForMap !== undefined
                                ? { [t.key]: valForMap }
                                : {}),
                            };
                            onUpdatePreset({
                              ...activePreset,
                              toggles: nextToggles,
                              toggleValues: nextValues,
                            });
                          };

                          if (t.kind === 'select' && t.options && t.options.length > 0) {
                            return (
                              <div
                                key={t.id}
                                className="rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] p-2 space-y-1"
                              >
                                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                                  {t.label}
                                </label>
                                <select
                                  value={t.value ?? '0'}
                                  onChange={(e) =>
                                    updateToggle({ value: e.target.value }, e.target.value)
                                  }
                                  className="w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#12141B] text-xs text-slate-900 dark:text-slate-100"
                                >
                                  {t.options.map((opt, i) => (
                                    <option key={i} value={String(i)}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          }

                          if (t.kind === 'text' || t.kind === 'number') {
                            return (
                              <div
                                key={t.id}
                                className="rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] p-2 space-y-1"
                              >
                                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                                  {t.label}
                                </label>
                                <input
                                  type={t.kind === 'number' ? 'number' : 'text'}
                                  value={t.value ?? ''}
                                  onChange={(e) =>
                                    updateToggle({ value: e.target.value }, e.target.value)
                                  }
                                  className="w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303D] bg-slate-50 dark:bg-[#12141B] text-xs text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            );
                          }

                          return (
                            <label
                              key={t.id}
                              className="rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                                {t.label}
                              </span>
                              <input
                                type="checkbox"
                                checked={t.enabled}
                                onChange={(e) =>
                                  updateToggle(
                                    { enabled: e.target.checked },
                                    e.target.checked ? '1' : '0'
                                  )
                                }
                                className="accent-[#3B9EFF] shrink-0"
                              />
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 1B: Default Image Generation Tool & Centralized API Keys (Inference Tab) */}
        {activeSection === 'inference' && (
        <CollapsibleBlock
          title="기본 이미지 생성 툴 지정 · API 키 관리"
          subtitle={
            (
              {
                nightmare: '기본 툴: 나이트메어',
                sd_native: '기본 툴: SD.cpp',
                comfyui: '기본 툴: ComfyUI',
                forge: '기본 툴: WebUI Forge Neo',
                openrouter: '기본 툴: OpenRouter',
                novelai: '기본 툴: NovelAI V5',
                custom_api: '기본 툴: 커스텀 API',
              } as Record<EngineSettings['imageBackend'], string>
            )[settings.imageBackend] || settings.imageBackend
          }
          open={openBlocks.imageApi}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, imageApi: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* Explicit Default Image Generation Tool Selector (Dispatched from Chat & Studio) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-900 dark:text-white">
                  기본 이미지 생성 툴 (채팅방 [장면 생성] 연동)
                </label>
                <button
                  type="button"
                  onClick={() => setShowImageTokens((v) => !v)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  {showImageTokens ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showImageTokens ? '키 숨기기' : '키 보기'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'nightmare',
                      label: '나이트메어',
                      desc: '로컬 생성 · 노드 그래프',
                    },
                    {
                      id: 'comfyui',
                      label: 'ComfyUI',
                      desc: '워크플로우 원격 실행',
                    },
                    {
                      id: 'forge',
                      label: 'WebUI Forge Neo',
                      desc: 'Forge / A1111 API',
                    },
                    {
                      id: 'sd_native',
                      label: 'SD.cpp',
                      desc: '로컬 체크포인트 실행',
                    },
                    {
                      id: 'openrouter',
                      label: 'OpenRouter',
                      desc: '클라우드 멀티모달 생성',
                    },
                    {
                      id: 'novelai',
                      label: 'NovelAI V5',
                      desc: 'NovelAI 이미지 API',
                    },
                    {
                      id: 'custom_api',
                      label: '커스텀 API',
                      desc: 'OpenAI · Gemini · 사설',
                    },
                  ] as const
                ).map((tool) => {
                  const selected = settings.imageBackend === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onUpdateSettings({ imageBackend: tool.id })}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        selected
                          ? 'border-[#3B9EFF] bg-[#3B9EFF]/12'
                          : 'border-slate-200 dark:border-[#252A36] bg-slate-50 dark:bg-[#171A21] hover:border-[#3B9EFF]/50'
                      }`}
                    >
                      <p
                        className={`text-xs font-semibold truncate ${
                          selected
                            ? 'text-[#3B9EFF]'
                            : 'text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {tool.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {tool.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                채팅방에서 [장면 생성] 버튼을 누르면 위에서 지정한 기본 툴로 생성 명령이 전송되며, 완성된 이미지가 채팅방에 바로 표시됩니다. 모든 API 키는 아래에서 한 번만 저장해 두면 자동 적용됩니다.
              </p>
            </div>

            {/* Nightmare Connection */}
            <div className="p-3.5 rounded-xl border border-violet-500/30 bg-violet-500/5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-900 dark:text-white">
                  나이트메어
                </label>
                <span className="text-[11px] font-mono text-violet-500 dark:text-violet-400">
                  자동 연결
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                기본값으로 자동 연결됩니다. 다른 기기(LAN)의 나이트메어에 연결할 때만 주소와 토큰을 입력하세요.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  inputMode="url"
                  value={settings.nightmareBaseUrl}
                  onChange={(e) => onUpdateSettings({ nightmareBaseUrl: e.target.value })}
                  placeholder="127.0.0.1:8820"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.nightmareAccessToken}
                  onChange={(e) => onUpdateSettings({ nightmareAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ nightmareAccessToken: e.currentTarget.value })}
                  placeholder="원격 연결 시에만 입력 (선택)"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
            </div>

            {/* OpenRouter Image Override + NovelAI V5 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  OpenRouter 이미지 전용 키 (비워두면 위 LLM 키 공유)
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.imageAccessToken}
                  onChange={(e) => onUpdateSettings({ imageAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ imageAccessToken: e.currentTarget.value })}
                  placeholder={settings.llmAccessToken ? '위 OpenRouter LLM 키 자동 공유 중' : 'sk-or-v1-...'}
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  NovelAI V5 / V4.5 Persistent API 토큰
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.novelAiAccessToken}
                  onChange={(e) => onUpdateSettings({ novelAiAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ novelAiAccessToken: e.currentTarget.value })}
                  placeholder="pst-..."
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
            </div>

            {/* PC WebUI Forge & ComfyUI Addresses + Optional Auth Tokens */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  WebUI Forge / A1111 주소 · 인증 토큰 (선택)
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.forgeBaseUrl}
                  onChange={(e) => onUpdateSettings({ forgeBaseUrl: e.target.value })}
                  placeholder="192.168.0.10:7860 (프로토콜 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.forgeAccessToken}
                  onChange={(e) => onUpdateSettings({ forgeAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ forgeAccessToken: e.currentTarget.value })}
                  placeholder="Forge 인증 키 (선택)"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  ComfyUI 주소 · 인증 토큰 (선택)
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.comfyBaseUrl}
                  onChange={(e) => onUpdateSettings({ comfyBaseUrl: e.target.value })}
                  placeholder="100.119.78.6:8188 (프로토콜 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.comfyAccessToken}
                  onChange={(e) => onUpdateSettings({ comfyAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ comfyAccessToken: e.currentTarget.value })}
                  placeholder="ComfyUI 인증 키 (선택)"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
            </div>

            {/* Custom ("기타") Image API */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50/70 dark:bg-[#151820] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  기타 커스텀 이미지 API (OpenAI · Together · Gemini REST · 사설 서버)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CUSTOM_IMAGE_API_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        customImageApiUrl: tpl.url,
                        customImageApiProtocol: tpl.protocol,
                        ...(tpl.sampleModel ? { customImageApiModel: tpl.sampleModel } : {}),
                      })
                    }
                    className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#171A21] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF]"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  inputMode="url"
                  value={settings.customImageApiUrl}
                  onChange={(e) => onUpdateSettings({ customImageApiUrl: e.target.value })}
                  placeholder="api.openai.com/v1/images/generations (프로토콜 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.customImageAccessToken}
                  onChange={(e) => onUpdateSettings({ customImageAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ customImageAccessToken: e.currentTarget.value })}
                  placeholder="커스텀 이미지 API 키 (Bearer / Gemini 키)"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={settings.customImageApiProtocol}
                  onChange={(e) =>
                    onUpdateSettings({
                      customImageApiProtocol: e.target.value as EngineSettings['customImageApiProtocol'],
                    })
                  }
                  className={numInputClass}
                >
                  <option value="openai_images">OpenAI Images 호환 (/v1/images/generations)</option>
                  <option value="chat_multimodal">Chat 멀티모달 (/v1/chat/completions)</option>
                  <option value="gemini_rest">Google Gemini / Imagen REST</option>
                  <option value="sdapi">원격 SD WebUI (/sdapi/v1/txt2img)</option>
                </select>
                <input
                  type="text"
                  value={settings.customImageApiModel}
                  onChange={(e) => onUpdateSettings({ customImageApiModel: e.target.value })}
                  placeholder="기본 모델 ID (예: gpt-image-2.6-sunburst)"
                  className={numInputClass}
                />
              </div>
            </div>

            {/* Hugging Face & CivitAI Download Tokens */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Hugging Face 토큰 (비공개/게이트 모델 다운로드용 · 선택)
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.hfToken}
                  onChange={(e) => onUpdateSettings({ hfToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ hfToken: e.currentTarget.value })}
                  placeholder="hf_..."
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  CivitAI API 토큰 (모델 · LoRA 허브 다운로드용 · 선택)
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.civitaiToken}
                  onChange={(e) => onUpdateSettings({ civitaiToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ civitaiToken: e.currentTarget.value })}
                  placeholder="CivitAI Account Settings → API Keys"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
            </div>

            <button
              type="button"
              disabled={testingImageApi}
              onClick={async () => {
                setTestingImageApi(true);
                setImageApiNotice(null);
                setImageApiError(null);
                try {
                  const res = await testImageBackendConnection(settings);
                  if (res.ok) setImageApiNotice(`${res.message} (${res.latencyMs}ms)`);
                  else setImageApiError(res.message);
                } finally {
                  setTestingImageApi(false);
                }
              }}
              className="w-full min-h-[42px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingImageApi ? 'animate-spin' : ''}`} />
              {testingImageApi
                ? '이미지 API 연결 확인 중...'
                : `현재 선택된 이미지 엔진(${settings.imageBackend}) 연결 확인`}
            </button>

            {imageApiNotice && (
              <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>{imageApiNotice}</span>
              </div>
            )}
            {imageApiError && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{imageApiError}</span>
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 2: On-Device Loader, Context Size, KV Cache Quantization & Hardware Acceleration (Advanced Tab) */}
        {activeSection === 'advanced' && (
        <CollapsibleBlock
          title="컨텍스트 · 온디바이스 로더 · KV 캐시 · 가속"
          subtitle={`컨텍스트 ${settings.contextSize} · KV(${settings.kvCacheTypeK}/${settings.kvCacheTypeV}, ~${estimatedKvMB}MB) · FA ${settings.flashAttn.toUpperCase()}`}
          open={openBlocks.loader}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, loader: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* llama.cpp (.gguf) Hardware Accelerator (Hexagon NPU · Vulkan GPU · CPU) */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  llama.cpp (.gguf) 하드웨어 가속 백엔드
                </p>
                {engineStatus?.llamaRunning && engineStatus.llamaActiveBackend && (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold ${
                      /vulkan|hexagon|npu|htp|opencl|gpu/i.test(engineStatus.llamaActiveBackend)
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    실행 중: {engineStatus.llamaActiveBackend}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'auto', label: '자동 (NPU·GPU)' },
                    { id: 'vulkan', label: 'Vulkan GPU' },
                    { id: 'hexagon', label: 'Hexagon NPU' },
                    { id: 'cpu', label: 'CPU 전용' },
                  ] as const
                ).map((acc) => {
                  const active = (settings.llamaAccelerator || 'auto') === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          llamaAccelerator: acc.id,
                          ...(acc.id !== 'cpu' && settings.nGpuLayers === 0
                            ? { nGpuLayers: -1 }
                            : {}),
                        })
                      }
                      className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                          : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {acc.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                스냅드래곤 Hexagon NPU · Vulkan GPU · OpenCL 백엔드가 자동 활성화됩니다. GPU 레이어(-ngl)를 -1(자동)로 두면 전체 레이어를 가속기에 자동 오프로드합니다.
              </p>
            </div>

            {/* LiteRT-LM Accelerator */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                LiteRT-LM (.litertlm / .task) 가속기 백엔드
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

            {/* Context Length */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  컨텍스트 크기 (-c / maxNumTokens)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  예상 KV 캐시 점유: 약 {estimatedKvMB} MB
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 pb-1">
                {[2048, 4096, 8192, 16384, 32768, 65536].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => onUpdateSettings({ contextSize: v })}
                    className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                      settings.contextSize === v
                        ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF] font-semibold'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <NumericInput
                value={settings.contextSize}
                min={512}
                max={131072}
                fallbackOnEmpty={8192}
                onChange={(v) => onUpdateSettings({ contextSize: v })}
                ariaLabel="컨텍스트 크기 직접 입력"
                className={numInputClass}
              />
            </div>

            {/* KV Cache Quantization K & V (llama.cpp -ctk / -ctv) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  KV 캐시 K 양자화 (-ctk)
                </label>
                <select
                  value={settings.kvCacheTypeK}
                  onChange={(e) =>
                    onUpdateSettings({
                      kvCacheTypeK: e.target.value as KvCacheQuantType,
                    })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {KV_CACHE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  KV 캐시 V 양자화 (-ctv)
                </label>
                <select
                  value={settings.kvCacheTypeV}
                  onChange={(e) =>
                    onUpdateSettings({
                      kvCacheTypeV: e.target.value as KvCacheQuantType,
                    })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {KV_CACHE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Flash Attention */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Flash Attention (--flash-attn)
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  V 캐시 양자화 사용 시 Auto 또는 ON 필수
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { v: 'auto', label: 'Auto (자동)' },
                    { v: 'on', label: 'ON (강제 활성)' },
                    { v: 'off', label: 'OFF (비활성)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.v}
                    type="button"
                    onClick={() => onUpdateSettings({ flashAttn: item.v })}
                    className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold transition-colors ${
                      settings.flashAttn === item.v
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Threads, Batch, uBatch, GPU Layers */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  생성 스레드 (-t)
                </label>
                <NumericInput
                  value={settings.nThreads}
                  min={1}
                  max={16}
                  fallbackOnEmpty={4}
                  onChange={(v) => onUpdateSettings({ nThreads: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  배치 스레드 (-tb)
                </label>
                <NumericInput
                  value={settings.nThreadsBatch}
                  min={1}
                  max={16}
                  fallbackOnEmpty={6}
                  onChange={(v) => onUpdateSettings({ nThreadsBatch: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  GPU 레이어 (-ngl, -1=자동)
                </label>
                <NumericInput
                  value={settings.nGpuLayers}
                  allowMinusOne
                  min={0}
                  max={256}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ nGpuLayers: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  논리 배치 크기 (-b)
                </label>
                <NumericInput
                  value={settings.batchSize}
                  min={32}
                  max={8192}
                  fallbackOnEmpty={512}
                  onChange={(v) => onUpdateSettings({ batchSize: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  물리 uBatch (-ub)
                </label>
                <NumericInput
                  value={settings.ubatchSize}
                  min={32}
                  max={4096}
                  fallbackOnEmpty={256}
                  onChange={(v) => onUpdateSettings({ ubatchSize: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  RoPE Freq Scale (0=자동)
                </label>
                <NumericInput
                  value={settings.ropeFreqScale}
                  allowFloat
                  min={0}
                  max={16}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ ropeFreqScale: v })}
                  className={numInputClass}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                RoPE Freq Base (0 = 모델 기본값 유지)
              </label>
              <NumericInput
                value={settings.ropeFreqBase}
                allowFloat
                min={0}
                max={10000000}
                fallbackOnEmpty={0}
                onChange={(v) => onUpdateSettings({ ropeFreqBase: v })}
                className={numInputClass}
              />
            </div>

            {/* Loader Switches */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {[
                {
                  key: 'useMmap' as const,
                  label: 'mmap 메모리 매핑 사용',
                  desc: '빠른 로드 · OS 페이지 캐시 공유',
                },
                {
                  key: 'useMlock' as const,
                  label: 'mlock RAM 고정 (--mlock)',
                  desc: '스와핑 방지 (여유 RAM 충분할 때만)',
                },
                {
                  key: 'contextShift' as const,
                  label: 'Context Shift 자동 슬라이딩',
                  desc: '컨텍스트 초과 시 앞부분 자동 이동',
                },
                {
                  key: 'cachePrompt' as const,
                  label: '프롬프트 KV 캐시 재사용 (cache_prompt)',
                  desc: '매 턴 캐릭터 시트 재연산 생략',
                },
              ].map((sw) => (
                <label
                  key={sw.key}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {sw.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {sw.desc}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings[sw.key])}
                    onChange={(e) =>
                      onUpdateSettings({ [sw.key]: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>
              ))}
            </div>

            {isNative && activeLocalModel && (
              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  disabled={reloadingLocal}
                  onClick={() => void handleReloadActiveLocalModel()}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${reloadingLocal ? 'animate-spin' : ''}`}
                  />
                  {reloadingLocal
                    ? '로컬 엔진 재시작 중...'
                    : `변경된 로더·KV 캐시 설정으로 ${activeLocalModel.fileName} 재적용`}
                </button>
                {loaderNotice && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400">
                    {loaderNotice}
                  </p>
                )}
                {loaderError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    {loaderError}
                  </p>
                )}
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 3: Chat Template & Reasoning / Thinking Controls (Advanced Tab) */}
        {activeSection === 'advanced' && (
        <CollapsibleBlock
          title="챗 템플릿 · 시스템 역할 · 추론(Thinking) 제어"
          subtitle={`템플릿: ${settings.chatTemplateMode} · Jinja ${settings.useJinja ? 'ON' : 'OFF'} · Thinking ${settings.enableThinking ? 'ON' : 'OFF'}`}
          open={openBlocks.template}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, template: v }))}
        >
          <div className="space-y-4 pt-2">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] cursor-pointer">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Jinja2 챗 템플릿 엔진 활성화 (--jinja)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Qwen3, Gemma 3/4, Llama 3.3, DeepSeek 등 최신 GGUF 포맷 정확도 향상
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.useJinja}
                onChange={(e) => onUpdateSettings({ useJinja: e.target.checked })}
                className="w-4 h-4 accent-[#3B9EFF] shrink-0"
              />
            </label>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                llama.cpp 챗 템플릿 (--chat-template)
              </label>
              <select
                value={settings.chatTemplateMode}
                onChange={(e) =>
                  onUpdateSettings({
                    chatTemplateMode: e.target.value as ChatTemplatePreset,
                  })
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {CHAT_TEMPLATE_PRESETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {settings.chatTemplateMode === 'custom' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  커스텀 Jinja2 챗 템플릿 (--chat-template-file로 전달)
                </label>
                <textarea
                  rows={6}
                  value={settings.customChatTemplate}
                  onChange={(e) =>
                    onUpdateSettings({ customChatTemplate: e.target.value })
                  }
                  placeholder="{%- for message in messages -%}\n<|im_start|>{{ message['role'] }}\n{{ message['content'] }}<|im_end|>\n{%- endfor -%}\n{%- if add_generation_prompt -%}<|im_start|>assistant\n{%- endif -%}"
                  className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                시스템 프롬프트 역할 전달 방식
              </label>
              <select
                value={settings.systemRoleMode}
                onChange={(e) =>
                  onUpdateSettings({
                    systemRoleMode: e.target.value as EngineSettings['systemRoleMode'],
                  })
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="system">표준 system 역할로 전송 (권장)</option>
                <option value="developer">developer 역할로 전송 (OpenAI o-시리즈 호환)</option>
                <option value="merge_user">
                  첫 user 메시지에 병합 (구형 Gemma 등 system 미지원 모델용)
                </option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] cursor-pointer">
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    추론/Thinking 허용 (enable_thinking)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Qwen3 / Unsloth 모델의 &lt;think&gt; 추론 제어
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableThinking}
                  onChange={(e) =>
                    onUpdateSettings({ enableThinking: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] cursor-pointer">
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    다중 턴 사칭 자동 차단
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    &lt;|im_end|&gt;, &lt;end_of_turn&gt; 자동 중단어 주입
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoStopRoleTurns}
                  onChange={(e) =>
                    onUpdateSettings({ autoStopRoleTurns: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Reasoning Effort (API / 추론 강도)
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {(
                  [
                    { v: 'auto', l: '자동' },
                    { v: 'none', l: '끔' },
                    { v: 'low', l: '낮음' },
                    { v: 'medium', l: '중간' },
                    { v: 'high', l: '높음' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.v}
                    type="button"
                    onClick={() => onUpdateSettings({ reasoningEffort: r.v })}
                    className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors ${
                      settings.reasoningEffort === r.v
                        ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                        : 'border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {r.l}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 4: Core Sampling & Max Output Tokens (Advanced Tab) */}
        {activeSection === 'advanced' && (
        <CollapsibleBlock
          title="온도 · 기본 샘플링 · 최대 출력 토큰"
          subtitle={`최대 토큰: ${
            settings.maxTokens <= 0 ? '제한없음(-1)' : settings.maxTokens
          } · Temp ${settings.temperature} · Top-P ${settings.topP} · Min-P ${settings.minP}`}
          open={openBlocks.samplingBasic}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, samplingBasic: v }))}
          headerRight={
            <button
              type="button"
              onClick={handleResetSamplingDefaults}
              className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] font-medium text-slate-500 hover:text-[#3B9EFF] flex items-center gap-1"
              title="샘플링 기본값으로 초기화"
            >
              <RotateCcw className="w-3 h-3" />
              초기화
            </button>
          }
        >
          <div className="space-y-4 pt-2">
            {/* Max Output Tokens with full clear & -1 = unlimited */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#161920] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  최대 출력 토큰 (-1 = 제한없음)
                </label>
                <span className="text-xs font-mono tabular-nums text-[#3B9EFF] font-semibold">
                  {settings.maxTokens <= 0 ? '제한없음 (-1)' : `${settings.maxTokens} tokens`}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                칸의 숫자를 모두 지우고 원하는 값을 자유롭게 입력할 수 있습니다. -1을 입력하면 출력 길이 제한을 두지 않습니다.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { v: -1, label: '-1 (제한없음)' },
                  { v: 1024, label: '1024' },
                  { v: 2048, label: '2048' },
                  { v: 4096, label: '4096' },
                  { v: 8192, label: '8192' },
                ].map((chip) => (
                  <button
                    key={chip.v}
                    type="button"
                    onClick={() => onUpdateSettings({ maxTokens: chip.v })}
                    className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                      settings.maxTokens === chip.v
                        ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF] font-semibold'
                        : 'border-slate-200 dark:border-[#262B36] bg-white dark:bg-[#111318] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <NumericInput
                value={settings.maxTokens}
                allowMinusOne
                min={1}
                max={131072}
                fallbackOnEmpty={-1}
                placeholder="-1 (제한없음)"
                ariaLabel="최대 출력 토큰"
                onChange={(v) => onUpdateSettings({ maxTokens: v })}
                className={numInputClass}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Temperature
                </label>
                <NumericInput
                  value={settings.temperature}
                  allowFloat
                  min={0}
                  max={5}
                  fallbackOnEmpty={0.8}
                  onChange={(v) => onUpdateSettings({ temperature: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-P
                </label>
                <NumericInput
                  value={settings.topP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={0.95}
                  onChange={(v) => onUpdateSettings({ topP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-K (0=비활성)
                </label>
                <NumericInput
                  value={settings.topK}
                  min={0}
                  max={500}
                  fallbackOnEmpty={40}
                  onChange={(v) => onUpdateSettings({ topK: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Min-P (Unsloth 권장 0.05)
                </label>
                <NumericInput
                  value={settings.minP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={0.05}
                  onChange={(v) => onUpdateSettings({ minP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Typical-P (1=비활성)
                </label>
                <NumericInput
                  value={settings.typicalP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={1}
                  onChange={(v) => onUpdateSettings({ typicalP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-N-Sigma (-1=비활성)
                </label>
                <NumericInput
                  value={settings.topNSigma}
                  allowMinusOne
                  allowFloat
                  min={-1}
                  max={10}
                  fallbackOnEmpty={-1}
                  onChange={(v) => onUpdateSettings({ topNSigma: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Repeat Penalty
                </label>
                <NumericInput
                  value={settings.repeatPenalty}
                  allowFloat
                  min={0.5}
                  max={3}
                  fallbackOnEmpty={1.08}
                  onChange={(v) => onUpdateSettings({ repeatPenalty: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Penalty 범위 (-1=전체)
                </label>
                <NumericInput
                  value={settings.repeatPenaltyRange}
                  allowMinusOne
                  min={0}
                  max={32768}
                  fallbackOnEmpty={128}
                  onChange={(v) => onUpdateSettings({ repeatPenaltyRange: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  시드 (Seed, -1=랜덤)
                </label>
                <NumericInput
                  value={settings.seed}
                  allowMinusOne
                  min={0}
                  max={2147483647}
                  fallbackOnEmpty={-1}
                  onChange={(v) => onUpdateSettings({ seed: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Frequency Penalty
                </label>
                <NumericInput
                  value={settings.frequencyPenalty}
                  allowFloat
                  min={-2}
                  max={2}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ frequencyPenalty: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Presence Penalty
                </label>
                <NumericInput
                  value={settings.presencePenalty}
                  allowFloat
                  min={-2}
                  max={2}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ presencePenalty: v })}
                  className={numInputClass}
                />
              </div>
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 5: Advanced Samplers (Advanced Tab) */}
        {activeSection === 'advanced' && (
        <CollapsibleBlock
          title="고급 샘플링 (DRY · XTC · Dynatemp · Mirostat · 중단어)"
          subtitle={`DRY ${settings.dryMultiplier} · XTC ${settings.xtcProbability} · Mirostat ${settings.mirostat}`}
          open={openBlocks.samplingAdv}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, samplingAdv: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* Dynamic Temperature */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Dynamic Temperature (동적 온도)
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Dynatemp 범위 (0=비활성)
                  </label>
                  <NumericInput
                    value={settings.dynatempRange}
                    allowFloat
                    min={0}
                    max={5}
                    fallbackOnEmpty={0}
                    onChange={(v) => onUpdateSettings({ dynatempRange: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Dynatemp 지수 (Exponent)
                  </label>
                  <NumericInput
                    value={settings.dynatempExponent}
                    allowFloat
                    min={0.1}
                    max={5}
                    fallbackOnEmpty={1}
                    onChange={(v) => onUpdateSettings({ dynatempExponent: v })}
                    className={numInputClass}
                  />
                </div>
              </div>
            </div>

            {/* DRY Anti-Repetition Sampler */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#1E222B]">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                DRY 반복 억제 샘플러 (문장·클리셰 복붙 방지 · 권장 배수 0.8)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    DRY 배수 (0=비활성)
                  </label>
                  <NumericInput
                    value={settings.dryMultiplier}
                    allowFloat
                    min={0}
                    max={5}
                    fallbackOnEmpty={0}
                    onChange={(v) => onUpdateSettings({ dryMultiplier: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    DRY Base
                  </label>
                  <NumericInput
                    value={settings.dryBase}
                    allowFloat
                    min={1}
                    max={5}
                    fallbackOnEmpty={1.75}
                    onChange={(v) => onUpdateSettings({ dryBase: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    허용 길이 (Allowed Len)
                  </label>
                  <NumericInput
                    value={settings.dryAllowedLength}
                    min={1}
                    max={32}
                    fallbackOnEmpty={2}
                    onChange={(v) => onUpdateSettings({ dryAllowedLength: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    탐색 범위 (-1=전체)
                  </label>
                  <NumericInput
                    value={settings.dryPenaltyLastN}
                    allowMinusOne
                    min={0}
                    max={65536}
                    fallbackOnEmpty={-1}
                    onChange={(v) => onUpdateSettings({ dryPenaltyLastN: v })}
                    className={numInputClass}
                  />
                </div>
              </div>
            </div>

            {/* XTC & Mirostat */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-[#1E222B]">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  XTC 창의성 샘플러 (뻔한 토큰 제거)
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      확률 (0=비활성)
                    </label>
                    <NumericInput
                      value={settings.xtcProbability}
                      allowFloat
                      min={0}
                      max={1}
                      fallbackOnEmpty={0}
                      onChange={(v) => onUpdateSettings({ xtcProbability: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      임계값 (Threshold)
                    </label>
                    <NumericInput
                      value={settings.xtcThreshold}
                      allowFloat
                      min={0}
                      max={0.5}
                      fallbackOnEmpty={0.1}
                      onChange={(v) => onUpdateSettings({ xtcThreshold: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Mirostat 엔트로피 제어
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      모드
                    </label>
                    <select
                      value={settings.mirostat}
                      onChange={(e) =>
                        onUpdateSettings({
                          mirostat: Number(e.target.value) as 0 | 1 | 2,
                        })
                      }
                      className="w-full h-10 px-2 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
                    >
                      <option value={0}>OFF</option>
                      <option value={1}>v1</option>
                      <option value={2}>v2</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Tau
                    </label>
                    <NumericInput
                      value={settings.mirostatTau}
                      allowFloat
                      min={0}
                      max={20}
                      fallbackOnEmpty={5}
                      onChange={(v) => onUpdateSettings({ mirostatTau: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Eta
                    </label>
                    <NumericInput
                      value={settings.mirostatEta}
                      allowFloat
                      min={0}
                      max={2}
                      fallbackOnEmpty={0.1}
                      onChange={(v) => onUpdateSettings({ mirostatEta: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Sampler Chain Order & Stop Strings */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-[#1E222B]">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                llama.cpp 샘플러 실행 순서 (세미콜론 `;` 구분)
              </label>
              <input
                type="text"
                value={settings.samplersOrder}
                onChange={(e) => onUpdateSettings({ samplersOrder: e.target.value })}
                placeholder="penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                추가 중단 문자열 (줄바꿈으로 구분)
              </label>
              <textarea
                rows={2}
                value={settings.stopStrings}
                onChange={(e) => onUpdateSettings({ stopStrings: e.target.value })}
                placeholder="예:&#10;사용자:&#10;###"
                className="w-full rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 6: Backup & Data Management (System Tab) */}
        {activeSection === 'system' && (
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-[#1E222B]">
              <button
                type="button"
                onClick={onClearHistory}
                className="w-full min-h-[44px] px-4 rounded-xl border border-rose-500/35 bg-rose-500/[0.04] text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-500/10 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                전체 대화 기록 초기화
              </button>
              <button
                type="button"
                disabled={clearingCache}
                onClick={() => void handleClearAppCache()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-200 text-xs font-semibold hover:border-[#3B9EFF] disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <RotateCcw
                  className={`w-4 h-4 shrink-0 text-[#3B9EFF] ${
                    clearingCache ? 'animate-spin' : ''
                  }`}
                />
                {clearingCache ? '캐시 삭제 중...' : '캐시 삭제'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearSavedTokens();
                  setApiNotice('기기에 저장된 API 토큰을 삭제했습니다.');
                }}
                className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-slate-700 dark:text-slate-200 text-xs font-semibold hover:border-rose-500 hover:text-rose-500 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4 shrink-0 text-slate-400" />
                저장된 API 키 삭제
              </button>
            </div>
          </div>
        </CollapsibleBlock>
        )}
      </div>
    </div>
  );
};
