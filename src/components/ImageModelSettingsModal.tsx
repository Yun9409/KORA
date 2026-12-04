import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  RefreshCw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { openEmbeddedNightmareWithLifecycle } from '../utils/onDeviceLifecycle';
import type {
  CustomApiEndpointPreset,
  EngineSettings,
  ImageBackendMode,
} from '../types/studio';
import {
  CUSTOM_IMAGE_API_TEMPLATES,
  getEffectiveImageToken,
  LATEST_NOVELAI_MODELS,
  LATEST_OPENROUTER_IMAGE_MODELS,
  type ImageBackendProbeResult,
} from '../utils/imageBackends';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface ImageModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: EngineSettings;
  isNative: boolean;
  probing: boolean;
  fetchedModels: string[];
  fetchedFlows?: string[];
  comfyCatalog?: ImageBackendProbeResult['comfyCatalog'];
  probeNotice: string | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onProbeBackend: () => Promise<void>;
  onOpenSettingsApp: () => void;
  onOpenComfyChairTab: () => void;
  onNotify: (msg: string) => void;
}

const TOOL_TITLES: Record<ImageBackendMode, { name: string; sub: string }> = {
  nightmare: {
    name: '워크플로우 · 연결 설정 · 나이트메어',
    sub: '나이트메어의 모델·LoRA·워크플로우 설정을 유지하고 프롬프트만 전달합니다.',
  },
  comfyui: {
    name: '워크플로우 · 연결 설정 · ComfyUI',
    sub: '선택한 워크플로우 또는 마지막 실행 워크플로우의 모델·LoRA를 그대로 유지합니다.',
  },
  forge: {
    name: '모델 · 연결 설정 · WebUI Forge Neo',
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

export const ImageModelSettingsModal: React.FC<ImageModelSettingsModalProps> = ({
  open,
  onClose,
  settings,
  isNative,
  probing,
  fetchedModels,
  fetchedFlows = [],
  comfyCatalog,
  probeNotice,
  onUpdateSettings,
  onProbeBackend,
  onOpenSettingsApp,
  onOpenComfyChairTab,
  onNotify,
}) => {
  const [showNightmareRemote, setShowNightmareRemote] = useState(false);
  const [showNightmareToken, setShowNightmareToken] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  useOverlayBackHandler(open, onClose);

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
                      await openEmbeddedNightmareWithLifecycle();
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
                  실행 워크플로우 (모델·LoRA 설정은 나이트메어 값 유지)
                </label>
                <select
                  value={settings.nightmareFlow || 'current'}
                  onChange={(e) => onUpdateSettings({ nightmareFlow: e.target.value })}
                  className={fieldClass}
                >
                  {Array.from(new Set(['current', ...fetchedFlows, 'txt2img', 'img2img'])).map(
                    (f) => (
                      <option key={f} value={f}>
                        {f === 'current'
                          ? '마지막 사용 워크플로우 (현재 캔버스 · 모델/LoRA 유지)'
                          : f.startsWith('saved:')
                            ? `저장된 워크플로우: ${f.slice(6)}`
                            : f === 'txt2img'
                              ? '텍스트 → 이미지 (기본 · 모델/LoRA 유지)'
                              : f === 'img2img'
                                ? '이미지 → 이미지 (참조 이미지 기반)'
                                : f}
                      </option>
                    )
                  )}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  워크플로우 선택 시 나이트메어에 설정된 모델·LoRA·해상도·스텝을 그대로 따르며, 코라에서는 프롬프트와 시드만 전달해 결과물을 받습니다.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  모델 지정 (선택 · 비우면 나이트메어 현재 세팅값 유지)
                </label>
                {fetchedModels.length > 0 && (
                  <select
                    value={settings.nightmareModelName}
                    onChange={(e) => onUpdateSettings({ nightmareModelName: e.target.value })}
                    className={fieldClass}
                  >
                    <option value="">나이트메어 현재 모델·LoRA 세팅값 유지 (권장)</option>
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
                  placeholder="비워두면 나이트메어 현재 모델 유지"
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

          {/* ===================== 1. FORGE NEO / A1111 ===================== */}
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
                  실행 워크플로우 선택 (모델·LoRA·스텝은 워크플로우 설정 유지)
                </label>
                <select
                  value={settings.comfySelectedWorkflowId || '__last__'}
                  onChange={(e) => onUpdateSettings({ comfySelectedWorkflowId: e.target.value })}
                  className={fieldClass}
                >
                  <option value="__last__">
                    마지막 실행 워크플로우 자동 연결 (PC ComfyUI 최근 실행)
                  </option>
                  {(settings.comfySavedWorkflows || []).map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      저장된 워크플로우: {wf.name}
                    </option>
                  ))}
                  {settings.comfyCustomWorkflowJson.trim() && (
                    <option value="">ComfyChair 현재 편집 JSON 사용</option>
                  )}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  워크플로우에 설정된 모델·LoRA·스텝·CFG·해상도를 그대로 유지하고, 프롬프트와 시드만 교체해 결과물을 받습니다.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  로더 방식 (워크플로우 이력이 없을 때 자동 폴백용)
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

          {/* Centralized Key Status */}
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
