import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FastForward,
  FolderOpen,
  FolderSearch,
  Gamepad2,
  Languages,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
  FileArchive,
  FolderPlus,
} from 'lucide-react';
import type {
  EngineSettings,
  LocalModel,
  RpgMakerGameEntry,
  RpgMakerPlayerPrefs,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type RpgMakerNativeGame,
} from '../utils/nativeBridge';
import {
  createWebVirtualRunner,
  DEFAULT_RPGMAKER_PREFS,
  deleteWebRpgMakerGame,
  importWebRpgMakerFolder,
  importWebRpgMakerZip,
  loadRpgMakerLibrary,
  loadRpgMakerPrefs,
  saveRpgMakerLibrary,
  saveRpgMakerPrefs,
  translateRpgMakerDialogue,
  type WebVirtualRunnerSession,
} from '../utils/rpgMakerStore';

interface RpgMakerPlayerViewProps {
  settings: EngineSettings;
  models: LocalModel[];
}

interface VirtualKeySpec {
  inputName: string;
  key: string;
  code: string;
  keyCode: number;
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

function nativeToEntry(g: RpgMakerNativeGame, prev?: RpgMakerGameEntry): RpgMakerGameEntry {
  return {
    id: g.id,
    title: g.title || prev?.title || 'RPG Maker 게임',
    engine: g.engine === 'MZ' ? 'MZ' : 'MV',
    locale: g.locale || prev?.locale || '',
    source: 'native',
    rootPath: g.rootPath,
    managedCopy: Boolean(g.managedCopy),
    launchUrl: g.launchUrl || `/rpgmaker/${g.id}/index.html`,
    coverDataUrl: g.coverDataUrl || prev?.coverDataUrl || '',
    addedAt: g.addedAt || prev?.addedAt || Date.now(),
    lastPlayedAt: prev?.lastPlayedAt,
    exists: g.exists !== false,
  };
}

export const RpgMakerPlayerView: React.FC<RpgMakerPlayerViewProps> = ({
  settings,
  models,
}) => {
  const isAndroid = isNativeAndroidApp();

  const [games, setGames] = useState<RpgMakerGameEntry[]>([]);
  const [prefs, setPrefs] = useState<RpgMakerPlayerPrefs>(DEFAULT_RPGMAKER_PREFS);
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

  // Active game runner state
  const [activeGame, setActiveGame] = useState<RpgMakerGameEntry | null>(null);
  const [runnerSrc, setRunnerSrc] = useState<string>('');
  const [runnerReloadKey, setRunnerReloadKey] = useState(0);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [gameRuntimeError, setGameRuntimeError] = useState<string | null>(null);
  const [dashLatched, setDashLatched] = useState(false);
  const [activeDpadDir, setActiveDpadDir] = useState<string | null>(null);
  const [pressedButtons, setPressedButtons] = useState<Record<string, boolean>>({});

  // Live AI translation HUD state
  const [trSubtitle, setTrSubtitle] = useState<{
    translated: string;
    choices: string[];
    loading?: boolean;
    error?: string;
  } | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webSessionRef = useRef<WebVirtualRunnerSession | null>(null);
  const webFolderInputRef = useRef<HTMLInputElement | null>(null);
  const webZipInputRef = useRef<HTMLInputElement | null>(null);
  const saveImportInputRef = useRef<HTMLInputElement | null>(null);
  const trAbortRef = useRef<AbortController | null>(null);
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

  const updatePrefs = useCallback((patch: Partial<RpgMakerPlayerPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveRpgMakerPrefs(next);
      return next;
    });
  }, []);

  // Post a message into the running MV/MZ iframe
  const postToGame = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(payload, '*');
    } catch {
      // ignore
    }
  }, []);

  // Load persisted library & sync with native Android registry
  const syncLibrary = useCallback(async () => {
    const [savedLib, savedPrefs] = await Promise.all([
      loadRpgMakerLibrary(),
      loadRpgMakerPrefs(),
    ]);
    setPrefs(savedPrefs);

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
    return () => {
      trAbortRef.current?.abort();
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
      targetLang: prefs.translateTargetLang,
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
    postToGame,
  ]);

  // Listen for bridge messages from the game iframe (ready, AI translation requests, save backup, errors)
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object' || !data.__koraRpgBridge) return;

      if (data.type === 'kora-rpg-ready') {
        const p = prefsRef.current;
        postToGame({ type: 'kora-rpg-mute', muted: p.muted });
        postToGame({ type: 'kora-rpg-speed', speed: p.speed });
        postToGame({ type: 'kora-rpg-fit', mode: p.fitMode });
        postToGame({
          type: 'kora-rpg-translate-config',
          enabled: p.aiTranslate,
          targetLang: p.translateTargetLang,
        });
        return;
      }

      if (data.type === 'kora-rpg-error') {
        const msg = String(data.message || '').trim();
        if (msg) {
          setGameRuntimeError(msg.slice(0, 220));
        }
        return;
      }

      if (data.type === 'kora-rpg-translation-ready') {
        setTrSubtitle({
          translated: String(data.translated || ''),
          choices: Array.isArray(data.choices) ? data.choices.map(String) : [],
          loading: false,
        });
        return;
      }

      if (data.type === 'kora-rpg-translate-req') {
        if (!prefsRef.current.aiTranslate) return;
        const text = String(data.text || '');
        const choices = Array.isArray(data.choices) ? data.choices.map(String) : [];
        const cacheKey = String(data.cacheKey || '');
        const targetLang = String(
          data.targetLang || prefsRef.current.translateTargetLang || '한국어'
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
          signal: controller.signal,
        })
          .then((result) => {
            if (controller.signal.aborted) return;
            setTrSubtitle({
              translated: result.translated,
              choices: result.choices,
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
              error: errMsg.slice(0, 140),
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
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `kora-save-${titleSlug}-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          URL.revokeObjectURL(url);
          setStatusNotice({
            kind: 'info',
            text: '현재 게임의 세이브 파일을 JSON으로 백업했습니다.',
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

  // Close running game cleanly
  const handleExitGame = useCallback(() => {
    postToGame({ type: 'kora-rpg-release-all' });
    trAbortRef.current?.abort();
    if (webSessionRef.current) {
      webSessionRef.current.revoke();
      webSessionRef.current = null;
    }
    setActiveGame(null);
    setRunnerSrc('');
    setToolbarCollapsed(false);
    setSaveDrawerOpen(false);
    setGameRuntimeError(null);
    setTrSubtitle(null);
    setDashLatched(false);
    setActiveDpadDir(null);
    setPressedButtons({});
  }, [postToGame]);

  // Android Back Button integration: close drawers first, then return to library
  useOverlayBackHandler(saveDrawerOpen, () => setSaveDrawerOpen(false));
  useOverlayBackHandler(manualPathOpen, () => setManualPathOpen(false));
  useOverlayBackHandler(Boolean(activeGame) && !saveDrawerOpen, handleExitGame);

  // Launch a game (Native Android same-origin OR Web IndexedDB virtual runner)
  const handleLaunchGame = useCallback(async (game: RpgMakerGameEntry) => {
    setStatusNotice(null);
    setGameRuntimeError(null);
    setTrSubtitle(null);
    setDashLatched(false);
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

    if (game.source === 'native') {
      const url = game.launchUrl || `/rpgmaker/${game.id}/index.html`;
      setActiveGame({ ...game, lastPlayedAt: now });
      setRunnerSrc(url);
      setRunnerReloadKey((k) => k + 1);
      return;
    }

    setBusyMessage(`"${game.title}" 에셋 준비 중...`);
    try {
      const session = await createWebVirtualRunner(game.id);
      webSessionRef.current = session;
      setActiveGame({ ...game, lastPlayedAt: now });
      setRunnerSrc(session.srcUrl);
      setRunnerReloadKey((k) => k + 1);
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '게임 실행 준비 중 오류가 발생했습니다.',
      });
    } finally {
      setBusyMessage('');
    }
  }, []);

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
      setBusyMessage('폴더에서 RPG Maker MV/MZ 게임 분석 중...');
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

  // Add Game via ZIP
  const handlePickZip = useCallback(async () => {
    setStatusNotice(null);
    if (isAndroid) {
      setBusyMessage('ZIP 압축 해제 및 게임 분석 중... (대용량 게임은 잠시 걸릴 수 있습니다)');
      try {
        const res = await KoraOnDevice.importRpgMakerZip();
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
  }, [isAndroid, upsertGameState]);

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
            ? `새 RPG Maker MV/MZ 게임 ${res.addedCount}개를 찾았습니다.`
            : '스캔을 완료했습니다. 새로 발견된 MV/MZ 게임이 없습니다.',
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
    setBusyMessage('경로에서 MV/MZ 게임 확인 중...');
    try {
      const res = await KoraOnDevice.registerRpgMakerGamePath({ path: trimmed });
      const entry = nativeToEntry(res);
      upsertGameState(entry);
      setManualPathOpen(false);
      setStatusNotice({
        kind: 'info',
        text: `"${entry.title}" (${entry.engine}) 경로를 등록했습니다.`,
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
      setBusyMessage('RPG Maker MV/MZ 폴더를 앱 데이터에 저장 중...');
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
    return (
      <div className="relative flex flex-col h-full w-full bg-black overflow-hidden select-none">
        {/* Hidden Save Import Input */}
        <input
          ref={saveImportInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportSavesFile}
        />

        {/* Compact Collapsible Top Control Strip */}
        {!toolbarCollapsed ? (
          <div className="shrink-0 z-30 flex items-center justify-between gap-1.5 px-2.5 py-1.5 bg-[#0B0D14]/88 backdrop-blur-md border-b border-white/10 overflow-x-auto">
            <div className="flex items-center gap-1.5 min-w-0 shrink-0">
              <button
                type="button"
                onClick={handleExitGame}
                className="min-h-[40px] px-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                aria-label="게임 종료하고 라이브러리로 돌아가기"
              >
                <X className="w-4 h-4 text-rose-400" />
                <span>종료</span>
              </button>
              <div className="hidden sm:flex flex-col min-w-0 max-w-[180px] pl-1">
                <span className="text-xs font-semibold text-white truncate">
                  {activeGame.title}
                </span>
                <span className="text-[11px] text-slate-400 truncate">
                  RPG Maker {activeGame.engine}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => updatePrefs({ showGamepad: !prefs.showGamepad })}
                className={`min-h-[40px] px-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  prefs.showGamepad
                    ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/30'
                    : 'bg-white/8 text-slate-300 hover:bg-white/14'
                }`}
                title="가상 게임패드 표시/숨김"
              >
                <Gamepad2 className="w-4 h-4" />
                <span className="hidden sm:inline">패드</span>
              </button>

              <button
                type="button"
                onClick={handleCycleSpeed}
                className={`min-h-[40px] px-2.5 rounded-xl text-xs font-semibold tabular-nums flex items-center gap-1 transition-colors ${
                  prefs.speed > 1
                    ? 'bg-amber-500/25 text-amber-300 border border-amber-400/30'
                    : 'bg-white/8 text-slate-300 hover:bg-white/14'
                }`}
                title="게임 배속 전환 (1x / 1.5x / 2x)"
              >
                <FastForward className="w-3.5 h-3.5" />
                <span>{prefs.speed}x</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  updatePrefs({
                    fitMode: prefs.fitMode === 'contain' ? 'fill' : 'contain',
                  })
                }
                className="min-h-[40px] min-w-[40px] px-2 rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 text-xs flex items-center justify-center gap-1 transition-colors"
                title={prefs.fitMode === 'contain' ? '화면 꽉 채우기' : '원본 비율 맞추기'}
              >
                {prefs.fitMode === 'contain' ? (
                  <Maximize2 className="w-4 h-4" />
                ) : (
                  <Minimize2 className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => updatePrefs({ aiTranslate: !prefs.aiTranslate })}
                className={`min-h-[40px] px-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  prefs.aiTranslate
                    ? 'bg-sky-500/25 text-sky-300 border border-sky-400/30'
                    : 'bg-white/8 text-slate-300 hover:bg-white/14'
                }`}
                title="실시간 AI 대사 번역 켜기/끄기"
              >
                <Languages className="w-4 h-4" />
                <span className="hidden sm:inline">AI 번역</span>
              </button>

              <button
                type="button"
                onClick={() => updatePrefs({ muted: !prefs.muted })}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center transition-colors"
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
                className={`min-h-[40px] min-w-[40px] px-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1 transition-colors ${
                  saveDrawerOpen
                    ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400/30'
                    : 'bg-white/8 text-slate-200 hover:bg-white/14'
                }`}
                title="세이브 백업 및 복원"
              >
                <Download className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setGameRuntimeError(null);
                  setRunnerReloadKey((k) => k + 1);
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center transition-colors"
                title="게임 새로고침"
              >
                <RefreshCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setToolbarCollapsed(true)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-300 flex items-center justify-center transition-colors"
                title="상단 바 숨기기"
              >
                <EyeOff className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setToolbarCollapsed(false)}
            className="absolute top-2.5 right-2.5 z-30 min-h-[44px] min-w-[44px] rounded-2xl bg-black/55 backdrop-blur-md border border-white/15 text-white/80 hover:text-white flex items-center justify-center shadow-lg"
            aria-label="플레이어 컨트롤 바 열기"
          >
            <Eye className="w-4 h-4" />
          </button>
        )}

        {/* Save Backup / Opacity Quick Sheet */}
        {saveDrawerOpen && (
          <div className="absolute top-[56px] right-2.5 z-40 w-72 rounded-2xl bg-[#111520]/95 backdrop-blur-xl border border-white/12 p-3.5 text-slate-100 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                세이브 · 컨트롤 설정
              </span>
              <button
                type="button"
                onClick={() => setSaveDrawerOpen(false)}
                className="min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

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

            <div className="space-y-1.5">
              <label className="text-[11px] text-slate-300 block">
                실시간 AI 번역 목표 언어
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
                <option value="한국어" className="bg-slate-900">
                  한국어
                </option>
                <option value="English" className="bg-slate-900">
                  English
                </option>
                <option value="日本語" className="bg-slate-900">
                  日本語
                </option>
              </select>
            </div>

            <div className="pt-1 border-t border-white/10 grid grid-cols-2 gap-2">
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

        {/* Game Canvas Viewport */}
        <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden">
          <iframe
            key={`${activeGame.id}-${runnerReloadKey}`}
            ref={iframeRef}
            src={runnerSrc}
            title={activeGame.title}
            className="w-full h-full border-0 bg-black block"
            allow="autoplay; fullscreen; gamepad"
          />

          {/* Non-blocking Runtime Error Recovery Strip */}
          {gameRuntimeError && (
            <div className="absolute top-3 left-3 right-14 z-30 rounded-2xl bg-rose-950/90 backdrop-blur-md border border-rose-400/30 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-100 shadow-lg">
              <span className="truncate">{gameRuntimeError}</span>
              <button
                type="button"
                onClick={() => setGameRuntimeError(null)}
                className="shrink-0 min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Non-blocking Live AI Translation Subtitle Overlay */}
          {prefs.aiTranslate && trSubtitle && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[min(94%,640px)] rounded-2xl bg-[#0B0F1A]/86 backdrop-blur-lg border border-sky-400/25 px-4 py-2.5 text-slate-50 shadow-2xl pointer-events-auto">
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

          {/* Multi-Touch Liquid Glass Virtual Gamepad Overlay */}
          {prefs.showGamepad && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between px-4 sm:px-6 pb-4 sm:pb-6"
              style={{ opacity: prefs.gamepadOpacity }}
            >
              {/* Left Thumb Zone: Continuous-Slide 4-Way D-Pad */}
              <div
                onPointerDown={handleDpadPointerDown}
                onPointerMove={handleDpadPointerMove}
                onPointerUp={handleDpadPointerEnd}
                onPointerCancel={handleDpadPointerEnd}
                style={{ touchAction: 'none' }}
                className="pointer-events-auto relative w-[144px] h-[144px] rounded-full bg-slate-900/55 backdrop-blur-md border border-white/18 shadow-2xl flex items-center justify-center"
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
        </div>
      </div>
    );
  }

  // ==================== LIBRARY VIEW ====================
  return (
    <div className="h-full w-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 pb-12">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Hidden Web File Pickers */}
        <input
          ref={webFolderInputRef}
          type="file"
          multiple
          // @ts-expect-error webkitdirectory is supported across Chromium/Safari/Firefox
          webkitdirectory=""
          directory=""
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
        <section className="kora-glass-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
                <Gamepad2 className="w-6 h-6 text-emerald-500 shrink-0" />
                <span>쯔꾸르 플레이어</span>
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                RPG Maker MV · MZ 전용 안정 실행기 · 게임별 세이브 자동 격리 · 가상 패드 · 실시간 AI 번역
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handlePickFolder()}
                className="kora-btn-primary kora-press min-h-[44px] px-4 rounded-2xl text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
              >
                <FolderOpen className="w-4 h-4" />
                <span>폴더 추가</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handlePickZip()}
                className="kora-btn-glass kora-press min-h-[44px] px-4 rounded-2xl text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2 disabled:opacity-50"
              >
                <FileArchive className="w-4 h-4 text-emerald-500" />
                <span>ZIP 가져오기</span>
              </button>

              {isAndroid && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleAutoScan()}
                    className="kora-btn-glass kora-press min-h-[44px] px-3.5 rounded-2xl text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <FolderSearch className="w-4 h-4 text-sky-500" />
                    <span>자동 스캔</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualPathOpen((v) => !v)}
                    className="kora-btn-glass kora-press min-h-[44px] px-3.5 rounded-2xl text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>경로 입력</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Android Storage Permission Prompt (only shown if missing) */}
          {isAndroid && !hasAllFilesAccess && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                className="shrink-0 min-h-[44px] px-4 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold"
              >
                권한 허용
              </button>
            </div>
          )}

          {/* Optional Manual Folder Path Input (Android) */}
          {isAndroid && manualPathOpen && (
            <div className="rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-900/10 dark:border-white/10 p-3.5 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={manualPathInput}
                onChange={(e) => setManualPathInput(e.target.value)}
                placeholder="/storage/emulated/0/Download/내게임폴더"
                className="flex-1 min-h-[44px] rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-300/70 dark:border-white/12 px-3.5 text-sm text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handleRegisterManualPath()}
                className="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-semibold shrink-0"
              >
                등록
              </button>
            </div>
          )}

          {/* Busy Progress or Status Notice */}
          {busyMessage && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-2.5">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>{busyMessage}</span>
            </div>
          )}

          {statusNotice && !busyMessage && (
            <div
              className={`rounded-2xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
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
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Search Bar (only shown when 2+ games exist) */}
        {games.length > 1 && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="게임 제목 또는 엔진(MV, MZ) 검색..."
              className="w-full min-h-[46px] pl-11 pr-4 rounded-2xl kora-glass-card text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>
        )}

        {/* Game Grid or Clean Empty State */}
        {filteredGames.length === 0 ? (
          <div className="kora-glass-card rounded-3xl p-8 sm:p-12 text-center space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 text-emerald-500 mx-auto flex items-center justify-center">
              <Gamepad2 className="w-8 h-8" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {games.length === 0
                  ? '등록된 MV · MZ 게임이 아직 없습니다'
                  : '검색 결과가 없습니다'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                RPG Maker MV(<code className="font-mono text-xs">www/index.html</code>) 또는
                MZ(<code className="font-mono text-xs">index.html</code>) 게임 폴더나{' '}
                <code className="font-mono text-xs">.zip</code> 압축 파일을 선택하면 즉시 실행할 수 있습니다.
              </p>
            </div>
            {games.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handlePickFolder()}
                  className="kora-btn-primary kora-press min-h-[48px] px-5 rounded-2xl text-sm font-semibold flex items-center gap-2"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>게임 폴더 추가</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handlePickZip()}
                  className="kora-btn-glass kora-press min-h-[48px] px-5 rounded-2xl text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2"
                >
                  <FileArchive className="w-4 h-4 text-emerald-500" />
                  <span>ZIP 게임 가져오기</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredGames.map((game) => {
              const isConfirmingDelete = confirmDeleteId === game.id;
              const metaParts = [
                `RPG Maker ${game.engine}`,
                game.managedCopy ? '앱 내부 보관' : game.source === 'web_idb' ? '브라우저 보관' : '외부 폴더',
                game.lastPlayedAt
                  ? `최근 ${formatDateCompact(game.lastPlayedAt)}`
                  : formatDateCompact(game.addedAt),
              ].filter(Boolean);

              return (
                <article
                  key={game.id}
                  className="kora-glass-card rounded-3xl overflow-hidden flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                >
                  {/* 16:9 Cover Visual */}
                  <button
                    type="button"
                    onClick={() => void handleLaunchGame(game)}
                    className="relative aspect-video w-full bg-slate-900 overflow-hidden text-left group focus:outline-none"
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
                        <span className="text-xs font-semibold tracking-wider uppercase opacity-80">
                          RPG Maker {game.engine}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-80 group-hover:opacity-60 transition-opacity" />
                    <div className="absolute bottom-3 right-3 w-11 h-11 rounded-2xl bg-emerald-500 text-white shadow-lg flex items-center justify-center transition-transform group-hover:scale-105">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  </button>

                  {/* Card Info & Actions */}
                  <div className="p-4 flex flex-col gap-3 flex-1 justify-between">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                        {game.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {metaParts.join(' · ')}
                      </p>
                      {game.exists === false && (
                        <p className="text-xs text-rose-500 font-medium">
                          원본 폴더를 찾을 수 없습니다 (경로 이동 또는 삭제됨)
                        </p>
                      )}
                    </div>

                    {isConfirmingDelete ? (
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-900/8 dark:border-white/8">
                        <span className="text-xs text-rose-600 dark:text-rose-300 font-medium">
                          {game.managedCopy ? '설치 파일을 삭제할까요?' : '목록에서 제거할까요?'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[38px] px-3 rounded-xl bg-slate-900/6 dark:bg-white/10 text-xs font-medium text-slate-700 dark:text-slate-200"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteGame(game)}
                            className="min-h-[38px] px-3 rounded-xl bg-rose-500 text-white text-xs font-semibold"
                          >
                            제거
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-900/8 dark:border-white/8">
                        <button
                          type="button"
                          disabled={game.exists === false}
                          onClick={() => void handleLaunchGame(game)}
                          className="kora-btn-primary kora-press flex-1 min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                        >
                          <Play className="w-4 h-4 fill-current" />
                          <span>플레이</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(game.id)}
                          className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center transition-colors"
                          aria-label={`${game.title} 제거`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
