import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Layers,
  RefreshCw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { KoraOnDevice } from '../utils/nativeBridge';
import type {
  CustomApiEndpointPreset,
  EngineSettings,
  ImageBackendMode,
  LocalModel,
} from '../types/studio';
import {
  CUSTOM_IMAGE_API_TEMPLATES,
  getEffectiveImageToken,
  isFlux1AeVaeFileName,
  isLlmOnlyDitModelName,
  isMossOrFlux2ModelName,
  isStandaloneDitModelName,
  LATEST_NOVELAI_MODELS,
  LATEST_OPENROUTER_IMAGE_MODELS,
  type ImageBackendProbeResult,
} from '../utils/imageBackends';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { NumericInput } from './NumericInput';

export type PickSlotType =
  | 'image'
  | 'vae'
  | 'llm'
  | 't5xxl'
  | 'clip_l'
  | 'clip_g'
  | 'tokenizer'
  | 'lora';

interface ImageModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: EngineSettings;
  models: LocalModel[];
  isNative: boolean;
  probing: boolean;
  fetchedModels: string[];
  fetchedFlows?: string[];
  comfyCatalog?: ImageBackendProbeResult['comfyCatalog'];
  probeNotice: string | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onPickSlotFile: (slot: PickSlotType) => Promise<void>;
  onPickRawPath: (
    field: 'sdNativeTaesdPath' | 'sdNativeControlNetPath' | 'sdNativeEmbdDir'
  ) => Promise<void>;
  onProbeBackend: () => Promise<void>;
  onOpenModelsApp: () => void;
  onOpenSettingsApp: () => void;
  onOpenHubTab: () => void;
  onOpenComfyChairTab: () => void;
  onNotify: (msg: string) => void;
}

const TOOL_TITLES: Record<ImageBackendMode, { name: string; sub: string }> = {
  nightmare: {
    name: '모델 설정 · 나이트메어',
    sub: '로컬 나이트메어 모델과 플로우를 연결합니다.',
  },
  sd_native: {
    name: '모델 설정 · SD.cpp',
    sub: '변경 사항은 다음 생성부터 자동 적용되며, 완료 후 메모리가 자동 해제됩니다.',
  },
  comfyui: {
    name: '모델 · 워크플로우 설정 · ComfyUI',
    sub: 'PC ComfyUI 체크포인트·UNET 또는 ComfyChair JSON 워크플로우를 연결합니다.',
  },
  forge: {
    name: '모델 설정 · WebUI Forge Neo',
    sub: 'PC Forge Neo / A1111 주소와 체크포인트를 설정합니다.',
  },
  openrouter: {
    name: '모델 설정 · OpenRouter',
    sub: '멀티모달 이미지 생성 모델을 선택합니다. API 키는 설정에서 관리됩니다.',
  },
  novelai: {
    name: '모델 설정 · NovelAI V5',
    sub: 'NovelAI Diffusion V5 / V4.5 모델을 선택합니다.',
  },
  custom_api: {
    name: '모델 설정 · 커스텀 API',
    sub: 'OpenAI 호환 · Together · Gemini REST · 사설 SDAPI 서버를 연결합니다.',
  },
};

const WEIGHT_TYPES: Array<{ value: EngineSettings['sdNativeWeightType']; label: string }> = [
  { value: 'auto', label: '기본값 (모델 원본 유지)' },
  { value: 'f32', label: 'f32' },
  { value: 'f16', label: 'f16' },
  { value: 'bf16', label: 'bf16' },
  { value: 'f8_e4m3', label: 'f8_e4m3 (Hexagon NPU v79+)' },
  { value: 'f8_e5m2', label: 'f8_e5m2' },
  { value: 'q8_0', label: 'q8_0 (Hexagon NPU 권장)' },
  { value: 'mxfp4', label: 'mxfp4 (Hexagon NPU 4비트)' },
  { value: 'q4_0', label: 'q4_0 (Hexagon NPU 초고속)' },
  { value: 'q6_k', label: 'q6_k (Vulkan GPU)' },
  { value: 'q5_1', label: 'q5_1' },
  { value: 'q5_0', label: 'q5_0' },
  { value: 'q5_k', label: 'q5_k (Vulkan GPU)' },
  { value: 'q4_1', label: 'q4_1' },
  { value: 'q4_k', label: 'q4_k (Vulkan GPU)' },
  { value: 'q3_k', label: 'q3_k' },
  { value: 'q2_k', label: 'q2_k' },
  { value: 'iq4_nl', label: 'iq4_nl' },
  { value: 'iq4_xs', label: 'iq4_xs' },
];

export const ImageModelSettingsModal: React.FC<ImageModelSettingsModalProps> = ({
  open,
  onClose,
  settings,
  models,
  isNative,
  probing,
  fetchedModels,
  fetchedFlows = [],
  comfyCatalog,
  probeNotice,
  onUpdateSettings,
  onPickSlotFile,
  onPickRawPath,
  onProbeBackend,
  onOpenModelsApp,
  onOpenSettingsApp,
  onOpenHubTab,
  onOpenComfyChairTab,
  onNotify,
}) => {
  const [showLegacyEncoders, setShowLegacyEncoders] = useState(false);
  const [showExtraHardware, setShowExtraHardware] = useState(false);
  const [showNightmareRemote, setShowNightmareRemote] = useState(false);
  const [showNightmareToken, setShowNightmareToken] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  useOverlayBackHandler(open, onClose);

  const allLocalFiles = useMemo(
    () => models.filter((m) => Boolean(m.filePath)),
    [models]
  );

  const localImageModels = useMemo(
    () =>
      allLocalFiles.filter(
        (m) => m.category === 'image' || /\.(safetensors|ckpt|gguf)$/i.test(m.fileName)
      ),
    [allLocalFiles]
  );

  const activeLocalImageModel = useMemo(
    () =>
      localImageModels.find((m) => m.id === settings.activeLocalImageModelId) ||
      localImageModels[0] ||
      null,
    [localImageModels, settings.activeLocalImageModelId]
  );

  const isLlmOnlyModel = Boolean(
    activeLocalImageModel && isLlmOnlyDitModelName(activeLocalImageModel.fileName)
  );

  const selectedVaeModel = useMemo(
    () => allLocalFiles.find((m) => m.id === settings.sdNativeVaeModelId) || null,
    [allLocalFiles, settings.sdNativeVaeModelId]
  );

  const hasIncompatibleMossVae = Boolean(
    settings.imageBackend === 'sd_native' &&
      activeLocalImageModel &&
      isMossOrFlux2ModelName(activeLocalImageModel.fileName) &&
      selectedVaeModel &&
      isFlux1AeVaeFileName(selectedVaeModel.fileName)
  );

  if (!open) return null;

  const meta = TOOL_TITLES[settings.imageBackend];
  const tokenConfigured = Boolean(getEffectiveImageToken(settings));

  const fieldClass =
    'kora-input w-full h-11 px-3.5 rounded-xl text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none';

  const compactFieldClass =
    'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none';

  const folderBtnClass =
    'kora-btn-glass h-11 w-11 shrink-0 rounded-xl text-[#3B9EFF] flex items-center justify-center';

  const handleSaveCustomPreset = () => {
    const cleanUrl = settings.customImageApiUrl.trim();
    if (!cleanUrl) return;
    const label =
      newPresetName.trim() ||
      cleanUrl.replace(/^https?:\/\//, '').split('/')[0] ||
      '커스텀 API';
    const item: CustomApiEndpointPreset = {
      id: `cimg-${Date.now()}`,
      name: label,
      baseUrl: cleanUrl,
      modelName: settings.customImageApiModel.trim(),
      protocol: settings.customImageApiProtocol,
      extraHeadersJson: settings.customImageExtraHeadersJson.trim(),
    };
    onUpdateSettings({
      customImageApiPresets: [item, ...(settings.customImageApiPresets || [])],
    });
    setNewPresetName('');
    onNotify(`커스텀 API 프리셋 '${label}' 저장됨`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-md p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="kora-glass-modal w-full sm:max-w-xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle (mobile) */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-400/50 dark:bg-white/25" />
        </div>

        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/40 dark:border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#3B9EFF] shrink-0" />
              <span className="truncate">{meta.name}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              {meta.sub}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-glass min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* ===================== 0. EMBEDDED NIGHTMARE MOBILE (LOCAL NPU) ===================== */}
          {settings.imageBackend === 'nightmare' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-violet-500/35 bg-violet-500/8 text-xs text-slate-700 dark:text-slate-200 space-y-2 leading-relaxed">
                <p className="font-semibold text-violet-600 dark:text-violet-300">
                  코라 스튜디오 내장 나이트메어 엔진 (별도 앱 설치 · 토큰 복사 불필요)
                </p>
                <p>
                  나이트메어 모바일 전체가 이 앱 안에 <strong>100% 한국어 UI + 한국어 CSV 태그 사전</strong>으로
                  직접 내장되어 있습니다. 아래 버튼으로 네이티브 스튜디오를 열어 NPU 모델을 받거나 노드 그래프·인페인트·비디오
                  생성 기능을 바로 사용할 수 있습니다.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    if (!isNative) {
                      onNotify('네이티브 나이트메어 스튜디오는 Android APK에서 바로 실행됩니다.');
                      return;
                    }
                    try {
                      await KoraOnDevice.openNightmareStudio();
                    } catch (err) {
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : '내장 나이트메어 스튜디오를 열 수 없습니다.'
                      );
                    }
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  나이트메어 네이티브 스튜디오 열기 (모델 다운로드 · 노드 그래프)
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  설치된 나이트메어 모델 (비우면 나이트메어 현재 선택 모델 자동 사용)
                </label>
                {fetchedModels.length > 0 && (
                  <select
                    value={settings.nightmareModelName}
                    onChange={(e) => onUpdateSettings({ nightmareModelName: e.target.value })}
                    className={fieldClass}
                  >
                    <option value="">나이트메어 기본 / 현재 모델 유지</option>
                    {fetchedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={settings.nightmareModelName}
                  onChange={(e) => onUpdateSettings({ nightmareModelName: e.target.value })}
                  placeholder="자동 연결 후 선택 또는 모델 ID 입력"
                  className={compactFieldClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  실행 플로우
                </label>
                <select
                  value={settings.nightmareFlow || 'txt2img'}
                  onChange={(e) => onUpdateSettings({ nightmareFlow: e.target.value })}
                  className={fieldClass}
                >
                  {Array.from(new Set(['txt2img', 'img2img', 'current', ...fetchedFlows])).map(
                    (f) => (
                      <option key={f} value={f}>
                        {f === 'txt2img'
                          ? '텍스트 → 이미지 (표준 · 자동 호환)'
                          : f === 'img2img'
                            ? '이미지 → 이미지 (참조 이미지 기반)'
                            : f === 'current'
                              ? '현재 캔버스 (나이트메어 노드 그래프 그대로 실행)'
                              : f}
                      </option>
                    )
                  )}
                </select>
              </div>

              <button
                type="button"
                disabled={probing}
                onClick={() => void onProbeBackend()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                {probing
                  ? '나이트메어 연결 확인 중...'
                  : '연결 확인 · 모델/플로우 불러오기'}
              </button>

              {/* Optional Remote / LAN Nightmare override */}
              <div className="pt-1 border-t border-white/40 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setShowNightmareRemote((v) => !v)}
                  className="w-full min-h-[40px] flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-[#3B9EFF]"
                >
                  <span>고급: 원격 나이트메어 서버 주소 (선택)</span>
                  {showNightmareRemote ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </button>
                {showNightmareRemote && (
                  <div className="space-y-3 pt-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      기본값(127.0.0.1:8820)과 빈 토큰을 두면 현재 기기에서 자동 연결됩니다.
                      다른 기기에 연결할 때만 수정하세요.
                    </p>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        원격 서버 주소
                      </label>
                      <input
                        type="text"
                        inputMode="url"
                        value={settings.nightmareBaseUrl}
                        onChange={(e) => onUpdateSettings({ nightmareBaseUrl: e.target.value })}
                        placeholder="127.0.0.1:8820 (프로토콜 생략 가능)"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className={fieldClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        원격 API 토큰 (내장 사용 시 비워둠)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type={showNightmareToken ? 'text' : 'password'}
                          value={settings.nightmareAccessToken}
                          onChange={(e) =>
                            onUpdateSettings({ nightmareAccessToken: e.target.value })
                          }
                          onInput={(e) =>
                            onUpdateSettings({ nightmareAccessToken: e.currentTarget.value })
                          }
                          placeholder="내장 엔진은 자동 인증 (원격 연결 시에만 입력)"
                          autoComplete="off"
                          spellCheck={false}
                          className={fieldClass}
                        />
                        <button
                          type="button"
                          onClick={() => setShowNightmareToken((v) => !v)}
                          className={folderBtnClass}
                          aria-label={showNightmareToken ? '토큰 숨기기' : '토큰 보기'}
                        >
                          {showNightmareToken ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===================== 1. ON-DEVICE SD.CPP ===================== */}
          {settings.imageBackend === 'sd_native' && (
            <>
              {/* Section: Model & VAE Files */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
                    모델 파일
                  </h3>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenHubTab();
                      }}
                      className="text-xs font-medium text-[#3B9EFF] hover:underline"
                    >
                      허브에서 받기
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenModelsApp();
                      }}
                      className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      기기 스캔
                    </button>
                  </div>
                </div>

                {/* Main Model */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    메인 모델 (.safetensors / .gguf / .ckpt)
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={settings.activeLocalImageModelId}
                      onChange={(e) => {
                        const chosen = localImageModels.find((m) => m.id === e.target.value);
                        onUpdateSettings({
                          activeLocalImageModelId: e.target.value,
                          ...(chosen
                            ? {
                                sdNativeUseStandaloneDiffusion: isStandaloneDitModelName(
                                  chosen.fileName
                                ),
                              }
                            : {}),
                        });
                      }}
                      className={fieldClass}
                    >
                      {localImageModels.length === 0 && (
                        <option value="">등록된 이미지 모델 없음</option>
                      )}
                      {localImageModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                        </option>
                      ))}
                    </select>
                    {isNative && (
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('image')}
                        className={folderBtnClass}
                        aria-label="메인 모델 파일 선택"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Standalone DiT Toggle */}
                <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <div>
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                      단독 DiT 확산 모델 모드 (--diffusion-model)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      MOSS-Image · FLUX.2 · Z-Image · Anima · Qwen-Image 사용 시 활성화
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.sdNativeUseStandaloneDiffusion)}
                    onChange={(e) =>
                      onUpdateSettings({ sdNativeUseStandaloneDiffusion: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                {/* VAE Slot */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    VAE 파일 (--vae)
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={settings.sdNativeVaeModelId}
                      onChange={(e) => onUpdateSettings({ sdNativeVaeModelId: e.target.value })}
                      className={fieldClass}
                    >
                      <option value="">사용 안 함 (모델 내장 VAE)</option>
                      {allLocalFiles.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fileName}
                        </option>
                      ))}
                    </select>
                    {isNative && (
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('vae')}
                        className={folderBtnClass}
                        aria-label="VAE 파일 선택"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {hasIncompatibleMossVae && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-semibold">
                          MOSS / FLUX.2 VAE 불일치 ({selectedVaeModel?.fileName})
                        </p>
                        <p className="opacity-90 leading-relaxed">
                          MOSS-Image · FLUX.2에는 16ch ae.safetensors가 아닌 32ch{' '}
                          <span className="font-mono">flux2-vae.safetensors</span>가 필요합니다.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* TAESD Slot */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    TAESD 고속 디코더 (--taesd · 선택)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={settings.sdNativeTaesdPath || ''}
                      onChange={(e) => onUpdateSettings({ sdNativeTaesdPath: e.target.value })}
                      placeholder="미설정"
                      className={fieldClass}
                    />
                    {isNative && (
                      <button
                        type="button"
                        onClick={() => void onPickRawPath('sdNativeTaesdPath')}
                        className={folderBtnClass}
                        aria-label="TAESD 파일 선택"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <hr className="border-white/40 dark:border-white/[0.08]" />

              {/* Section: Text Encoders */}
              <div className="space-y-4">
                <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
                  텍스트 인코더
                </h3>

                {/* LLM Encoder (--llm) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    LLM 텍스트 인코더 (--llm · MOSS / Z-Image / Anima / FLUX.2)
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={settings.sdNativeLlmEncoderId}
                      onChange={(e) => onUpdateSettings({ sdNativeLlmEncoderId: e.target.value })}
                      className={fieldClass}
                    >
                      <option value="">사용 안 함</option>
                      {allLocalFiles.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fileName} ({(m.sizeMB / 1024).toFixed(2)} GB)
                        </option>
                      ))}
                    </select>
                    {isNative && (
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('llm')}
                        className={folderBtnClass}
                        aria-label="LLM 인코더 선택"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* External Tokenizer (--tokenizer) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    외부 토크나이저 (--tokenizer · tokenizer.json)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={settings.sdNativeTokenizerPath || ''}
                      onChange={(e) => onUpdateSettings({ sdNativeTokenizerPath: e.target.value })}
                      placeholder="MOSS-Image + Qwen3.5 사용 시 tokenizer.json 지정"
                      className={fieldClass}
                    />
                    {isNative && (
                      <button
                        type="button"
                        onClick={() => void onPickSlotFile('tokenizer')}
                        className={folderBtnClass}
                        aria-label="토크나이저 선택"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Legacy T5 / CLIP-L / CLIP-G Accordion Row */}
                <button
                  type="button"
                  onClick={() => setShowLegacyEncoders((v) => !v)}
                  className="w-full min-h-[42px] flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#3B9EFF]"
                >
                  <span>
                    FLUX.1 · SD 3.5용 T5-XXL / CLIP-L / CLIP-G{' '}
                    {isLlmOnlyModel ? '(MOSS/Anima는 불필요)' : ''}
                  </span>
                  {showLegacyEncoders ? (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  )}
                </button>

                {showLegacyEncoders && (
                  <div className="space-y-3 pl-1">
                    {(
                      [
                        { key: 'sdNativeT5xxlId', slot: 't5xxl', label: 'T5-XXL (--t5xxl)' },
                        { key: 'sdNativeClipLId', slot: 'clip_l', label: 'CLIP-L (--clip_l)' },
                        { key: 'sdNativeClipGId', slot: 'clip_g', label: 'CLIP-G (--clip_g)' },
                      ] as const
                    ).map((enc) => (
                      <div key={enc.key} className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          {enc.label}
                        </label>
                        <div className="flex items-center gap-2">
                          <select
                            value={settings[enc.key]}
                            onChange={(e) => onUpdateSettings({ [enc.key]: e.target.value })}
                            className={compactFieldClass}
                          >
                            <option value="">사용 안 함</option>
                            {allLocalFiles.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.fileName}
                              </option>
                            ))}
                          </select>
                          {isNative && (
                            <button
                              type="button"
                              onClick={() => void onPickSlotFile(enc.slot)}
                              className="kora-btn-glass h-10 w-10 shrink-0 rounded-xl text-[#3B9EFF] flex items-center justify-center"
                            >
                              <FolderOpen className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <hr className="border-white/40 dark:border-white/[0.08]" />

              {/* Section: LoRA & ControlNet */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold tracking-wider uppercase text-slate-400 dark:text-slate-500">
                    LoRA · 컨트롤넷
                  </h3>
                  {isNative && (
                    <button
                      type="button"
                      onClick={() => void onPickSlotFile('lora')}
                      className="text-xs font-semibold text-[#3B9EFF] hover:underline"
                    >
                      + LoRA 추가
                    </button>
                  )}
                </div>

                {(settings.activeLoras || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    적용된 LoRA가 없습니다. (터보 / 화풍 LoRA를 추가하면 자동으로 태그와 경로가 연결됩니다)
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {(settings.activeLoras || []).map((lora) => (
                      <div
                        key={lora.id}
                        className="flex items-center gap-2.5 py-2 border-b border-slate-100 dark:border-[#1B1F28] last:border-b-0"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-mono font-medium text-slate-800 dark:text-slate-100 truncate">
                            {lora.name}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <input
                              type="range"
                              min={-2}
                              max={2}
                              step={0.05}
                              value={lora.weight}
                              onChange={(e) =>
                                onUpdateSettings({
                                  activeLoras: (settings.activeLoras || []).map((x) =>
                                    x.id === lora.id ? { ...x, weight: Number(e.target.value) } : x
                                  ),
                                })
                              }
                              className="flex-1 accent-[#3B9EFF]"
                            />
                            <span className="text-[11px] font-mono tabular-nums text-slate-500 w-9 text-right">
                              {lora.weight.toFixed(2)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              activeLoras: (settings.activeLoras || []).filter(
                                (x) => x.id !== lora.id
                              ),
                            })
                          }
                          className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                          aria-label="LoRA 제거"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    LoRA 적용 방식 (--lora-apply-mode)
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['auto', 'immediately', 'at_runtime'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onUpdateSettings({ sdNativeLoraApplyMode: m })}
                        className={`min-h-[40px] rounded-xl border text-xs font-mono transition-colors ${
                          settings.sdNativeLoraApplyMode === m
                            ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <hr className="border-white/40 dark:border-white/[0.08]" />

              {/* Section: Runtime & Memory */}
              <div className="space-y-4">
                <h3 className="text-[11px] font-semibold tracking-wider uppercase text-slate-400 dark:text-slate-500">
                  하드웨어 · 메모리 최적화
                </h3>

                {/* Hardware Accelerator Selector (SD.cpp Hexagon NPU HTP0 / Vulkan GPU / CPU) */}
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    SD.cpp 하드웨어 가속 백엔드 (Hexagon NPU · Vulkan GPU)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'auto', label: '자동 (NPU·GPU 권장)' },
                        { id: 'hexagon', label: 'Hexagon NPU (HTP0)' },
                        { id: 'vulkan', label: 'Vulkan GPU' },
                        { id: 'cpu', label: 'CPU 전용' },
                      ] as const
                    ).map((acc) => {
                      const currentAcc = settings.sdNativeAccelerator || 'auto';
                      const active = currentAcc === acc.id;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => onUpdateSettings({ sdNativeAccelerator: acc.id })}
                          className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
                            active
                              ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {acc.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/8 p-3 space-y-2 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    <p>
                      <strong className="text-slate-800 dark:text-slate-100">SD.cpp (Hexagon 최적화 엔진)</strong>는 스냅드래곤{' '}
                      <strong className="text-sky-600 dark:text-sky-300">Hexagon NPU (HTP0)</strong>로{' '}
                      <code>Q4_0</code> · <code>MXFP4</code> · <code>Q8_0</code> GGUF와{' '}
                      <code>FP8</code> · <code>ConvRot (MOSS W4A4/W8A8)</code> safetensors를 초고속 가속합니다.
                      <code>Q4_K</code>/<code>Q5_K</code>/<code>Q6_K</code> GGUF는 자동 모드에서 <strong>Vulkan GPU</strong>로 연결됩니다.
                    </p>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ imageBackend: 'nightmare' })}
                      className="w-full min-h-[36px] px-3 rounded-xl border border-violet-500/45 bg-violet-600/15 hover:bg-violet-600/25 text-violet-700 dark:text-violet-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      나이트메어 (QNN NPU) 엔진으로 전환
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                      가중치 양자화 (--type)
                    </label>
                    <select
                      value={settings.sdNativeWeightType || 'auto'}
                      onChange={(e) =>
                        onUpdateSettings({
                          sdNativeWeightType: e.target.value as EngineSettings['sdNativeWeightType'],
                        })
                      }
                      className={compactFieldClass}
                    >
                      {WEIGHT_TYPES.map((w) => (
                        <option key={w.value} value={w.value}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                      CPU 스레드 (-t)
                    </label>
                    <NumericInput
                      value={settings.sdNativeThreads}
                      min={1}
                      max={16}
                      fallbackOnEmpty={4}
                      onChange={(v) => onUpdateSettings({ sdNativeThreads: v })}
                      className={compactFieldClass}
                    />
                  </div>
                </div>

                {/* Clean hairline toggle list (no nested boxes) */}
                <div className="divide-y divide-white/35 dark:divide-white/[0.08]">
                  {(
                    [
                      {
                        label: '단계별 디스크 스트리밍 / 저메모리 (--params-backend disk)',
                        desc: '인코더·디퓨전·VAE 단계 완료 시 메모리를 즉시 해제해 OOM을 방지합니다 (권장)',
                        checked: settings.sdNativeOffloadCpu,
                        onChange: (v: boolean) => onUpdateSettings({ sdNativeOffloadCpu: v }),
                      },
                      {
                        label: 'CLIP / 텍스트 인코더 CPU 분리 (권장 해제)',
                        desc: '켜면 텍스트 인코더가 CPU로 실행되어 첫 스텝이 매우 느려집니다. 오프로딩이 이미 GPU 처리 후 VRAM을 해제하므로 끄는 것을 권장합니다.',
                        checked: settings.sdNativeClipOnCpu,
                        onChange: (v: boolean) => onUpdateSettings({ sdNativeClipOnCpu: v }),
                      },
                      {
                        label: 'VAE CPU 분리 (--vae-on-cpu)',
                        desc: '디코딩 시 피크 메모리 사용량 절감',
                        checked: settings.sdNativeVaeOnCpu,
                        onChange: (v: boolean) => onUpdateSettings({ sdNativeVaeOnCpu: v }),
                      },
                      {
                        label: '디퓨전 플래시 어텐션 (--diffusion-fa)',
                        desc: 'DiT / SDXL 어텐션 속도 및 메모리 최적화',
                        checked: settings.sdNativeDiffusionFa,
                        onChange: (v: boolean) => onUpdateSettings({ sdNativeDiffusionFa: v }),
                      },
                      {
                        label: '직접 컨볼루션 (디퓨전)',
                        desc: '일부 모바일 GPU에서 컨볼루션 연산 가속',
                        checked: Boolean(settings.sdNativeDiffusionConvDirect),
                        onChange: (v: boolean) =>
                          onUpdateSettings({ sdNativeDiffusionConvDirect: v }),
                      },
                      {
                        label: '직접 컨볼루션 (VAE)',
                        desc: 'VAE 디코딩 직접 컨볼루션 활성화',
                        checked: Boolean(settings.sdNativeVaeConvDirect),
                        onChange: (v: boolean) => onUpdateSettings({ sdNativeVaeConvDirect: v }),
                      },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.label}
                      className="flex items-center justify-between gap-3 py-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.desc}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => item.onChange(e.target.checked)}
                        className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                      />
                    </label>
                  ))}
                </div>

                {/* Extra Model & Precision Args Accordion */}
                <button
                  type="button"
                  onClick={() => setShowExtraHardware((v) => !v)}
                  className="w-full min-h-[42px] flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#3B9EFF]"
                >
                  <span>고급 로드 옵션 (예측 방식 · 난수 · 컨트롤넷 · 추가 인자)</span>
                  {showExtraHardware ? (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  )}
                </button>

                {showExtraHardware && (
                  <div className="space-y-3.5 pt-1">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">예측 방식</label>
                        <select
                          value={settings.sdNativePrediction || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativePrediction: e.target.value as EngineSettings['sdNativePrediction'],
                            })
                          }
                          className={compactFieldClass}
                        >
                          <option value="auto">기본값</option>
                          <option value="eps">eps</option>
                          <option value="v">v</option>
                          <option value="edm_v">edm_v</option>
                          <option value="sd3_flow">sd3_flow</option>
                          <option value="flux_flow">flux_flow</option>
                          <option value="sefi_flow">sefi_flow</option>
                          <option value="minit2i_flow">minit2i_flow</option>
                          <option value="sensenova_u1_flow">sensenova_u1_flow</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">난수 엔진</label>
                        <select
                          value={settings.sdNativeRng || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativeRng: e.target.value as EngineSettings['sdNativeRng'],
                            })
                          }
                          className={compactFieldClass}
                        >
                          <option value="auto">기본값</option>
                          <option value="std_default">std_default</option>
                          <option value="cuda">cuda</option>
                          <option value="cpu">cpu</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-slate-500">샘플러 난수</label>
                        <select
                          value={settings.sdNativeSamplerRng || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              sdNativeSamplerRng: e.target.value as EngineSettings['sdNativeSamplerRng'],
                            })
                          }
                          className={compactFieldClass}
                        >
                          <option value="auto">기본값</option>
                          <option value="std_default">std_default</option>
                          <option value="cuda">cuda</option>
                          <option value="cpu">cpu</option>
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-600 dark:text-slate-300">
                        ControlNet (--control-net)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={settings.sdNativeControlNetPath || ''}
                          onChange={(e) =>
                            onUpdateSettings({ sdNativeControlNetPath: e.target.value })
                          }
                          placeholder="미설정"
                          className={compactFieldClass}
                        />
                        {isNative && (
                          <button
                            type="button"
                            onClick={() => void onPickRawPath('sdNativeControlNetPath')}
                            className="kora-btn-glass h-10 w-10 shrink-0 rounded-xl text-[#3B9EFF] flex items-center justify-center"
                          >
                            <FolderOpen className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-600 dark:text-slate-300">
                        Tensor Type Rules (--tensor-type-rules)
                      </label>
                      <input
                        type="text"
                        value={settings.sdNativeTensorTypeRules || ''}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeTensorTypeRules: e.target.value })
                        }
                        placeholder="예: ^vae\\.=f16"
                        className={compactFieldClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-600 dark:text-slate-300">
                        추가 CLI 인자 (Extra model arguments)
                      </label>
                      <input
                        type="text"
                        value={settings.sdNativeExtraModelArgs || ''}
                        onChange={(e) =>
                          onUpdateSettings({ sdNativeExtraModelArgs: e.target.value })
                        }
                        placeholder="예: --force-sdxl-vae-conv-scale"
                        className={compactFieldClass}
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ===================== 2. FORGE NEO / A1111 ===================== */}
          {settings.imageBackend === 'forge' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  WebUI Forge Neo / A1111 서버 주소
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.forgeBaseUrl}
                  onChange={(e) => onUpdateSettings({ forgeBaseUrl: e.target.value })}
                  placeholder="192.168.0.10:7860 또는 도메인 (http/https 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={fieldClass}
                />
                <p className="text-[11px] text-slate-500">
                  PC에서 <span className="font-mono">--api --listen</span> 옵션으로 실행한 주소를 입력하세요.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  체크포인트 모델 (비우면 Forge 현재 로드 모델 그대로 사용)
                </label>
                {fetchedModels.length > 0 && (
                  <select
                    value={settings.forgeModelName}
                    onChange={(e) => onUpdateSettings({ forgeModelName: e.target.value })}
                    className={fieldClass}
                  >
                    <option value="">Forge 현재 로드 모델 유지</option>
                    {fetchedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={settings.forgeModelName}
                  onChange={(e) => onUpdateSettings({ forgeModelName: e.target.value })}
                  placeholder="체크포인트 이름 직접 입력 (선택)"
                  className={compactFieldClass}
                />
              </div>

              <button
                type="button"
                disabled={probing}
                onClick={() => void onProbeBackend()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                {probing ? 'Forge Neo 연결 확인 중...' : '연결 확인 · 모델/샘플러 불러오기'}
              </button>
            </div>
          )}

          {/* ===================== 3. COMFYUI / COMFYCHAIR ===================== */}
          {settings.imageBackend === 'comfyui' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  PC ComfyUI 서버 주소
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.comfyBaseUrl}
                  onChange={(e) => onUpdateSettings({ comfyBaseUrl: e.target.value })}
                  placeholder="100.119.78.6:8188 또는 도메인 (http/https 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={fieldClass}
                />
                <p className="text-[11px] text-slate-500">
                  PC에서 <span className="font-mono">--listen 0.0.0.0 --enable-cors-header</span> 옵션으로 실행하세요.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  로더 방식 (커스텀 워크플로우 JSON 미사용 시)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ comfyModelLoader: 'checkpoint' })}
                    className={`min-h-[38px] rounded-xl border text-xs font-semibold ${
                      settings.comfyModelLoader !== 'unet'
                        ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF]'
                        : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    체크포인트 (SDXL 등)
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ comfyModelLoader: 'unet' })}
                    className={`min-h-[38px] rounded-xl border text-xs font-semibold ${
                      settings.comfyModelLoader === 'unet'
                        ? 'border-[#3B9EFF]/70 bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF]'
                        : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    UNET 분리 (MOSS/FLUX)
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  {settings.comfyModelLoader === 'unet'
                    ? 'PC UNET / DiT 모델 (UNETLoader)'
                    : 'PC 체크포인트 모델 (CheckpointLoaderSimple)'}
                </label>
                {(() => {
                  const list =
                    settings.comfyModelLoader === 'unet'
                      ? comfyCatalog?.unets || fetchedModels
                      : comfyCatalog?.checkpoints || fetchedModels;
                  return list.length > 0 ? (
                    <select
                      value={settings.comfyModelName}
                      onChange={(e) => onUpdateSettings({ comfyModelName: e.target.value })}
                      className={fieldClass}
                    >
                      {!list.includes(settings.comfyModelName) && settings.comfyModelName && (
                        <option value={settings.comfyModelName}>{settings.comfyModelName}</option>
                      )}
                      {list.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  ) : null;
                })()}
                <input
                  type="text"
                  value={settings.comfyModelName}
                  onChange={(e) => onUpdateSettings({ comfyModelName: e.target.value })}
                  placeholder="아래 [연결 확인]을 눌러 PC 실제 모델 목록을 불러오세요"
                  className={compactFieldClass}
                />
              </div>

              {settings.comfyModelLoader === 'unet' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Text Encoder (CLIPLoader)
                    </label>
                    {comfyCatalog && comfyCatalog.clips.length > 0 ? (
                      <select
                        value={settings.comfyClipName}
                        onChange={(e) => onUpdateSettings({ comfyClipName: e.target.value })}
                        className={compactFieldClass}
                      >
                        {comfyCatalog.clips.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={settings.comfyClipName}
                        onChange={(e) => onUpdateSettings({ comfyClipName: e.target.value })}
                        placeholder="연결 확인 후 자동 선택"
                        className={compactFieldClass}
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      VAE (VAELoader)
                    </label>
                    {comfyCatalog && comfyCatalog.vaes.length > 0 ? (
                      <select
                        value={settings.comfyVaeName}
                        onChange={(e) => onUpdateSettings({ comfyVaeName: e.target.value })}
                        className={compactFieldClass}
                      >
                        {comfyCatalog.vaes.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={settings.comfyVaeName}
                        onChange={(e) => onUpdateSettings({ comfyVaeName: e.target.value })}
                        placeholder="연결 확인 후 자동 선택"
                        className={compactFieldClass}
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="py-3 border-y border-white/40 dark:border-white/[0.08] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    ComfyChair 커스텀 워크플로우 JSON
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {settings.comfyCustomWorkflowJson.trim()
                      ? '활성화됨 · 채팅 및 스튜디오 생성 시 이 워크플로우에 프롬프트를 자동 주입합니다.'
                      : '미설정 · 위에서 선택한 PC 실제 모델로 그래프를 자동 구성합니다.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenComfyChairTab();
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-[#3B9EFF] text-[#3B9EFF] text-xs font-semibold whitespace-nowrap flex items-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5" />
                  ComfyChair 열기
                </button>
              </div>

              <button
                type="button"
                disabled={probing}
                onClick={() => void onProbeBackend()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                {probing ? 'ComfyUI 연결 확인 중...' : '연결 확인 · PC 모델/샘플러 불러오기'}
              </button>
            </div>
          )}

          {/* ===================== 4. OPENROUTER ===================== */}
          {settings.imageBackend === 'openrouter' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  OpenRouter 이미지 모델
                </label>
                <select
                  value={
                    LATEST_OPENROUTER_IMAGE_MODELS.some(
                      (m) => m.id === settings.openRouterImageModel
                    ) || fetchedModels.includes(settings.openRouterImageModel)
                      ? settings.openRouterImageModel
                      : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      onUpdateSettings({ openRouterImageModel: e.target.value });
                    }
                  }}
                  className={fieldClass}
                >
                  <optgroup label="최신 이미지 모델">
                    {LATEST_OPENROUTER_IMAGE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </optgroup>
                  {fetchedModels.length > 0 && (
                    <optgroup label={`실시간 조회 (${fetchedModels.length}개)`}>
                      {fetchedModels.map((id) => (
                        <option key={id} value={id}>
                          {id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <option value="__custom__">모델 ID 직접 입력</option>
                </select>
                <input
                  type="text"
                  value={settings.openRouterImageModel}
                  onChange={(e) => onUpdateSettings({ openRouterImageModel: e.target.value })}
                  placeholder="google/gemini-nano-banana-2.1"
                  className={compactFieldClass}
                />
              </div>

              <button
                type="button"
                disabled={probing}
                onClick={() => void onProbeBackend()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#3B9EFF] bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                {probing ? 'OpenRouter 모델 조회 중...' : '연결 확인 · 실시간 모델 불러오기'}
              </button>
            </div>
          )}

          {/* ===================== 5. NOVELAI V5 ===================== */}
          {settings.imageBackend === 'novelai' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  NovelAI 모델
                </label>
                <select
                  value={
                    LATEST_NOVELAI_MODELS.some((m) => m.id === settings.novelAiModel)
                      ? settings.novelAiModel
                      : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      onUpdateSettings({ novelAiModel: e.target.value });
                    }
                  }}
                  className={fieldClass}
                >
                  {LATEST_NOVELAI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom__">직접 입력</option>
                </select>
                <input
                  type="text"
                  value={settings.novelAiModel}
                  onChange={(e) => onUpdateSettings({ novelAiModel: e.target.value })}
                  placeholder="nai-diffusion-5-full"
                  className={compactFieldClass}
                />
              </div>
            </div>
          )}

          {/* ===================== 6. CUSTOM API ===================== */}
          {settings.imageBackend === 'custom_api' && (
            <div className="space-y-4">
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
                    className="kora-btn-glass min-h-[34px] px-3 rounded-xl text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                <input
                  type="text"
                  inputMode="url"
                  value={settings.customImageApiUrl}
                  onChange={(e) => onUpdateSettings({ customImageApiUrl: e.target.value })}
                  placeholder="api.openai.com/v1/images/generations (프로토콜 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={fieldClass}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={settings.customImageApiProtocol}
                    onChange={(e) =>
                      onUpdateSettings({
                        customImageApiProtocol: e.target.value as EngineSettings['customImageApiProtocol'],
                      })
                    }
                    className={compactFieldClass}
                  >
                    <option value="openai_images">OpenAI Images (/v1/images/generations)</option>
                    <option value="chat_multimodal">Chat 멀티모달 (/v1/chat/completions)</option>
                    <option value="gemini_rest">Google Gemini / Imagen REST</option>
                    <option value="sdapi">원격 SD WebUI (/sdapi/v1/txt2img)</option>
                  </select>
                  <input
                    type="text"
                    value={settings.customImageApiModel}
                    onChange={(e) => onUpdateSettings({ customImageApiModel: e.target.value })}
                    placeholder="모델 ID"
                    className={compactFieldClass}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="현재 설정 프리셋 이름"
                    className={compactFieldClass}
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomPreset}
                    className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    저장
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={probing}
                onClick={() => void onProbeBackend()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                {probing ? '연결 확인 중...' : '연결 확인 · 모델 조회'}
              </button>
            </div>
          )}

          {/* Centralized Key Status (for non-SD.cpp) */}
          {settings.imageBackend !== 'sd_native' && (
            <div className="pt-3 border-t border-white/40 dark:border-white/[0.08] flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                {tokenConfigured
                  ? '저장된 API 키/인증 정보 연결됨'
                  : 'API 키 미등록 (로컬 서버는 생략 가능)'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettingsApp();
                }}
                className="text-[#3B9EFF] font-semibold hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                API 키 설정
              </button>
            </div>
          )}

          {probeNotice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{probeNotice}</span>
            </div>
          )}
        </div>

        {/* Sticky Bottom Close / Save CTA */}
        <div className="kora-glass-bar px-5 py-3.5 pb-[max(0.875rem,var(--safe-bottom))] border-t border-white/40 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-primary w-full min-h-[48px] rounded-xl text-sm font-semibold"
          >
            설정 완료
          </button>
        </div>
      </div>
    </div>
  );
};
