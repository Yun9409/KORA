import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Images,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { EngineSettings, GeneratedImageItem } from '../types/studio';
import {
  exportActiveKoreanTagCsv,
  loadActiveKoreanTagDictionary,
  loadActiveKoreanTagDictionaryAsync,
  searchKoreanTags,
  type KoreanTagEntry,
} from '../data/koreanTagCsv';
import { normalizeUrl } from '../utils/localBackends';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import {
  idbGetMany,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';

interface WebUiBrowserPanelProps {
  settings: EngineSettings;
  gallery: GeneratedImageItem[];
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onSyncUnifiedGallery: () => Promise<number>;
  onSelectGalleryImage: (item: GeneratedImageItem) => void;
}

type EndpointPreset = 'comfyui' | 'forge' | 'custom';

interface SavedBookmark {
  id: string;
  label: string;
  url: string;
}

const BOOKMARKS_KEY = 'kora_webui_bookmarks_v1';

function loadBookmarks(): SavedBookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const WebUiBrowserPanel: React.FC<WebUiBrowserPanelProps> = ({
  settings,
  gallery,
  onUpdateSettings,
  onSyncUnifiedGallery,
  onSelectGalleryImage,
}) => {
  const isNative = isNativeAndroidApp();
  const initialPreset: EndpointPreset =
    settings.imageBackend === 'forge'
      ? 'forge'
      : settings.imageBackend === 'custom_api' && settings.customImageApiUrl.trim()
        ? 'custom'
        : 'comfyui';

  const [preset, setPreset] = useState<EndpointPreset>(initialPreset);
  const [urlInput, setUrlInput] = useState<string>(() => {
    if (initialPreset === 'forge') return settings.forgeBaseUrl || 'http://127.0.0.1:7860';
    if (initialPreset === 'custom') return settings.customImageApiUrl || '';
    return settings.comfyBaseUrl || 'http://127.0.0.1:8188';
  });
  const [activeUrl, setActiveUrl] = useState<string>(() =>
    normalizeUrl(
      initialPreset === 'forge'
        ? settings.forgeBaseUrl || 'http://127.0.0.1:7860'
        : initialPreset === 'custom'
          ? settings.customImageApiUrl || ''
          : settings.comfyBaseUrl || 'http://127.0.0.1:8188'
    )
  );
  const [iframeKey, setIframeKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(true);
  const [autoDownloadGallery, setAutoDownloadGallery] = useState(true);
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>(() => loadBookmarks());
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [syncingGallery, setSyncingGallery] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick Korean CSV tag helper so user can search Korean tags and copy into ComfyUI / Forge WebUI
  const [showTagHelper, setShowTagHelper] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [copiedTagBar, setCopiedTagBar] = useState(false);
  const [tagEntries, setTagEntries] = useState<KoreanTagEntry[]>(
    () => loadActiveKoreanTagDictionary().entries
  );

  useEffect(() => {
    let active = true;
    void Promise.all([
      idbGetMany([PERSIST_KEYS.WEBUI_BOOKMARKS, PERSIST_KEYS.WEBUI_PREFS]),
      loadActiveKoreanTagDictionaryAsync(),
    ]).then(([stored, dict]) => {
      if (!active) return;
      const savedBm = stored[PERSIST_KEYS.WEBUI_BOOKMARKS];
      if (Array.isArray(savedBm) && savedBm.length > 0) {
        setBookmarks(savedBm as SavedBookmark[]);
      }
      const savedPrefs = stored[PERSIST_KEYS.WEBUI_PREFS] as
        | { desktopMode?: boolean; autoDownloadGallery?: boolean }
        | undefined;
      if (savedPrefs) {
        if (typeof savedPrefs.desktopMode === 'boolean') {
          setDesktopMode(savedPrefs.desktopMode);
        }
        if (typeof savedPrefs.autoDownloadGallery === 'boolean') {
          setAutoDownloadGallery(savedPrefs.autoDownloadGallery);
        }
      }
      setTagEntries(dict.entries);
      setPrefsHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!prefsHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.WEBUI_PREFS, {
      desktopMode,
      autoDownloadGallery,
    });
  }, [desktopMode, autoDownloadGallery, prefsHydrated]);

  const tagMatches = useMemo(() => {
    if (!tagQuery.trim()) return [];
    return searchKoreanTags(tagEntries, tagQuery, 10);
  }, [tagEntries, tagQuery]);

  const recentGallery = useMemo(() => gallery.slice(0, 8), [gallery]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const saveBookmarksList = (next: SavedBookmark[]) => {
    setBookmarks(next);
    schedulePersistedWrite(PERSIST_KEYS.WEBUI_BOOKMARKS, next);
    try {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
    } catch {
      // IndexedDB holds the unlimited primary copy
    }
  };

  const handleAddBookmark = () => {
    const normalized = normalizeUrl(urlInput);
    if (!normalized) return;
    if (bookmarks.some((b) => b.url === normalized)) {
      setNotice('이미 북마크에 등록된 주소입니다.');
      return;
    }
    const host = normalized.replace(/^https?:\/\//, '').split('/')[0] || normalized;
    const next: SavedBookmark = {
      id: `bm-${Date.now()}`,
      label: host,
      url: normalized,
    };
    saveBookmarksList([next, ...bookmarks]);
    setNotice(`AI 엔드포인트 북마크 저장됨: ${host}`);
  };

  const handleRemoveBookmark = (id: string) => {
    saveBookmarksList(bookmarks.filter((b) => b.id !== id));
  };

  const handleSelectPreset = (next: EndpointPreset) => {
    setPreset(next);
    setErrorMsg(null);
    const target =
      next === 'comfyui'
        ? settings.comfyBaseUrl || 'http://127.0.0.1:8188'
        : next === 'forge'
          ? settings.forgeBaseUrl || 'http://127.0.0.1:7860'
          : settings.customImageApiUrl || 'http://192.168.0.10:8188';
    setUrlInput(target);
    const normalized = normalizeUrl(target);
    setActiveUrl(normalized);
    setIframeKey((k) => k + 1);
  };

  const handleNavigate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);
    const normalized = normalizeUrl(urlInput);
    if (!normalized) {
      setErrorMsg('접속할 ComfyUI 또는 Forge Neo 주소를 입력해 주세요.');
      return;
    }
    setUrlInput(normalized);
    setActiveUrl(normalized);
    setIframeKey((k) => k + 1);

    if (preset === 'comfyui') {
      onUpdateSettings({ comfyBaseUrl: normalized });
    } else if (preset === 'forge') {
      onUpdateSettings({ forgeBaseUrl: normalized });
    } else if (preset === 'custom') {
      onUpdateSettings({ customImageApiUrl: normalized });
    }
  };

  const handleOpenNativeBrowser = async () => {
    setErrorMsg(null);
    const normalized = normalizeUrl(urlInput || activeUrl);
    if (!normalized) {
      setErrorMsg('접속할 엔드포인트 주소를 입력해 주세요.');
      return;
    }
    if (preset === 'comfyui') onUpdateSettings({ comfyBaseUrl: normalized });
    else if (preset === 'forge') onUpdateSettings({ forgeBaseUrl: normalized });

    if (!isNative) {
      setActiveUrl(normalized);
      setIframeKey((k) => k + 1);
      setFullscreen(true);
      setNotice('웹 미리보기에서는 내장 프레임 전체화면으로 열었습니다.');
      return;
    }

    try {
      const csvText = exportActiveKoreanTagCsv(tagEntries);
      await KoraOnDevice.openWebUiBrowser({
        url: normalized,
        title:
          preset === 'comfyui'
            ? 'ComfyUI 웹UI'
            : preset === 'forge'
              ? 'Forge Neo 웹UI'
              : 'AI 엔드포인트 웹UI',
        desktopMode,
        autoCapture: autoDownloadGallery,
        comfyUrl: settings.comfyBaseUrl || 'http://127.0.0.1:8188',
        forgeUrl: settings.forgeBaseUrl || 'http://127.0.0.1:7860',
        customUrl: settings.customImageApiUrl || '',
        koreanCsv: csvText,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '앱 내 AI 전용 브라우저를 열 수 없습니다.'
      );
    }
  };

  const handleManualSyncGallery = async () => {
    setSyncingGallery(true);
    try {
      const added = await onSyncUnifiedGallery();
      setNotice(
        added > 0
          ? `원본 결과물 ${added}장을 코라 통합 갤러리로 가져왔습니다.`
          : '모든 웹UI 다운로드 결과물이 이미 코라 통합 갤러리에 동기화되어 있습니다.'
      );
    } finally {
      setSyncingGallery(false);
    }
  };

  const handleAppendTag = (tag: string) => {
    setTagDraft((prev) => {
      const clean = prev.trim();
      if (!clean) return tag;
      return clean.endsWith(',') ? `${clean} ${tag}` : `${clean}, ${tag}`;
    });
    setTagQuery('');
  };

  const handleCopyTagDraft = async () => {
    const text = tagDraft.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTagBar(true);
      window.setTimeout(() => setCopiedTagBar(false), 1800);
    } catch {
      setNotice('클립보드 복사에 실패했습니다. 텍스트를 길게 눌러 복사해 주세요.');
    }
  };

  return (
    <div
      className={
        fullscreen
          ? 'kora-studio-canvas fixed inset-0 z-50 flex flex-col pt-[max(0.5rem,var(--safe-top))] pb-[max(0.5rem,var(--safe-bottom))] px-2 sm:px-3 gap-2.5'
          : 'space-y-3'
      }
    >
      {/* AI-Specialized Browser Control Card */}
      <section className="kora-surface rounded-2xl p-3.5 space-y-3">
        {/* Preset + AI Mode Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'comfyui', label: 'ComfyUI' },
                { id: 'forge', label: 'Forge Neo' },
                { id: 'custom', label: '커스텀 주소' },
              ] as const
            ).map((p) => {
              const selected = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap ${
                    selected
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setAutoDownloadGallery((v) => !v)}
              className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                autoDownloadGallery
                  ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  : 'border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-slate-500 dark:text-slate-400'
              }`}
              title="생성 완료된 원본 이미지를 코라 통합 갤러리로 자동 다운로드"
            >
              <Download className="w-3.5 h-3.5" />
              {autoDownloadGallery ? '결과물 자동저장 ON' : '결과물 자동저장 OFF'}
            </button>

            <button
              type="button"
              onClick={() => setShowTagHelper((v) => !v)}
              className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                showTagHelper
                  ? 'border-[#3B9EFF] bg-[#3B9EFF]/12 text-[#3B9EFF]'
                  : 'border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-slate-600 dark:text-slate-300'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              한국어 태그
            </button>

            <button
              type="button"
              onClick={() => setDesktopMode((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center gap-1 whitespace-nowrap"
              title="네이티브 AI 브라우저 PC/모바일 화면 비율 전환"
            >
              {desktopMode ? (
                <Monitor className="w-3.5 h-3.5 text-[#3B9EFF]" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 text-[#3B9EFF]" />
              )}
              {desktopMode ? 'PC 화면' : '모바일'}
            </button>

            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center justify-center"
              aria-label={fullscreen ? '전체화면 종료' : '전체화면'}
            >
              {fullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Address Bar + Bookmark + Native AI Browser CTA */}
        <form onSubmit={handleNavigate} className="flex flex-col sm:flex-row gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                inputMode="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="100.119.78.6:8188 또는 도메인 (http/https 생략 가능)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full h-11 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
            </div>
            <button
              type="submit"
              className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-100 dark:bg-[#1E2330] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#3B9EFF] whitespace-nowrap shrink-0"
            >
              접속
            </button>
            <button
              type="button"
              onClick={handleAddBookmark}
              className="h-11 w-11 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] hover:text-[#3B9EFF] flex items-center justify-center shrink-0"
              aria-label="현재 주소 북마크 저장"
              title="현재 주소 북마크 저장"
            >
              <BookmarkPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              className="h-11 w-11 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-slate-600 dark:text-slate-300 hover:border-[#3B9EFF] flex items-center justify-center shrink-0"
              aria-label="새로고침"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleOpenNativeBrowser()}
            className="h-11 px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2B8EF0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            AI 전용 브라우저로 열기 (원본 자동저장)
          </button>
        </form>

        {/* Saved Endpoint Bookmarks */}
        {bookmarks.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                className="flex items-center rounded-lg border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] overflow-hidden shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput(bm.url);
                    setActiveUrl(bm.url);
                    setIframeKey((k) => k + 1);
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:text-[#3B9EFF]"
                >
                  {bm.label}
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveBookmark(bm.id)}
                  className="px-1.5 py-1.5 text-slate-400 hover:text-rose-500"
                  aria-label="북마크 삭제"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* AI Browser Capability Info Strip */}
        <div className="rounded-xl bg-slate-50 dark:bg-[#171B24] border border-slate-200/70 dark:border-[#232836] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          생성 완료된 원본 이미지를 <strong>코라 통합 갤러리</strong>와{' '}
          <span className="font-mono">Download/KoraStudio</span>에 자동 저장합니다. 프로토콜 없이 IP:포트나 도메인만 입력해도 자동 연결됩니다.
        </div>

        {/* Optional Quick Korean CSV Tag Copy Bar */}
        {showTagHelper && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-[#1E222B] space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tagQuery}
                onChange={(e) => setTagQuery(e.target.value)}
                placeholder="한국어로 태그 검색 (예: 긴머리, 파란눈, 교복, 노을, 홍조)..."
                className="flex-1 h-10 px-3 rounded-xl border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#3B9EFF]"
              />
              <button
                type="button"
                disabled={!tagDraft.trim()}
                onClick={() => void handleCopyTagDraft()}
                className="h-10 px-3 rounded-xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 text-[#3B9EFF] text-xs font-semibold flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
              >
                {copiedTagBar ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedTagBar ? '복사됨' : '조합 복사'}
              </button>
            </div>
            {tagMatches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagMatches.map((entry) => (
                  <button
                    key={entry.tag}
                    type="button"
                    onClick={() => handleAppendTag(entry.tag)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#1A1E28] hover:border-[#3B9EFF] text-xs flex items-center gap-1.5 transition-colors"
                  >
                    <span className="font-mono text-[#3B9EFF] font-medium">{entry.tag}</span>
                    {entry.ko && (
                      <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                        {entry.ko}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {tagDraft && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  className="flex-1 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#242834] bg-slate-50 dark:bg-[#191C24] text-xs font-mono text-slate-800 dark:text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => setTagDraft('')}
                  className="text-xs text-slate-400 hover:text-rose-500 px-2"
                >
                  지우기
                </button>
              </div>
            )}
          </div>
        )}

        {notice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}
        {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
      </section>

      {/* Live Unified Gallery Quick Strip (shows images auto-saved from AI Browser & all backends) */}
      {!fullscreen && (
        <section className="rounded-2xl border border-slate-200/90 dark:border-[#1E222C] bg-white dark:bg-[#14171F] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <Images className="w-4 h-4 text-[#3B9EFF]" />
              <span>코라 통합 갤러리 ({gallery.length}장)</span>
            </div>
            {isNative && (
              <button
                type="button"
                disabled={syncingGallery}
                onClick={() => void handleManualSyncGallery()}
                className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-[#262B36] bg-slate-50 dark:bg-[#191C24] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#3B9EFF] flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 text-[#3B9EFF] ${syncingGallery ? 'animate-spin' : ''}`} />
                결과물 동기화
              </button>
            )}
          </div>
          {recentGallery.length > 0 ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {recentGallery.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectGalleryImage(item)}
                  className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-[#242834] hover:border-[#3B9EFF] shrink-0 bg-slate-100 dark:bg-[#0D0F14]"
                  title={`${item.model} · ${item.width}×${item.height}`}
                >
                  <img
                    src={item.dataUrl}
                    alt={item.prompt}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              AI 전용 브라우저에서 이미지를 생성하거나 다운로드하면 이곳 코라 통합 갤러리에 자동으로 쌓입니다.
            </p>
          )}
        </section>
      )}

      {/* Embedded Live Endpoint Viewport */}
      <section
        className={`rounded-2xl border border-slate-200/90 dark:border-[#1E222C] bg-white dark:bg-[#0D0F14] overflow-hidden flex flex-col ${
          fullscreen ? 'flex-1 min-h-0' : 'h-[66dvh] min-h-[340px]'
        }`}
      >
        {activeUrl ? (
          <>
            <iframe
              key={`${activeUrl}::${iframeKey}`}
              src={activeUrl}
              title="웹UI 직접 연결 브라우저"
              className="w-full flex-1 border-0 bg-[#0B0C0F]"
              allow="clipboard-read; clipboard-write; fullscreen"
            />
            <div className="px-3.5 py-2 border-t border-slate-200/80 dark:border-[#1E222C] bg-slate-50 dark:bg-[#12151D] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate font-mono">{activeUrl}</span>
              <span>
                원본 자동 다운로드·파일 업로드가 필요하면{' '}
                <strong className="text-[#3B9EFF]">AI 전용 브라우저로 열기</strong>를 사용하세요.
              </span>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2">
            <Globe className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              ComfyUI · Forge Neo 엔드포인트 주소를 입력해 바로 접속하세요
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
              API 연동 없이 PC의 ComfyUI(8188), WebUI Forge Neo(7860), 또는 원격 터널 주소를 앱 안의
              AI 전용 브라우저에서 그대로 조작하고 원본 결과물을 통합 갤러리에 자동 저장할 수 있습니다.
            </p>
          </div>
        )}
      </section>
    </div>
  );
};
