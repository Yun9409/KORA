import React, { useEffect, useState } from 'react';
import {
  Box,
  Film,
  Image as ImageIcon,
  MessageSquare,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import type {
  AppTab,
  CharacterCard,
  ChatMessage,
  EngineSettings,
  GalleryItem,
  ImageGenConfig,
  LocalModel,
  MediaQueueJob,
  RisuPreset,
  UserPersona,
  VideoGenConfig,
  WorkflowNode,
} from './types/studio';
import {
  INITIAL_CHARACTERS,
  INITIAL_ENGINE_SETTINGS,
  INITIAL_IMAGE_CONFIG,
  INITIAL_MODELS,
  INITIAL_PRESETS,
  INITIAL_VIDEO_CONFIG,
  INITIAL_WORKFLOW_EDGES,
  INITIAL_WORKFLOW_NODES,
} from './data/defaults';
import { ChatWorkspace } from './components/ChatWorkspace';
import { MediaStudio } from './components/MediaStudio';
import { ModelHubAndQuantizer } from './components/ModelHubAndQuantizer';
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
import {
  clearGalleryFromIdb,
  deleteGalleryItemFromIdb,
  loadGalleryItemsFromIdb,
  saveGalleryItemToIdb,
} from './utils/galleryStore';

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

function buildInitialMessages(chars: CharacterCard[]): Record<string, ChatMessage[]> {
  const map: Record<string, ChatMessage[]> = {};
  for (const c of chars) {
    map[c.id] = [
      {
        id: `init-${c.id}`,
        role: 'assistant',
        content: c.firstMessage,
        createdAt: '시작',
        greetingIndex: 0,
      },
    ];
  }
  return map;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat');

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
  const [messagesByChar, setMessagesByChar] = useState<Record<string, ChatMessage[]>>(() =>
    loadSavedState('messagesByChar', buildInitialMessages(INITIAL_CHARACTERS))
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
    loadSavedState('models', INITIAL_MODELS)
  );
  const [imageConfig, setImageConfig] = useState<ImageGenConfig>(() => {
    const saved = loadSavedState<Partial<ImageGenConfig>>('imageConfig', {});
    return {
      ...INITIAL_IMAGE_CONFIG,
      ...saved,
      ditComponents: {
        ...INITIAL_IMAGE_CONFIG.ditComponents,
        ...(saved.ditComponents || {}),
      },
    };
  });
  const [videoConfig, setVideoConfig] = useState<VideoGenConfig>(() => {
    const saved = loadSavedState<Partial<VideoGenConfig>>('videoConfig', {});
    return {
      ...INITIAL_VIDEO_CONFIG,
      ...saved,
      ditComponents: {
        ...INITIAL_VIDEO_CONFIG.ditComponents,
        ...(saved.ditComponents || {}),
      },
    };
  });
  const [workflowNodes, setWorkflowNodes] = useState<WorkflowNode[]>(() =>
    loadSavedState('workflowNodes', INITIAL_WORKFLOW_NODES)
  );
  const [queue, setQueue] = useState<MediaQueueJob[]>([]);
  const [galleryItems, setGalleryItems] = useState<GalleryItem[]>([]);
  const [settings, setSettings] = useState<EngineSettings>(() => {
    const saved = loadSavedState<Partial<EngineSettings>>('settings', {});
    const remember = saved.rememberTokens ?? INITIAL_ENGINE_SETTINGS.rememberTokens;
    const syncTokens = remember ? loadTokensSyncFallback() : null;
    return {
      ...INITIAL_ENGINE_SETTINGS,
      ...saved,
      bigMoe: {
        ...INITIAL_ENGINE_SETTINGS.bigMoe,
        ...(saved.bigMoe || {}),
      },
      llmAccessToken: syncTokens?.llmAccessToken || '',
      forgeAccessToken: syncTokens?.forgeAccessToken || '',
      comfyAccessToken: syncTokens?.comfyAccessToken || '',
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

  // Hydrate Unified Gallery items (generated images & videos) from IndexedDB on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const saved = await loadGalleryItemsFromIdb();
      if (active && saved.length > 0) {
        setGalleryItems(saved);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Load saved tokens from encrypted on-device IndexedDB vault on startup
  useEffect(() => {
    let active = true;
    (async () => {
      if (settings.rememberTokens) {
        const stored = await loadTokensFromDevice();
        if (active && stored) {
          setSettings((prev) => ({
            ...prev,
            llmAccessToken: prev.llmAccessToken || stored.llmAccessToken || '',
            forgeAccessToken: prev.forgeAccessToken || stored.forgeAccessToken || '',
            comfyAccessToken: prev.comfyAccessToken || stored.comfyAccessToken || '',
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
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist or wipe tokens in encrypted IndexedDB vault whenever they change
  useEffect(() => {
    if (!vaultReady) return;
    if (settings.rememberTokens) {
      void saveTokensToDevice({
        llmAccessToken: settings.llmAccessToken,
        forgeAccessToken: settings.forgeAccessToken,
        comfyAccessToken: settings.comfyAccessToken,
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
    settings.forgeAccessToken,
    settings.comfyAccessToken,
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

  // Auto-save to localStorage (strip volatile third-party tokens for safety)
  useEffect(() => {
    try {
      const sanitizedSettings: EngineSettings = {
        ...settings,
        llmAccessToken: '',
        forgeAccessToken: '',
        comfyAccessToken: '',
        hfToken: '',
        civitaiToken: '',
      };
      // Trim huge embedded CharX asset binaries (>50KB) when persisting to 5MB localStorage
      // while keeping all full-res assets alive in React session memory.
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
        messagesByChar,
        models,
        imageConfig,
        videoConfig,
        workflowNodes,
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
    messagesByChar,
    models,
    imageConfig,
    videoConfig,
    workflowNodes,
    settings,
  ]);

  const updateSettings = (patch: Partial<EngineSettings>) =>
    setSettings((prev) => ({ ...prev, ...patch }));

  const handleAddCharacter = (card: CharacterCard) => {
    setCharacters((prev) => [card, ...prev]);
    if (card.assets.length > 0 || card.avatar.length > 50_000) {
      void saveCharAssetsToIdb(card.id, card.assets, card.avatar);
    }
    setMessagesByChar((prev) => ({
      ...prev,
      [card.id]: [
        {
          id: `init-${card.id}`,
          role: 'assistant',
          content: card.firstMessage,
          createdAt: '시작',
          greetingIndex: 0,
        },
      ],
    }));
  };

  const handleExportBackup = () => {
    const safeSettings: EngineSettings = {
      ...settings,
      llmAccessToken: '',
      forgeAccessToken: '',
      comfyAccessToken: '',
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
            messagesByChar,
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
      if (data.messagesByChar) setMessagesByChar(data.messagesByChar);
      if (Array.isArray(data.models)) setModels(data.models);
      if (data.settings) setSettings((prev) => ({ ...prev, ...data.settings }));
    } catch {
      // Ignore malformed JSON silently
    }
  };

  const totalMessages = Object.values(messagesByChar).reduce(
    (sum, list) => sum + list.length,
    0
  );

  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'chat', label: '채팅', icon: MessageSquare },
    { id: 'image', label: '이미지', icon: ImageIcon },
    { id: 'video', label: '비디오', icon: Film },
    { id: 'models', label: '모델 · 허브', icon: Box },
    { id: 'settings', label: '설정', icon: Settings },
  ];

  return (
    <div className="flex flex-col h-[100dvh] w-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0B0C0F] text-[#111318] dark:text-[#ECEFF4]">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-[52px] shrink-0 flex items-center justify-between gap-8 px-4 lg:px-6 border-b border-slate-200 dark:border-[#1E222B] bg-white/95 dark:bg-[#101217]/95 backdrop-blur-md z-30">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          코라 스튜디오
        </button>

        {/* Zone 2: Desktop Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-6">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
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

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() =>
              updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            className="min-h-[38px] min-w-[38px] px-3 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#171A21] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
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
      <main className="flex-1 flex min-h-0 overflow-hidden pb-[68px] md:pb-0">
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
            messagesByChar={messagesByChar}
            onUpdateMessages={(charId, msgs) =>
              setMessagesByChar((prev) => ({ ...prev, [charId]: msgs }))
            }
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
            onSendPromptToImageStudio={(prompt) => {
              setImageConfig((prev) => ({ ...prev, prompt }));
              setActiveTab('image');
            }}
          />
        )}

        {(activeTab === 'image' || activeTab === 'video') && (
          <MediaStudio
            mode={activeTab}
            models={models}
            imageConfig={imageConfig}
            videoConfig={videoConfig}
            onUpdateImageConfig={(patch) =>
              setImageConfig((prev) => ({ ...prev, ...patch }))
            }
            onUpdateVideoConfig={(patch) =>
              setVideoConfig((prev) => ({ ...prev, ...patch }))
            }
            nodes={workflowNodes}
            edges={INITIAL_WORKFLOW_EDGES}
            onUpdateNodes={setWorkflowNodes}
            queue={queue}
            onAddQueueJob={(job) => setQueue((prev) => [job, ...prev])}
            onUpdateQueueJob={(id, patch) =>
              setQueue((prev) =>
                prev.map((j) => (j.id === id ? { ...j, ...patch } : j))
              )
            }
            onClearQueue={() => setQueue([])}
            galleryItems={galleryItems}
            onAddGalleryItem={(item) => {
              setGalleryItems((prev) => [item, ...prev.filter((x) => x.id !== item.id)]);
              void saveGalleryItemToIdb(item);
            }}
            onToggleGalleryFavorite={(id) => {
              setGalleryItems((prev) =>
                prev.map((item) => {
                  if (item.id !== id) return item;
                  const updated = { ...item, favorite: !item.favorite };
                  void saveGalleryItemToIdb(updated);
                  return updated;
                })
              );
            }}
            onDeleteGalleryItem={(id) => {
              setGalleryItems((prev) => prev.filter((item) => item.id !== id));
              void deleteGalleryItemFromIdb(id);
            }}
            onClearGallery={() => {
              setGalleryItems([]);
              void clearGalleryFromIdb();
            }}
            settings={settings}
            onUpdateSettings={updateSettings}
            onSwitchToVideoWithImage={(dataUrl) => {
              setVideoConfig((prev) => ({
                ...prev,
                mode: 'i2v',
                sourceImageDataUrl: dataUrl,
              }));
              setActiveTab('video');
            }}
            onUpdateModel={(m) =>
              setModels((prev) => prev.map((x) => (x.id === m.id ? m : x)))
            }
            onOpenModelsTab={() => setActiveTab('models')}
          />
        )}

        {activeTab === 'models' && (
          <ModelHubAndQuantizer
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
          />
        )}

        {activeTab === 'settings' && (
          <EngineSettingsView
            settings={settings}
            onUpdateSettings={updateSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onClearHistory={() => setMessagesByChar(buildInitialMessages(characters))}
            onClearCache={() => setQueue([])}
            messageCount={totalMessages}
            modelCount={models.length}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Navigation Bar (Android APK / Touch ergonomics, <=15% cap) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[64px] bg-white/95 dark:bg-[#101217]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#1E222B] grid grid-cols-5 items-center pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[48px] px-1 flex flex-col items-center justify-center gap-1 transition-colors ${
                active
                  ? 'text-[#3B9EFF]'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[11px] font-medium leading-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
