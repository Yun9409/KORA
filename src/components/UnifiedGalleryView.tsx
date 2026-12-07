import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  Globe,
  Images,
  Monitor,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  GallerySourceType,
  GeneratedImageItem,
} from '../types/studio';
import {
  clearAllGalleryItemsCompletely,
  computeDataUrlFingerprint,
  deleteGalleryItemsCompletely,
  getGallerySourceCategory,
  isVideoGalleryItem,
  loadGalleryImagesFromIdb,
  resolveGalleryPosterUrl,
  resolveGalleryVideoUrl,
  saveGalleryImageToIdb,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';
import { KoraOnDevice, isNativeAndroidApp } from '../utils/nativeBridge';
import { openEmbeddedNightmareWithLifecycle } from '../utils/onDeviceLifecycle';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface UnifiedGalleryViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSetCharacterAvatar: (charId: string, dataUrl: string) => void;
  onAddCharacterAsset: (charId: string, assetName: string, dataUrl: string) => void;
  onOpenWebUi: () => void;
  onSetWallpaper?: (dataUrl: string) => void;
}

type SourceFilter = 'all' | GallerySourceType;
type MediaFilter = 'all' | 'image' | 'video';

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.max(1, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SOURCE_META: Record<
  GallerySourceType,
  { label: string; badgeClass: string }
> = {
  nightmare: {
    label: 'Nightmare',
    badgeClass:
      'bg-rose-500/20 text-rose-200 border-rose-400/35',
  },
  webui: {
    label: 'WebUI',
    badgeClass:
      'bg-sky-500/20 text-sky-200 border-sky-400/35',
  },
  chat: {
    label: '채팅',
    badgeClass:
      'bg-violet-500/20 text-violet-200 border-violet-400/35',
  },
  import: {
    label: '가져옴',
    badgeClass:
      'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
  },
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

function probeImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 });
    img.onerror = () => resolve({ width: 1024, height: 1024 });
    img.src = dataUrl;
  });
}

function probeVideoFile(
  videoUrl: string
): Promise<{ width: number; height: number; durationSec?: number; thumbnailDataUrl?: string }> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (res: {
      width: number;
      height: number;
      durationSec?: number;
      thumbnailDataUrl?: string;
    }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };
    const timer = window.setTimeout(
      () => finish({ width: 720, height: 1280 }),
      4500
    );
    video.onloadedmetadata = () => {
      const w = video.videoWidth || 720;
      const h = video.videoHeight || 1280;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(1)) : undefined;
      try {
        video.currentTime = Math.min(0.15, (video.duration || 1) * 0.1);
      } catch {
        finish({ width: w, height: h, durationSec: dur });
      }
    };
    video.onseeked = () => {
      const w = video.videoWidth || 720;
      const h = video.videoHeight || 1280;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(1)) : undefined;
      let thumb: string | undefined;
      try {
        const scale = Math.min(1, 480 / Math.max(w, h));
        const cw = Math.max(64, Math.round(w * scale));
        const ch = Math.max(64, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, cw, ch);
          thumb = canvas.toDataURL('image/jpeg', 0.84);
        }
      } catch {
        // Ignore thumbnail capture failure
      }
      finish({ width: w, height: h, durationSec: dur, thumbnailDataUrl: thumb });
    };
    video.onerror = () => finish({ width: 720, height: 1280 });
    video.src = videoUrl;
  });
}

export const UnifiedGalleryView: React.FC<UnifiedGalleryViewProps> = ({
  characters,
  activeCharId,
  onSetCharacterAvatar,
  onAddCharacterAsset,
  onOpenWebUi,
  onSetWallpaper,
}) => {
  const isNative = isNativeAndroidApp();
  const [items, setItems] = useState<GeneratedImageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [hasMoreNative, setHasMoreNative] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [query, setQuery] = useState('');
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // Lightbox state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [targetCharId, setTargetCharId] = useState<string>(
    activeCharId || characters[0]?.id || '',
  );
  const [assetNameInput, setAssetNameInput] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Multi-select state (entered by long-pressing any gallery item)
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Set<string>>(() => new Set());

  const markMediaBroken = useCallback((id: string) => {
    if (!id) return;
    setBrokenMediaIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const syncInFlightRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setStatusToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setStatusToast(null);
    }, 3200);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const exitSelectionMode = useCallback(() => {
    clearLongPressTimer();
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, [clearLongPressTimer]);

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!targetCharId && characters[0]?.id) {
      setTargetCharId(characters[0].id);
    }
  }, [characters, targetCharId]);

  useOverlayBackHandler(selectedId !== null, () => setSelectedId(null));
  useOverlayBackHandler(selectionMode, exitSelectionMode);

  const runSync = useCallback(
    async (silent = false) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setSyncing(true);
      try {
        const stored = await loadGalleryImagesFromIdb();
        if (!mountedRef.current) return;
        setItems(stored);
        setLoading(false);
        if (isNative) {
          const res = await syncUnifiedGalleryFromNative(stored, {
            drainAll: true,
            onBatch: (batchItems, info) => {
              if (!mountedRef.current) return;
              setItems(batchItems);
              setHasMoreNative(info.hasMore);
            },
          });
          if (!mountedRef.current) return;
          setItems(res.items);
          setHasMoreNative(res.hasMore);
          if (res.prunedCount > 0 && res.addedCount > 0) {
            showToast(`게임 리소스 ${res.prunedCount}개 정리 · 새 미디어 ${res.addedCount}개를 불러왔습니다.`);
          } else if (res.prunedCount > 0) {
            showToast(`게임 리소스 ${res.prunedCount}개를 갤러리에서 제외했습니다.`);
          } else if (res.addedCount > 0) {
            showToast(`새 미디어 ${res.addedCount}개를 불러왔습니다.`);
          } else if (!silent) {
            showToast('최신 상태입니다.');
          }
        } else if (!silent) {
          showToast('갤러리를 새로고침했습니다.');
        }
      } catch (e) {
        if (!silent && mountedRef.current) {
          showToast(e instanceof Error ? e.message : '동기화에 실패했습니다.');
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setSyncing(false);
        }
        syncInFlightRef.current = false;
      }
    },
    [isNative, showToast],
  );

  useEffect(() => {
    void runSync(true);
  }, [runSync]);

  // Auto-sync when returning from embedded Nightmare or WebUI Browser Activity
  useEffect(() => {
    if (!isNative) return;
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void runSync(true);
      }
    };
    const onFocus = () => void runSync(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('kora:native-resume', onFocus);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('kora:native-resume', onFocus);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [isNative, runSync]);

  useEffect(() => {
    const onMemoryCleanup = () => {
      setSelectedId(null);
      setConfirmClearAll(false);
      exitSelectionMode();
    };
    const onGalleryUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ addedCount?: number }>).detail;
      void loadGalleryImagesFromIdb()
        .then((latest) => {
          if (!mountedRef.current) return;
          setItems(latest);
          if (detail?.addedCount && detail.addedCount > 0) {
            showToast(`새 미디어 ${detail.addedCount}개를 불러왔습니다.`);
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener('kora:memory-cleanup', onMemoryCleanup);
    window.addEventListener('kora:gallery-updated', onGalleryUpdated);
    return () => {
      window.removeEventListener('kora:memory-cleanup', onMemoryCleanup);
      window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
    };
  }, [exitSelectionMode, showToast]);

  const counts = useMemo(() => {
    const map: Record<SourceFilter, number> = {
      all: items.length,
      nightmare: 0,
      webui: 0,
      chat: 0,
      import: 0,
    };
    for (const item of items) {
      map[getGallerySourceCategory(item)] += 1;
    }
    return map;
  }, [items]);

  const videoCount = useMemo(
    () => items.filter((it) => isVideoGalleryItem(it)).length,
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const cat = getGallerySourceCategory(item);
      if (sourceFilter !== 'all' && cat !== sourceFilter) return false;
      const isVid = isVideoGalleryItem(item);
      if (mediaFilter === 'image' && isVid) return false;
      if (mediaFilter === 'video' && !isVid) return false;
      if (!q) return true;
      const meta = SOURCE_META[cat] || SOURCE_META.webui;
      return (
        (item.prompt || '').toLowerCase().includes(q) ||
        (item.model || '').toLowerCase().includes(q) ||
        (item.fileName || '').toLowerCase().includes(q) ||
        meta.label.toLowerCase().includes(q)
      );
    });
  }, [items, sourceFilter, mediaFilter, query]);

  useEffect(() => {
    setVisibleCount(60);
  }, [sourceFilter, mediaFilter, query]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const hasMoreVisible = visibleCount < filteredItems.length;

  useEffect(() => {
    if (!hasMoreVisible) return;
    const node = loadMoreSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredItems.length, prev + 60));
        }
      },
      { rootMargin: '320px 0px' },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasMoreVisible, filteredItems.length]);

  const selectedIndex = useMemo(
    () => (selectedId ? filteredItems.findIndex((i) => i.id === selectedId) : -1),
    [filteredItems, selectedId],
  );
  const selectedItem = selectedIndex >= 0 ? filteredItems[selectedIndex] : null;

  const handleOpenNightmare = async () => {
    if (!isNative) {
      showToast('Nightmare는 Android APK에서 실행할 수 있습니다.');
      return;
    }
    try {
      await openEmbeddedNightmareWithLifecycle();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Nightmare를 열 수 없습니다.');
    }
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    let added = 0;
    const imported: GeneratedImageItem[] = [];
    const seenFingerprints = new Set<string>();
    for (const existing of items) {
      const fp = computeDataUrlFingerprint(existing.dataUrl);
      if (fp) seenFingerprints.add(fp);
    }
    for (const file of Array.from(fileList)) {
      const isImage = file.type.startsWith('image/');
      const isVideo =
        file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
      if (!isImage && !isVideo) continue;
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const fp = computeDataUrlFingerprint(dataUrl);
        if (fp && seenFingerprints.has(fp)) {
          continue;
        }
        if (fp) seenFingerprints.add(fp);
        if (isVideo) {
          const probe = await probeVideoFile(dataUrl);
          const item: GeneratedImageItem = {
            id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            mediaType: 'video',
            mimeType: file.type || 'video/mp4',
            ...(probe.thumbnailDataUrl ? { thumbnailDataUrl: probe.thumbnailDataUrl } : {}),
            ...(probe.durationSec ? { durationSec: probe.durationSec } : {}),
            prompt: file.name,
            negativePrompt: '',
            width: probe.width,
            height: probe.height,
            steps: 0,
            cfgScale: 0,
            sampler: 'import',
            seed: 0,
            model: '가져온 영상',
            backend: 'custom_api',
            source: 'import',
            fileName: file.name,
            createdAt: new Date().toISOString(),
          };
          await saveGalleryImageToIdb(item);
          imported.push(item);
        } else {
          const dims = await probeImageDimensions(dataUrl);
          const item: GeneratedImageItem = {
            id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            mediaType: 'image',
            mimeType: file.type || undefined,
            prompt: file.name,
            negativePrompt: '',
            width: dims.width,
            height: dims.height,
            steps: 0,
            cfgScale: 0,
            sampler: 'import',
            seed: 0,
            model: '가져온 이미지',
            backend: 'custom_api',
            source: 'import',
            fileName: file.name,
            createdAt: new Date().toISOString(),
          };
          await saveGalleryImageToIdb(item);
          imported.push(item);
        }
        added += 1;
      } catch {
        // Skip unreadable file
      }
    }
    if (added > 0) {
      setItems((prev) => [...imported, ...prev]);
      showToast(`미디어 ${added}개를 추가했습니다.`);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const getExportFileName = (item: GeneratedImageItem) => {
    const mime = (item.mimeType || '').toLowerCase();
    const urlLower = (item.dataUrl || '').toLowerCase();
    const ext =
      mime.includes('video/webm') || urlLower.startsWith('data:video/webm')
        ? 'webm'
        : mime.includes('video/quicktime') || urlLower.startsWith('data:video/quicktime')
          ? 'mov'
          : isVideoGalleryItem(item)
            ? 'mp4'
            : mime.includes('image/gif') || urlLower.startsWith('data:image/gif')
              ? 'gif'
              : urlLower.startsWith('data:image/jpeg')
                ? 'jpg'
                : urlLower.startsWith('data:image/webp')
                  ? 'webp'
                  : 'png';
    return item.fileName || `kora-${item.id}.${ext}`;
  };

  const handleDelete = async (id: string) => {
    const target = items.find((item) => item.id === id);
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (selectedId === id) {
      setSelectedId(null);
    }
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    try {
      if (target) {
        await deleteGalleryItemsCompletely([target]);
      }
      showToast('이미지와 원본 파일을 삭제했습니다.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '삭제 중 오류가 발생했습니다.');
    }
  };

  const handleClearAll = async () => {
    const snapshot = [...items];
    setItems([]);
    setSelectedId(null);
    setConfirmClearAll(false);
    exitSelectionMode();
    try {
      await clearAllGalleryItemsCompletely(snapshot);
      showToast('갤러리와 연결된 원본 이미지를 비웠습니다.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '갤러리 비우기에 실패했습니다.');
    }
  };

  const handleBatchDelete = async () => {
    if (batchBusy || selectedIds.size === 0) return;
    const targets = items.filter((it) => selectedIds.has(it.id));
    if (targets.length === 0) return;
    setBatchBusy(true);
    try {
      const targetIdSet = new Set(targets.map((t) => t.id));
      setItems((prev) => prev.filter((it) => !targetIdSet.has(it.id)));
      if (selectedId && targetIdSet.has(selectedId)) {
        setSelectedId(null);
      }
      exitSelectionMode();
      await deleteGalleryItemsCompletely(targets);
      showToast(`${targets.length}장을 원본 소스와 함께 삭제했습니다.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '일괄 삭제 중 오류가 발생했습니다.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchSave = async () => {
    if (batchBusy || selectedIds.size === 0) return;
    const targets = items.filter((it) => selectedIds.has(it.id));
    if (targets.length === 0) return;
    setBatchBusy(true);
    try {
      if (isNative) {
        const res = await KoraOnDevice.saveGalleryImagesToDevice({
          items: targets.map((item) => ({
            dataUrl: item.dataUrl,
            fileName: getExportFileName(item),
            ...(item.nativePath ? { nativePath: item.nativePath } : {}),
            ...(item.mediaUri ? { mediaUri: item.mediaUri } : {}),
            ...(item.mimeType ? { mimeType: item.mimeType } : {}),
          })),
        });
        showToast(`${res.savedCount || targets.length}개를 기기 갤러리(KoraSaved)에 저장했습니다.`);
      } else {
        for (const item of targets) {
          const a = document.createElement('a');
          a.href = isVideoGalleryItem(item) ? resolveGalleryVideoUrl(item) : item.dataUrl;
          a.download = getExportFileName(item);
          a.click();
        }
        showToast(`${targets.length}개를 저장했습니다.`);
      }
      exitSelectionMode();
    } catch (e) {
      showToast(e instanceof Error ? e.message : '일괄 저장에 실패했습니다.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDownload = async (item: GeneratedImageItem) => {
    if (isNative) {
      try {
        await KoraOnDevice.saveGalleryImagesToDevice({
          items: [
            {
              dataUrl: item.dataUrl,
              fileName: getExportFileName(item),
              ...(item.nativePath ? { nativePath: item.nativePath } : {}),
              ...(item.mediaUri ? { mediaUri: item.mediaUri } : {}),
              ...(item.mimeType ? { mimeType: item.mimeType } : {}),
            },
          ],
        });
        showToast('기기 갤러리(KoraSaved)에 저장했습니다.');
        return;
      } catch {
        // Fall through to anchor download
      }
    }
    const a = document.createElement('a');
    a.href = isVideoGalleryItem(item) ? resolveGalleryVideoUrl(item) : item.dataUrl;
    a.download = getExportFileName(item);
    a.click();
  };

  const handleCopyPrompt = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleApplyAvatar = (item: GeneratedImageItem) => {
    const cid = targetCharId || characters[0]?.id;
    if (!cid) {
      showToast('적용할 캐릭터가 없습니다.');
      return;
    }
    onSetCharacterAvatar(cid, item.dataUrl);
    const charName = characters.find((c) => c.id === cid)?.name || '캐릭터';
    showToast(`'${charName}' 프로필 이미지로 적용했습니다.`);
  };

  const handleApplyAsset = (item: GeneratedImageItem) => {
    const cid = targetCharId || characters[0]?.id;
    if (!cid) {
      showToast('적용할 캐릭터가 없습니다.');
      return;
    }
    const name = assetNameInput.trim() || `scene_${Date.now().toString().slice(-4)}`;
    onAddCharacterAsset(cid, name, item.dataUrl);
    setAssetNameInput('');
    const charName = characters.find((c) => c.id === cid)?.name || '캐릭터';
    showToast(`'${charName}' 에셋(${name})에 추가했습니다.`);
  };

  const filterChips: Array<{ id: SourceFilter; label: string }> = [
    { id: 'all', label: '전체' },
    { id: 'nightmare', label: 'Nightmare' },
    { id: 'webui', label: 'WebUI' },
    { id: 'chat', label: '채팅' },
    ...(counts.import > 0 ? [{ id: 'import' as const, label: '가져옴' }] : []),
  ];

  return (
    <div className="kora-studio-canvas w-full flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => void handleImportFiles(e.target.files)}
      />

      {/* Top Toolbar */}
      <div className="shrink-0 px-3 sm:px-5 pt-3 pb-2.5 border-b border-slate-200/60 dark:border-white/[0.08] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/35 flex items-center justify-center shrink-0">
              <Images className="w-4 h-4 text-[#3B9EFF]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                  통합 갤러리
                </h1>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                  {items.length}개
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Nightmare · WebUI 이미지 · 영상 자동 수집
              </p>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto">
            {isNative && (
              <button
                type="button"
                onClick={() => void handleOpenNightmare()}
                className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Nightmare
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWebUi}
              className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-sky-600 dark:text-sky-300 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              WebUI 브라우저
            </button>
            <button
              type="button"
              onClick={() => void runSync(false)}
              disabled={syncing}
              className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
              {hasMoreNative ? '더 불러오기' : '동기화'}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              가져오기
            </button>
          </div>
        </div>

        {/* Source Filters & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {filterChips.map((chip) => {
              const active = sourceFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setSourceFilter(chip.id)}
                  className={`h-8 px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                    active
                      ? 'bg-[#3B9EFF] text-white shadow-sm'
                      : 'bg-slate-900/[0.05] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.11]'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className={`text-[10px] ${active ? 'text-white/85' : 'text-slate-400'}`}>
                    {counts[chip.id]}
                  </span>
                </button>
              );
            })}
            {videoCount > 0 && (
              <div className="flex items-center gap-1 pl-1.5 ml-0.5 border-l border-slate-200/70 dark:border-white/[0.08]">
                {(
                  [
                    { id: 'all', label: '모든 미디어' },
                    { id: 'image', label: '이미지' },
                    { id: 'video', label: `영상 ${videoCount}` },
                  ] as const
                ).map((m) => {
                  const active = mediaFilter === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMediaFilter(m.id)}
                      className={`h-8 px-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1 ${
                        active
                          ? 'bg-indigo-500 text-white shadow-sm'
                          : 'bg-slate-900/[0.05] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.11]'
                      }`}
                    >
                      {m.id === 'video' && <Film className="w-3 h-3 shrink-0" />}
                      {m.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-1 sm:flex-initial sm:w-64 min-w-[160px]">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="프롬프트 · 파일명 검색"
                className="w-full h-8 pl-8 pr-2.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#3B9EFF]/60"
              />
            </div>
            {items.length > 0 && (
              confirmClearAll ? (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="h-8 px-2.5 rounded-xl bg-rose-500 text-white text-[11px] font-semibold shrink-0"
                >
                  확인
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  onBlur={() => setConfirmClearAll(false)}
                  title="전체 비우기"
                  className="h-8 w-8 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] text-slate-500 hover:text-rose-500 flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </div>
        </div>

        {selectionMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#3B9EFF]/40 bg-[#3B9EFF]/10 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#1A7FE8] dark:text-[#7CC4FF] tabular-nums">
                {selectedIds.size}장 선택
              </span>
              <button
                type="button"
                onClick={() => {
                  const allFilteredSelected =
                    filteredItems.length > 0 &&
                    filteredItems.every((it) => selectedIds.has(it.id));
                  if (allFilteredSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filteredItems.map((it) => it.id)));
                  }
                }}
                className="kora-btn-glass h-8 px-2.5 rounded-xl text-[11px] font-semibold text-slate-700 dark:text-slate-100 whitespace-nowrap"
              >
                {filteredItems.length > 0 &&
                filteredItems.every((it) => selectedIds.has(it.id))
                  ? '선택 해제'
                  : '전체 선택'}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0}
                onClick={() => void handleBatchSave()}
                className="kora-btn-primary h-8 px-3 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                일괄 저장
              </button>
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0}
                onClick={() => void handleBatchDelete()}
                className="h-8 px-3 rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                일괄 삭제
              </button>
              <button
                type="button"
                onClick={exitSelectionMode}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="선택 모드 종료"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {statusToast && (
          <div className="text-[11px] font-medium text-[#3B9EFF] bg-[#3B9EFF]/10 border border-[#3B9EFF]/25 rounded-xl px-3 py-1.5">
            {statusToast}
          </div>
        )}
      </div>

      {/* Gallery Grid */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
            불러오는 중...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-3 px-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-900/[0.05] dark:bg-white/[0.06] flex items-center justify-center text-slate-400">
              <Images className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {items.length === 0 ? '저장된 이미지 · 영상이 없습니다' : '검색 결과가 없습니다'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nightmare 또는 WebUI 브라우저에서 이미지나 영상을 생성하면 이곳에 모입니다.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:flex items-center justify-center gap-2 pt-1 w-full sm:w-auto max-w-xs sm:max-w-none">
              {isNative && (
                <button
                  type="button"
                  onClick={() => void handleOpenNightmare()}
                  className="h-9 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  Nightmare 열기
                </button>
              )}
              <button
                type="button"
                onClick={onOpenWebUi}
                className="h-9 px-4 rounded-xl bg-[#3B9EFF] hover:bg-[#2a8ff0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                WebUI 열기
              </button>
            </div>
          </div>
        ) : (
          <>
          <div className="columns-2 sm:columns-3 md:columns-4 lg:columns-5 gap-2.5 sm:gap-3">
            {visibleItems.map((item) => {
              const cat = getGallerySourceCategory(item);
              const meta = SOURCE_META[cat] || SOURCE_META.webui;
              const isSelected = selectionMode && selectedIds.has(item.id);
              const isVideo = isVideoGalleryItem(item);
              const posterUrl = resolveGalleryPosterUrl(item);
              const videoUrl = isVideo && !posterUrl ? resolveGalleryVideoUrl(item) : '';
              const imgSrc = posterUrl || item.dataUrl || '';
              const isBroken = brokenMediaIds.has(item.id) || (isVideo && !posterUrl ? !videoUrl : !imgSrc);
              const durLabel = formatDuration(item.durationSec);
              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    longPressFiredRef.current = false;
                    clearLongPressTimer();
                    longPressStartRef.current = { x: e.clientX, y: e.clientY };
                    longPressTimerRef.current = window.setTimeout(() => {
                      longPressFiredRef.current = true;
                      longPressTimerRef.current = null;
                      setSelectionMode(true);
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        next.add(item.id);
                        return next;
                      });
                      try {
                        navigator.vibrate?.(20);
                      } catch {
                        // Ignore
                      }
                    }, 450);
                  }}
                  onPointerMove={(e) => {
                    const start = longPressStartRef.current;
                    if (!start) return;
                    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
                      clearLongPressTimer();
                    }
                  }}
                  onPointerUp={clearLongPressTimer}
                  onPointerCancel={clearLongPressTimer}
                  onPointerLeave={clearLongPressTimer}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => {
                    if (longPressFiredRef.current) {
                      longPressFiredRef.current = false;
                      return;
                    }
                    if (selectionMode) {
                      toggleSelectItem(item.id);
                      return;
                    }
                    setSelectedId(item.id);
                  }}
                  className={`group relative block w-full break-inside-avoid mb-2.5 sm:mb-3 min-h-[72px] rounded-2xl overflow-hidden bg-slate-900/20 border transition-all text-left select-none ${
                    isSelected
                      ? 'border-[#3B9EFF] ring-2 ring-[#3B9EFF] scale-[0.97]'
                      : 'border-slate-200/70 dark:border-white/[0.08] hover:border-[#3B9EFF]/60'
                  }`}
                >
                  {isBroken ? (
                    <div className="aspect-[4/3] w-full flex flex-col items-center justify-center gap-1 bg-slate-900/60 text-slate-400 p-2 text-center">
                      <Images className="w-5 h-5 opacity-60" />
                      <span className="text-[10px] leading-tight">미디어를 불러올 수 없습니다</span>
                    </div>
                  ) : isVideo && !posterUrl ? (
                    <video
                      src={videoUrl}
                      muted
                      playsInline
                      preload="metadata"
                      onError={() => markMediaBroken(item.id)}
                      className="block w-full h-auto object-contain group-hover:scale-[1.03] transition-transform duration-200"
                    />
                  ) : (
                    <img
                      src={imgSrc}
                      alt={item.prompt || (isVideo ? '생성 영상' : '생성 이미지')}
                      loading="lazy"
                      draggable={false}
                      onError={() => markMediaBroken(item.id)}
                      className="block w-full h-auto object-contain group-hover:scale-[1.03] transition-transform duration-200"
                    />
                  )}
                  {isVideo && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span className="w-10 h-10 rounded-full bg-black/60 border border-white/35 text-white flex items-center justify-center shadow-md backdrop-blur-xs">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-x-0 top-0 p-2 flex items-center justify-between gap-1 bg-gradient-to-b from-black/60 via-black/20 to-transparent">
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border backdrop-blur-sm ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {selectionMode ? (
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-[#3B9EFF] border-white text-white shadow-sm'
                            : 'bg-black/45 border-white/75 text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                      </span>
                    ) : isVideo ? (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-indigo-600/80 text-white font-mono">
                        {durLabel ? `VIDEO · ${durLabel}` : 'VIDEO'}
                      </span>
                    ) : (
                      item.width > 0 &&
                      item.height > 0 && (
                        <span className="text-[10px] text-white/80 font-mono">
                          {item.width}×{item.height}
                        </span>
                      )
                    )}
                  </div>
                  <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent">
                    <p className="text-[11px] text-white/95 truncate font-medium">
                      {item.prompt || item.fileName || meta.label}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
          {hasMoreVisible && (
            <div ref={loadMoreSentinelRef} className="pt-4 pb-2 flex justify-center">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(filteredItems.length, prev + 60))
                }
                className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                더 보기 ({visibleItems.length} / {filteredItems.length})
              </button>
            </div>
          )}
          </>
        )}
      </div>

      {/* Lightbox Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5"
          onClick={() => setSelectedId(null)}
        >
          <div
            className="kora-glass-modal w-full max-w-4xl max-h-[92dvh] rounded-2xl overflow-y-auto md:overflow-hidden flex flex-col md:flex-row"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Media Preview Pane */}
            <div className="relative shrink-0 md:shrink md:flex-1 md:min-w-0 md:min-h-0 bg-black/50 flex items-center justify-center min-h-[220px] p-1 sm:p-2">
              {(() => {
                const isSelectedVid = isVideoGalleryItem(selectedItem);
                const selectedVideoUrl = isSelectedVid ? resolveGalleryVideoUrl(selectedItem) : '';
                const selectedImgSrc = selectedItem.dataUrl || resolveGalleryPosterUrl(selectedItem);
                const isSelectedBroken =
                  brokenMediaIds.has(selectedItem.id) ||
                  (isSelectedVid ? !selectedVideoUrl : !selectedImgSrc);
                if (isSelectedBroken) {
                  return (
                    <div className="flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
                      <Images className="w-8 h-8 opacity-60" />
                      <p className="text-xs">미디어를 불러올 수 없습니다</p>
                    </div>
                  );
                }
                if (isSelectedVid) {
                  return (
                    <video
                      key={selectedItem.id}
                      src={selectedVideoUrl}
                      poster={resolveGalleryPosterUrl(selectedItem) || undefined}
                      controls
                      autoPlay
                      loop
                      playsInline
                      onError={() => markMediaBroken(selectedItem.id)}
                      className="block w-auto h-auto max-w-full max-h-[68dvh] md:max-h-[88dvh] object-contain"
                    />
                  );
                }
                return (
                  <img
                    src={selectedImgSrc}
                    alt={selectedItem.prompt || '이미지'}
                    onError={() => markMediaBroken(selectedItem.id)}
                    className="block w-auto h-auto max-w-full max-h-[68dvh] md:max-h-[88dvh] object-contain"
                  />
                );
              })()}
              {selectedIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedId(filteredItems[selectedIndex - 1].id)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center"
                  aria-label="이전 이미지"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {selectedIndex < filteredItems.length - 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedId(filteredItems[selectedIndex + 1].id)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center"
                  aria-label="다음 이미지"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Detail & Actions Pane */}
            <div className="w-full md:w-80 shrink-0 md:min-h-0 flex flex-col border-t md:border-t-0 md:border-l border-slate-200/60 dark:border-white/[0.08] bg-white/90 dark:bg-[#11151d]/95">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200/60 dark:border-white/[0.08]">
                <div className="flex items-center gap-2 min-w-0">
                  {(() => {
                    const selectedMeta =
                      SOURCE_META[getGallerySourceCategory(selectedItem)] || SOURCE_META.webui;
                    return (
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${selectedMeta.badgeClass}`}
                      >
                        {selectedMeta.label}
                      </span>
                    );
                  })()}
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {selectedItem.width}×{selectedItem.height}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="w-8 h-8 rounded-xl hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] flex items-center justify-center text-slate-500"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
                {/* Prompt / File Name */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      정보
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt(selectedItem.prompt)}
                      className="text-[11px] text-[#3B9EFF] flex items-center justify-center gap-1"
                    >
                      {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedPrompt ? '복사됨' : '복사'}
                    </button>
                  </div>
                  <p className="text-slate-800 dark:text-slate-100 bg-slate-900/[0.04] dark:bg-white/[0.05] rounded-xl p-2.5 break-words leading-relaxed max-h-28 overflow-y-auto">
                    {selectedItem.prompt || selectedItem.fileName || '설명 없음'}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedItem.model && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                        {selectedItem.model}
                      </span>
                    )}
                    {selectedItem.createdAt && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                        {Number.isNaN(Date.parse(selectedItem.createdAt))
                          ? selectedItem.createdAt
                          : new Date(selectedItem.createdAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* Apply as App Wallpaper */}
                {onSetWallpaper && !isVideoGalleryItem(selectedItem) && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        onSetWallpaper(selectedItem.dataUrl);
                        showToast('앱 배경화면으로 설정했습니다.');
                      }}
                      className="w-full h-9 rounded-xl kora-btn-glass text-slate-800 dark:text-slate-100 font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Monitor className="w-3.5 h-3.5 text-[#3B9EFF]" />
                      배경화면으로 설정
                    </button>
                  </div>
                )}

                {/* Apply to Character */}
                {characters.length > 0 && !isVideoGalleryItem(selectedItem) && (
                  <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                      캐릭터에 적용
                    </span>
                    <select
                      value={targetCharId}
                      onChange={(e) => setTargetCharId(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white"
                    >
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={assetNameInput}
                        onChange={(e) => setAssetNameInput(e.target.value)}
                        placeholder="에셋 이름 (예: smile)"
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyAsset(selectedItem)}
                        className="h-8 px-2.5 rounded-xl bg-slate-900/[0.08] dark:bg-white/[0.1] text-slate-800 dark:text-slate-100 font-semibold shrink-0"
                      >
                        에셋 추가
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApplyAvatar(selectedItem)}
                      className="w-full h-9 rounded-xl bg-[#3B9EFF]/15 hover:bg-[#3B9EFF]/25 text-[#3B9EFF] border border-[#3B9EFF]/35 font-semibold flex items-center justify-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      프로필 이미지로 적용
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Buttons */}
              <div className="p-3 border-t border-slate-200/60 dark:border-white/[0.08] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownload(selectedItem)}
                  className="flex-1 h-9 rounded-xl bg-[#3B9EFF] hover:bg-[#2a8ff0] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  다운로드
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(selectedItem.id)}
                  className="h-9 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 border border-rose-500/30 text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  삭제
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
