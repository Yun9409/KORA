import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import type {
  AppTab,
  CharacterCard,
  ChatMessage,
  ChatSession,
  EngineSettings,
  LocalModel,
  RisuPreset,
  UserPersona,
} from './types/studio';
import {
  DEFAULT_ENGINE_SETTINGS,
  INITIAL_CHARACTERS,
  INITIAL_MODELS,
  INITIAL_PRESETS,
} from './data/defaults';
import { HomeLauncher } from './components/HomeLauncher';
import { RisuFullMiniApp } from './components/RisuFullMiniApp';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ImageStudioView } from './components/ImageStudioView';
import { LocalModelsView } from './components/LocalModelsView';
import { EngineSettingsView } from './components/EngineSettingsView';
import {
  clearTokensFromDevice,
  loadTokensFromDevice,
  loadTokensSyncFallback,
  saveTokensToDevice,
} from './utils/tokenVault';
import {
  deleteCharAssetsFromIdb,
  loadAllCharAssetsFromIdb,
  saveCharAssetsToIdb,
} from './utils/assetStore';
import { consumeTopOverlayBackHandler } from './utils/backNavigation';

declare global {
  interface Window {
    __koraHandleBack?: () => 'handled' | 'exit';
  }
}

const STORAGE_KEY = 'kora_studio_state_v1';

function loadSavedState<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return (parsed[key] as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Purges legacy fake/catalog placeholder models (entries with no real filePath or non-LLM types)
 */
function sanitizeLoadedModels(raw: unknown): LocalModel[] {
  if (!Array.isArray(raw)) return INITIAL_MODELS;
  return (raw as LocalModel[]).filter(
    (m) =>
      Boolean(m) &&
      typeof m.filePath === 'string' &&
      m.filePath.trim().length > 0 &&
      ['llm', 'image', 'lora', 'vae', 'encoder'].includes(m.category) &&
      /\.(gguf|litertlm|task|safetensors|ckpt)$/i.test(m.fileName || '')
  );
}

function createInitialSessionForChar(card: CharacterCard, existingMessages?: ChatMessage[]): ChatSession {
  const msgs: ChatMessage[] =
    existingMessages && existingMessages.length > 0
      ? existingMessages
      : [
          {
            id: `init-${card.id}-${Date.now()}`,
            role: 'assistant',
            content: card.firstMessage,
            createdAt: '시작',
            greetingIndex: 0,
          },
        ];
  return {
    id: `session-${card.id}-1`,
    name: '기본 채팅 #1',
    updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    messages: msgs,
    authorNote: '',
    authorNoteDepth: 2,
    memorySummary: '',
    firstMessageDisabled: false,
    scriptState: card.risuVars ? { ...card.risuVars } : {},
  };
}

function buildInitialSessionsMap(
  chars: CharacterCard[],
  legacyMessages?: Record<string, ChatMessage[]>
): Record<string, ChatSession[]> {
  const map: Record<string, ChatSession[]> = {};
  for (const c of chars) {
    map[c.id] = [createInitialSessionForChar(c, legacyMessages?.[c.id])];
  }
  return map;
}

const APP_TITLES: Record<AppTab, string> = {
  home: '코라 스튜디오',
  risu: 'RisuAI',
  chat: 'Kora 라이트 채팅',
  image: '이미지 생성',
  models: '로컬 모델',
  settings: 'API · 설정',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const tabStackRef = useRef<AppTab[]>(['home']);
  const activeTabRef = useRef<AppTab>('home');
  activeTabRef.current = activeTab;

  const navigateToTab = useCallback((nextTab: AppTab) => {
    setActiveTab((prev) => {
      if (prev === nextTab) return prev;
      if (nextTab === 'home') {
        tabStackRef.current = ['home'];
      } else {
        const stack = tabStackRef.current;
        if (stack[stack.length - 1] !== nextTab) {
          tabStackRef.current = [...stack, nextTab];
        }
      }
      try {
        window.history.pushState({ koraTab: nextTab }, '');
      } catch {
        // Ignore history state restrictions in sandboxed frames
      }
      return nextTab;
    });
  }, []);

  const stepBackNavigation = useCallback((): 'handled' | 'exit' => {
    // 1. Close topmost open modal / drawer / lightbox / inline editor first
    if (consumeTopOverlayBackHandler()) {
      return 'handled';
    }
    // 2. Step back through mini-app history stack (`settings` -> `chat` -> `home`)
    const stack = tabStackRef.current;
    if (stack.length > 1) {
      const nextStack = stack.slice(0, -1);
      const target = nextStack[nextStack.length - 1] || 'home';
      tabStackRef.current = nextStack;
      setActiveTab(target);
      return 'handled';
    }
    if (activeTabRef.current !== 'home') {
      tabStackRef.current = ['home'];
      setActiveTab('home');
      return 'handled';
    }
    // 3. Already at root Home Launcher with zero overlays open
    return 'exit';
  }, []);

  // Register native Android back bridge (`MainActivity.java` OnBackPressedCallback) + browser popstate
  useEffect(() => {
    window.__koraHandleBack = () => stepBackNavigation();
    const onPopState = () => {
      const res = stepBackNavigation();
      if (res === 'handled') {
        try {
          window.history.pushState({ koraTab: activeTabRef.current }, '');
        } catch {
          // Ignore
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      delete window.__koraHandleBack;
    };
  }, [stepBackNavigation]);

  const [characters, setCharacters] = useState<CharacterCard[]>(() =>
    loadSavedState('characters', INITIAL_CHARACTERS)
  );
  const [activeCharId, setActiveCharId] = useState<string>(() =>
    loadSavedState('activeCharId', INITIAL_CHARACTERS[0].id)
  );
  const [presets, setPresets] = useState<RisuPreset[]>(() =>
    loadSavedState('presets', INITIAL_PRESETS)
  );
  const [activePresetId, setActivePresetId] = useState<string>(() =>
    loadSavedState('activePresetId', INITIAL_PRESETS[0].id)
  );

  // Multi-session state per character (seamlessly migrates legacy `messagesByChar` on upgrade)
  const [sessionsByChar, setSessionsByChar] = useState<Record<string, ChatSession[]>>(() => {
    const savedChars = loadSavedState('characters', INITIAL_CHARACTERS);
    const legacyMsgs = loadSavedState<Record<string, ChatMessage[]> | undefined>(
      'messagesByChar',
      undefined
    );
    const savedSessions = loadSavedState<Record<string, ChatSession[]> | undefined>(
      'sessionsByChar',
      undefined
    );
    if (savedSessions && Object.keys(savedSessions).length > 0) {
      const merged: Record<string, ChatSession[]> = { ...savedSessions };
      for (const c of savedChars) {
        if (!merged[c.id] || merged[c.id].length === 0) {
          merged[c.id] = [createInitialSessionForChar(c, legacyMsgs?.[c.id])];
        }
      }
      return merged;
    }
    return buildInitialSessionsMap(savedChars, legacyMsgs);
  });

  const [activeSessionByChar, setActiveSessionByChar] = useState<Record<string, string>>(() =>
    loadSavedState('activeSessionByChar', {})
  );

  const [personas, setPersonas] = useState<UserPersona[]>(() =>
    loadSavedState<UserPersona[]>('personas', [
      {
        id: 'persona-default',
        name: '사용자',
        memo: '기본 프로필',
        description: '',
        updatedAt: '기본값',
      },
    ])
  );
  const [activePersonaId, setActivePersonaId] = useState<string>(() =>
    loadSavedState('activePersonaId', 'persona-default')
  );
  const [models, setModels] = useState<LocalModel[]>(() =>
    sanitizeLoadedModels(loadSavedState<unknown>('models', INITIAL_MODELS))
  );

  const [settings, setSettings] = useState<EngineSettings>(() => {
    const saved = loadSavedState<Partial<EngineSettings>>('settings', {});
    const remember = saved.rememberTokens ?? DEFAULT_ENGINE_SETTINGS.rememberTokens;
    const syncTokens = remember ? loadTokensSyncFallback() : null;

    let llmModelName = saved.llmModelName ?? DEFAULT_ENGINE_SETTINGS.llmModelName;
    let llmBaseUrl = saved.llmBaseUrl ?? DEFAULT_ENGINE_SETTINGS.llmBaseUrl;
    if (
      llmModelName === 'qwen3-4b-instruct-q4_k_m.gguf' &&
      (!llmBaseUrl || llmBaseUrl.includes('127.0.0.1:8080'))
    ) {
      llmModelName = '';
      if (llmBaseUrl.includes('127.0.0.1:8080')) {
        llmBaseUrl = '';
      }
    }

    return {
      ...DEFAULT_ENGINE_SETTINGS,
      ...saved,
      llmBaseUrl,
      llmModelName,
      rememberTokens: remember,
      llmAccessToken: syncTokens?.llmAccessToken || '',
      nightmareAccessToken: syncTokens?.nightmareAccessToken || '',
      imageAccessToken: syncTokens?.imageAccessToken || '',
      novelAiAccessToken: syncTokens?.novelAiAccessToken || '',
      forgeAccessToken: syncTokens?.forgeAccessToken || '',
      comfyAccessToken: syncTokens?.comfyAccessToken || '',
      customImageAccessToken: syncTokens?.customImageAccessToken || '',
      hfToken: syncTokens?.hfToken || '',
      civitaiToken: syncTokens?.civitaiToken || '',
    };
  });
  const [vaultReady, setVaultReady] = useState(false);

  // Hydrate full-resolution CharX/PNG/.risum assets & avatars from IndexedDB on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const storedMap = await loadAllCharAssetsFromIdb();
      if (!active || Object.keys(storedMap).length === 0) return;
      setCharacters((prev) =>
        prev.map((c) => {
          const media = storedMap[c.id];
          if (!media) return c;
          return {
            ...c,
            avatar: media.avatar || c.avatar,
            assets: media.assets.length > 0 ? media.assets : c.assets,
          };
        })
      );
    })();
    return () => {
      active = false;
    };
  }, []);

  // Load saved tokens from on-device vault on startup
  useEffect(() => {
    let active = true;
    (async () => {
      if (settings.rememberTokens) {
        const stored = await loadTokensFromDevice();
        if (active && stored) {
          setSettings((prev) => ({
            ...prev,
            llmAccessToken: prev.llmAccessToken || stored.llmAccessToken || '',
            nightmareAccessToken:
              prev.nightmareAccessToken || stored.nightmareAccessToken || '',
            imageAccessToken: prev.imageAccessToken || stored.imageAccessToken || '',
            novelAiAccessToken: prev.novelAiAccessToken || stored.novelAiAccessToken || '',
            forgeAccessToken: prev.forgeAccessToken || stored.forgeAccessToken || '',
            comfyAccessToken: prev.comfyAccessToken || stored.comfyAccessToken || '',
            customImageAccessToken:
              prev.customImageAccessToken || stored.customImageAccessToken || '',
            hfToken: prev.hfToken || stored.hfToken || '',
            civitaiToken: prev.civitaiToken || stored.civitaiToken || '',
          }));
        }
      }
      if (active) setVaultReady(true);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist or wipe tokens whenever they change
  useEffect(() => {
    if (!vaultReady) return;
    if (settings.rememberTokens) {
      void saveTokensToDevice({
        llmAccessToken: settings.llmAccessToken,
        nightmareAccessToken: settings.nightmareAccessToken,
        imageAccessToken: settings.imageAccessToken,
        novelAiAccessToken: settings.novelAiAccessToken,
        forgeAccessToken: settings.forgeAccessToken,
        comfyAccessToken: settings.comfyAccessToken,
        customImageAccessToken: settings.customImageAccessToken,
        hfToken: settings.hfToken,
        civitaiToken: settings.civitaiToken,
      });
    } else {
      void clearTokensFromDevice();
    }
  }, [
    vaultReady,
    settings.rememberTokens,
    settings.llmAccessToken,
    settings.nightmareAccessToken,
    settings.imageAccessToken,
    settings.novelAiAccessToken,
    settings.forgeAccessToken,
    settings.comfyAccessToken,
    settings.customImageAccessToken,
    settings.hfToken,
    settings.civitaiToken,
  ]);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Auto-save to localStorage (strip volatile API tokens for safety)
  useEffect(() => {
    try {
      const sanitizedSettings: EngineSettings = {
        ...settings,
        llmAccessToken: '',
        nightmareAccessToken: '',
        imageAccessToken: '',
        novelAiAccessToken: '',
        forgeAccessToken: '',
        comfyAccessToken: '',
        customImageAccessToken: '',
        hfToken: '',
        civitaiToken: '',
      };
      const compactCharacters = characters.map((c) => ({
        ...c,
        avatar: c.avatar.length > 220_000 ? '' : c.avatar,
        assets: c.assets
          .filter((a) => !a.dataUrl.startsWith('blob:') && a.dataUrl.length <= 50_000)
          .slice(0, 20),
      }));
      const payload = {
        characters: compactCharacters,
        activeCharId,
        presets,
        activePresetId,
        personas,
        activePersonaId,
        sessionsByChar,
        activeSessionByChar,
        models,
        settings: sanitizedSettings,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota exceeded if huge data URLs are uploaded
    }
  }, [
    characters,
    activeCharId,
    presets,
    activePresetId,
    personas,
    activePersonaId,
    sessionsByChar,
    activeSessionByChar,
    models,
    settings,
  ]);

  const updateSettings = (patch: Partial<EngineSettings>) =>
    setSettings((prev) => ({ ...prev, ...patch }));

  const handleAddCharacter = (card: CharacterCard) => {
    setCharacters((prev) => [card, ...prev]);
    if (card.assets.length > 0 || card.avatar.length > 50_000) {
      void saveCharAssetsToIdb(card.id, card.assets, card.avatar);
    }
    const initSession = createInitialSessionForChar(card);
    setSessionsByChar((prev) => ({
      ...prev,
      [card.id]: [initSession],
    }));
    setActiveSessionByChar((prev) => ({
      ...prev,
      [card.id]: initSession.id,
    }));
  };

  const handleExportBackup = () => {
    const safeSettings: EngineSettings = {
      ...settings,
      llmAccessToken: '',
      nightmareAccessToken: '',
      imageAccessToken: '',
      novelAiAccessToken: '',
      forgeAccessToken: '',
      comfyAccessToken: '',
      customImageAccessToken: '',
      hfToken: '',
      civitaiToken: '',
    };
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            characters,
            presets,
            personas,
            activePersonaId,
            sessionsByChar,
            activeSessionByChar,
            models,
            settings: safeSettings,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kora-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (jsonText: string) => {
    try {
      const data = JSON.parse(jsonText) as Partial<{
        characters: CharacterCard[];
        presets: RisuPreset[];
        personas: UserPersona[];
        activePersonaId: string;
        sessionsByChar: Record<string, ChatSession[]>;
        activeSessionByChar: Record<string, string>;
        messagesByChar: Record<string, ChatMessage[]>;
        models: LocalModel[];
        settings: EngineSettings;
      }>;
      if (Array.isArray(data.characters) && data.characters.length > 0) {
        setCharacters(data.characters);
        setActiveCharId(data.characters[0].id);
      }
      if (Array.isArray(data.presets) && data.presets.length > 0) {
        setPresets(data.presets);
        setActivePresetId(data.presets[0].id);
      }
      if (Array.isArray(data.personas) && data.personas.length > 0) {
        setPersonas(data.personas);
        setActivePersonaId(data.activePersonaId || data.personas[0].id);
      }
      if (data.sessionsByChar) {
        setSessionsByChar(data.sessionsByChar);
        if (data.activeSessionByChar) setActiveSessionByChar(data.activeSessionByChar);
      } else if (data.messagesByChar && Array.isArray(data.characters)) {
        setSessionsByChar(buildInitialSessionsMap(data.characters, data.messagesByChar));
      }
      if (Array.isArray(data.models)) setModels(sanitizeLoadedModels(data.models));
      if (data.settings) {
        setSettings((prev) => ({
          ...prev,
          ...data.settings,
          llmAccessToken: prev.llmAccessToken,
          nightmareAccessToken: prev.nightmareAccessToken,
          imageAccessToken: prev.imageAccessToken,
          novelAiAccessToken: prev.novelAiAccessToken,
          forgeAccessToken: prev.forgeAccessToken,
          comfyAccessToken: prev.comfyAccessToken,
          customImageAccessToken: prev.customImageAccessToken,
          hfToken: prev.hfToken,
          civitaiToken: prev.civitaiToken,
        }));
      }
    } catch {
      // Ignore malformed JSON silently
    }
  };

  const totalMessages = Object.values(sessionsByChar).reduce(
    (sum, sessions) =>
      sum + sessions.reduce((s2, sess) => s2 + sess.messages.length, 0),
    0
  );

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'home', label: '홈' },
    { id: 'risu', label: 'RisuAI' },
    { id: 'image', label: '이미지 생성' },
    { id: 'chat', label: '라이트 채팅' },
    { id: 'models', label: '로컬 모델' },
    { id: 'settings', label: 'API · 설정' },
  ];

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0B0C0F] text-[#111318] dark:text-[#ECEFF4]">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-[52px] shrink-0 flex items-center justify-between gap-4 lg:gap-8 px-3 sm:px-4 lg:px-6 border-b border-slate-200 dark:border-[#1E222B] bg-white/95 dark:bg-[#101217]/95 backdrop-blur-md z-30">
        {/* Zone 1: Brand Wordmark (on Home) or Back + Mini-App Title (inside Mini-App) */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          {activeTab !== 'home' ? (
            <button
              type="button"
              onClick={() => stepBackNavigation()}
              className="min-h-[42px] px-2.5 -ml-1 rounded-lg flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1B1E25] transition-colors whitespace-nowrap shrink-0"
              aria-label="이전 화면으로 돌아가기"
            >
              <ArrowLeft className="w-4 h-4 text-[#3B9EFF]" />
              <span>{APP_TITLES[activeTab]}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigateToTab('home')}
              className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
            >
              코라 스튜디오
            </button>
          )}
        </div>

        {/* Zone 2: Desktop Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                  active
                    ? 'border-[#3B9EFF] text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action (Theme Switch) */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() =>
              updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            className="min-h-[40px] min-w-[40px] px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            aria-label="테마 전환"
          >
            {settings.theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">라이트</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden sm:inline">다크</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        {activeTab === 'home' && (
          <HomeLauncher
            characters={characters}
            activeCharId={activeCharId}
            models={models}
            settings={settings}
            onUpdateSettings={updateSettings}
            onOpenApp={navigateToTab}
          />
        )}

        {activeTab === 'risu' && (
          <RisuFullMiniApp
            settings={settings}
            models={models}
            onUpdateSettings={updateSettings}
            onOpenModelsApp={() => navigateToTab('models')}
            onOpenLiteChat={() => navigateToTab('chat')}
          />
        )}

        {activeTab === 'chat' && (
          <ChatWorkspace
            characters={characters}
            activeCharId={activeCharId}
            onSelectChar={setActiveCharId}
            onAddCharacter={handleAddCharacter}
            onUpdateCharacter={(card) => {
              setCharacters((prev) =>
                prev.map((c) => (c.id === card.id ? card : c))
              );
              if (card.assets.length > 0 || card.avatar.length > 50_000) {
                void saveCharAssetsToIdb(card.id, card.assets, card.avatar);
              }
            }}
            onDeleteCharacter={(id) => {
              void deleteCharAssetsFromIdb(id);
              setCharacters((prev) => {
                const next = prev.filter((c) => c.id !== id);
                if (activeCharId === id && next[0]) setActiveCharId(next[0].id);
                return next;
              });
            }}
            presets={presets}
            activePresetId={activePresetId}
            onSelectPreset={setActivePresetId}
            onAddPreset={(p) => setPresets((prev) => [p, ...prev])}
            onUpdatePreset={(p) =>
              setPresets((prev) => prev.map((x) => (x.id === p.id ? p : x)))
            }
            onDeletePreset={(id) => {
              setPresets((prev) => {
                const next = prev.filter((x) => x.id !== id);
                if (activePresetId === id && next[0]) setActivePresetId(next[0].id);
                return next;
              });
            }}
            sessionsByChar={sessionsByChar}
            activeSessionByChar={activeSessionByChar}
            onSelectSession={(charId, sessionId) =>
              setActiveSessionByChar((prev) => ({ ...prev, [charId]: sessionId }))
            }
            onUpdateSessions={(charId, nextSessions, nextActiveId) => {
              setSessionsByChar((prev) => ({ ...prev, [charId]: nextSessions }));
              if (nextActiveId) {
                setActiveSessionByChar((prev) => ({
                  ...prev,
                  [charId]: nextActiveId,
                }));
              }
            }}
            personas={personas}
            activePersonaId={activePersonaId}
            onSelectPersona={setActivePersonaId}
            onAddPersona={(p) => {
              setPersonas((prev) => [p, ...prev]);
              setActivePersonaId(p.id);
            }}
            onUpdatePersona={(p) =>
              setPersonas((prev) => prev.map((x) => (x.id === p.id ? p : x)))
            }
            onDeletePersona={(id) => {
              setPersonas((prev) => {
                const next = prev.filter((x) => x.id !== id);
                if (next.length === 0) {
                  const fallback: UserPersona = {
                    id: 'persona-default',
                    name: '사용자',
                    memo: '기본 프로필',
                    description: '',
                    updatedAt: '기본값',
                  };
                  setActivePersonaId(fallback.id);
                  return [fallback];
                }
                if (activePersonaId === id) setActivePersonaId(next[0].id);
                return next;
              });
            }}
            models={models}
            settings={settings}
            onUpdateSettings={updateSettings}
            onOpenModelsApp={() => navigateToTab('models')}
            onOpenSettingsApp={() => navigateToTab('settings')}
            onOpenImageStudio={() => navigateToTab('image')}
            onOpenFullRisu={() => navigateToTab('risu')}
          />
        )}

        {activeTab === 'image' && (
          <ImageStudioView
            settings={settings}
            models={models}
            characters={characters}
            activeCharId={activeCharId}
            onUpdateSettings={updateSettings}
            onSetCharacterAvatar={(charId, dataUrl) => {
              setCharacters((prev) =>
                prev.map((c) => {
                  if (c.id !== charId) return c;
                  const updated = { ...c, avatar: dataUrl };
                  void saveCharAssetsToIdb(c.id, updated.assets, updated.avatar);
                  return updated;
                })
              );
            }}
            onAddCharacterAsset={(charId, assetName, dataUrl) => {
              setCharacters((prev) =>
                prev.map((c) => {
                  if (c.id !== charId) return c;
                  const newAsset = {
                    id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    name: assetName,
                    type: 'emotion' as const,
                    ext: 'png',
                    dataUrl,
                  };
                  const nextAssets = [
                    ...c.assets.filter(
                      (a) => a.name.toLowerCase() !== assetName.toLowerCase()
                    ),
                    newAsset,
                  ];
                  const updated = { ...c, assets: nextAssets };
                  void saveCharAssetsToIdb(c.id, updated.assets, updated.avatar);
                  return updated;
                })
              );
            }}
            onOpenModelsApp={() => navigateToTab('models')}
            onOpenSettingsApp={() => navigateToTab('settings')}
            onAddModel={(m) => setModels((prev) => [m, ...prev])}
          />
        )}

        {activeTab === 'models' && (
          <LocalModelsView
            models={models}
            onAddModel={(m) => setModels((prev) => [m, ...prev])}
            onUpdateModel={(m) =>
              setModels((prev) => prev.map((x) => (x.id === m.id ? m : x)))
            }
            onDeleteModel={(id) =>
              setModels((prev) => prev.filter((x) => x.id !== id))
            }
            settings={settings}
            onUpdateSettings={updateSettings}
            onOpenChat={() => navigateToTab('chat')}
            onOpenImageStudio={() => navigateToTab('image')}
          />
        )}

        {activeTab === 'settings' && (
          <EngineSettingsView
            settings={settings}
            models={models}
            onUpdateSettings={updateSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onClearHistory={() => {
              const reset = buildInitialSessionsMap(characters);
              setSessionsByChar(reset);
            }}
            onClearSavedTokens={() => {
              void clearTokensFromDevice();
              updateSettings({
                llmAccessToken: '',
                nightmareAccessToken: '',
                imageAccessToken: '',
                novelAiAccessToken: '',
                forgeAccessToken: '',
                comfyAccessToken: '',
                customImageAccessToken: '',
                hfToken: '',
                civitaiToken: '',
              });
            }}
            messageCount={totalMessages}
            modelCount={models.length}
          />
        )}
      </main>
    </div>
  );
}
