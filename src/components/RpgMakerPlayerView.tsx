import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FastForward,
  FileArchive,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Gamepad2,
  Globe,
  Info,
  Keyboard,
  Languages,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  RotateCw,
  ScanText,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type {
  EngineSettings,
  LocaleEmulatorConfig,
  LocalModel,
  RpgMakerGameEntry,
  RpgMakerPlayerPrefs,
  RpgMakerScreenTranslationBox,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import {
  appLanguageToTargetName,
  resolveTranslationTargetLang,
} from '../utils/i18n';
import {
  DEFAULT_LOCALE_EMULATOR_CONFIG,
  loadLocaleEmulatorConfig,
  resolveEffectiveLocaleProfile,
  saveLocaleEmulatorConfig,
} from '../utils/localeEmulatorStore';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type ComponentUpdateProgress,
  type PcRuntimeStatus,
  type RpgMakerNativeGame,
} from '../utils/nativeBridge';
import {
  clearCachedRpgMakerLabels,
  createWebVirtualRunner,
  DEFAULT_RPGMAKER_PREFS,
  getEngineBadgeLabel,
  deleteWebRpgMakerGame,
  importWebRpgMakerFolder,
  importWebRpgMakerZip,
  loadCachedRpgMakerLabels,
  loadRpgMakerLibrary,
  loadRpgMakerPrefs,
  saveRpgMakerLibrary,
  saveRpgMakerPrefs,
  translateRpgMakerBatchLabels,
  translateRpgMakerDialogue,
  translateRpgMakerScreenImage,
  type WebVirtualRunnerSession,
} from '../utils/rpgMakerStore';
import {
  getInstalledMmprojModels,
  isMmprojModelFile,
  unloadAllLocalLlm,
} from '../utils/onDeviceLifecycle';
import {
  RpgMakerCheatModal,
  type RpgCheatSnapshot,
} from './RpgMakerCheatModal';

interface RpgMakerPlayerViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onOpenLocaleEmulator?: () => void;
  onImmersiveChange?: (active: boolean) => void;
}

interface VirtualKeySpec {
  inputName: string;
  key: string;
  code: string;
  keyCode: number;
}

interface CanvasRectPct {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

const RPG_KEYS: Record<string, VirtualKeySpec> = {
  up: { inputName: 'up', key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  down: { inputName: 'down', key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  left: { inputName: 'left', key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  right: { inputName: 'right', key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ok: { inputName: 'ok', key: 'Enter', code: 'Enter', keyCode: 13 },
  cancel: { inputName: 'cancel', key: 'Escape', code: 'Escape', keyCode: 27 },
  shift: { inputName: 'shift', key: 'Shift', code: 'ShiftLeft', keyCode: 16 },
  control: { inputName: 'control', key: 'Control', code: 'ControlLeft', keyCode: 17 },
  pageup: { inputName: 'pageup', key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { inputName: 'pagedown', key: 'PageDown', code: 'PageDown', keyCode: 34 },
};

const ZIP_CHARSET_OPTIONS = [
  { value: 'auto', label: 'ZIP 인코딩: 자동 감지' },
  { value: 'MS932', label: 'ZIP 인코딩: 일본어 (Shift-JIS)' },
  { value: 'GBK', label: 'ZIP 인코딩: 중국어 간체 (GBK)' },
  { value: 'Big5', label: 'ZIP 인코딩: 중국어 번체 (Big5)' },
  { value: 'EUC-KR', label: 'ZIP 인코딩: 한국어 (EUC-KR)' },
  { value: 'UTF-8', label: 'ZIP 인코딩: UTF-8' },
];

function formatDateCompact(ts?: number): string {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  } catch {
    return '';
  }
}

function isWindowsPcEngine(engine: RpgMakerGameEntry['engine']): boolean {
  return engine.startsWith('WIN_');
}

const formatEngineLabel = getEngineBadgeLabel;

const VALID_ENGINES = new Set<RpgMakerGameEntry['engine']>([
  'MV',
  'MZ',
  'TYRANO',
  'UNITY',
  'GODOT',
  'RENPY',
  'TWINE',
  'CONSTRUCT',
  'GAMEMAKER',
  'HTML5',
  'WIN_UNITY',
  'WIN_UNREAL',
  'WIN_RGSS',
  'WIN_KIRIKIRI',
  'WIN_WOLF',
  'WIN_RENPY',
  'WIN_EXE',
]);

function nativeToEntry(g: RpgMakerNativeGame, prev?: RpgMakerGameEntry): RpgMakerGameEntry {
  const engine: RpgMakerGameEntry['engine'] = VALID_ENGINES.has(g.engine) ? g.engine : 'MV';
  return {
    id: g.id,
    title: g.title || prev?.title || '게임',
    engine,
    locale: g.locale || prev?.locale || '',
    source: 'native',
    rootPath: g.rootPath,
    managedCopy: Boolean(g.managedCopy),
    launchUrl: g.launchUrl || (engine.startsWith('WIN_') ? '' : `/rpgmaker/${g.id}/index.html`),
    coverDataUrl: g.coverDataUrl || prev?.coverDataUrl || '',
    addedAt: g.addedAt || prev?.addedAt || Date.now(),
    lastPlayedAt: prev?.lastPlayedAt,
    exists: g.exists !== false,
    exePath: g.exePath ?? prev?.exePath,
    pcExeCandidates: g.pcExeCandidates ?? prev?.pcExeCandidates,
    pcContainerId: g.pcContainerId ?? prev?.pcContainerId,
    pcScreenSize: g.pcScreenSize ?? prev?.pcScreenSize,
    pcOverrideContainerConfig:
      g.pcOverrideContainerConfig ?? prev?.pcOverrideContainerConfig ?? false,
    pcExecArgs: g.pcExecArgs ?? prev?.pcExecArgs,
    pcLaunchMode: g.pcLaunchMode ?? prev?.pcLaunchMode ?? 'wrapper',
  };
}

const UNITY_LAUNCH_ARG_PRESETS: Array<{ flag: string; label: string; hint: string }> = [
  { flag: '-force-d3d11', label: '-force-d3d11', hint: 'DirectX 11 강제 (검은 화면 1순위)' },
  { flag: '-force-glcore', label: '-force-glcore', hint: 'OpenGL Core 강제 (DXVK 실패 시)' },
  { flag: '-screen-fullscreen 0', label: '-screen-fullscreen 0', hint: '창 모드 시작 (전체화면 정지 우회)' },
];

function hasLaunchArgFlag(rawArgs: string | undefined, flag: string): boolean {
  const normalized = ` ${(rawArgs || '').trim().replace(/\s+/g, ' ')} `;
  return normalized.includes(` ${flag} `);
}

function toggleLaunchArgFlag(rawArgs: string | undefined, flag: string): string {
  const current = (rawArgs || '').trim().replace(/\s+/g, ' ');
  if (!current) return flag;
  if (hasLaunchArgFlag(current, flag)) {
    return ` ${current} `
      .replace(` ${flag} `, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }
  return `${current} ${flag}`.trim();
}

export const RpgMakerPlayerView: React.FC<RpgMakerPlayerViewProps> = ({
  settings,
  models,
  onOpenLocaleEmulator,
  onImmersiveChange,
}) => {
  const isAndroid = isNativeAndroidApp();

  const [games, setGames] = useState<RpgMakerGameEntry[]>([]);
  const [prefs, setPrefs] = useState<RpgMakerPlayerPrefs>(DEFAULT_RPGMAKER_PREFS);
  const [localeConfig, setLocaleConfig] = useState<LocaleEmulatorConfig>(
    DEFAULT_LOCALE_EMULATOR_CONFIG
  );
  const [zipCharset, setZipCharset] = useState<string>('auto');
  const [hasAllFilesAccess, setHasAllFilesAccess] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyMessage, setBusyMessage] = useState('');
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [manualPathOpen, setManualPathOpen] = useState(false);
  const [manualPathInput, setManualPathInput] = useState('/storage/emulated/0/Download/');
  const [guideOpen, setGuideOpen] = useState<boolean | null>(null);
  const [vnPadEnabled, setVnPadEnabled] = useState(false);

  // Optional PC (.exe) Runtime state (zero storage impact unless user installs it)
  const [pcRuntime, setPcRuntime] = useState<PcRuntimeStatus | null>(null);
  const [pcRuntimeLoading, setPcRuntimeLoading] = useState(false);
  const [pcDownloading, setPcDownloading] = useState(false);
  const [pcProgress, setPcProgress] = useState<ComponentUpdateProgress | null>(null);
  const [pcConfigOpenId, setPcConfigOpenId] = useState<string | null>(null);
  const [pcLaunchLogMap, setPcLaunchLogMap] = useState<
    Record<
      string,
      {
        open: boolean;
        loading: boolean;
        exists?: boolean;
        logPath?: string;
        content: string;
      }
    >
  >({});

  const applyPcGameConfigPatch = useCallback(
    async (
      game: RpgMakerGameEntry,
      patch: {
        exePath?: string;
        screenSize?: string;
        overrideContainerConfig?: boolean;
        execArgs?: string;
        launchMode?: 'wrapper' | 'direct_exe';
      }
    ) => {
      const optimistic: RpgMakerGameEntry = {
        ...game,
        ...(patch.exePath !== undefined ? { exePath: patch.exePath } : {}),
        ...(patch.screenSize !== undefined ? { pcScreenSize: patch.screenSize } : {}),
        ...(patch.overrideContainerConfig !== undefined
          ? { pcOverrideContainerConfig: patch.overrideContainerConfig }
          : {}),
        ...(patch.execArgs !== undefined ? { pcExecArgs: patch.execArgs } : {}),
        ...(patch.launchMode !== undefined ? { pcLaunchMode: patch.launchMode } : {}),
      };
      setGames((prev) => prev.map((item) => (item.id === game.id ? optimistic : item)));
      if (!isAndroid) return;
      try {
        const updated = await KoraOnDevice.updatePcGameConfig({
          gameId: game.id,
          exePath: patch.exePath,
          screenSize: patch.screenSize,
          overrideContainerConfig: patch.overrideContainerConfig,
          execArgs: patch.execArgs,
          launchMode: patch.launchMode,
        });
        const merged = nativeToEntry(updated, optimistic);
        setGames((prev) => prev.map((item) => (item.id === game.id ? merged : item)));
      } catch (err) {
        setStatusNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'PC 게임 설정 저장에 실패했습니다.',
        });
      }
    },
    [isAndroid]
  );

  const handleReadPcLaunchLog = useCallback(
    async (game: RpgMakerGameEntry) => {
      setPcLaunchLogMap((prev) => ({
        ...prev,
        [game.id]: {
          open: true,
          loading: true,
          content: prev[game.id]?.content || '',
          logPath: prev[game.id]?.logPath,
          exists: prev[game.id]?.exists,
        },
      }));
      if (!isAndroid) {
        setPcLaunchLogMap((prev) => ({
          ...prev,
          [game.id]: {
            open: true,
            loading: false,
            exists: false,
            logPath: `${game.rootPath || '(게임 폴더)'}/kora_launch.log`,
            content:
              'Android 실기기에서 게임을 1회 이상 실행하면 게임 폴더 내 kora_launch.log의 실행 경로·인자·종료 코드가 여기에 표시됩니다.',
          },
        }));
        return;
      }
      try {
        const res = await KoraOnDevice.readPcGameLaunchLog({
          exePath: game.exePath,
          rootPath: game.rootPath,
        });
        setPcLaunchLogMap((prev) => ({
          ...prev,
          [game.id]: {
            open: true,
            loading: false,
            exists: res.exists,
            logPath: res.path,
            content: res.exists
              ? res.content || '(kora_launch.log 파일이 비어 있습니다.)'
              : `아직 kora_launch.log가 생성되지 않았습니다.\n예상 경로: ${res.path}\n먼저 "kora_launch.bat (한글·치트 포함)" 모드로 게임을 1회 실행해 주세요.`,
          },
        }));
      } catch (err) {
        setPcLaunchLogMap((prev) => ({
          ...prev,
          [game.id]: {
            open: true,
            loading: false,
            exists: false,
            content: `로그 읽기 오류: ${err instanceof Error ? err.message : String(err)}`,
          },
        }));
      }
    },
    [isAndroid]
  );

  const refreshPcRuntimeStatus = useCallback(async () => {
    if (!isAndroid) return null;
    setPcRuntimeLoading(true);
    try {
      const res = await KoraOnDevice.getPcRuntimeStatus();
      setPcRuntime(res);
      return res;
    } catch {
      return null;
    } finally {
      setPcRuntimeLoading(false);
    }
  }, [isAndroid]);

  useEffect(() => {
    if (!isAndroid) return;
    void refreshPcRuntimeStatus();
    const onResume = () => {
      void refreshPcRuntimeStatus();
    };
    window.addEventListener('kora:native-resume', onResume);
    return () => window.removeEventListener('kora:native-resume', onResume);
  }, [isAndroid, refreshPcRuntimeStatus]);

  const handleRequestPcImeOverlay = useCallback(async () => {
    if (!isAndroid) return;
    setStatusNotice(null);
    try {
      const res = await KoraOnDevice.requestPcImeOverlayPermission();
      if (res.granted) {
        void refreshPcRuntimeStatus();
        setStatusNotice({
          kind: 'info',
          text: 'PC 게임 한글 입력 도우미 권한이 이미 허용되어 있습니다. PC 게임을 실행하면 화면에 [한] 버튼이 표시됩니다.',
        });
      } else {
        setStatusNotice({
          kind: 'info',
          text: '설정 화면에서 Kora Studio의 [다른 앱 위에 표시]를 켠 뒤 돌아오면 PC 게임에서 한글 입력 [한] 버튼이 자동으로 나타납니다.',
        });
      }
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '오버레이 권한 설정을 열지 못했습니다.',
      });
    }
  }, [isAndroid, refreshPcRuntimeStatus]);

  useEffect(() => {
    if (!pcDownloading || !isAndroid) return;
    const timer = window.setInterval(() => {
      KoraOnDevice.getComponentUpdateProgress()
        .then((p) => setPcProgress(p))
        .catch(() => {});
    }, 500);
    return () => window.clearInterval(timer);
  }, [pcDownloading, isAndroid]);

  const copyTextToClipboard = useCallback(async (text: string): Promise<boolean> => {
    const clean = text.trim();
    if (!clean) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }, []);

  const handleInstallPcRuntime = useCallback(async () => {
    if (!isAndroid) return;
    setStatusNotice(null);
    const cur = pcRuntime || (await refreshPcRuntimeStatus());
    const releasesUrl =
      cur?.releasesUrl || 'https://github.com/utkarshdalal/GameNative/releases';
    const downloadUrl = cur?.downloadUrl || '';
    if (!downloadUrl.toLowerCase().endsWith('.apk')) {
      window.open(releasesUrl, '_blank', 'noopener,noreferrer');
      setStatusNotice({
        kind: 'info',
        text: 'GameNative GitHub 릴리스 페이지를 열었습니다. 최신 APK를 설치한 뒤 [새로고침]을 눌러 주세요.',
      });
      return;
    }
    setPcDownloading(true);
    setPcProgress({
      active: true,
      stage: 'downloading',
      component: 'GameNative PC 런타임',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: (cur?.approxSizeMb || 120) * 1024 * 1024,
      message: 'GameNative APK 다운로드 중...',
    });
    try {
      const apkFileName =
        downloadUrl.split('/').pop()?.split('?')[0]?.trim() ||
        'gamenative-latest.apk';
      const res = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl: downloadUrl,
        fileName: apkFileName.endsWith('.apk') ? apkFileName : 'gamenative-latest.apk',
        componentName: cur?.recommendedVersion || 'GameNative',
      });
      setStatusNotice({
        kind: 'info',
        text: res.needsInstallPermission
          ? '알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.'
          : 'GameNative 설치 창이 열렸습니다. 설치를 마친 후 [새로고침]을 눌러 주세요.',
      });
      window.setTimeout(() => void refreshPcRuntimeStatus(), 2500);
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'GameNative APK 설치에 실패했습니다.',
      });
    } finally {
      setPcDownloading(false);
    }
  }, [isAndroid, pcRuntime, refreshPcRuntimeStatus]);

  // Active game runner state
  const [activeGame, setActiveGame] = useState<RpgMakerGameEntry | null>(null);
  const [runnerSrc, setRunnerSrc] = useState<string>('');
  const [runnerReloadKey, setRunnerReloadKey] = useState(0);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [screenOrientation, setScreenOrientation] = useState<
    'landscape' | 'portrait' | 'auto'
  >('landscape');
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [gameRuntimeError, setGameRuntimeError] = useState<string | null>(null);
  const [dashLatched, setDashLatched] = useState(false);
  const [activeDpadDir, setActiveDpadDir] = useState<string | null>(null);
  const [pressedButtons, setPressedButtons] = useState<Record<string, boolean>>({});

  // Built-in Cheat Tool state
  const [cheatOpen, setCheatOpen] = useState(false);
  const [cheatSnapshot, setCheatSnapshot] = useState<RpgCheatSnapshot | null>(null);
  const [cheatLoading, setCheatLoading] = useState(false);
  const [cheatNotice, setCheatNotice] = useState<string | null>(null);
  const [cheatTranslations, setCheatTranslations] = useState<Record<string, string>>({});
  const [cheatTranslating, setCheatTranslating] = useState(false);
  const [cheatTranslateProgress, setCheatTranslateProgress] = useState<string | null>(null);

  // Live AI Dialogue Translation HUD state
  const [trSubtitle, setTrSubtitle] = useState<{
    translated: string;
    choices: string[];
    usedEngine?: string;
    loading?: boolean;
    error?: string;
  } | null>(null);

  // Vision Screen Image Translation Overlay state
  const [screenTranslating, setScreenTranslating] = useState(false);
  const [screenBoxes, setScreenBoxes] = useState<RpgMakerScreenTranslationBox[]>([]);
  const [screenCanvasRect, setScreenCanvasRect] = useState<CanvasRectPct>({
    leftPct: 0,
    topPct: 0,
    widthPct: 100,
    heightPct: 100,
  });
  const [screenNotice, setScreenNotice] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webSessionRef = useRef<WebVirtualRunnerSession | null>(null);
  const mountedRef = useRef(true);
  const launchSeqRef = useRef(0);
  const webFolderInputRef = useRef<HTMLInputElement | null>(null);
  const webZipInputRef = useRef<HTMLInputElement | null>(null);
  const saveImportInputRef = useRef<HTMLInputElement | null>(null);
  const trAbortRef = useRef<AbortController | null>(null);
  const screenAbortRef = useRef<AbortController | null>(null);
  const cheatTrAbortRef = useRef<AbortController | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);
  const swipeStartYRef = useRef<number | null>(null);
  const dpadPointerRef = useRef<number | null>(null);
  const dpadDirRef = useRef<string | null>(null);
  const activeGameRef = useRef<RpgMakerGameEntry | null>(null);
  activeGameRef.current = activeGame;
  const prefsRef = useRef<RpgMakerPlayerPrefs>(prefs);
  prefsRef.current = prefs;
  const settingsRef = useRef<EngineSettings>(settings);
  settingsRef.current = settings;
  const modelsRef = useRef<LocalModel[]>(models);
  modelsRef.current = models;

  const localTranslationModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const localMmprojModels = useMemo(
    () => getInstalledMmprojModels(models),
    [models]
  );

  useEffect(() => {
    return () => {
      void unloadAllLocalLlm();
    };
  }, []);

  const updatePrefs = useCallback((patch: Partial<RpgMakerPlayerPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveRpgMakerPrefs(next);
      return next;
    });
  }, []);

  const updateGameLocaleOverride = useCallback(
    (gameId: string, profileId: string) => {
      setLocaleConfig((prev) => {
        const nextOverrides = { ...prev.gameOverrides };
        if (profileId === '__default__') {
          delete nextOverrides[gameId];
        } else {
          nextOverrides[gameId] = profileId;
        }
        const next = { ...prev, gameOverrides: nextOverrides };
        saveLocaleEmulatorConfig(next);
        return next;
      });
    },
    []
  );

  const allowSameOriginSandbox = useMemo(() => {
    if (!runnerSrc) return false;
    if (runnerSrc.startsWith('blob:')) return false;
    if (activeGame?.source !== 'native') return false;
    try {
      const parsed = new URL(runnerSrc, window.location.href);
      if (typeof window !== 'undefined' && window.location?.origin && parsed.origin === window.location.origin) {
        return false;
      }
      const host = parsed.hostname.toLowerCase();
      return (
        (host === '127.0.0.1' || host === 'localhost') &&
        parsed.pathname.startsWith('/rpgmaker/')
      );
    } catch {
      return false;
    }
  }, [activeGame?.source, runnerSrc]);

  const expectedGameOrigin = useMemo(() => {
    if (!runnerSrc) return '';
    if (!allowSameOriginSandbox) return 'null';
    if (runnerSrc.startsWith('blob:')) {
      return typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    }
    try {
      return new URL(runnerSrc, window.location.href).origin;
    } catch {
      return '';
    }
  }, [allowSameOriginSandbox, runnerSrc]);

  const expectedGameOriginRef = useRef(expectedGameOrigin);
  expectedGameOriginRef.current = expectedGameOrigin;

  // Post a message into the running MV/MZ iframe
  const postToGame = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const origin = expectedGameOriginRef.current;
    const targetOrigin = !origin || origin === 'null' ? '*' : origin;
    try {
      win.postMessage(payload, targetOrigin);
    } catch {
      // ignore
    }
  }, []);

  const requestCheatAction = useCallback(
    (action: string, payload?: Record<string, unknown>) => {
      setCheatLoading(true);
      setCheatNotice(null);
      postToGame({
        type: 'kora-rpg-cheat',
        reqId: `ch-${Date.now()}`,
        action,
        payload: payload || {},
      });
    },
    [postToGame]
  );

  const handleOpenCheatModal = useCallback(() => {
    setSaveDrawerOpen(false);
    setCheatOpen(true);
    requestCheatAction('snapshot');
    const targetLang = resolveTranslationTargetLang(
      prefsRef.current.translateTargetLang,
      settingsRef.current.language
    );
    void loadCachedRpgMakerLabels(targetLang)
      .then((cached) => {
        if (Object.keys(cached).length > 0) {
          setCheatTranslations((prev) => ({ ...cached, ...prev }));
        }
      })
      .catch(() => {});
  }, [requestCheatAction]);

  const handleCancelCheatTranslate = useCallback(() => {
    cheatTrAbortRef.current?.abort();
    cheatTrAbortRef.current = null;
    setCheatTranslating(false);
    setCheatTranslateProgress(null);
  }, []);

  const handleClearCheatTranslations = useCallback(async () => {
    cheatTrAbortRef.current?.abort();
    cheatTrAbortRef.current = null;
    setCheatTranslating(false);
    setCheatTranslateProgress(null);
    const targetLang = resolveTranslationTargetLang(
      prefsRef.current.translateTargetLang,
      settingsRef.current.language
    );
    try {
      await clearCachedRpgMakerLabels(targetLang);
    } catch {
      // ignore storage errors
    }
    setCheatTranslations({});
    setCheatNotice('저장된 치트 번역 목록을 모두 삭제했습니다.');
  }, []);

  const handleTranslateCheatTexts = useCallback(
    async (texts: string[], options?: { forceRetranslate?: boolean }) => {
      cheatTrAbortRef.current?.abort();
      const controller = new AbortController();
      cheatTrAbortRef.current = controller;

      const targetLang = resolveTranslationTargetLang(
        prefsRef.current.translateTargetLang,
        settingsRef.current.language
      );
      setCheatTranslating(true);
      setCheatTranslateProgress('준비 중...');
      setCheatNotice(null);

      try {
        const res = await translateRpgMakerBatchLabels({
          texts,
          targetLang,
          settings: settingsRef.current,
          models: modelsRef.current,
          translationEngine: prefsRef.current.translationEngine || 'auto',
          translationLocalModelId: prefsRef.current.translationLocalModelId || '',
          fallbackToLocalOnRefusal: prefsRef.current.fallbackToLocalOnRefusal !== false,
          forceRetranslate: Boolean(options?.forceRetranslate),
          signal: controller.signal,
          onProgress: (done, total, newlyTranslated) => {
            if (controller.signal.aborted) return;
            setCheatTranslateProgress(`${done}/${total}`);
            if (Object.keys(newlyTranslated).length > 0) {
              setCheatTranslations((prev) => ({ ...prev, ...newlyTranslated }));
            }
          },
        });
        if (controller.signal.aborted) return;
        if (Object.keys(res.translations).length > 0) {
          setCheatTranslations((prev) => ({ ...prev, ...res.translations }));
        }
        if (res.translatedCount > 0 && res.failedCount > 0) {
          setCheatNotice(
            `항목 ${res.translatedCount}개 번역 완료 (${res.failedCount}개는 모델 응답 형식 오류로 미번역 — [목록 번역]을 한 번 더 누르면 남은 항목만 이어서 번역합니다).`
          );
        } else if (res.translatedCount > 0) {
          setCheatNotice(
            `항목 ${res.translatedCount}개를 ${targetLang}로 번역했습니다. (${res.usedEngine} · 자동 저장됨)`
          );
        } else if (res.failedCount > 0) {
          setCheatNotice(
            `모델이 ${res.failedCount}개 항목의 번역 결과를 반환하지 않았습니다. [재번역]을 누르거나 다른 번역 모델로 변경해 주세요.`
          );
        } else {
          setCheatNotice(
            '현재 표시 중인 목록은 모두 번역되어 있거나 번역할 외국어가 없습니다.'
          );
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setCheatNotice(
          msg.includes('127.0.0.1:8080')
            ? '로컬 LLM 서버가 꺼져 있습니다. 상단 설정에서 로컬 모델(GGUF/LiteRT)을 지정하거나 API(OpenRouter 등)를 연결해 주세요.'
            : `치트 목록 번역 실패: ${msg.slice(0, 180)}`
        );
      } finally {
        if (!controller.signal.aborted) {
          setCheatTranslating(false);
          setCheatTranslateProgress(null);
        }
      }
    },
    []
  );

  const handleTriggerScreenTranslation = useCallback(() => {
    setScreenNotice(null);
    setScreenTranslating(true);
    postToGame({
      type: 'kora-rpg-capture-canvas',
      reqId: `cap-${Date.now()}`,
    });
  }, [postToGame]);

  // Load persisted library, prefs, locale config & sync with native Android registry
  const syncLibrary = useCallback(async () => {
    const [savedLib, savedPrefs, savedLocale] = await Promise.all([
      loadRpgMakerLibrary(),
      loadRpgMakerPrefs(),
      loadLocaleEmulatorConfig(),
    ]);
    setPrefs(savedPrefs);
    setLocaleConfig(savedLocale);

    if (isAndroid) {
      try {
        const status = await KoraOnDevice.getEngineStatus();
        setHasAllFilesAccess(Boolean(status.hasAllFilesAccess));
      } catch {
        // ignore
      }
      try {
        const res = await KoraOnDevice.listRpgMakerGames();
        const prevMap = new Map(savedLib.map((g) => [g.id, g]));
        const nativeEntries = (res.games || []).map((g) =>
          nativeToEntry(g, prevMap.get(g.id))
        );
        const webEntries = savedLib.filter((g) => g.source === 'web_idb');
        const merged = [...nativeEntries, ...webEntries].sort(
          (a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt)
        );
        setGames(merged);
        saveRpgMakerLibrary(merged);
        return;
      } catch {
        // fallback to savedLib
      }
    }
    setGames(
      [...savedLib].sort(
        (a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt)
      )
    );
  }, [isAndroid]);

  useEffect(() => {
    void syncLibrary();
  }, [syncLibrary]);

  // Cleanup virtual runner Blob URLs on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      launchSeqRef.current += 1;
      trAbortRef.current?.abort();
      screenAbortRef.current?.abort();
      cheatTrAbortRef.current?.abort();
      cheatTrAbortRef.current = null;
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
        autoHideTimerRef.current = null;
      }
      if (webSessionRef.current) {
        webSessionRef.current.revoke();
        webSessionRef.current = null;
      }
    };
  }, []);

  // Push live preference changes to the active game iframe
  useEffect(() => {
    if (!activeGame) return;
    postToGame({ type: 'kora-rpg-mute', muted: prefs.muted });
    postToGame({ type: 'kora-rpg-speed', speed: prefs.speed });
    postToGame({ type: 'kora-rpg-fit', mode: prefs.fitMode });
    postToGame({
      type: 'kora-rpg-translate-config',
      enabled: prefs.aiTranslate,
      targetLang: resolveTranslationTargetLang(prefs.translateTargetLang, settings.language),
    });
    if (!prefs.aiTranslate) {
      setTrSubtitle(null);
    }
  }, [
    activeGame,
    prefs.muted,
    prefs.speed,
    prefs.fitMode,
    prefs.aiTranslate,
    prefs.translateTargetLang,
    settings.language,
    postToGame,
  ]);

  // Listen for bridge messages from the game iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || ev.source !== expectedWin) return;
      const expectedOrigin = expectedGameOriginRef.current;
      if (expectedOrigin === 'null') {
        if (ev.origin !== 'null') return;
      } else if (expectedOrigin && ev.origin !== expectedOrigin) {
        return;
      }
      const data = ev.data;
      if (!data || typeof data !== 'object' || !data.__koraRpgBridge) return;

      if (data.type === 'kora-rpg-web-asset-req') {
        const reqId = String(data.reqId || '');
        const relPath = String(data.path || '');
        const session = webSessionRef.current;
        if (!session || !reqId || !relPath) {
          try {
            expectedWin.postMessage(
              { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
              '*'
            );
          } catch {
            // ignore
          }
          return;
        }
        void session
          .readAsset(relPath)
          .then((res) => {
            const win = iframeRef.current?.contentWindow;
            if (!win || win !== expectedWin) return;
            if (res && res.buffer) {
              win.postMessage(
                {
                  __koraRpgBridge: true,
                  type: 'kora-rpg-web-asset-res',
                  reqId,
                  ok: true,
                  mimeType: res.mimeType || 'application/octet-stream',
                  buffer: res.buffer,
                },
                '*',
                [res.buffer]
              );
            } else {
              win.postMessage(
                { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
                '*'
              );
            }
          })
          .catch(() => {
            const win = iframeRef.current?.contentWindow;
            if (!win || win !== expectedWin) return;
            try {
              win.postMessage(
                { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
                '*'
              );
            } catch {
              // ignore
            }
          });
        return;
      }

      if (data.type === 'kora-rpg-web-storage') {
        const curGame = activeGameRef.current;
        if (!curGame || curGame.source !== 'web_idb' || !curGame.id) return;
        const prefix = `kora_web_rpg_save_${curGame.id}:`;
        const op = String(data.op || '');
        try {
          const ls = window.localStorage;
          if (!ls) return;
          if (op === 'set') {
            const rawKey = typeof data.key === 'string' ? data.key : '';
            const rawVal = typeof data.value === 'string' ? data.value : '';
            if (!rawKey || rawKey.length > 256 || rawVal.length > 2_000_000) return;
            const fullKey = prefix + rawKey;
            if (ls.getItem(fullKey) === null) {
              let count = 0;
              for (let i = 0; i < ls.length; i++) {
                const k = ls.key(i);
                if (k && k.startsWith(prefix)) count++;
              }
              if (count >= 200) return;
            }
            ls.setItem(fullKey, rawVal);
          } else if (op === 'remove') {
            const rawKey = typeof data.key === 'string' ? data.key : '';
            if (!rawKey || rawKey.length > 256) return;
            ls.removeItem(prefix + rawKey);
          } else if (op === 'clear') {
            const toRemove: string[] = [];
            for (let i = 0; i < ls.length; i++) {
              const k = ls.key(i);
              if (k && k.startsWith(prefix)) toRemove.push(k);
            }
            for (const k of toRemove) {
              ls.removeItem(k);
            }
          }
        } catch {
          // ignore storage quota/access errors
        }
        return;
      }

      if (data.type === 'kora-rpg-ready') {
        const p = prefsRef.current;
        postToGame({ type: 'kora-rpg-mute', muted: p.muted });
        postToGame({ type: 'kora-rpg-speed', speed: p.speed });
        postToGame({ type: 'kora-rpg-fit', mode: p.fitMode });
        postToGame({
          type: 'kora-rpg-translate-config',
          enabled: p.aiTranslate,
          targetLang: resolveTranslationTargetLang(
            p.translateTargetLang,
            settingsRef.current.language
          ),
        });
        return;
      }

      if (data.type === 'kora-rpg-error') {
        const msg = String(data.message || '').trim();
        if (msg) {
          setGameRuntimeError((prev) => {
            if (!prev) return msg.slice(0, 320);
            if (prev.includes(msg.slice(0, 80))) return prev;
            // Preserve the FIRST root-cause error so cascading errors (e.g. PluginManager.setup) don't hide it
            if (prev.includes('\n↳ ')) return prev;
            return `${prev}\n↳ ${msg.slice(0, 180)}`;
          });
        }
        return;
      }

      if (data.type === 'kora-rpg-reveal-toolbar') {
        setToolbarCollapsed(false);
        return;
      }

      if (data.type === 'kora-rpg-cheat-res') {
        setCheatLoading(false);
        if (data.ok && data.snapshot) {
          setCheatSnapshot(data.snapshot as RpgCheatSnapshot);
          setCheatNotice(null);
        } else if (data.error) {
          setCheatNotice(String(data.error));
        }
        return;
      }

      if (data.type === 'kora-rpg-capture-canvas-res') {
        if (!data.ok || !data.dataUrl) {
          setScreenTranslating(false);
          setScreenNotice(
            String(data.error || '화면 캡처에 실패했습니다. 잠시 후 다시 시도해 주세요.')
          );
          return;
        }
        const rect = data.canvasRect as CanvasRectPct | null | undefined;
        if (rect && rect.widthPct > 5 && rect.heightPct > 5) {
          setScreenCanvasRect(rect);
        } else {
          setScreenCanvasRect({ leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 });
        }

        screenAbortRef.current?.abort();
        const controller = new AbortController();
        screenAbortRef.current = controller;

        void translateRpgMakerScreenImage({
          imageDataUrl: String(data.dataUrl),
          targetLang: resolveTranslationTargetLang(
            prefsRef.current.translateTargetLang,
            settingsRef.current.language
          ),
          settings: settingsRef.current,
          models: modelsRef.current,
          translationEngine: prefsRef.current.translationEngine || 'auto',
          translationLocalModelId: prefsRef.current.translationLocalModelId || '',
          translationMmprojModelId: prefsRef.current.translationMmprojModelId || '',
          fallbackToLocalOnRefusal: prefsRef.current.fallbackToLocalOnRefusal !== false,
          onStatus: (msg) => {
            if (!controller.signal.aborted) {
              setScreenNotice(msg);
            }
          },
          signal: controller.signal,
        })
          .then((boxes) => {
            if (controller.signal.aborted) return;
            setScreenTranslating(false);
            setScreenBoxes(boxes);
            if (boxes.length === 0) {
              setScreenNotice('현재 화면에서 번역할 외국어 텍스트를 찾지 못했습니다.');
            } else {
              setScreenNotice(null);
            }
          })
          .catch((err) => {
            if (controller.signal.aborted) return;
            setScreenTranslating(false);
            setScreenNotice(
              err instanceof Error
                ? err.message
                : '화면 이미지 번역에 실패했습니다. 로컬 비전 GGUF + mmproj 또는 비전 지원 API 연결을 확인해 주세요.'
            );
          });
        return;
      }

      if (data.type === 'kora-rpg-translation-ready') {
        setTrSubtitle({
          translated: String(data.translated || ''),
          choices: Array.isArray(data.choices) ? data.choices.map(String) : [],
          usedEngine: '캐시',
          loading: false,
        });
        return;
      }

      if (data.type === 'kora-rpg-translate-req') {
        if (!prefsRef.current.aiTranslate) return;
        const text = String(data.text || '');
        const choices = Array.isArray(data.choices) ? data.choices.map(String) : [];
        const cacheKey = String(data.cacheKey || '');
        const targetLang = resolveTranslationTargetLang(
          String(data.targetLang || '') || prefsRef.current.translateTargetLang,
          settingsRef.current.language
        );

        trAbortRef.current?.abort();
        const controller = new AbortController();
        trAbortRef.current = controller;

        setTrSubtitle((prev) => ({
          translated: prev?.translated || '번역 중...',
          choices: [],
          loading: true,
        }));

        void translateRpgMakerDialogue({
          cacheKey,
          text,
          choices,
          targetLang,
          settings: settingsRef.current,
          models: modelsRef.current,
          translationEngine: prefsRef.current.translationEngine || 'auto',
          translationLocalModelId: prefsRef.current.translationLocalModelId || '',
          fallbackToLocalOnRefusal: prefsRef.current.fallbackToLocalOnRefusal !== false,
          signal: controller.signal,
        })
          .then((result) => {
            if (controller.signal.aborted) return;
            setTrSubtitle({
              translated: result.translated,
              choices: result.choices,
              usedEngine: result.cached ? '캐시' : result.usedEngine,
              loading: false,
            });
            postToGame({
              type: 'kora-rpg-translate-res',
              cacheKey,
              translated: result.translated,
              choices: result.choices,
            });
          })
          .catch((err) => {
            if (controller.signal.aborted) return;
            const errMsg =
              err instanceof Error ? err.message : '실시간 AI 번역에 실패했습니다.';
            setTrSubtitle({
              translated: '',
              choices: [],
              loading: false,
              error: errMsg.slice(0, 160),
            });
          });
        return;
      }

      if (data.type === 'kora-rpg-export-saves-res') {
        if (data.ok && data.bundle) {
          const titleSlug = (activeGameRef.current?.title || 'rpgmaker')
            .replace(/[^a-zA-Z0-9가-힣_-]/g, '_')
            .slice(0, 40);
          const blob = new Blob([JSON.stringify(data.bundle, null, 2)], {
            type: 'application/json',
          });
          const fileName = `kora-save-${titleSlug}-${new Date().toISOString().slice(0, 10)}.json`;
          void downloadBlobCrossPlatform(blob, fileName, 'KoraStudio')
            .then((res) => {
              setStatusNotice({
                kind: 'info',
                text: res.displayPath
                  ? `세이브 파일을 백업했습니다 (${res.displayPath}).`
                  : '현재 게임의 세이브 파일을 JSON으로 백업했습니다.',
              });
            })
            .catch((err) => {
              setStatusNotice({
                kind: 'error',
                text: `세이브 백업 실패: ${err instanceof Error ? err.message : '파일 저장 오류'}`,
              });
            });
        } else {
          setStatusNotice({
            kind: 'error',
            text: `세이브 백업 실패: ${data.error || '알 수 없는 오류'}`,
          });
        }
        return;
      }

      if (data.type === 'kora-rpg-import-saves-res') {
        if (data.ok) {
          setStatusNotice({
            kind: 'info',
            text: `세이브 데이터 ${data.count ?? 0}개를 복원했습니다. 게임을 새로고침하면 적용됩니다.`,
          });
          setSaveDrawerOpen(false);
        } else {
          setStatusNotice({
            kind: 'error',
            text: `세이브 복원 실패: ${data.error || '알 수 없는 오류'}`,
          });
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [postToGame]);

  // Sync Android immersive full-screen & screen orientation while playing
  const isPlayingGame = Boolean(activeGame && runnerSrc);
  useEffect(() => {
    onImmersiveChange?.(isPlayingGame);
    if (!isAndroid) return;
    if (isPlayingGame) {
      void KoraOnDevice.setImmersiveMode({ enabled: true }).catch(() => {});
      void KoraOnDevice.setScreenOrientation({ orientation: screenOrientation }).catch(() => {});
    } else {
      void KoraOnDevice.setImmersiveMode({ enabled: false }).catch(() => {});
      void KoraOnDevice.setScreenOrientation({ orientation: 'auto' }).catch(() => {});
    }
  }, [isAndroid, isPlayingGame, screenOrientation, onImmersiveChange]);

  // Restore orientation & system bars if player view unmounts while in a game
  useEffect(() => {
    return () => {
      onImmersiveChange?.(false);
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
      }
      if (isAndroid) {
        void KoraOnDevice.setImmersiveMode({ enabled: false }).catch(() => {});
        void KoraOnDevice.setScreenOrientation({ orientation: 'auto' }).catch(() => {});
      }
    };
  }, [isAndroid, onImmersiveChange]);

  // Auto-hide floating top toolbar during gameplay unless a drawer/modal/error is open
  const toolbarPinnedOpen =
    cheatOpen || saveDrawerOpen || Boolean(gameRuntimeError) || screenBoxes.length > 0;

  const scheduleToolbarAutoHide = useCallback(
    (delayMs: number) => {
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
        autoHideTimerRef.current = null;
      }
      if (!isPlayingGame || toolbarPinnedOpen) return;
      autoHideTimerRef.current = window.setTimeout(() => {
        setToolbarCollapsed(true);
      }, delayMs);
    },
    [isPlayingGame, toolbarPinnedOpen]
  );

  useEffect(() => {
    if (!isPlayingGame) {
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
        autoHideTimerRef.current = null;
      }
      return;
    }
    if (!toolbarCollapsed && !toolbarPinnedOpen) {
      scheduleToolbarAutoHide(3800);
    } else if (autoHideTimerRef.current !== null) {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
  }, [isPlayingGame, toolbarCollapsed, toolbarPinnedOpen, scheduleToolbarAutoHide]);

  const handleCycleOrientation = useCallback(() => {
    setScreenOrientation((prev) =>
      prev === 'landscape' ? 'portrait' : prev === 'portrait' ? 'auto' : 'landscape'
    );
    scheduleToolbarAutoHide(4200);
  }, [scheduleToolbarAutoHide]);

  // Close running game cleanly
  const handleExitGame = useCallback(() => {
    launchSeqRef.current += 1;
    postToGame({ type: 'kora-rpg-release-all' });
    trAbortRef.current?.abort();
    screenAbortRef.current?.abort();
    cheatTrAbortRef.current?.abort();
    setCheatTranslating(false);
    setCheatTranslateProgress(null);
    if (autoHideTimerRef.current !== null) {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
    if (webSessionRef.current) {
      webSessionRef.current.revoke();
      webSessionRef.current = null;
    }
    setActiveGame(null);
    setRunnerSrc('');
    setToolbarCollapsed(false);
    setSaveDrawerOpen(false);
    setCheatOpen(false);
    setCheatSnapshot(null);
    setCheatNotice(null);
    setScreenBoxes([]);
    setScreenNotice(null);
    setScreenTranslating(false);
    setGameRuntimeError(null);
    setTrSubtitle(null);
    setDashLatched(false);
    setActiveDpadDir(null);
    setPressedButtons({});
  }, [postToGame]);

  // Android Back Button integration: close overlays in strict priority order
  useOverlayBackHandler(cheatOpen, () => setCheatOpen(false));
  useOverlayBackHandler(screenBoxes.length > 0 || Boolean(screenNotice), () => {
    setScreenBoxes([]);
    setScreenNotice(null);
  });
  useOverlayBackHandler(saveDrawerOpen, () => setSaveDrawerOpen(false));
  useOverlayBackHandler(manualPathOpen, () => setManualPathOpen(false));
  useOverlayBackHandler(
    Boolean(activeGame) && !cheatOpen && !saveDrawerOpen && screenBoxes.length === 0 && !screenNotice,
    handleExitGame
  );

  // Launch a game (Native Android same-origin OR Web IndexedDB virtual runner)
  const handleLaunchGame = useCallback(
    async (game: RpgMakerGameEntry) => {
      const seq = ++launchSeqRef.current;
      cheatTrAbortRef.current?.abort();
      cheatTrAbortRef.current = null;
      setCheatTranslating(false);
      setCheatTranslateProgress(null);
      setStatusNotice(null);
      setGameRuntimeError(null);
      setTrSubtitle(null);
      setScreenBoxes([]);
      setScreenNotice(null);
      setCheatOpen(false);
      setCheatSnapshot(null);
      setDashLatched(false);
      setVnPadEnabled(false);
      setScreenOrientation('landscape');
      setToolbarCollapsed(false);

      if (webSessionRef.current) {
        webSessionRef.current.revoke();
        webSessionRef.current = null;
      }

      const now = Date.now();
      setGames((prev) => {
        const next = prev
          .map((item) => (item.id === game.id ? { ...item, lastPlayedAt: now } : item))
          .sort((a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt));
        saveRpgMakerLibrary(next);
        return next;
      });

      if (isWindowsPcEngine(game.engine)) {
        if (!isAndroid) {
          setStatusNotice({
            kind: 'error',
            text: 'Windows PC (.exe) 게임은 Android 기기에서 GameNative 앱(https://github.com/utkarshdalal/GameNative/releases)을 설치하면 연동 실행할 수 있습니다.',
          });
          return;
        }
        let rt = pcRuntime;
        if (!rt?.installed) {
          try {
            rt = await refreshPcRuntimeStatus();
          } catch (err) {
            setStatusNotice({
              kind: 'error',
              text: err instanceof Error ? err.message : 'GameNative 상태를 확인하지 못했습니다.',
            });
            return;
          }
        }
        if (!rt?.installed) {
          setStatusNotice({
            kind: 'error',
            text: 'GameNative가 아직 설치되지 않았습니다. 상단 [GameNative 설치] 또는 [GitHub 릴리스]에서 설치한 뒤 [새로고침]을 눌러 주세요.',
          });
          return;
        }
        if (!game.exePath) {
          setStatusNotice({
            kind: 'error',
            text: '실행할 .exe 파일이 선택되지 않았습니다. 카드의 GameNative 설정에서 실행 파일을 지정해 주세요.',
          });
          return;
        }
        const effectiveProfile = resolveEffectiveLocaleProfile(localeConfig, game.id);
        setBusyMessage(`"${game.title}" GameNative 연동 실행 중...`);
        try {
          const launchMode = game.pcLaunchMode || 'wrapper';
          const launchRes = await KoraOnDevice.launchPcGame({
            gameId: game.id,
            title: game.title,
            exePath: game.exePath,
            rootPath: game.rootPath,
            packageName: rt.packageName,
            containerId: game.pcContainerId || 1,
            screenSize: game.pcScreenSize || '1280x720',
            overrideContainerConfig: Boolean(game.pcOverrideContainerConfig),
            locale: effectiveProfile?.locale || '',
            execArgs: game.pcExecArgs || '',
            launchMode,
          });
          if (launchRes?.imeOverlayPermissionNeeded) {
            setStatusNotice({
              kind: 'info',
              text: 'PC 게임 내 한글 입력·치트가 필요하면 상단 [한글·치트 허용] 버튼을 눌러 [다른 앱 위에 표시] 권한을 1회 허용해 주세요.',
            });
          } else if (launchRes?.needsFolderImportHint) {
            const folderToCopy = launchRes.gameFolderPath || game.rootPath || '';
            const copied = folderToCopy ? await copyTextToClipboard(folderToCopy) : false;
            const exeName = (game.exePath || '').split(/[/\\]/).pop() || '게임.exe';
            const modeHint =
              launchMode === 'direct_exe'
                ? `(호환성 모드: ${exeName} 직접 실행 — 래퍼 우회)`
                : '(한글·치트 연동: kora_launch.bat 실행)';
            setStatusNotice({
              kind: 'info',
              text: `GameNative를 열었습니다.${copied ? ' 게임 폴더 경로가 클립보드에 복사되었습니다.' : ''} GameNative에서 '+' → 커스텀 게임 추가 시 [${folderToCopy}] 폴더를 선택해 주세요. ${modeHint}`,
            });
          }
        } catch (err) {
          setStatusNotice({
            kind: 'error',
            text: err instanceof Error ? err.message : String(err),
          });
        } finally {
          setBusyMessage('');
        }
        return;
      }

      if (game.source === 'native') {
        const rawLaunch = game.launchUrl || `/rpgmaker/${game.id}/index.html`;
        const url = isAndroid
          ? rawLaunch.startsWith('/')
            ? `http://127.0.0.1${rawLaunch}`
            : rawLaunch.replace(/^http:\/\/localhost(?=\/)/i, 'http://127.0.0.1')
          : rawLaunch;
        setActiveGame({ ...game, lastPlayedAt: now });
        setRunnerSrc(url);
        setRunnerReloadKey((k) => k + 1);
        return;
      }

      setBusyMessage(`"${game.title}" 에셋 준비 중...`);
      try {
        const effectiveProfile = resolveEffectiveLocaleProfile(localeConfig, game.id);
        const session = await createWebVirtualRunner(
          game.id,
          effectiveProfile,
          game.engine
        );
        if (!mountedRef.current || seq !== launchSeqRef.current) {
          session.revoke();
          return;
        }
        const prevSession = webSessionRef.current as WebVirtualRunnerSession | null;
        if (prevSession) {
          prevSession.revoke();
        }
        webSessionRef.current = session;
        setActiveGame({ ...game, lastPlayedAt: now });
        setRunnerSrc(session.srcUrl);
        setRunnerReloadKey((k) => k + 1);
      } catch (err) {
        if (!mountedRef.current || seq !== launchSeqRef.current) return;
        setStatusNotice({
          kind: 'error',
          text:
            err instanceof Error
              ? err.message
              : '게임 실행 준비 중 오류가 발생했습니다.',
        });
      } finally {
        if (mountedRef.current && seq === launchSeqRef.current) {
          setBusyMessage('');
        }
      }
    },
    [isAndroid, localeConfig, pcRuntime, refreshPcRuntimeStatus]
  );

  const handleReloadActiveGame = useCallback(async () => {
    setGameRuntimeError(null);
    setScreenBoxes([]);
    setScreenNotice(null);
    const cur = activeGameRef.current;
    if (!cur || cur.source !== 'web_idb') {
      setRunnerReloadKey((k) => k + 1);
      return;
    }
    const seq = ++launchSeqRef.current;
    setBusyMessage(`"${cur.title}" 새로고침 중...`);
    try {
      const effectiveProfile = resolveEffectiveLocaleProfile(localeConfig, cur.id);
      const session = await createWebVirtualRunner(cur.id, effectiveProfile, cur.engine);
      if (!mountedRef.current || seq !== launchSeqRef.current) {
        session.revoke();
        return;
      }
      const prevSession = webSessionRef.current as WebVirtualRunnerSession | null;
      webSessionRef.current = session;
      setRunnerSrc(session.srcUrl);
      setRunnerReloadKey((k) => k + 1);
      if (prevSession) {
        prevSession.revoke();
      }
    } catch (err) {
      if (!mountedRef.current || seq !== launchSeqRef.current) return;
      setStatusNotice({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : '게임 새로고침 중 오류가 발생했습니다.',
      });
    } finally {
      if (mountedRef.current && seq === launchSeqRef.current) {
        setBusyMessage('');
      }
    }
  }, [localeConfig]);

  // Upsert a newly imported game entry
  const upsertGameState = useCallback((entry: RpgMakerGameEntry) => {
    setGames((prev) => {
      const filtered = prev.filter((g) => g.id !== entry.id);
      const next = [entry, ...filtered];
      saveRpgMakerLibrary(next);
      return next;
    });
  }, []);

  // Add Game via Folder
  const handlePickFolder = useCallback(async () => {
    setStatusNotice(null);
    if (isAndroid) {
      setBusyMessage('폴더에서 지원 웹/WASM 게임 빌드(MV·MZ·Unity·Godot·Ren\'Py·Tyrano·HTML5) 분석 중...');
      try {
        const res = await KoraOnDevice.pickRpgMakerFolder();
        const entry = nativeToEntry(res);
        upsertGameState(entry);
        setStatusNotice({
          kind: 'info',
          text: `"${entry.title}" (${entry.engine}) 게임을 라이브러리에 등록했습니다.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('취소')) {
          setStatusNotice({ kind: 'error', text: msg });
        }
      } finally {
        setBusyMessage('');
      }
      return;
    }
    webFolderInputRef.current?.click();
  }, [isAndroid, upsertGameState]);

  // Add Game via ZIP (with codepage-aware charset option on Android)
  const handlePickZip = useCallback(async () => {
    setStatusNotice(null);
    if (isAndroid) {
      setBusyMessage('ZIP 압축 해제 및 게임 분석 중... (대용량 게임은 잠시 걸릴 수 있습니다)');
      try {
        const res = await KoraOnDevice.importRpgMakerZip({ charset: zipCharset });
        const entry = nativeToEntry(res);
        upsertGameState(entry);
        setStatusNotice({
          kind: 'info',
          text: `"${entry.title}" (${entry.engine}) ZIP 게임을 앱 데이터에 설치했습니다.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('취소')) {
          setStatusNotice({ kind: 'error', text: msg });
        }
      } finally {
        setBusyMessage('');
      }
      return;
    }
    webZipInputRef.current?.click();
  }, [isAndroid, upsertGameState, zipCharset]);

  // Android Auto-Scan common folders
  const handleAutoScan = useCallback(async () => {
    if (!isAndroid) return;
    setStatusNotice(null);
    setBusyMessage('기기의 Download · Games · JoiPlay · RPGMaker 폴더 스캔 중...');
    try {
      const res = await KoraOnDevice.scanRpgMakerGames();
      setHasAllFilesAccess(Boolean(res.hasAllFilesAccess));
      await syncLibrary();
      setStatusNotice({
        kind: 'info',
        text:
          res.addedCount > 0
            ? `새 게임 ${res.addedCount}개를 찾았습니다.`
            : '스캔을 완료했습니다. 새로 발견된 지원 게임이 없습니다.',
      });
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '자동 스캔 실패',
      });
    } finally {
      setBusyMessage('');
    }
  }, [isAndroid, syncLibrary]);

  // Android manual path registration
  const handleRegisterManualPath = useCallback(async () => {
    const trimmed = manualPathInput.trim();
    if (!trimmed) return;
    setStatusNotice(null);
    setBusyMessage('경로에서 게임 빌드 확인 중...');
    try {
      const res = await KoraOnDevice.registerRpgMakerGamePath({ path: trimmed });
      const entry = nativeToEntry(res);
      upsertGameState(entry);
      setManualPathOpen(false);
      setStatusNotice({
        kind: 'info',
        text: `"${entry.title}" (${formatEngineLabel(entry.engine)}) 경로를 등록했습니다.`,
      });
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '경로 등록 실패',
      });
    } finally {
      setBusyMessage('');
    }
  }, [manualPathInput, upsertGameState]);

  // Web Folder/ZIP handlers
  const handleWebFolderSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      e.target.value = '';
      if (!files || files.length === 0) return;
      setStatusNotice(null);
      setBusyMessage('게임 폴더를 앱 데이터에 저장 중...');
      try {
        const entry = await importWebRpgMakerFolder(files);
        upsertGameState(entry);
        setStatusNotice({
          kind: 'info',
          text: `"${entry.title}" (${entry.engine}) 게임을 추가했습니다.`,
        });
      } catch (err) {
        setStatusNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : '폴더 가져오기 실패',
        });
      } finally {
        setBusyMessage('');
      }
    },
    [upsertGameState]
  );

  const handleWebZipSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setStatusNotice(null);
      setBusyMessage(`"${file.name}" 압축 해제 및 저장 중...`);
      try {
        const entry = await importWebRpgMakerZip(file);
        upsertGameState(entry);
        setStatusNotice({
          kind: 'info',
          text: `"${entry.title}" (${entry.engine}) ZIP 게임을 추가했습니다.`,
        });
      } catch (err) {
        setStatusNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'ZIP 가져오기 실패',
        });
      } finally {
        setBusyMessage('');
      }
    },
    [upsertGameState]
  );

  const handleDeleteGame = useCallback(
    async (game: RpgMakerGameEntry) => {
      setConfirmDeleteId(null);
      try {
        if (game.source === 'native' && isAndroid) {
          await KoraOnDevice.deleteRpgMakerGame({ id: game.id });
        } else if (game.source === 'web_idb') {
          await deleteWebRpgMakerGame(game.id);
        }
        setGames((prev) => {
          const next = prev.filter((g) => g.id !== game.id);
          saveRpgMakerLibrary(next);
          return next;
        });
        setStatusNotice({
          kind: 'info',
          text: game.managedCopy
            ? `"${game.title}" 설치본을 라이브러리에서 삭제했습니다.`
            : `"${game.title}"을(를) 목록에서 제거했습니다. (원본 폴더는 유지됩니다)`,
        });
      } catch (err) {
        setStatusNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : '게임 제거 실패',
        });
      }
    },
    [isAndroid]
  );

  // Virtual Gamepad helpers
  const sendKeyAction = useCallback(
    (keyId: keyof typeof RPG_KEYS, action: 'down' | 'up') => {
      const spec = RPG_KEYS[keyId];
      if (!spec) return;
      postToGame({
        type: 'kora-rpg-key',
        inputName: spec.inputName,
        key: spec.key,
        code: spec.code,
        keyCode: spec.keyCode,
        action,
      });
    },
    [postToGame]
  );

  const setDpadDirection = useCallback(
    (nextDir: string | null) => {
      const prev = dpadDirRef.current;
      if (prev === nextDir) return;
      if (prev && prev in RPG_KEYS) {
        sendKeyAction(prev as keyof typeof RPG_KEYS, 'up');
      }
      if (nextDir && nextDir in RPG_KEYS) {
        sendKeyAction(nextDir as keyof typeof RPG_KEYS, 'down');
      }
      dpadDirRef.current = nextDir;
      setActiveDpadDir(nextDir);
    },
    [sendKeyAction]
  );

  const computeDpadDirection = (
    el: HTMLDivElement,
    clientX: number,
    clientY: number
  ): string | null => {
    const rect = el.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);
    if (dist < 12) return null;
    if (Math.abs(dx) > Math.abs(dy)) {
      return dx > 0 ? 'right' : 'left';
    }
    return dy > 0 ? 'down' : 'up';
  };

  const handleDpadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dpadPointerRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDpadDirection(computeDpadDirection(e.currentTarget, e.clientX, e.clientY));
  };

  const handleDpadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadPointerRef.current !== e.pointerId) return;
    e.preventDefault();
    setDpadDirection(computeDpadDirection(e.currentTarget, e.clientX, e.clientY));
  };

  const handleDpadPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadPointerRef.current !== e.pointerId) return;
    e.preventDefault();
    dpadPointerRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDpadDirection(null);
  };

  const bindActionButton = (keyId: keyof typeof RPG_KEYS) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setPressedButtons((p) => ({ ...p, [keyId]: true }));
      sendKeyAction(keyId, 'down');
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setPressedButtons((p) => ({ ...p, [keyId]: false }));
      sendKeyAction(keyId, 'up');
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      setPressedButtons((p) => ({ ...p, [keyId]: false }));
      sendKeyAction(keyId, 'up');
    },
  });

  const handleToggleDashLatch = () => {
    setDashLatched((prev) => {
      const next = !prev;
      sendKeyAction('shift', next ? 'down' : 'up');
      return next;
    });
  };

  const handleCycleSpeed = () => {
    const nextSpeed: 1 | 1.5 | 2 =
      prefs.speed === 1 ? 1.5 : prefs.speed === 1.5 ? 2 : 1;
    updatePrefs({ speed: nextSpeed });
  };

  const handleExportSaves = () => {
    postToGame({
      type: 'kora-rpg-export-saves',
      reqId: `exp-${Date.now()}`,
    });
  };

  const handleImportSavesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      postToGame({
        type: 'kora-rpg-import-saves',
        reqId: `imp-${Date.now()}`,
        bundle: parsed,
      });
    } catch {
      setStatusNotice({
        kind: 'error',
        text: '올바른 세이브 백업 JSON 파일이 아닙니다.',
      });
    }
  };

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.engine.toLowerCase().includes(q) ||
        (g.rootPath || '').toLowerCase().includes(q)
    );
  }, [games, searchQuery]);

  // ==================== ACTIVE GAME RUNNER VIEW ====================
  if (activeGame && runnerSrc) {
    const activeLocale = resolveEffectiveLocaleProfile(localeConfig, activeGame.id);
    const isVnTouchEngine =
      activeGame.engine !== 'MV' && activeGame.engine !== 'MZ';
    const isPadVisible = isVnTouchEngine ? vnPadEnabled : prefs.showGamepad;

    return (
      <div className="relative h-full w-full bg-black overflow-hidden select-none">
        {/* Hidden Save Import Input */}
        <input
          ref={saveImportInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportSavesFile}
        />

        {/* Auto-Hiding Floating Liquid Glass Top Control Overlay (slides out upward so canvas stays 100% full-height) */}
        <div
          onPointerDown={(e) => {
            swipeStartYRef.current = e.clientY;
            scheduleToolbarAutoHide(4500);
          }}
          onPointerMove={(e) => {
            if (swipeStartYRef.current !== null && swipeStartYRef.current - e.clientY >= 24) {
              swipeStartYRef.current = null;
              setToolbarCollapsed(true);
            }
          }}
          onPointerUp={() => {
            swipeStartYRef.current = null;
          }}
          onPointerCancel={() => {
            swipeStartYRef.current = null;
          }}
          className={`kora-glass-dark no-scrollbar absolute top-0 inset-x-0 z-40 flex items-center justify-between gap-1.5 px-2.5 pl-[max(0.625rem,var(--safe-left))] pr-[max(0.625rem,var(--safe-right))] pt-[max(0.375rem,var(--safe-top))] pb-1.5 border-x-0 border-t-0 overflow-x-auto transition-all duration-300 ease-out ${
            toolbarCollapsed
              ? '-translate-y-full opacity-0 pointer-events-none'
              : 'translate-y-0 opacity-100 pointer-events-auto'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={handleExitGame}
              className="min-h-[38px] px-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              aria-label="게임 종료하고 라이브러리로 돌아가기"
            >
              <X className="w-4 h-4 text-rose-400 shrink-0" />
              <span>종료</span>
            </button>
            <div className="hidden md:flex flex-col min-w-0 max-w-[180px] pl-1">
              <span className="text-xs font-semibold text-white truncate">
                {activeGame.title}
              </span>
              <span className="text-[11px] text-slate-400 truncate">
                {formatEngineLabel(activeGame.engine)}
                {activeLocale ? ` · ${activeLocale.locale}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleOpenCheatModal}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                cheatOpen
                  ? 'bg-amber-500/30 text-amber-200 border border-amber-400/40'
                  : 'bg-white/8 text-amber-300 hover:bg-white/14'
              }`}
              title="내장 치트 · 변수 툴 열기"
            >
              <Wrench className="w-4 h-4 shrink-0" />
              <span>치트</span>
            </button>

            <button
              type="button"
              disabled={screenTranslating}
              onClick={handleTriggerScreenTranslation}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                screenBoxes.length > 0
                  ? 'bg-violet-500/30 text-violet-200 border border-violet-400/40'
                  : 'bg-white/8 text-slate-200 hover:bg-white/14'
              }`}
              title="현재 게임 화면 이미지 텍스트 번역 덮어쓰기"
            >
              {screenTranslating ? (
                <RefreshCw className="w-4 h-4 animate-spin text-violet-300 shrink-0" />
              ) : (
                <ScanText className="w-4 h-4 text-violet-300 shrink-0" />
              )}
              <span className="hidden sm:inline">화면 번역</span>
            </button>

            <button
              type="button"
              onClick={() => updatePrefs({ aiTranslate: !prefs.aiTranslate })}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                prefs.aiTranslate
                  ? 'bg-sky-500/25 text-sky-300 border border-sky-400/30'
                  : 'bg-white/8 text-slate-300 hover:bg-white/14'
              }`}
              title="실시간 AI 대사 번역 켜기/끄기"
            >
              <Languages className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">대사 번역</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (isVnTouchEngine) {
                  setVnPadEnabled((v) => !v);
                } else {
                  updatePrefs({ showGamepad: !prefs.showGamepad });
                }
              }}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isPadVisible
                  ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/30'
                  : 'bg-white/8 text-slate-300 hover:bg-white/14'
              }`}
              title="가상 게임패드 표시/숨김"
            >
              <Gamepad2 className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">패드</span>
            </button>

            <button
              type="button"
              onClick={handleCycleSpeed}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold tabular-nums flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                prefs.speed > 1
                  ? 'bg-amber-500/25 text-amber-300 border border-amber-400/30'
                  : 'bg-white/8 text-slate-300 hover:bg-white/14'
              }`}
              title="게임 배속 전환 (1x / 1.5x / 2x)"
            >
              <FastForward className="w-3.5 h-3.5 shrink-0" />
              <span>{prefs.speed}x</span>
            </button>

            {isAndroid && (
              <button
                type="button"
                onClick={handleCycleOrientation}
                className="min-h-[38px] px-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-sky-200 text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                title="화면 방향 전환 (가로 / 세로 / 자동)"
              >
                <RotateCw className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {screenOrientation === 'landscape'
                    ? '가로'
                    : screenOrientation === 'portrait'
                      ? '세로'
                      : '자동'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                updatePrefs({
                  fitMode: prefs.fitMode === 'contain' ? 'fill' : 'contain',
                })
              }
              className={`min-h-[38px] min-w-[38px] px-2 rounded-xl text-xs flex items-center justify-center gap-1 transition-colors ${
                prefs.fitMode === 'contain'
                  ? 'bg-white/8 hover:bg-white/14 text-slate-200'
                  : 'bg-sky-500/25 text-sky-200 border border-sky-400/30'
              }`}
              title={
                prefs.fitMode === 'contain'
                  ? '현재: 원본 비율 유지 (누르면 강제 채우기)'
                  : '현재: 강제 채우기 (누르면 원본 비율 유지)'
              }
            >
              {prefs.fitMode === 'contain' ? (
                <Maximize2 className="w-4 h-4" />
              ) : (
                <Minimize2 className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => updatePrefs({ muted: !prefs.muted })}
              className="min-h-[38px] min-w-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center transition-colors"
              title={prefs.muted ? '음소거 해제' : '음소거'}
            >
              {prefs.muted ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSaveDrawerOpen((v) => !v)}
              className={`min-h-[38px] min-w-[38px] px-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1 transition-colors ${
                saveDrawerOpen
                  ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400/30'
                  : 'bg-white/8 text-slate-200 hover:bg-white/14'
              }`}
              title="번역 엔진 · 세이브 설정"
            >
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                void handleReloadActiveGame();
              }}
              className="min-h-[38px] min-w-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center transition-colors"
              title="게임 새로고침"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setToolbarCollapsed(true)}
              className="min-h-[38px] min-w-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-300 flex items-center justify-center transition-colors"
              title="상단 바 숨기기"
            >
              <EyeOff className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Top-Edge Swipe-Down Pull Handle (visible only when floating toolbar is hidden) */}
        {toolbarCollapsed && (
          <div
            onPointerDown={(e) => {
              swipeStartYRef.current = e.clientY;
            }}
            onPointerMove={(e) => {
              if (swipeStartYRef.current !== null && e.clientY - swipeStartYRef.current >= 18) {
                swipeStartYRef.current = null;
                setToolbarCollapsed(false);
              }
            }}
            onPointerUp={() => {
              swipeStartYRef.current = null;
            }}
            onClick={() => setToolbarCollapsed(false)}
            style={{ touchAction: 'none' }}
            className="absolute top-0 left-1/2 -translate-x-1/2 z-30 w-28 h-7 flex items-start justify-center pt-1.5 cursor-pointer"
            role="button"
            aria-label="상단 툴바 아래로 내려서 열기"
          >
            <div className="w-14 h-1.5 rounded-full bg-white/35 backdrop-blur-sm border border-white/20 shadow" />
          </div>
        )}

        {/* In-game Status / Error Toast */}
        {statusNotice && !busyMessage && (
          <div
            className={`kora-glass-dark absolute top-[54px] left-1/2 -translate-x-1/2 z-50 max-w-[min(92vw,420px)] rounded-2xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2.5 border shadow-xl ${
              statusNotice.kind === 'error'
                ? '!border-rose-400/45 bg-rose-950/85 text-rose-100'
                : '!border-sky-400/40 bg-slate-900/90 text-sky-100'
            }`}
          >
            <span className="leading-snug">{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="min-h-[28px] min-w-[28px] rounded-lg hover:bg-white/10 flex items-center justify-center shrink-0"
              aria-label="알림 닫기"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Translation Engine / Save Backup / Pad Opacity Quick Sheet */}
        {saveDrawerOpen && (
          <div className="kora-glass-dark absolute top-[54px] right-2.5 z-50 w-[min(92vw,330px)] max-h-[82dvh] overflow-y-auto rounded-2xl p-3.5 text-slate-100 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                번역 엔진 · 세이브 · 패드 설정
              </span>
              <button
                type="button"
                onClick={() => setSaveDrawerOpen(false)}
                className="min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Hybrid Translation Engine Selector */}
            <div className="space-y-2 pb-2.5 border-b border-white/10">
              <label className="text-[11px] font-semibold text-sky-300 block">
                실시간 대사 번역 방식
              </label>
              <select
                value={prefs.translationEngine || 'auto'}
                onChange={(e) =>
                  updatePrefs({
                    translationEngine: e.target
                      .value as RpgMakerPlayerPrefs['translationEngine'],
                  })
                }
                className="w-full h-10 rounded-xl bg-white/8 border border-white/12 px-2.5 text-xs text-white"
              >
                <option value="auto" className="bg-slate-900">
                  자동 (현재 모델 · API 설정 사용)
                </option>
                <option value="local" className="bg-slate-900">
                  로컬 모델 강제 (HuggingFace GGUF · LiteRT · 무검열)
                </option>
                <option value="api" className="bg-slate-900">
                  API 모델 사용 (외부 API / 로컬 서버)
                </option>
              </select>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-300 block">
                  전용 로컬 번역 모델 (선택 · 거부 시 전환용)
                </label>
                <select
                  value={prefs.translationLocalModelId || ''}
                  onChange={(e) =>
                    updatePrefs({ translationLocalModelId: e.target.value })
                  }
                  className="w-full h-10 rounded-xl bg-white/8 border border-white/12 px-2.5 text-xs text-white"
                >
                  <option value="" className="bg-slate-900">
                    기본 로컬 LLM 자동 선택 ({localTranslationModels.length}개 설치됨)
                  </option>
                  {localTranslationModels.map((m) => (
                    <option key={m.id} value={m.id} className="bg-slate-900">
                      {m.name} ({m.format})
                    </option>
                  ))}
                </select>
                {localTranslationModels.length === 0 && (
                  <p className="text-[10px] text-amber-300/90">
                    설정 → 모델 · API에서 로컬 번역 GGUF를 추가하면 오프라인 번역이 가능합니다.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-300 block">
                  로컬 화면 이미지 번역용 mmproj (.gguf)
                </label>
                <select
                  value={prefs.translationMmprojModelId || ''}
                  onChange={(e) =>
                    updatePrefs({ translationMmprojModelId: e.target.value })
                  }
                  className="w-full h-10 rounded-xl bg-white/8 border border-white/12 px-2.5 text-xs text-white"
                >
                  <option value="" className="bg-slate-900">
                    자동 감지 ({localMmprojModels.length}개 mmproj 설치됨)
                  </option>
                  {localMmprojModels.map((m) => (
                    <option key={m.id} value={m.id} className="bg-slate-900">
                      {m.fileName}
                    </option>
                  ))}
                  <option value="off" className="bg-slate-900">
                    사용 안 함 (API 비전만 사용)
                  </option>
                </select>
                {localMmprojModels.length === 0 && (
                  <p className="text-[10px] text-slate-400">
                    비전 GGUF에 맞는 mmproj-*.gguf 파일을 모델 목록에 추가하세요.
                  </p>
                )}
              </div>

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.fallbackToLocalOnRefusal !== false}
                  onChange={(e) =>
                    updatePrefs({ fallbackToLocalOnRefusal: e.target.checked })
                  }
                  className="mt-0.5 rounded accent-sky-400"
                />
                <span className="text-[11px] text-slate-300 leading-snug">
                  <strong className="text-white">API 오류 시 로컬 모델 자동 전환</strong>
                  <span className="block text-[10px] text-slate-400 mt-0.5">
                    API 거부·실패 시 로컬 모델로 즉시 재번역합니다.
                  </span>
                </span>
              </label>

              <div className="space-y-1 pt-1">
                <label className="text-[11px] text-slate-300 block">
                  번역 목표 언어
                </label>
                <select
                  value={prefs.translateTargetLang}
                  onChange={(e) =>
                    updatePrefs({
                      translateTargetLang: e.target
                        .value as RpgMakerPlayerPrefs['translateTargetLang'],
                    })
                  }
                  className="w-full h-10 rounded-xl bg-white/8 border border-white/12 px-2.5 text-xs text-white"
                >
                  <option value="auto" className="bg-slate-900">
                    앱 언어 자동 ({appLanguageToTargetName(settings.language)})
                  </option>
                  <option value="한국어" className="bg-slate-900">
                    한국어
                  </option>
                  <option value="English" className="bg-slate-900">
                    English
                  </option>
                  <option value="日本語" className="bg-slate-900">
                    日本語
                  </option>
                  <option value="中文" className="bg-slate-900">
                    中文
                  </option>
                  <option value="Français" className="bg-slate-900">
                    Français
                  </option>
                </select>
              </div>
            </div>

            {/* Gamepad Opacity */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>가상 패드 투명도</span>
                <span className="tabular-nums">
                  {Math.round(prefs.gamepadOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={1}
                step={0.05}
                value={prefs.gamepadOpacity}
                onChange={(e) =>
                  updatePrefs({ gamepadOpacity: Number(e.target.value) })
                }
                className="w-full accent-emerald-400"
              />
            </div>

            {/* Save Backup & Restore */}
            <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportSaves}
                className="min-h-[42px] rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span>세이브 백업</span>
              </button>
              <button
                type="button"
                onClick={() => saveImportInputRef.current?.click()}
                className="min-h-[42px] rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white flex items-center justify-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                <span>세이브 복원</span>
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">
              이 게임의 세이브는 게임 ID별로 자동 격리되어 앱 데이터에 영구 보관됩니다.
            </p>
          </div>
        )}

        {/* Full-Screen Game Canvas Viewport (100% height preserving exact native game aspect ratio) */}
        <div className="relative h-full w-full bg-black overflow-hidden">
          <iframe
            key={`${activeGame.id}-${runnerReloadKey}`}
            ref={iframeRef}
            src={runnerSrc}
            title={activeGame.title}
            sandbox={
              allowSameOriginSandbox
                ? 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-modals'
                : 'allow-scripts allow-forms allow-pointer-lock allow-modals'
            }
            className="w-full h-full border-0 bg-black block"
            allow="autoplay; fullscreen; gamepad"
          />

          {/* Vision Screen Image Translation Bounding-Box Overlay */}
          {(screenBoxes.length > 0 || screenNotice) && (
            <div className="absolute inset-0 z-25 pointer-events-none">
              {screenBoxes.length > 0 && (
                <div
                  className="absolute"
                  style={{
                    left: `${screenCanvasRect.leftPct}%`,
                    top: `${screenCanvasRect.topPct}%`,
                    width: `${screenCanvasRect.widthPct}%`,
                    height: `${screenCanvasRect.heightPct}%`,
                  }}
                >
                  {screenBoxes.map((box, idx) => (
                    <div
                      key={`${idx}-${box.x}-${box.y}`}
                      style={{
                        left: `${box.x}%`,
                        top: `${box.y}%`,
                        width: `${box.w}%`,
                        minHeight: `${box.h}%`,
                      }}
                      className="absolute rounded-lg bg-[#090D18]/88 backdrop-blur-sm border border-violet-400/45 px-2 py-1 text-[11px] sm:text-xs leading-snug text-white shadow-lg overflow-hidden"
                      title={box.original ? `원문: ${box.original}` : undefined}
                    >
                      {box.translated}
                    </div>
                  ))}
                </div>
              )}

              {/* Compact Dismiss / Rescan Bar */}
              <div className="kora-glass-dark pointer-events-auto absolute top-2.5 left-1/2 -translate-x-1/2 max-w-[92%] rounded-2xl !border-violet-400/35 px-3 py-1.5 flex items-center gap-2 text-xs text-slate-100">
                <ScanText className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                <span className="truncate">
                  {screenNotice || `화면 이미지 번역 ${screenBoxes.length}개 영역 덮어쓰기`}
                </span>
                <button
                  type="button"
                  disabled={screenTranslating}
                  onClick={handleTriggerScreenTranslation}
                  className="min-h-[32px] px-2.5 rounded-lg bg-violet-500/30 hover:bg-violet-500/45 text-violet-100 font-semibold whitespace-nowrap shrink-0"
                >
                  재번역
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScreenBoxes([]);
                    setScreenNotice(null);
                  }}
                  className="min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 text-slate-300 flex items-center justify-center shrink-0"
                  aria-label="화면 번역 오버레이 닫기"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Non-blocking Runtime Error Recovery Strip */}
          {gameRuntimeError && (
            <div className="kora-glass-dark absolute top-3 left-3 right-3 sm:right-14 z-30 rounded-2xl !border-rose-400/40 px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs text-rose-100">
              <p className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-relaxed font-mono text-[11px]">
                {gameRuntimeError}
              </p>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void handleReloadActiveGame();
                  }}
                  className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white whitespace-nowrap"
                >
                  새로고침
                </button>
                <button
                  type="button"
                  onClick={() => setGameRuntimeError(null)}
                  className="min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 flex items-center justify-center"
                  aria-label="오류 메시지 닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Non-blocking Live AI Translation Subtitle Overlay */}
          {prefs.aiTranslate && trSubtitle && (
            <div className="kora-glass-dark absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[min(94%,640px)] rounded-2xl !border-sky-400/30 px-4 py-2.5 text-slate-50 pointer-events-auto">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  {trSubtitle.error ? (
                    <p className="text-xs text-amber-300">{trSubtitle.error}</p>
                  ) : (
                    <>
                      {trSubtitle.translated && (
                        <p className="text-sm leading-relaxed whitespace-pre-wrap text-white">
                          {trSubtitle.translated}
                        </p>
                      )}
                      {trSubtitle.choices.length > 0 && (
                        <div className="pt-1 border-t border-white/10 flex flex-wrap gap-x-4 gap-y-1 text-xs text-sky-200">
                          {trSubtitle.choices.map((c, i) => (
                            <span key={`${i}-${c}`}>
                              {i + 1}. {c}
                            </span>
                          ))}
                        </div>
                      )}
                      {trSubtitle.usedEngine && !trSubtitle.loading && (
                        <p className="text-[10px] text-slate-400">
                          번역 엔진: {trSubtitle.usedEngine}
                        </p>
                      )}
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setTrSubtitle(null)}
                  className="shrink-0 min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 text-slate-400 flex items-center justify-center"
                  aria-label="번역 자막 닫기"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Multi-Touch Semi-Transparent Liquid Glass Virtual Gamepad Overlay */}
          {isPadVisible && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between pl-[max(0.875rem,var(--safe-left))] pr-[max(0.875rem,var(--safe-right))] pb-[max(0.875rem,var(--safe-bottom))] sm:px-6 sm:pb-5"
              style={{ opacity: prefs.gamepadOpacity }}
            >
              {/* Left Thumb Zone: Continuous-Slide 4-Way D-Pad */}
              <div
                onPointerDown={handleDpadPointerDown}
                onPointerMove={handleDpadPointerMove}
                onPointerUp={handleDpadPointerEnd}
                onPointerCancel={handleDpadPointerEnd}
                style={{ touchAction: 'none' }}
                className="pointer-events-auto relative w-[132px] h-[132px] sm:w-[144px] sm:h-[144px] rounded-full bg-slate-900/45 backdrop-blur-md border border-white/18 shadow-2xl flex items-center justify-center"
                aria-label="방향 패드"
              >
                <div
                  className={`absolute top-1.5 left-1/2 -translate-x-1/2 w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                    activeDpadDir === 'up'
                      ? 'bg-emerald-400/55 text-white'
                      : 'bg-white/10 text-white/80'
                  }`}
                >
                  <ChevronUp className="w-6 h-6" />
                </div>
                <div
                  className={`absolute bottom-1.5 left-1/2 -translate-x-1/2 w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                    activeDpadDir === 'down'
                      ? 'bg-emerald-400/55 text-white'
                      : 'bg-white/10 text-white/80'
                  }`}
                >
                  <ChevronDown className="w-6 h-6" />
                </div>
                <div
                  className={`absolute left-1.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                    activeDpadDir === 'left'
                      ? 'bg-emerald-400/55 text-white'
                      : 'bg-white/10 text-white/80'
                  }`}
                >
                  <ChevronLeft className="w-6 h-6" />
                </div>
                <div
                  className={`absolute right-1.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                    activeDpadDir === 'right'
                      ? 'bg-emerald-400/55 text-white'
                      : 'bg-white/10 text-white/80'
                  }`}
                >
                  <ChevronRight className="w-6 h-6" />
                </div>
                <div className="w-8 h-8 rounded-full bg-white/12 border border-white/15" />
              </div>

              {/* Right Thumb Zone: Action Cluster (Dash/Skip + Cancel + OK) */}
              <div className="pointer-events-auto flex flex-col items-end gap-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleDashLatch}
                    style={{ touchAction: 'none' }}
                    className={`min-h-[44px] px-3.5 rounded-2xl text-xs font-semibold backdrop-blur-md border transition-colors ${
                      dashLatched
                        ? 'bg-amber-400/45 border-amber-300/60 text-white'
                        : 'bg-slate-900/55 border-white/18 text-white/85'
                    }`}
                  >
                    대시 {dashLatched ? 'ON' : ''}
                  </button>
                  <button
                    type="button"
                    {...bindActionButton('control')}
                    style={{ touchAction: 'none' }}
                    className={`min-h-[44px] px-3.5 rounded-2xl text-xs font-semibold backdrop-blur-md border transition-colors ${
                      pressedButtons.control
                        ? 'bg-sky-400/50 border-sky-300/60 text-white'
                        : 'bg-slate-900/55 border-white/18 text-white/85'
                    }`}
                  >
                    스킵
                  </button>
                </div>

                <div className="flex items-end gap-3">
                  <button
                    type="button"
                    {...bindActionButton('cancel')}
                    style={{ touchAction: 'none' }}
                    className={`w-[58px] h-[58px] rounded-full backdrop-blur-md border text-xs font-bold flex flex-col items-center justify-center transition-transform ${
                      pressedButtons.cancel
                        ? 'scale-95 bg-rose-500/60 border-rose-300/70 text-white'
                        : 'bg-slate-900/60 border-white/22 text-white/90'
                    }`}
                    aria-label="취소 및 메뉴 (X / ESC)"
                  >
                    <span>취소</span>
                    <span className="text-[10px] opacity-75">X</span>
                  </button>

                  <button
                    type="button"
                    {...bindActionButton('ok')}
                    style={{ touchAction: 'none' }}
                    className={`w-[68px] h-[68px] rounded-full backdrop-blur-md border text-sm font-bold flex flex-col items-center justify-center shadow-xl transition-transform ${
                      pressedButtons.ok
                        ? 'scale-95 bg-emerald-400/75 border-emerald-200 text-slate-950'
                        : 'bg-emerald-500/45 border-emerald-300/55 text-white'
                    }`}
                    aria-label="확인 및 조사 (Z / Enter)"
                  >
                    <span>확인</span>
                    <span className="text-[10px] opacity-80">Z</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Built-in RPG Maker MV / MZ Cheat Tool Overlay */}
          <RpgMakerCheatModal
            open={cheatOpen}
            gameTitle={activeGame.title}
            snapshot={cheatSnapshot}
            loading={cheatLoading}
            notice={cheatNotice}
            translations={cheatTranslations}
            translating={cheatTranslating}
            translateProgress={cheatTranslateProgress}
            onTranslateTexts={(texts, opts) => void handleTranslateCheatTexts(texts, opts)}
            onCancelTranslate={handleCancelCheatTranslate}
            onClearTranslations={() => void handleClearCheatTranslations()}
            onClose={() => {
              handleCancelCheatTranslate();
              setCheatOpen(false);
            }}
            onRefresh={() => requestCheatAction('snapshot')}
            onAction={requestCheatAction}
          />
        </div>
      </div>
    );
  }

  // ==================== LIBRARY VIEW ====================
  const defaultLocaleProfile = resolveEffectiveLocaleProfile(localeConfig);
  const showBuildGuide = guideOpen !== null ? guideOpen : games.length === 0;

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-[max(2rem,var(--safe-bottom))] sm:py-7 space-y-5">
        {/* Hidden Web File Pickers */}
        <input
          ref={webFolderInputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          className="hidden"
          onChange={handleWebFolderSelected}
        />
        <input
          ref={webZipInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={handleWebZipSelected}
        />

        {/* Header + Primary Actions */}
        <section className="kora-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
                <Gamepad2 className="w-5 h-5 text-emerald-500 shrink-0" />
                <span>게임</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300/90">
                저장된 게임을 바로 실행하고 실시간으로 번역합니다
              </p>
            </div>

            <div className={`grid ${isAndroid ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'} lg:flex items-center gap-2 w-full lg:w-auto shrink-0`}>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handlePickFolder()}
                className="kora-btn-primary kora-press min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>폴더 추가</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handlePickZip()}
                className="kora-btn-glass kora-press min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <FileArchive className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>ZIP 가져오기</span>
              </button>

              {isAndroid && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleAutoScan()}
                    className="kora-btn-glass kora-press min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <FolderSearch className="w-4 h-4 text-sky-500 shrink-0" />
                    <span>자동 스캔</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualPathOpen((v) => !v)}
                    className="kora-btn-glass kora-press min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <FolderPlus className="w-4 h-4 shrink-0" />
                    <span>경로 입력</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Locale Emulator Quick Status + Android ZIP Encoding Selector + Build Guide Toggle */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-3 border-t border-slate-900/8 dark:border-white/8">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 min-w-0">
              <Globe className="w-4 h-4 text-orange-500 shrink-0" />
              <span className="truncate">
                로케일:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {defaultLocaleProfile
                    ? `${defaultLocaleProfile.name}`
                    : '비활성화 (시스템 기본)'}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-2 lg:flex items-center gap-2 w-full lg:w-auto shrink-0">
              {isAndroid && (
                <select
                  value={zipCharset}
                  onChange={(e) => setZipCharset(e.target.value)}
                  className="col-span-2 lg:col-span-1 kora-input min-h-[38px] w-full lg:w-auto rounded-xl px-2.5 text-xs text-slate-800 dark:text-slate-100"
                  aria-label="ZIP 파일명 인코딩 선택"
                >
                  {ZIP_CHARSET_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setGuideOpen(!showBuildGuide)}
                className={`kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  onOpenLocaleEmulator ? '' : 'col-span-2 lg:col-span-1'
                }`}
              >
                <Info className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span>{showBuildGuide ? '지원 빌드 안내 숨기기' : '지원 빌드 · 파일 형식'}</span>
              </button>

              {onOpenLocaleEmulator && (
                <button
                  type="button"
                  onClick={onOpenLocaleEmulator}
                  className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl !border-orange-500/30 text-xs font-semibold text-orange-700 dark:text-orange-300 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>로케일 모듈 열기</span>
                </button>
              )}
            </div>
          </div>

          {/* Explicit Supported Builds & Import Formats Guide */}
          {showBuildGuide && (
            <div className="kora-glass-tile rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
              <div className="space-y-2">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>불러오기 가능한 파일 형식 (폴더 vs .zip)</span>
                </p>
                <ul className="space-y-1.5 text-slate-700 dark:text-slate-300">
                  <li>
                    <strong className="text-slate-900 dark:text-white">• 폴더 추가 (압축 푼 폴더):</strong>{' '}
                    PC판 게임의 최상위 폴더(<code className="font-mono text-[11px]">.exe</code>와 함께{' '}
                    <code className="font-mono text-[11px]">www/</code>,{' '}
                    <code className="font-mono text-[11px]">resources/app/</code>,{' '}
                    <code className="font-mono text-[11px]">resources/app.asar</code>,{' '}
                    <code className="font-mono text-[11px]">tyrano/</code>,{' '}
                    <code className="font-mono text-[11px]">index.html</code>이 들어있는 폴더)를 통째로 선택하세요.
                  </li>
                  <li>
                    <strong className="text-slate-900 dark:text-white">• ZIP 가져오기 (.zip 파일):</strong>{' '}
                    압축을 풀지 않은 <code className="font-mono text-[11px]">.zip</code> 파일 그대로 불러올 수 있습니다.
                    (일본어/중국어 압축 파일명이 깨지면 위 인코딩에서 <code className="font-mono text-[11px]">Shift-JIS</code> / <code className="font-mono text-[11px]">GBK</code> 선택)
                  </li>
                  <li className="text-slate-600 dark:text-slate-400">
                    <strong className="text-rose-600 dark:text-rose-300">• 직접 열 수 없는 파일:</strong>{' '}
                    <code className="font-mono text-[11px]">.exe</code> 파일 1개만 단독 선택하거나{' '}
                    <code className="font-mono text-[11px]">.rar</code> · <code className="font-mono text-[11px]">.7z</code>는 바로 열리지 않습니다.
                    (<code className="font-mono text-[11px]">.rar</code>/<code className="font-mono text-[11px]">.7z</code>는 압축을 먼저 푼 뒤 <strong>폴더 추가</strong>를 사용해 주세요.)
                  </li>
                </ul>
              </div>

              <div className="space-y-2">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>실행 가능한 게임 빌드 안내</span>
                </p>
                <ul className="space-y-1.5 text-slate-700 dark:text-slate-300">
                  <li>
                    <strong className="text-emerald-700 dark:text-emerald-300">• 기본 내장 실행 (추가 용량 0 MB · 웹/WASM):</strong>{' '}
                    <strong>RPG Maker MV/MZ</strong> (<code className="font-mono text-[11px]">www/index.html</code>, <code className="font-mono text-[11px]">rmmz_core.js</code>),{' '}
                    <strong>Unity WebGL</strong> (<code className="font-mono text-[11px]">Build/*.wasm/.data/.unityweb</code> · <code className="font-mono text-[11px]">.gz/.br</code> 포함),{' '}
                    <strong>Godot Web</strong> (<code className="font-mono text-[11px]">.pck + .wasm</code>),{' '}
                    <strong>Ren&apos;Py Web</strong> (<code className="font-mono text-[11px]">renpy-pre.js</code>),{' '}
                    <strong>Tyrano · Twine · Construct · GameMaker HTML5 · Electron/NW.js</strong> (<code className="font-mono text-[11px]">app.asar / package.nw</code> 포함)
                  </li>
                  <li className="text-slate-600 dark:text-slate-300">
                    <strong className="text-amber-600 dark:text-amber-300">• 선택형 PC 런타임 모듈 (필요할 때만 설치 · 윈도우 창 없이 직결 실행):</strong>{' '}
                    <strong>Unity PC</strong> (<code className="font-mono text-[11px]">UnityPlayer.dll</code>), <strong>Unreal Engine</strong>,
                    <strong>RPG Maker XP/VX/VX Ace</strong> (<code className="font-mono text-[11px]">.rgss*</code>),{' '}
                    <strong>키리키리</strong> (<code className="font-mono text-[11px]">.xp3</code>), <strong>Wolf RPG</strong>, <strong>Ren&apos;Py PC</strong> 등{' '}
                    Windows <code className="font-mono text-[11px]">.exe</code> 게임을 폴더/ZIP으로 등록하면 바탕화면 없이 바로 전체화면으로 실행합니다. (미설치 시 KORA 용량 0 MB)
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* Android Storage Permission Prompt (only shown if missing) */}
          {isAndroid && !hasAllFilesAccess && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
                <ShieldCheck className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  압축을 푼 대용량 게임 폴더를 복사 없이 바로 실행하려면{' '}
                  <strong>모든 파일 접근 권한</strong>이 필요합니다. (ZIP 가져오기는 권한 없이도 동작합니다)
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await KoraOnDevice.requestStoragePermission();
                    setHasAllFilesAccess(Boolean(res.granted));
                  } catch {
                    // ignore
                  }
                }}
                className="kora-btn-primary kora-press shrink-0 min-h-[40px] px-4 rounded-xl text-xs font-bold whitespace-nowrap"
              >
                권한 허용
              </button>
            </div>
          )}

          {/* Optional Manual Folder Path Input (Android) */}
          {isAndroid && manualPathOpen && (
            <div className="kora-glass-tile rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                type="text"
                value={manualPathInput}
                onChange={(e) => setManualPathInput(e.target.value)}
                placeholder="/storage/emulated/0/Download/내게임폴더"
                className="kora-input flex-1 min-w-0 min-h-[42px] rounded-xl px-3.5 text-sm text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handleRegisterManualPath()}
                className="kora-btn-primary kora-press min-h-[42px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0"
              >
                등록
              </button>
            </div>
          )}

          {/* Optional PC (.exe) Runtime Status Bar (GameNative integration) */}
          {isAndroid && (games.some((g) => isWindowsPcEngine(g.engine)) || (pcRuntime && !pcRuntime.installed)) && (
            <div className="kora-surface rounded-2xl p-4 flex flex-col gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-semibold tracking-tight text-slate-900 dark:text-white">
                    GameNative PC 런타임
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 tabular-nums ${
                      pcRuntime?.installed
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200/80 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {pcRuntime?.installed
                      ? `설치됨${pcRuntime.versionName ? ` · ${pcRuntime.versionName}` : ''}`
                      : '미설치 · 0 MB'}
                  </span>
                  {pcRuntime?.installed && pcRuntime?.imeOverlayGranted && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 bg-sky-500/15 text-sky-700 dark:text-sky-300">
                      한글·치트 ON
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-slate-500 dark:text-[#9AA0A6] leading-relaxed">
                  {pcRuntime?.installed
                    ? pcRuntime.imeOverlayGranted
                      ? 'PC 게임 ZIP은 Download/KoraPcGames에 자동 해제(.nomedia 보호)됩니다. GameNative 실행 시 [한] 오버레이와 kora_launch.bat(한글·실시간 치트)을 함께 사용할 수 있습니다.'
                      : 'PC 게임 ZIP은 Download/KoraPcGames에 자동 해제됩니다. GameNative에서 한글 입력과 실시간 치트를 쓰려면 [한글·치트 허용]을 1회 켜 주세요.'
                    : 'PC(.exe) 게임 실행 시 GameNative(https://github.com/utkarshdalal/GameNative)를 선택 설치해 연동할 수 있으며, 미설치 시 용량을 차지하지 않습니다.'}
                </p>
                {pcDownloading && pcProgress && (
                  <div className="pt-1 space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="truncate">{pcProgress.message || '다운로드 중...'}</span>
                      <span>
                        {pcProgress.percent}% ({Math.round((pcProgress.downloadedBytes || 0) / (1024 * 1024))} /{' '}
                        {Math.round((pcProgress.totalBytes || 0) / (1024 * 1024)) || pcRuntime?.approxSizeMb || 120} MB)
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#3B9EFF] transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(2, pcProgress.percent || 0))}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                {!pcRuntime?.installed ? (
                  <>
                    <button
                      type="button"
                      disabled={pcDownloading}
                      onClick={() => void handleInstallPcRuntime()}
                      className="kora-btn-primary kora-press col-span-2 sm:col-span-1 min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {pcDownloading
                          ? '다운로드 중...'
                          : `GameNative 설치 (~${pcRuntime?.approxSizeMb || 120} MB)`}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        window.open(
                          pcRuntime?.releasesUrl ||
                            'https://github.com/utkarshdalal/GameNative/releases',
                          '_blank',
                          'noopener,noreferrer'
                        )
                      }
                      className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>GitHub 릴리스</span>
                    </button>
                  </>
                ) : (
                  <>
                    {!pcRuntime.imeOverlayGranted ? (
                      <button
                        type="button"
                        onClick={() => void handleRequestPcImeOverlay()}
                        className="kora-btn-primary kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Keyboard className="w-3.5 h-3.5 shrink-0" />
                        <span>한글·치트 허용</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void KoraOnDevice.startPcImeOverlay()
                            .then((res) => {
                              setStatusNotice({
                                kind: res.active ? 'info' : 'error',
                                text: res.active
                                  ? '한글 입력·실시간 치트 [한] 플로팅 오버레이를 켰습니다.'
                                  : '오버레이를 시작하지 못했습니다. 권한을 확인해 주세요.',
                              });
                            })
                            .catch((e) =>
                              setStatusNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
                            )
                        }
                        className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-sky-700 dark:text-sky-300 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Keyboard className="w-3.5 h-3.5 shrink-0" />
                        <span>한글·치트 켜기</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void KoraOnDevice.openPcRuntimeApp({
                          packageName: pcRuntime.packageName,
                          startOverlay: true,
                        }).catch((e) =>
                          setStatusNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
                        )
                      }
                      className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>GameNative 열기</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void KoraOnDevice.uninstallPcRuntime({ packageName: pcRuntime.packageName }).catch((e) =>
                          setStatusNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
                        )
                      }
                      className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>제거</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={pcRuntimeLoading}
                  onClick={() => void refreshPcRuntimeStatus()}
                  className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  aria-label="GameNative 상태 새로고침"
                >
                  <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${pcRuntimeLoading ? 'animate-spin' : ''}`} />
                  <span>새로고침</span>
                </button>
              </div>
            </div>
          )}

          {/* Busy Progress or Status Notice */}
          {busyMessage && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-2.5">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>{busyMessage}</span>
            </div>
          )}

          {statusNotice && !busyMessage && (
            <div
              className={`rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 border ${
                statusNotice.kind === 'error'
                  ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-200'
                  : 'bg-sky-500/10 border-sky-500/25 text-sky-800 dark:text-sky-200'
              }`}
            >
              <span>{statusNotice.text}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center shrink-0"
                aria-label="알림 닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Search Bar (only shown when 2+ games exist) */}
        {games.length > 1 && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="게임 제목 또는 엔진(MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5) 검색..."
              className="kora-surface w-full min-h-[46px] pl-11 pr-4 rounded-2xl text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3B9EFF]/40"
            />
          </div>
        )}

        {/* Game Grid or Clean Empty State */}
        {filteredGames.length === 0 ? (
          <div className="kora-surface rounded-2xl p-8 sm:p-12 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 mx-auto flex items-center justify-center">
              <Gamepad2 className="w-7 h-7" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {games.length === 0
                  ? '등록된 게임이 아직 없습니다'
                  : '검색 결과가 없습니다'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                압축을 푼 게임 폴더(<strong>폴더 추가</strong>) 또는{' '}
                <code className="font-mono text-xs">.zip</code> 파일을 선택하면 웹/WASM 게임은 내장 실행하고,
                PC(.exe) 게임도 선택형 런타임으로 윈도우 창 없이 바로 실행할 수 있습니다.
              </p>
            </div>
            {games.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handlePickFolder()}
                  className="kora-btn-primary kora-press min-h-[44px] px-5 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span>게임 폴더 추가</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handlePickZip()}
                  className="kora-btn-glass kora-press min-h-[44px] px-5 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <FileArchive className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>ZIP 게임 가져오기</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredGames.map((game) => {
              const isConfirmingDelete = confirmDeleteId === game.id;
              const effectiveLoc = resolveEffectiveLocaleProfile(localeConfig, game.id);
              const overrideVal = localeConfig.gameOverrides[game.id] || '__default__';
              const cardAccent =
                game.engine === 'UNITY' || game.engine === 'WIN_UNITY'
                  ? '#F59E0B'
                  : game.engine === 'WIN_UNREAL' || game.engine === 'GODOT'
                    ? '#38BDF8'
                    : game.engine === 'RENPY' || game.engine === 'WIN_RENPY' || game.engine === 'WIN_KIRIKIRI'
                      ? '#EC4899'
                      : game.engine === 'TYRANO' || game.engine === 'TWINE' || game.engine === 'WIN_WOLF'
                        ? '#8B5CF6'
                        : game.engine === 'WIN_EXE'
                          ? '#F97316'
                          : game.engine === 'HTML5' || game.engine === 'CONSTRUCT' || game.engine === 'GAMEMAKER'
                            ? '#3B9EFF'
                            : '#10B981';
              const metaParts = [
                formatEngineLabel(game.engine),
                effectiveLoc ? effectiveLoc.locale : '시스템 기본',
                game.managedCopy
                  ? '앱 보관'
                  : game.source === 'web_idb'
                    ? '브라우저 보관'
                    : '외부 폴더',
                game.lastPlayedAt
                  ? `최근 ${formatDateCompact(game.lastPlayedAt)}`
                  : formatDateCompact(game.addedAt),
              ].filter(Boolean);

              return (
                <article
                  key={game.id}
                  style={{ '--pack-accent': cardAccent } as React.CSSProperties}
                  className="kora-cartridge group rounded-2xl overflow-hidden flex flex-col justify-between"
                >
                  {/* 16:9 Cover Visual */}
                  <button
                    type="button"
                    onClick={() => void handleLaunchGame(game)}
                    className="relative z-10 aspect-video w-full bg-slate-900/90 overflow-hidden text-left focus:outline-none"
                  >
                    {game.coverDataUrl ? (
                      <img
                        src={game.coverDataUrl}
                        alt={game.title}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-900 via-emerald-950/80 to-slate-950 flex flex-col items-center justify-center gap-2 text-emerald-400/75">
                        <Gamepad2 className="w-10 h-10" />
                        <span className="text-xs font-semibold tracking-wider opacity-85">
                          {formatEngineLabel(game.engine)}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-80 group-hover:opacity-60 transition-opacity" />
                    <div className="kora-btn-primary absolute bottom-3 right-3 w-11 h-11 rounded-xl flex items-center justify-center transition-transform group-hover:scale-105">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  </button>

                  {/* Card Info & Actions */}
                  <div className="relative z-10 p-4 pb-5 flex flex-col gap-3 flex-1 justify-between">
                    <div className="space-y-2 min-w-0">
                      <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
                        {game.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300/85 truncate tabular-nums">
                        {metaParts.join(' · ')}
                      </p>
                      <select
                        value={overrideVal}
                        onChange={(e) =>
                          updateGameLocaleOverride(game.id, e.target.value)
                        }
                        aria-label={`${game.title} 로케일 프로필`}
                        className="kora-input w-full min-h-[36px] rounded-xl px-2.5 text-[11px] text-slate-700 dark:text-slate-200"
                      >
                        <option value="__default__">
                          로케일: 기본 설정 따름
                        </option>
                        <option value="off">
                          로케일: 이 게임만 끄기
                        </option>
                        {localeConfig.profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            로케일: {p.name}
                          </option>
                        ))}
                      </select>
                      {isWindowsPcEngine(game.engine) && (
                        <div className="space-y-2 pt-0.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPcConfigOpenId((prev) => (prev === game.id ? null : game.id))
                              }
                              className="kora-btn-glass kora-press flex-1 min-w-0 min-h-[36px] px-3 rounded-xl text-[11.5px] font-medium leading-none text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                            >
                              <Wrench className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate tabular-nums">
                                GameNative 설정 ·{' '}
                                {game.pcOverrideContainerConfig
                                  ? game.pcScreenSize || '1280x720'
                                  : '개별 설정 유지'}
                              </span>
                            </button>
                            {game.rootPath && (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetPath = game.rootPath || '';
                                  void copyTextToClipboard(targetPath).then((ok) => {
                                    setStatusNotice({
                                      kind: ok ? 'info' : 'error',
                                      text: ok
                                        ? `폴더 경로 복사됨: ${targetPath}`
                                        : '폴더 경로 복사에 실패했습니다.',
                                    });
                                  });
                                }}
                                className="kora-btn-glass kora-press min-h-[36px] px-3 rounded-xl text-[11.5px] font-medium leading-none text-sky-700 dark:text-sky-300 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                                title="GameNative 커스텀 게임 추가용 폴더 경로 복사"
                              >
                                <Copy className="w-3.5 h-3.5 shrink-0" />
                                <span>경로 복사</span>
                              </button>
                            )}
                          </div>
                          {pcConfigOpenId === game.id && (
                            <div className="kora-glass-tile rounded-2xl p-3 space-y-2.5 text-[11.5px]">
                              {/* Launch Mode Toggle: kora_launch.bat vs Direct .exe */}
                              <div className="space-y-1.5">
                                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                  실행 방식 (검은 화면 원인 분리)
                                </span>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void applyPcGameConfigPatch(game, { launchMode: 'wrapper' })
                                    }
                                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-left border transition-colors ${
                                      (game.pcLaunchMode || 'wrapper') === 'wrapper'
                                        ? 'bg-sky-500/15 border-sky-500/45 text-sky-700 dark:text-sky-200 font-semibold'
                                        : 'border-slate-200/70 dark:border-white/10 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    <div className="text-[11px]">kora_launch.bat</div>
                                    <div className="text-[9.5px] opacity-80">한글·치트 포함 (로그 기록)</div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void applyPcGameConfigPatch(game, {
                                        launchMode: 'direct_exe',
                                      })
                                    }
                                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-left border transition-colors ${
                                      game.pcLaunchMode === 'direct_exe'
                                        ? 'bg-amber-500/15 border-amber-500/45 text-amber-800 dark:text-amber-200 font-semibold'
                                        : 'border-slate-200/70 dark:border-white/10 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    <div className="text-[11px]">.exe 직접 실행</div>
                                    <div className="text-[9.5px] opacity-80">호환성 모드 — 래퍼 우회</div>
                                  </button>
                                </div>
                              </div>

                              {game.pcExeCandidates && game.pcExeCandidates.length > 0 && (
                                <div className="space-y-1">
                                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                    실행 파일 (.exe)
                                  </span>
                                  <select
                                    value={game.exePath || game.pcExeCandidates[0]}
                                    onChange={(e) =>
                                      void applyPcGameConfigPatch(game, {
                                        exePath: e.target.value,
                                      })
                                    }
                                    className="kora-input w-full h-[34px] px-2 rounded-lg text-[11px] text-slate-900 dark:text-slate-100"
                                  >
                                    {game.pcExeCandidates.map((cand) => (
                                      <option key={cand} value={cand}>
                                        {cand.split(/[/\\]/).pop() || cand}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                              <div className="space-y-1.5 rounded-xl border border-slate-200/70 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] p-2.5">
                                <label className="flex items-center justify-between gap-2 cursor-pointer">
                                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                    컨테이너 설정 덮어쓰기 (container_config)
                                  </span>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(game.pcOverrideContainerConfig)}
                                    onChange={(e) =>
                                      void applyPcGameConfigPatch(game, {
                                        overrideContainerConfig: e.target.checked,
                                      })
                                    }
                                    aria-label="GameNative 컨테이너 설정 덮어쓰기"
                                    className="w-4 h-4 accent-[#0284C7] rounded shrink-0 cursor-pointer"
                                  />
                                </label>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                                  {game.pcOverrideContainerConfig
                                    ? '켜짐: 실행 시 아래 해상도로 container_config를 전달합니다. (GameNative 개별 컨테이너 설정이 덮어써질 수 있음)'
                                    : '기본 OFF: container_config를 생략해 GameNative에서 직접 맞춘 glibc · Turnip/Vortek · DXVK · Box64 설정을 그대로 유지합니다.'}
                                </p>
                                {game.pcOverrideContainerConfig && (
                                  <div className="space-y-1 pt-0.5">
                                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                      해상도 (덮어쓰기 시 적용)
                                    </span>
                                    <select
                                      value={game.pcScreenSize || '1280x720'}
                                      onChange={(e) =>
                                        void applyPcGameConfigPatch(game, {
                                          screenSize: e.target.value,
                                        })
                                      }
                                      className="kora-input w-full h-[34px] px-2 rounded-lg text-[11px] text-slate-900 dark:text-slate-100"
                                    >
                                      <option value="1280x720">1280x720 (HD)</option>
                                      <option value="1600x900">1600x900</option>
                                      <option value="1920x1080">1920x1080 (FHD)</option>
                                      <option value="960x544">960x544 (고성능)</option>
                                    </select>
                                  </div>
                                )}
                              </div>

                              {/* Unity / PC Launch Arguments Presets */}
                              <div className="space-y-1.5">
                                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                  Unity 호환 실행 인자 프리셋 (원탭 추가/해제)
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {UNITY_LAUNCH_ARG_PRESETS.map((preset) => {
                                    const active = hasLaunchArgFlag(game.pcExecArgs, preset.flag);
                                    return (
                                      <button
                                        key={preset.flag}
                                        type="button"
                                        title={preset.hint}
                                        onClick={() =>
                                          void applyPcGameConfigPatch(game, {
                                            execArgs: toggleLaunchArgFlag(
                                              game.pcExecArgs,
                                              preset.flag
                                            ),
                                          })
                                        }
                                        className={`inline-flex items-center justify-center h-7 px-2.5 rounded-lg text-[10.5px] font-mono leading-none whitespace-nowrap shrink-0 border transition-colors ${
                                          active
                                            ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-200 font-semibold'
                                            : 'border-slate-200/70 dark:border-white/10 text-slate-600 dark:text-slate-300'
                                        }`}
                                      >
                                        {active ? '✓ ' : '+ '}
                                        {preset.label}
                                      </button>
                                    );
                                  })}
                                </div>
                                <input
                                  type="text"
                                  value={game.pcExecArgs || ''}
                                  onChange={(e) =>
                                    setGames((prev) =>
                                      prev.map((item) =>
                                        item.id === game.id
                                          ? { ...item, pcExecArgs: e.target.value }
                                          : item
                                      )
                                    )
                                  }
                                  onBlur={(e) =>
                                    void applyPcGameConfigPatch(game, {
                                      execArgs: e.target.value.trim(),
                                    })
                                  }
                                  placeholder="추가 실행 인자 (예: -force-d3d11 -screen-fullscreen 0)"
                                  aria-label="PC 게임 실행 인자"
                                  className="kora-input w-full h-[34px] px-2.5 rounded-lg text-[11px] font-mono text-slate-900 dark:text-slate-100"
                                />
                              </div>

                              {/* kora_launch.log viewer */}
                              <div className="space-y-1.5 pt-0.5">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleReadPcLaunchLog(game)}
                                    className="kora-btn-glass kora-press flex-1 min-h-[34px] px-2.5 rounded-xl text-[11px] font-medium leading-none text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                                  >
                                    <FileText className="w-3.5 h-3.5 shrink-0" />
                                    <span>kora_launch.log 확인</span>
                                  </button>
                                  {pcLaunchLogMap[game.id]?.open && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPcLaunchLogMap((prev) => ({
                                          ...prev,
                                          [game.id]: {
                                            ...prev[game.id],
                                            open: false,
                                          },
                                        }))
                                      }
                                      className="kora-btn-glass min-h-[34px] px-2.5 rounded-xl text-[11px] leading-none text-slate-500 dark:text-slate-300 inline-flex items-center justify-center whitespace-nowrap shrink-0"
                                    >
                                      닫기
                                    </button>
                                  )}
                                </div>
                                {pcLaunchLogMap[game.id]?.open && (
                                  <div className="rounded-xl bg-slate-950/90 text-slate-100 p-2.5 space-y-1.5 border border-white/10">
                                    {pcLaunchLogMap[game.id]?.logPath && (
                                      <div className="text-[9.5px] font-mono text-slate-400 break-all">
                                        {pcLaunchLogMap[game.id]?.logPath}
                                      </div>
                                    )}
                                    <pre className="text-[10px] font-mono whitespace-pre-wrap break-all max-h-40 overflow-y-auto leading-relaxed">
                                      {pcLaunchLogMap[game.id]?.loading
                                        ? 'kora_launch.log 읽는 중...'
                                        : pcLaunchLogMap[game.id]?.content}
                                    </pre>
                                  </div>
                                )}
                              </div>

                              {game.rootPath && (
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 break-all leading-relaxed">
                                  폴더: <span className="font-mono">{game.rootPath}</span> ·{' '}
                                  {game.pcLaunchMode === 'direct_exe'
                                    ? '호환성 모드에서는 래퍼(.bat)를 건너뛰고 .exe를 직접 실행합니다.'
                                    : '한글·치트 오버레이 연동 시 GameNative에서 kora_launch.bat을 실행하세요.'}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {game.exists === false && (
                        <p className="text-xs text-rose-500 font-medium">
                          원본 폴더를 찾을 수 없습니다 (경로 이동 또는 삭제됨)
                        </p>
                      )}
                    </div>

                    {isConfirmingDelete ? (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-900/8 dark:border-white/8">
                        <span className="text-xs text-rose-600 dark:text-rose-300 font-medium truncate">
                          {game.managedCopy ? '설치 파일을 삭제할까요?' : '목록에서 제거할까요?'}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-xs font-medium leading-none text-slate-700 dark:text-slate-200 inline-flex items-center justify-center whitespace-nowrap shrink-0"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteGame(game)}
                            className="min-h-[36px] px-3 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0"
                          >
                            제거
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-900/8 dark:border-white/8">
                        <button
                          type="button"
                          disabled={game.exists === false}
                          onClick={() => void handleLaunchGame(game)}
                          className="kora-btn-primary kora-press flex-1 min-h-[42px] rounded-xl text-sm font-semibold leading-none flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                        >
                          <Play className="w-4 h-4 fill-current shrink-0" />
                          <span>플레이</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(game.id)}
                          className="kora-btn-glass min-h-[42px] min-w-[42px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-rose-500 flex items-center justify-center shrink-0"
                          aria-label={`${game.title} 제거`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div aria-hidden="true" className="kora-bottom-light-bar" />
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
