import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import type { EngineSettings, LocalModel } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';

interface RisuFullMiniAppProps {
  settings: EngineSettings;
  models: LocalModel[];
  onOpenModelsApp: () => void;
  onOpenLiteChat: () => void;
}

const LOCAL_OPENAI_ENDPOINT = 'http://127.0.0.1:8080/v1/chat/completions';

export const RisuFullMiniApp: React.FC<RisuFullMiniAppProps> = ({
  settings,
  models,
  onOpenModelsApp,
  onOpenLiteChat,
}) => {
  const isNative = isNativeAndroidApp();
  const [bundleStatus, setBundleStatus] = useState<'checking' | 'ready' | 'missing'>(
    isNative ? 'ready' : 'checking'
  );
  const [barExpanded, setBarExpanded] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'url' | 'model' | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

  useEffect(() => {
    let active = true;
    if (!isNative) {
      fetch('/risu/index.html', { method: 'GET' })
        .then(async (res) => {
          if (!active) return;
          const ct = res.headers.get('content-type') || '';
          const text = await res.text();
          // Vite SPA dev fallback returns Kora Studio's own index.html; verify RisuAI marker
          const isRealRisu =
            res.ok &&
            ct.includes('text/html') &&
            (text.includes('kora-risu-bridge.js') || text.includes('Loading Risuai'));
          setBundleStatus(isRealRisu ? 'ready' : 'missing');
        })
        .catch(() => {
          if (active) setBundleStatus('missing');
        });
    } else {
      KoraOnDevice.getEngineStatus()
        .then((s) => {
          if (active) setEngineStatus(s);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [isNative, reloadNonce]);

  const activeLocalModel = models.find((m) => m.id === settings.activeLocalModelId);
  const localEngineRunning = Boolean(
    engineStatus?.llamaRunning ||
      engineStatus?.liteRtLoaded ||
      settings.activeLlmRuntime === 'llama_native' ||
      settings.activeLlmRuntime === 'litert_native'
  );
  const activeModelName =
    engineStatus?.llamaRunning && engineStatus.llamaLoadedModel
      ? engineStatus.llamaLoadedModel
      : engineStatus?.liteRtLoaded && engineStatus.liteRtLoadedModel
        ? engineStatus.liteRtLoadedModel
        : activeLocalModel?.fileName || settings.llmModelName || 'local-model';

  const copyText = async (value: string, target: 'url' | 'model') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget((cur) => (cur === target ? null : cur)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (bundleStatus === 'checking') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-[#0B0C0F] text-slate-300 p-6">
        <RefreshCw className="w-5 h-5 text-[#3B9EFF] animate-spin" />
        <p className="text-sm font-medium">RisuAI 공식 미니앱 확인 중...</p>
      </div>
    );
  }

  if (bundleStatus === 'missing') {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F6F7F9] dark:bg-[#0B0C0F] p-5">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-[#222630] bg-white dark:bg-[#12141A] p-6 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              RisuAI 공식 풀버전 (APK 내장 빌드)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              공식 RisuAI(Lua · CharX · risu-btn · 모듈 100% 지원) 정적 번들은 Android APK 빌드 시 <span className="font-mono">/risu/</span> 경로에 자동 패키징됩니다. 현재 웹 개발 미리보기에서는 Kora 라이트 채팅을 바로 사용할 수 있습니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenLiteChat}
              className="min-h-[42px] px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Kora 라이트 채팅 열기
            </button>
            <button
              type="button"
              onClick={onOpenModelsApp}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-[#262B36] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
              로컬 모델 관리
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full bg-[#0B0C0F] overflow-hidden">
      {/* Slim Collapsible Kora Local Engine Bridge Bar */}
      <div className="shrink-0 border-b border-slate-200 dark:border-[#1E222B] bg-white dark:bg-[#111318] px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setBarExpanded((v) => !v)}
            className="flex items-center gap-2 min-w-0 text-left text-xs text-slate-700 dark:text-slate-200"
          >
            <Cpu className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="font-medium truncate">
              {localEngineRunning
                ? `로컬 엔진 실행 중 · ${activeModelName}`
                : 'Kora 로컬 엔진 브리지 (127.0.0.1:8080/v1)'}
            </span>
            {barExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void copyText(LOCAL_OPENAI_ENDPOINT, 'url')}
              className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap"
            >
              {copiedTarget === 'url' ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3 text-[#3B9EFF]" />
              )}
              {copiedTarget === 'url' ? '복사됨' : '로컬 URL'}
            </button>
            <button
              type="button"
              onClick={onOpenModelsApp}
              className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] whitespace-nowrap"
            >
              모델 로드
            </button>
          </div>
        </div>

        {barExpanded && (
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#1E222B] space-y-2 text-[11px] text-slate-500 dark:text-slate-400">
            <p className="leading-relaxed">
              RisuAI 설정 → 봇/모델 → <strong className="text-slate-700 dark:text-slate-200">Reverse Proxy (OpenAI 호환)</strong>에 아래 로컬 주소를 입력하면 기기 내 <span className="font-mono">llama.cpp (.gguf)</span>와 <span className="font-mono">LiteRT-LM (.litertlm)</span> 모델을 그대로 사용할 수 있습니다. OpenRouter·Gemini·Claude API도 RisuAI 내에서 CORS 제한 없이 바로 연결됩니다.
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="px-2 py-1 rounded bg-slate-100 dark:bg-[#171A21] text-slate-800 dark:text-slate-200 font-mono text-[11px] select-all">
                {LOCAL_OPENAI_ENDPOINT}
              </code>
              <button
                type="button"
                onClick={() => void copyText(activeModelName, 'model')}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1"
              >
                {copiedTarget === 'model' ? (
                  <Check className="w-3 h-3 text-emerald-500" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                모델명 복사
              </button>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                새로고침
              </button>
              <button
                type="button"
                onClick={onOpenLiteChat}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] text-[11px] text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF]"
              >
                Kora 라이트 채팅으로 전환
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Full-Viewport Embedded Official RisuAI */}
      <iframe
        key={reloadNonce}
        src="/risu/index.html"
        title="RisuAI 공식 풀버전"
        allow="clipboard-read; clipboard-write; microphone"
        className="flex-1 w-full h-full border-0 bg-[#1c1c1e]"
      />
    </div>
  );
};
