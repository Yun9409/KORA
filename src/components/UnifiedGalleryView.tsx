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
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { unzlibSync } from 'fflate';
import { AnimatePresence, motion } from 'motion/react';
import type {
  CharacterCard,
  EngineSettings,
  GallerySourceType,
  GeneratedImageItem,
} from '../types/studio';
import { parseCharacterFile } from '../utils/fileParsers';
import {
  generateStudioImage,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import {
  clearAllGalleryItemsCompletely,
  computeDataUrlFingerprint,
  deleteGalleryItemsCompletely,
  getGallerySourceCategory,
  isVideoGalleryItem,
  loadGalleryImagesFromIdb,
  probeImageDimensions,
  resolveGalleryPosterUrl,
  resolveGalleryVideoUrl,
  saveGalleryImageToIdb,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';
import { KoraOnDevice, isNativeAndroidApp } from '../utils/nativeBridge';
import {
  openEmbeddedNightmareWithLifecycle,
  runWithImageBackendLifecycle,
} from '../utils/onDeviceLifecycle';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface UnifiedGalleryViewProps {
  settings: EngineSettings;
  characters: CharacterCard[];
  activeCharId: string;
  onSetCharacterAvatar: (charId: string, dataUrl: string) => void;
  onAddCharacterAsset: (charId: string, assetName: string, dataUrl: string) => void;
  onImportCharacterCard?: (card: CharacterCard) => void;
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

const BACKEND_LABEL_MAP: Record<EngineSettings['imageBackend'], string> = {
  nightmare: 'Nightmare',
  comfyui: 'ComfyUI',
  forge: 'WebUI Forge Neo',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI V5',
  custom_api: '커스텀 API',
};

const PLACEHOLDER_PROMPTS = new Set([
  'Nightmare 생성 이미지',
  'Nightmare 생성 영상',
  'WebUI 생성 이미지',
  'WebUI 생성 영상',
  'WebUI 저장 이미지',
  'WebUI 브라우저에서 생성됨',
  '가져온 이미지',
  '가져온 영상',
]);

interface ResolvedRemixMetadata {
  hasPrompt: boolean;
  prompt: string;
  negativePrompt: string;
  seed?: number;
}

function isPlaceholderOrFilenamePrompt(prompt: string, fileName?: string): boolean {
  const trimmed = (prompt || '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_PROMPTS.has(trimmed)) return true;
  if (/원본\s*다운로드\s*\([^)]+\)$/.test(trimmed)) return true;
  const cleanFile = (fileName || '').trim();
  if (cleanFile && trimmed.toLowerCase() === cleanFile.toLowerCase()) return true;
  if (/^[^,\n\r]+\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov|m4v)$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function extractPngGenerationMetadata(
  dataUrl?: string,
): { prompt: string; negativePrompt: string; seed?: number } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;

  try {
    const bin = atob(match[1].replace(/\s+/g, ''));
    if (bin.length < 16) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }

    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < sig.length; i += 1) {
      if (bytes[i] !== sig[i]) return null;
    }

    const utf8 = new TextDecoder('utf-8', { fatal: false });
    const textChunks: Record<string, string> = {};
    let offset = 8;

    while (offset + 8 <= bytes.length) {
      const length =
        ((bytes[offset] << 24) |
          (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) |
          bytes[offset + 3]) >>>
        0;
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      );
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) break;
      if (type === 'IEND') break;

      if (type === 'tEXt' && length > 0) {
        const chunk = bytes.subarray(dataStart, dataEnd);
        const nullIdx = chunk.indexOf(0);
        if (nullIdx > 0) {
          const key = utf8.decode(chunk.subarray(0, nullIdx)).trim();
          const lowerKey = key.toLowerCase();
          if (
            lowerKey === 'parameters' ||
            lowerKey === 'prompt' ||
            lowerKey === 'description' ||
            lowerKey === 'comment'
          ) {
            textChunks[lowerKey] = utf8.decode(chunk.subarray(nullIdx + 1));
          }
        }
      } else if (type === 'zTXt' && length > 2) {
        const chunk = bytes.subarray(dataStart, dataEnd);
        const nullIdx = chunk.indexOf(0);
        if (nullIdx > 0 && nullIdx + 2 <= chunk.length) {
          const key = utf8.decode(chunk.subarray(0, nullIdx)).trim().toLowerCase();
          const compMethod = chunk[nullIdx + 1];
          if (
            compMethod === 0 &&
            (key === 'parameters' ||
              key === 'prompt' ||
              key === 'description' ||
              key === 'comment')
          ) {
            try {
              const rawText = unzlibSync(chunk.subarray(nullIdx + 2));
              textChunks[key] = utf8.decode(rawText);
            } catch {
              // Ignore corrupt zTXt chunk
            }
          }
        }
      } else if (type === 'iTXt' && length > 4) {
        const chunk = bytes.subarray(dataStart, dataEnd);
        const keyEnd = chunk.indexOf(0);
        if (keyEnd > 0 && keyEnd + 2 < chunk.length) {
          const key = utf8.decode(chunk.subarray(0, keyEnd)).trim().toLowerCase();
          const compressionFlag = chunk[keyEnd + 1];
          const compressionMethod = chunk[keyEnd + 2];
          if (
            (compressionFlag === 0 || (compressionFlag === 1 && compressionMethod === 0)) &&
            (key === 'parameters' ||
              key === 'prompt' ||
              key === 'description' ||
              key === 'comment')
          ) {
            const langEnd = chunk.indexOf(0, keyEnd + 3);
            if (langEnd >= 0) {
              const transEnd = chunk.indexOf(0, langEnd + 1);
              if (transEnd >= 0) {
                const payload = chunk.subarray(transEnd + 1);
                try {
                  const decodedBytes = compressionFlag === 1 ? unzlibSync(payload) : payload;
                  textChunks[key] = utf8.decode(decodedBytes);
                } catch {
                  // Ignore corrupt compressed iTXt chunk
                }
              }
            }
          }
        }
      }

      offset = dataEnd + 4;
    }

    // 1. A1111 / Forge / Nightmare `parameters`
    if (textChunks.parameters) {
      const raw = textChunks.parameters.trim();
      const paramMatch = /\r?\n(?=(?:Steps|Sampler|Seed|CFG scale|Size|Model):)/i.exec(raw);
      const header = paramMatch ? raw.slice(0, paramMatch.index) : raw;
      const paramTail = paramMatch ? raw.slice(paramMatch.index) : '';
      const seedMatch = /\bSeed:\s*(\d+)/i.exec(paramTail || raw);
      const seed = seedMatch ? Number(seedMatch[1]) : undefined;

      const negMatch = /(?:^|\r?\n)Negative prompt:\s*/i.exec(header);
      const positive = (negMatch ? header.slice(0, negMatch.index) : header).trim();
      const negative = negMatch
        ? header.slice(negMatch.index + negMatch[0].length).trim()
        : '';

      if (positive) {
        return {
          prompt: positive,
          negativePrompt: negative,
          ...(seed !== undefined && Number.isFinite(seed) && seed >= 0 ? { seed } : {}),
        };
      }
    }

    // 2. ComfyUI `prompt` JSON graph
    if (textChunks.prompt) {
      try {
        const graph = JSON.parse(textChunks.prompt) as Record<
          string,
          { class_type?: string; inputs?: Record<string, unknown> }
        >;
        if (graph && typeof graph === 'object') {
          const resolveNodeText = (
            ref: unknown,
            visited = new Set<string>(),
          ): string => {
            if (!Array.isArray(ref) || ref.length === 0) return '';
            const nodeId = String(ref[0]);
            if (visited.has(nodeId)) return '';
            visited.add(nodeId);
            const node = graph[nodeId];
            const inputs = node?.inputs;
            if (!inputs || typeof inputs !== 'object') return '';
            for (const key of ['text', 'text_g', 'text_l', 'string', 'prompt']) {
              const val = inputs[key];
              if (typeof val === 'string' && val.trim()) return val.trim();
              if (Array.isArray(val)) {
                const nested = resolveNodeText(val, visited);
                if (nested) return nested;
              }
            }
            for (const key of ['conditioning', 'conditioning_1', 'conditioning_to', 'positive']) {
              if (Array.isArray(inputs[key])) {
                const nested = resolveNodeText(inputs[key], visited);
                if (nested) return nested;
              }
            }
            return '';
          };

          let positive = '';
          let negative = '';
          let seed: number | undefined;

          for (const node of Object.values(graph)) {
            const inputs = node?.inputs;
            if (!inputs || typeof inputs !== 'object') continue;
            const ct = (node.class_type || '').toLowerCase();
            if (
              ct.includes('sampler') ||
              ('positive' in inputs && ('seed' in inputs || 'noise_seed' in inputs))
            ) {
              const rawSeed = inputs.seed ?? inputs.noise_seed;
              if (typeof rawSeed === 'number' && Number.isFinite(rawSeed) && rawSeed >= 0) {
                seed = Math.floor(rawSeed);
              }
              if (!positive && inputs.positive) {
                positive = resolveNodeText(inputs.positive);
              }
              if (!negative && inputs.negative) {
                negative = resolveNodeText(inputs.negative);
              }
            }
          }

          if (!positive) {
            for (const node of Object.values(graph)) {
              const ct = (node?.class_type || '').toLowerCase();
              if (!ct.includes('cliptextencode')) continue;
              const txt = node?.inputs?.text;
              if (typeof txt === 'string' && txt.trim()) {
                positive = txt.trim();
                break;
              }
            }
          }

          if (positive) {
            return {
              prompt: positive,
              negativePrompt: negative,
              ...(seed !== undefined ? { seed } : {}),
            };
          }
        }
      } catch {
        // Ignore malformed ComfyUI prompt JSON
      }
    }

    // 3. NovelAI `Description` + `Comment`
    if (textChunks.description && textChunks.description.trim()) {
      let negative = '';
      let seed: number | undefined;
      if (textChunks.comment) {
        try {
          const parsed = JSON.parse(textChunks.comment) as { uc?: string; seed?: number };
          if (typeof parsed.uc === 'string') negative = parsed.uc.trim();
          if (typeof parsed.seed === 'number' && Number.isFinite(parsed.seed) && parsed.seed >= 0) {
            seed = Math.floor(parsed.seed);
          }
        } catch {
          // Ignore malformed NovelAI Comment JSON
        }
      }
      return {
        prompt: textChunks.description.trim(),
        negativePrompt: negative,
        ...(seed !== undefined ? { seed } : {}),
      };
    }

    return null;
  } catch {
    return null;
  }
}

function hasPngCharacterCardChunk(dataUrl?: string): boolean {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return false;
  try {
    const bin = atob(match[1].replace(/\s+/g, ''));
    if (bin.length < 24) return false;
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < sig.length; i += 1) {
      if (bin.charCodeAt(i) !== sig[i]) return false;
    }
    let offset = 8;
    while (offset + 12 <= bin.length) {
      const length =
        ((bin.charCodeAt(offset) << 24) |
          (bin.charCodeAt(offset + 1) << 16) |
          (bin.charCodeAt(offset + 2) << 8) |
          bin.charCodeAt(offset + 3)) >>>
        0;
      const type = bin.slice(offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bin.length) break;
      if (type === 'IEND') break;
      if ((type === 'tEXt' || type === 'iTXt' || type === 'zTXt') && length > 0) {
        const nullIdx = bin.indexOf('\0', dataStart);
        if (nullIdx > dataStart && nullIdx < dataEnd) {
          const kw = bin.slice(dataStart, nullIdx).trim().toLowerCase();
          if (kw === 'chara' || kw === 'ccv3') return true;
        }
      }
      offset = dataEnd + 4;
    }
  } catch {
    return false;
  }
  return false;
}

function resolveRemixMetadata(item: GeneratedImageItem | null): ResolvedRemixMetadata {
  if (!item || isVideoGalleryItem(item)) {
    return { hasPrompt: false, prompt: '', negativePrompt: '' };
  }
  const rawPrompt = (item.prompt || '').trim();
  const rawNegative = (item.negativePrompt || '').trim();
  const itemSeed =
    typeof item.seed === 'number' && Number.isFinite(item.seed) && item.seed > 0
      ? Math.floor(item.seed)
      : undefined;

  if (!isPlaceholderOrFilenamePrompt(rawPrompt, item.fileName)) {
    return {
      hasPrompt: true,
      prompt: rawPrompt,
      negativePrompt: rawNegative,
      ...(itemSeed !== undefined ? { seed: itemSeed } : {}),
    };
  }

  const pngMeta = extractPngGenerationMetadata(item.dataUrl);
  if (pngMeta && pngMeta.prompt.trim()) {
    const resolvedSeed = pngMeta.seed ?? itemSeed;
    return {
      hasPrompt: true,
      prompt: pngMeta.prompt.trim(),
      negativePrompt: (pngMeta.negativePrompt || rawNegative).trim(),
      ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}),
    };
  }

  return { hasPrompt: false, prompt: '', negativePrompt: '' };
}

function generateRandomSeed(previousSeed?: number): number {
  let candidate = Math.floor(Math.random() * 2147483647);
  if (
    previousSeed !== undefined &&
    Number.isFinite(previousSeed) &&
    candidate === Math.floor(previousSeed)
  ) {
    candidate = (candidate + 1) % 2147483647;
  }
  return candidate;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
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
  settings,
  characters,
  activeCharId,
  onSetCharacterAvatar,
  onAddCharacterAsset,
  onImportCharacterCard,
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

  useEffect(() => {
    if (!confirmClearAll) return;
    const id = window.setTimeout(() => setConfirmClearAll(false), 5000);
    return () => window.clearTimeout(id);
  }, [confirmClearAll]);

  // One-click remix state
  const [remixing, setRemixing] = useState(false);
  const [remixStatus, setRemixStatus] = useState<string | null>(null);
  const [remixProgress, setRemixProgress] = useState<ImageGenerationProgress | null>(null);
  const [remixError, setRemixError] = useState<string | null>(null);
  const [remixEditorOpen, setRemixEditorOpen] = useState(false);
  const [remixPositiveDraft, setRemixPositiveDraft] = useState('');
  const [remixNegativeDraft, setRemixNegativeDraft] = useState('');
  const [remixSeedDraft, setRemixSeedDraft] = useState('');
  const remixAbortRef = useRef<AbortController | null>(null);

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
      remixAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setRemixEditorOpen(false);
    setRemixError(null);
  }, [selectedId]);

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
        setBrokenMediaIds(new Set());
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
          setBrokenMediaIds(new Set());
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
        if (mountedRef.current) {
          const msg = e instanceof Error ? e.message : '동기화에 실패했습니다.';
          if (!silent || /저장|IndexedDB|트랜잭션|Quota/i.test(msg)) {
            showToast(msg);
          }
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
          setBrokenMediaIds(new Set());
          if (!syncInFlightRef.current && detail?.addedCount && detail.addedCount > 0) {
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
  const selectedRemixMeta = useMemo(
    () => resolveRemixMetadata(selectedItem),
    [selectedItem],
  );
  const selectedHasCharCardChunk = useMemo(
    () =>
      selectedItem &&
      !isVideoGalleryItem(selectedItem) &&
      selectedItem.dataUrl.startsWith('data:image/png')
        ? hasPngCharacterCardChunk(selectedItem.dataUrl)
        : false,
    [selectedItem],
  );
  const activeBackendLabel = BACKEND_LABEL_MAP[settings.imageBackend] || settings.imageBackend;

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
          await saveGalleryImageToIdb(item, { force: true });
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
          await saveGalleryImageToIdb(item, { force: true });
          imported.push(item);
        }
        added += 1;
      } catch (err) {
        if (!added && mountedRef.current) {
          showToast(
            err instanceof Error
              ? `미디어 저장 실패: ${err.message}`
              : '미디어 저장 중 오류가 발생했습니다.',
          );
        }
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
      showToast(`${targets.length}장을 통합 갤러리(비공개 보관함)에서 삭제했습니다.`);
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
        if (!res.savedCount || res.savedCount <= 0) {
          showToast('기기 갤러리(KoraStudio)에 저장할 수 있는 미디어가 없습니다.');
          return;
        }
        showToast(`${res.savedCount}개를 기기 갤러리(KoraStudio)에 저장했습니다.`);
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
        const res = await KoraOnDevice.saveGalleryImagesToDevice({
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
        if (res.savedCount > 0) {
          showToast('기기 갤러리(KoraStudio)에 저장했습니다.');
          return;
        }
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

  const handleOpenRemixEditor = () => {
    if (!selectedRemixMeta.hasPrompt) {
      showToast('이 이미지에는 프롬프트 메타데이터가 없어 리믹스할 수 없습니다.');
      return;
    }
    if (remixEditorOpen) {
      setRemixEditorOpen(false);
      return;
    }
    setRemixPositiveDraft(selectedRemixMeta.prompt);
    setRemixNegativeDraft(selectedRemixMeta.negativePrompt || settings.imgNegativePrompt || '');
    setRemixSeedDraft('');
    setRemixError(null);
    setRemixEditorOpen(true);
  };

  const handleCancelRemix = () => {
    remixAbortRef.current?.abort();
  };

  const handleRemixGenerate = async (options: {
    prompt: string;
    negativePrompt: string;
    seed?: number;
  }) => {
    if (remixing) return;
    const trimmedPrompt = options.prompt.trim();
    if (!trimmedPrompt) {
      setRemixError('생성할 긍정 프롬프트를 입력해 주세요.');
      return;
    }

    const nextSeed =
      typeof options.seed === 'number' && Number.isFinite(options.seed) && options.seed >= 0
        ? Math.floor(options.seed)
        : generateRandomSeed(selectedRemixMeta.seed);

    const controller = new AbortController();
    remixAbortRef.current = controller;
    setRemixing(true);
    setRemixError(null);
    setRemixProgress(null);
    setRemixStatus(`${activeBackendLabel}로 변형 이미지 생성 중...`);

    const remixSettings: EngineSettings = {
      ...settings,
      imgSeed: nextSeed,
      imgNegativePrompt: options.negativePrompt,
      ...(options.negativePrompt.trim() ? { comfyPreserveWorkflowNegative: false } : {}),
    };

    try {
      const res = await runWithImageBackendLifecycle(
        remixSettings,
        () =>
          generateStudioImage(remixSettings, {
            prompt: trimmedPrompt,
            negativePrompt: options.negativePrompt,
            promptOnly: true,
            signal: controller.signal,
            onProgress: (prog) => {
              if (!mountedRef.current || controller.signal.aborted) return;
              setRemixProgress(prog);
              if (prog.phase) {
                setRemixStatus(prog.phase);
              }
            },
          }),
        {
          onStatus: (msg) => {
            if (!mountedRef.current || controller.signal.aborted) return;
            setRemixStatus(`${activeBackendLabel} · ${msg}`);
          },
          signal: controller.signal,
        },
      );

      if (controller.signal.aborted || !mountedRef.current) return;

      const dims = await probeImageDimensions(res.dataUrl);
      if (!mountedRef.current) return;

      const resolvedSource: GallerySourceType =
        res.backend === 'nightmare'
          ? 'nightmare'
          : res.backend === 'comfyui' || res.backend === 'forge'
            ? 'webui'
            : 'chat';

      const newItem: GeneratedImageItem = {
        id: `remix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: res.dataUrl,
        mediaType: 'image',
        prompt: trimmedPrompt,
        negativePrompt: options.negativePrompt.trim(),
        width: dims.width,
        height: dims.height,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        seed: res.seed,
        model: res.model,
        backend: res.backend,
        source: resolvedSource,
        createdAt: new Date().toISOString(),
      };

      await saveGalleryImageToIdb(newItem, { force: true });
      if (!mountedRef.current) return;

      setItems((prev) => [newItem, ...prev.filter((it) => it.id !== newItem.id)]);
      window.dispatchEvent(
        new CustomEvent('kora:gallery-updated', { detail: { addedCount: 0 } }),
      );
      setRemixEditorOpen(false);

      const q = query.trim().toLowerCase();
      const matchesFilter =
        (sourceFilter === 'all' || sourceFilter === resolvedSource) &&
        mediaFilter !== 'video' &&
        (!q ||
          trimmedPrompt.toLowerCase().includes(q) ||
          (newItem.model || '').toLowerCase().includes(q));

      if (matchesFilter && selectedId !== null) {
        setSelectedId(newItem.id);
      }
      showToast(`변형 이미지를 생성하고 갤러리에 저장했습니다 (Seed: ${res.seed})`);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('변형 이미지 생성이 취소되었습니다.');
      } else {
        const msg =
          err instanceof Error ? err.message : '변형 이미지 생성에 실패했습니다.';
        setRemixError(msg);
        showToast(msg);
      }
    } finally {
      if (remixAbortRef.current === controller) {
        remixAbortRef.current = null;
      }
      if (mountedRef.current) {
        setRemixing(false);
        setRemixStatus(null);
        setRemixProgress(null);
      }
    }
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
      <div className="kora-glass-bar shrink-0 px-3 sm:px-5 pt-3 pb-2.5 border-b border-slate-200/60 dark:border-white/[0.08] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/35 flex items-center justify-center shrink-0">
              <Images className="w-4 h-4 text-[#3B9EFF]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                  갤러리
                </h1>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                  {items.length}개
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                생성된 이미지와 영상을 한곳에 모아둡니다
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
              웹 스튜디오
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
                      ? 'kora-btn-primary bg-[#3B9EFF] text-white shadow-sm'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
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
                          ? 'kora-glass-pill bg-indigo-500 text-white shadow-sm'
                          : 'kora-btn-glass text-slate-600 dark:text-slate-300'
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
                className="kora-input w-full h-8 pl-8 pr-2.5 rounded-xl text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            {items.length > 0 && (
              confirmClearAll ? (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleClearAll()}
                    className="h-8 px-2.5 rounded-xl bg-rose-500 text-white text-[11px] font-semibold shrink-0"
                  >
                    확인
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="h-8 px-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 text-[11px] font-medium shrink-0"
                  >
                    취소
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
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
      <AnimatePresence>
      {selectedItem && (
        <motion.div
          key="gallery-lightbox-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5"
          onClick={() => setSelectedId(null)}
        >
          <motion.div
            key="gallery-lightbox-modal"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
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
                  className="kora-glass-dark kora-press absolute left-2.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-white flex items-center justify-center"
                  aria-label="이전 이미지"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {selectedIndex < filteredItems.length - 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedId(filteredItems[selectedIndex + 1].id)}
                  className="kora-glass-dark kora-press absolute right-2.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-white flex items-center justify-center"
                  aria-label="다음 이미지"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Detail & Actions Pane */}
            <div className="kora-glass-bar w-full md:w-80 shrink-0 md:min-h-0 flex flex-col border-t md:border-t-0 md:border-l border-slate-200/60 dark:border-white/[0.08]">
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
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      정보
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyPrompt(selectedRemixMeta.prompt || selectedItem.prompt)
                      }
                      className="text-[11px] text-[#3B9EFF] flex items-center justify-center gap-1"
                    >
                      {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedPrompt ? '복사됨' : '복사'}
                    </button>
                  </div>
                  <p className="text-slate-800 dark:text-slate-100 bg-slate-900/[0.04] dark:bg-white/[0.05] rounded-xl p-2.5 break-words leading-relaxed max-h-28 overflow-y-auto">
                    {selectedRemixMeta.prompt ||
                      selectedItem.prompt ||
                      selectedItem.fileName ||
                      '설명 없음'}
                  </p>
                  {selectedRemixMeta.negativePrompt && (
                    <div className="space-y-0.5">
                      <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                        부정 프롬프트
                      </span>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-900/[0.03] dark:bg-white/[0.03] rounded-xl px-2.5 py-1.5 break-words leading-relaxed max-h-20 overflow-y-auto">
                        {selectedRemixMeta.negativePrompt}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedItem.model && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                        {selectedItem.model}
                      </span>
                    )}
                    {selectedItem.backend &&
                      getGallerySourceCategory(selectedItem) !== 'import' && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                          {BACKEND_LABEL_MAP[selectedItem.backend] || selectedItem.backend}
                        </span>
                      )}
                    {selectedRemixMeta.seed !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] font-mono">
                        Seed: {selectedRemixMeta.seed}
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

                {/* One-Click Remix */}
                {!isVideoGalleryItem(selectedItem) && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        원클릭 리믹스
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] border border-[#3B9EFF]/25 truncate max-w-[140px]">
                        {activeBackendLabel}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={!selectedRemixMeta.hasPrompt || remixing}
                        onClick={() =>
                          void handleRemixGenerate({
                            prompt: selectedRemixMeta.prompt,
                            negativePrompt:
                              selectedRemixMeta.negativePrompt ||
                              settings.imgNegativePrompt ||
                              '',
                          })
                        }
                        className="w-full h-9 px-3 rounded-xl bg-[#3B9EFF] hover:bg-[#2a8ff0] text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                      >
                        <Shuffle className="w-3.5 h-3.5 shrink-0" />
                        변형 생성 (랜덤 시드)
                      </button>

                      <button
                        type="button"
                        disabled={!selectedRemixMeta.hasPrompt || remixing}
                        onClick={handleOpenRemixEditor}
                        className="w-full h-9 px-3 rounded-xl kora-btn-glass text-slate-800 dark:text-slate-100 font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:pointer-events-none"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        프롬프트 불러오기 / 수정 재생성
                      </button>
                    </div>

                    {!selectedRemixMeta.hasPrompt && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-900/[0.03] dark:bg-white/[0.04] rounded-xl px-2.5 py-2 leading-snug">
                        프롬프트 메타데이터가 없는 이미지라 리믹스를 사용할 수 없습니다.
                      </p>
                    )}

                    {remixEditorOpen && selectedRemixMeta.hasPrompt && (
                      <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-slate-900/[0.03] dark:bg-white/[0.04] p-2.5 space-y-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                            긍정 프롬프트
                          </label>
                          <textarea
                            rows={4}
                            value={remixPositiveDraft}
                            onChange={(e) => setRemixPositiveDraft(e.target.value)}
                            placeholder="긍정 프롬프트를 수정하세요"
                            className="w-full rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/80 dark:border-white/[0.1] p-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#3B9EFF]/60 resize-y"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                            부정 프롬프트
                          </label>
                          <textarea
                            rows={2}
                            value={remixNegativeDraft}
                            onChange={(e) => setRemixNegativeDraft(e.target.value)}
                            placeholder="부정 프롬프트 (선택)"
                            className="w-full rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/80 dark:border-white/[0.1] p-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#3B9EFF]/60 resize-y"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                            시드
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              inputMode="numeric"
                              value={remixSeedDraft}
                              onChange={(e) => setRemixSeedDraft(e.target.value)}
                              placeholder="비우면 랜덤 시드"
                              className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/80 dark:border-white/[0.1] text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#3B9EFF]/60"
                            />
                            {selectedRemixMeta.seed !== undefined && (
                              <button
                                type="button"
                                onClick={() => setRemixSeedDraft(String(selectedRemixMeta.seed))}
                                className="h-8 px-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                              >
                                원본
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setRemixSeedDraft('')}
                              className="h-8 px-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                            >
                              랜덤
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={remixing || !remixPositiveDraft.trim()}
                            onClick={() => {
                              const rawSeed = remixSeedDraft.trim();
                              const parsedSeed =
                                rawSeed !== '' && Number.isFinite(Number(rawSeed))
                                  ? Number(rawSeed)
                                  : undefined;
                              void handleRemixGenerate({
                                prompt: remixPositiveDraft,
                                negativePrompt: remixNegativeDraft,
                                seed: parsedSeed,
                              });
                            }}
                            className="flex-1 h-8 px-2.5 rounded-xl bg-[#3B9EFF] hover:bg-[#2a8ff0] text-white text-[11px] font-semibold disabled:opacity-45"
                          >
                            수정 프롬프트로 생성
                          </button>
                          <button
                            type="button"
                            disabled={remixing}
                            onClick={() => setRemixEditorOpen(false)}
                            className="h-8 px-2.5 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold disabled:opacity-45"
                          >
                            취소
                          </button>
                        </div>
                      </div>
                    )}

                    {remixing && (
                      <div className="rounded-xl border border-[#3B9EFF]/35 bg-[#3B9EFF]/10 p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-medium text-[#1A7FE8] dark:text-[#7CC4FF]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span className="truncate">{remixStatus || '생성 중...'}</span>
                          </div>
                          <button
                            type="button"
                            onClick={handleCancelRemix}
                            className="h-7 px-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 border border-rose-500/30 text-[11px] font-semibold flex items-center gap-1 shrink-0"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            중단
                          </button>
                        </div>
                        {typeof remixProgress?.percent === 'number' && (
                          <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[#3B9EFF] transition-all duration-200"
                              style={{
                                width: `${Math.min(100, Math.max(0, remixProgress.percent))}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {remixError && (
                      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 flex items-start justify-between gap-2 text-[11px] text-rose-600 dark:text-rose-300">
                        <span className="break-words">{remixError}</span>
                        <button
                          type="button"
                          onClick={() => setRemixError(null)}
                          className="shrink-0 text-rose-500 hover:text-rose-400"
                          aria-label="오류 닫기"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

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

                {onImportCharacterCard && selectedHasCharCardChunk && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const blob = await fetch(selectedItem.dataUrl).then((r) => r.blob());
                          const file = new File(
                            [blob],
                            selectedItem.fileName || 'card.png',
                            { type: 'image/png' }
                          );
                          const card = await parseCharacterFile(file);
                          onImportCharacterCard(card);
                          setSelectedId(null);
                          showToast(`"${card.name}" 캐릭터 카드를 가져왔습니다.`);
                        } catch {
                          showToast('이 PNG에서 캐릭터 카드(ccv3/chara) 데이터를 파싱하지 못했습니다.');
                        }
                      }}
                      className="w-full h-9 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 border border-amber-500/35 font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      PNG 캐릭터 카드로 가져오기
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
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
};
