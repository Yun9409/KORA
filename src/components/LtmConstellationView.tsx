import React, { useEffect, useMemo, useRef, useState } from 'react';
import { animate, stagger } from 'animejs';
import { shouldRunSmoothMotion, stopAnime } from '../utils/animeMotion';
import {
  Check,
  Download,
  Edit3,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CharacterCard,
  EngineSettings,
  LocalModel,
  LtmCategory,
  LtmEntityRef,
  LtmInteractionLink,
  LtmMemoryNode,
  LtmRelationType,
  LtmSettings,
} from '../types/studio';
import {
  clampLtmTurnInterval,
  computeConstellationLayout,
  inferLtmCategory,
  LTM_CATEGORY_META,
  normalizeImportedLtmNode,
  RELATION_META,
} from '../utils/ltmEngine';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import { MlKitTextAssistBar, MlKitTtsButton } from './MlKitAssistWidgets';

interface LtmConstellationViewProps {
  memories: LtmMemoryNode[];
  ltmSettings: LtmSettings;
  settings?: EngineSettings;
  models?: LocalModel[];
  characters: CharacterCard[];
  userName: string;
  initialFilterSessionId?: string | null;
  onUpdateLtmSettings: (patch: Partial<LtmSettings>) => void;
  onAddMemory: (node: LtmMemoryNode) => void;
  onUpdateMemory: (node: LtmMemoryNode) => void;
  onDeleteMemory: (id: string) => void;
  onImportMemories: (nodes: LtmMemoryNode[]) => void;
  onOpenGroupChat: () => void;
  onOpenSoloChat: () => void;
  smoothMotionEnabled?: boolean;
}

type ScopeFilter = 'all' | 'solo' | 'group' | 'char_to_char';
type CategoryFilter = 'all' | LtmCategory;
type ImportanceFilter = 'all' | '3plus' | '4plus' | '5' | 'pinned';

const BG_STARS = Array.from({ length: 54 }, (_, i) => ({
  id: i,
  x: ((i * 173 + 41) % 900) + 10,
  y: ((i * 97 + 23) % 500) + 10,
  r: (i % 3 === 0 ? 1.4 : i % 2 === 0 ? 0.95 : 0.65),
  opacity: 0.16 + ((i * 29) % 38) / 100,
}));

export const LtmConstellationView: React.FC<LtmConstellationViewProps> = ({
  memories,
  ltmSettings,
  settings,
  models,
  characters,
  userName,
  initialFilterSessionId,
  onUpdateLtmSettings,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onImportMemories,
  onOpenGroupChat,
  onOpenSoloChat,
  smoothMotionEnabled = true,
}) => {
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [importanceFilter, setImportanceFilter] = useState<ImportanceFilter>('all');
  const [entityFilterId, setEntityFilterId] = useState<string>('all');
  const [sessionFilterId, setSessionFilterId] = useState<string>(
    initialFilterSessionId || 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(
    memories[0]?.id || null
  );
  const [focusedAnchorId, setFocusedAnchorId] = useState<string | null>(null);
  const [showSourceExcerpt, setShowSourceExcerpt] = useState(false);

  // Edit & Manual Add states
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<LtmCategory>('event');
  const [editSummary, setEditSummary] = useState('');
  const [editDetail, setEditDetail] = useState('');
  const [editEmotion, setEditEmotion] = useState('');
  const [editImportance, setEditImportance] = useState<1 | 2 | 3 | 4 | 5>(3);

  const [addModalOpen, setAddModalOpen] = useState(false);
  useOverlayBackHandler(addModalOpen, () => setAddModalOpen(false));
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<LtmCategory>('event');
  const [newSummary, setNewSummary] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newEmotion, setNewEmotion] = useState('신뢰');
  const [newImportance, setNewImportance] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [newScope, setNewScope] = useState<'solo' | 'group'>('group');
  const [newFromId, setNewFromId] = useState('user');
  const [newToId, setNewToId] = useState(characters[0]?.id || 'user');
  const [newRelType, setNewRelType] = useState<LtmRelationType>('trust');
  const [newRelLabel, setNewRelLabel] = useState('');

  // SVG Pan & Zoom state (1-finger pan + 2-finger pinch zoom + mouse wheel zoom)
  const MIN_ZOOM = 0.45;
  const MAX_ZOOM = 3.2;
  const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(3))));
  const clampPan = (x: number, y: number) => ({
    x: Math.max(-420, Math.min(420, x)),
    y: Math.max(-300, Math.min(300, y)),
  });

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  zoomRef.current = zoom;
  panRef.current = pan;

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    startMidX: number;
    startMidY: number;
    startPanX: number;
    startPanY: number;
  }>({
    active: false,
    startDist: 1,
    startZoom: 1,
    startMidX: 0,
    startMidY: 0,
    startPanX: 0,
    startPanY: 0,
  });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const importInputRef = useRef<HTMLInputElement>(null);

  const sessionOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; scope: 'solo' | 'group' }>();
    for (const m of memories) {
      if (!map.has(m.sessionId)) {
        map.set(m.sessionId, { id: m.sessionId, name: m.sessionName, scope: m.scope });
      }
    }
    return [...map.values()];
  }, [memories]);

  useEffect(() => {
    if (sessionFilterId !== 'all' && !sessionOptions.some((s) => s.id === sessionFilterId)) {
      setSessionFilterId('all');
    }
  }, [sessionFilterId, sessionOptions]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (scopeFilter === 'solo' && m.scope !== 'solo') return false;
      if (scopeFilter === 'group' && m.scope !== 'group') return false;
      if (
        scopeFilter === 'char_to_char' &&
        !m.interactions.some((l) => l.isCharToChar)
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && inferLtmCategory(m) !== categoryFilter) {
        return false;
      }
      if (importanceFilter === '3plus' && m.importance < 3) return false;
      if (importanceFilter === '4plus' && m.importance < 4) return false;
      if (importanceFilter === '5' && m.importance < 5) return false;
      if (importanceFilter === 'pinned' && !m.pinned) return false;
      if (sessionFilterId !== 'all' && m.sessionId !== sessionFilterId) return false;
      if (entityFilterId !== 'all') {
        const hit =
          m.primaryCharId === entityFilterId ||
          m.participants.some((p) => p.id === entityFilterId) ||
          m.interactions.some(
            (l) => l.fromId === entityFilterId || l.toId === entityFilterId
          );
        if (!hit) return false;
      }
      if (q) {
        const blob = `${m.title} ${m.summary} ${m.detail} ${m.emotion} ${m.keywords.join(' ')} ${m.interactions.map((l) => `${l.fromName} ${l.toName} ${l.label}`).join(' ')}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [memories, scopeFilter, categoryFilter, importanceFilter, sessionFilterId, entityFilterId, searchQuery]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || filteredMemories.length === 0) return;
    if (!shouldRunSmoothMotion(smoothMotionEnabled)) return;
    const stars = svg.querySelectorAll<SVGCircleElement>('.kora-ltm-bg-star');
    if (stars.length === 0) return;
    const anim = animate(stars, {
      opacity: [0.16, 0.64],
      duration: 2400,
      delay: stagger(90, { from: 'random' }),
      alternate: true,
      loop: true,
      ease: 'inOutSine',
    });
    return () => stopAnime(anim);
  }, [filteredMemories.length, smoothMotionEnabled]);

  const graph = useMemo(
    () => computeConstellationLayout(filteredMemories, characters, userName),
    [filteredMemories, characters, userName]
  );

  const selectedMemory = useMemo(
    () =>
      filteredMemories.find((m) => m.id === selectedMemoryId) ||
      memories.find((m) => m.id === selectedMemoryId) ||
      null,
    [filteredMemories, memories, selectedMemoryId]
  );

  const charToCharCount = useMemo(
    () => memories.filter((m) => m.interactions.some((l) => l.isCharToChar)).length,
    [memories]
  );

  const startEditMemory = (mem: LtmMemoryNode) => {
    setEditingId(mem.id);
    setEditTitle(mem.title);
    setEditCategory(inferLtmCategory(mem));
    setEditSummary(mem.summary);
    setEditDetail(mem.detail);
    setEditEmotion(mem.emotion);
    setEditImportance(mem.importance);
  };

  const handleSaveEdit = () => {
    if (!selectedMemory || editingId !== selectedMemory.id) return;
    onUpdateMemory({
      ...selectedMemory,
      category: editCategory,
      title: editTitle.trim() || selectedMemory.title,
      summary: editSummary.trim() || selectedMemory.summary,
      detail: editDetail.trim() || editSummary.trim() || selectedMemory.detail,
      emotion: editEmotion.trim() || selectedMemory.emotion,
      importance: editImportance,
    });
    setEditingId(null);
  };

  const handleCreateManualMemory = () => {
    if (!newTitle.trim() || !newSummary.trim()) return;

    const resolveEntity = (id: string): LtmEntityRef => {
      if (id === 'user') return { id: 'user', name: userName || '사용자', kind: 'user' };
      const card = characters.find((c) => c.id === id);
      return {
        id,
        name: card?.name || '캐릭터',
        kind: 'char',
      };
    };

    const fromEnt = resolveEntity(newFromId);
    const toEnt = resolveEntity(newToId);
    const participants: LtmEntityRef[] =
      fromEnt.id === toEnt.id ? [fromEnt] : [fromEnt, toEnt];

    const interactions: LtmInteractionLink[] =
      fromEnt.id !== toEnt.id
        ? [
            {
              fromId: fromEnt.id,
              fromName: fromEnt.name,
              toId: toEnt.id,
              toName: toEnt.name,
              relationType: newRelType,
              label: newRelLabel.trim() || `${fromEnt.name} ↔ ${toEnt.name}의 기억`,
              sentiment: newRelType === 'conflict' ? -0.5 : 0.6,
              isCharToChar: fromEnt.kind === 'char' && toEnt.kind === 'char',
            },
          ]
        : [];

    const created: LtmMemoryNode = {
      id: `ltm-manual-${Date.now()}`,
      scope: newScope,
      sessionId: `manual-${newScope}`,
      sessionName: newScope === 'group' ? '수동 그룹 기억' : '수동 1:1 기억',
      primaryCharId: toEnt.kind === 'char' ? toEnt.id : fromEnt.kind === 'char' ? fromEnt.id : undefined,
      turnRange: [memories.length * 4 + 1, memories.length * 4 + 4],
      category: newCategory,
      title: newTitle.trim(),
      summary: newSummary.trim(),
      detail: newDetail.trim() || newSummary.trim(),
      keywords: [newEmotion.trim(), ...participants.map((p) => p.name)].filter(Boolean),
      emotion: newEmotion.trim() || '기억',
      importance: newImportance,
      participants,
      interactions,
      sourceExcerpt: '사용자가 직접 기록한 장기기억입니다.',
      createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };

    onAddMemory(created);
    setSelectedMemoryId(created.id);
    setAddModalOpen(false);
    setNewTitle('');
    setNewSummary('');
    setNewDetail('');
    setNewRelLabel('');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(memories, null, 2)], {
      type: 'application/json',
    });
    const fileName = `kora-ltm-constellation-${new Date().toISOString().slice(0, 10)}.json`;
    void downloadBlobCrossPlatform(blob, fileName, 'KoraStudio').catch((err) => {
      console.error('LTM constellation export failed:', err);
    });
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        const valid = parsed
          .map((item) => normalizeImportedLtmNode(item))
          .filter((item): item is LtmMemoryNode => Boolean(item));
        if (valid.length > 0) {
          onImportMemories(valid);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  };

  const getSvgRenderScale = (svg: SVGSVGElement | null) => {
    if (!svg) return 1;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return 1;
    return Math.min(rect.width / graph.width, rect.height / graph.height) || 1;
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = Math.exp(-e.deltaY * 0.0015);
      const nextZoom = clampZoom(curZoom * factor);
      if (nextZoom === curZoom) return;
      const rect = svg.getBoundingClientRect();
      const renderScale = Math.min(rect.width / graph.width, rect.height / graph.height) || 1;
      const cx = (e.clientX - (rect.left + rect.width / 2)) / renderScale;
      const cy = (e.clientY - (rect.top + rect.height / 2)) / renderScale;
      const nextPan = clampPan(
        curPan.x + cx / nextZoom - cx / curZoom,
        curPan.y + cy / nextZoom - cy / curZoom
      );
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    };
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [graph.width, graph.height, filteredMemories.length]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.max(12, Math.hypot(dx, dy));
      dragRef.current.active = false;
      pinchRef.current = {
        active: true,
        startDist: dist,
        startZoom: zoomRef.current,
        startMidX: (pts[0].x + pts[1].x) / 2,
        startMidY: (pts[0].y + pts[1].y) / 2,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures
      }
      return;
    }

    if ((e.target as HTMLElement)?.dataset?.starInteractive === 'true') return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: panRef.current.x,
      origY: panRef.current.y,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture failures
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pinchRef.current.active && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      const nextZoom = clampZoom(
        pinchRef.current.startZoom * (dist / pinchRef.current.startDist)
      );
      const rect = e.currentTarget.getBoundingClientRect();
      const renderScale = getSvgRenderScale(e.currentTarget);
      const cx0 = (pinchRef.current.startMidX - (rect.left + rect.width / 2)) / renderScale;
      const cy0 = (pinchRef.current.startMidY - (rect.top + rect.height / 2)) / renderScale;
      const cx1 = (midX - (rect.left + rect.width / 2)) / renderScale;
      const cy1 = (midY - (rect.top + rect.height / 2)) / renderScale;

      const nextPan = clampPan(
        pinchRef.current.startPanX + cx1 / nextZoom - cx0 / pinchRef.current.startZoom,
        pinchRef.current.startPanY + cy1 / nextZoom - cy0 / pinchRef.current.startZoom
      );
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
      return;
    }

    if (!dragRef.current.active) return;
    const renderScale = getSvgRenderScale(e.currentTarget);
    const scale = renderScale * zoomRef.current;
    const dx = (e.clientX - dragRef.current.startX) / (scale || 1);
    const dy = (e.clientY - dragRef.current.startY) / (scale || 1);
    const nextPan = clampPan(dragRef.current.origX + dx, dragRef.current.origY + dy);
    panRef.current = nextPan;
    setPan(nextPan);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release failures
    }

    if (activePointersRef.current.size < 2) {
      pinchRef.current.active = false;
    }

    if (activePointersRef.current.size === 1) {
      const [remaining] = Array.from(activePointersRef.current.values());
      dragRef.current = {
        active: true,
        startX: remaining.x,
        startY: remaining.y,
        origX: panRef.current.x,
        origY: panRef.current.y,
      };
      return;
    }

    dragRef.current.active = false;
  };

  const focusStarInView = (memoryId: string) => {
    setSelectedMemoryId(memoryId);
    setFocusedAnchorId(null);
    setEditingId(null);
    setShowSourceExcerpt(false);
    const pt = graph.stars.find((s) => s.memory.id === memoryId);
    if (pt) {
      setPan({
        x: Math.max(-280, Math.min(280, graph.width / 2 - pt.x)),
        y: Math.max(-180, Math.min(180, graph.height / 2 - pt.y)),
      });
    }
  };

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <input
        ref={importInputRef}
        type="file"
        accept=".json"
        onChange={(e) => void handleImportJson(e)}
        className="hidden"
      />

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-[max(2rem,var(--safe-bottom))] space-y-4">
        {/* Top LTM Settings & Navigation Bar */}
        <section className="kora-surface rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                기억
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                기억 {memories.length}개 · {ltmSettings.turnInterval}턴마다 자동 정리
              </p>
            </div>

            <div className="grid grid-cols-3 sm:flex items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={onOpenGroupChat}
                className="kora-btn-glass min-h-[38px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                그룹
              </button>
              <button
                type="button"
                onClick={onOpenSoloChat}
                className="kora-btn-glass min-h-[38px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center whitespace-nowrap"
              >
                1:1 채팅
              </button>
              <button
                type="button"
                onClick={() => setAddModalOpen((v) => !v)}
                className="kora-btn-primary min-h-[38px] px-2.5 sm:px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                기억 추가
              </button>
            </div>
          </div>

          {/* LTM Engine Controls */}
          <div className="pt-2.5 border-t border-slate-200/70 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  요약 엔진
                </span>
                <select
                  value={ltmSettings.summarizerEngine ?? 'auto'}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      summarizerEngine: e.target.value as LtmSettings['summarizerEngine'],
                    })
                  }
                  aria-label="LTM 요약 엔진"
                  className="kora-input h-7 px-1.5 rounded-lg text-[11px] text-slate-800 dark:text-slate-100"
                >
                  <option value="auto">자동 (보조/메인)</option>
                  <option value="mlkit_summarization">ML Kit 요약 전용 API</option>
                  <option value="llm">기존 LLM</option>
                </select>
              </div>

              <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={ltmSettings.enabled}
                  onChange={(e) => onUpdateLtmSettings({ enabled: e.target.checked })}
                  className="accent-[#6366F1]"
                />
                대화에 LTM 기억 주입
              </label>

              <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={ltmSettings.autoSummarize}
                  onChange={(e) =>
                    onUpdateLtmSettings({ autoSummarize: e.target.checked })
                  }
                  className="accent-[#6366F1]"
                />
                자동 추출
              </label>

              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  추출 주기
                </span>
                <div className="kora-surface inline-flex items-center p-0.5 rounded-lg">
                  {([2, 3, 4, 5, 8, 10] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onUpdateLtmSettings({ turnInterval: n })}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold tabular-nums transition-colors ${
                        ltmSettings.turnInterval === n
                          ? 'kora-glass-pill text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {n}턴
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={ltmSettings.turnInterval}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      turnInterval: clampLtmTurnInterval(e.target.value),
                    })
                  }
                  aria-label="LTM 추출 턴 간격 직접 입력"
                  className="kora-input w-14 h-7 px-1.5 rounded-lg text-[11px] font-mono text-center text-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  주입 기억 수
                </span>
                <select
                  value={ltmSettings.maxInjectedMemories}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      maxInjectedMemories: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                    })
                  }
                  aria-label="주입 LTM 기억 수"
                  className="kora-input h-7 px-1.5 rounded-lg text-[11px] font-mono text-slate-800 dark:text-slate-100"
                >
                  {[2, 3, 4, 5, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      최대 {n}개
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={ltmSettings.includeCharToCharInSolo}
                  onChange={(e) =>
                    onUpdateLtmSettings({ includeCharToCharInSolo: e.target.checked })
                  }
                  className="accent-[#6366F1]"
                />
                1:1에 캐릭터간 기억 포함
              </label>
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Upload className="w-3 h-3 shrink-0" />
                불러오기
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                disabled={memories.length === 0}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
              >
                <Download className="w-3 h-3 shrink-0" />
                내보내기
              </button>
            </div>
          </div>
        </section>

        {/* Manual Memory Creation Form (Collapsible) */}
        {addModalOpen && (
          <section className="kora-surface rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                새 별자리 기억 직접 기록
              </h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="기억 제목 (예: 빗속의 약속)"
                className="kora-input h-10 px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as LtmCategory)}
                  aria-label="기억 카테고리"
                  className="kora-input h-10 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                >
                  {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {LTM_CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
                <select
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value as 'solo' | 'group')}
                  className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                >
                  <option value="group">그룹 채팅</option>
                  <option value="solo">1:1 채팅</option>
                </select>
                <input
                  type="text"
                  value={newEmotion}
                  onChange={(e) => setNewEmotion(e.target.value)}
                  placeholder="감정 (예: 신뢰)"
                  className="kora-input flex-1 min-w-[90px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={newImportance}
                  onChange={(e) =>
                    setNewImportance(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                  }
                  className="kora-input h-10 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                >
                  <option value={1}>중요도 1</option>
                  <option value={2}>중요도 2</option>
                  <option value={3}>중요도 3</option>
                  <option value={4}>중요도 4</option>
                  <option value={5}>중요도 5</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={newFromId}
                onChange={(e) => setNewFromId(e.target.value)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                <option value="user">{userName} (사용자)</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={newToId}
                onChange={(e) => setNewToId(e.target.value)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="user">{userName} (사용자)</option>
              </select>
              <select
                value={newRelType}
                onChange={(e) => setNewRelType(e.target.value as LtmRelationType)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                {(Object.keys(RELATION_META) as LtmRelationType[]).map((key) => (
                  <option key={key} value={key}>
                    {RELATION_META[key].label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={newRelLabel}
              onChange={(e) => setNewRelLabel(e.target.value)}
              placeholder="상호작용 한 줄 설명 (예: 서로의 과거를 털어놓으며 신뢰가 깊어짐)"
              className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              placeholder="핵심 요약 (LLM 장기기억에 주입되는 문장)"
              className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              value={newDetail}
              onChange={(e) => setNewDetail(e.target.value)}
              placeholder="상세 기록 (선택 · 별을 클릭했을 때 펼쳐지는 내용)"
              className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="kora-btn-glass min-h-[40px] px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleCreateManualMemory}
                disabled={!newTitle.trim() || !newSummary.trim()}
                className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold disabled:opacity-40"
              >
                별자리에 추가
              </button>
            </div>
          </section>
        )}

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="kora-surface grid grid-cols-2 sm:grid-cols-4 items-center gap-1 p-1 rounded-2xl w-full sm:w-auto">
            {(
              [
                { id: 'all', label: '전체' },
                { id: 'solo', label: '1:1 채팅' },
                { id: 'group', label: '그룹 채팅' },
                { id: 'char_to_char', label: '캐릭터간 상호작용' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setScopeFilter(f.id)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                  scopeFilter === f.id
                    ? 'kora-glass-pill text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className={`grid ${sessionOptions.length > 0 ? 'grid-cols-2' : 'grid-cols-1'} sm:flex items-center gap-2 w-full sm:w-auto`}>
            <select
              value={entityFilterId}
              onChange={(e) => setEntityFilterId(e.target.value)}
              aria-label="인물 필터"
              className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 w-full sm:w-auto"
            >
              <option value="all">모든 인물</option>
              <option value="user">{userName} (사용자)</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {sessionOptions.length > 0 && (
              <select
                value={sessionFilterId}
                onChange={(e) => setSessionFilterId(e.target.value)}
                aria-label="대화방 필터"
                className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 w-full sm:max-w-[180px]"
              >
                <option value="all">모든 대화방</option>
                {sessionOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.scope === 'group' ? '그룹' : '1:1'}] {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Category & Importance Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`h-8 px-3 rounded-full text-[11px] font-semibold border transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
              }`}
            >
              카테고리 전체
            </button>
            {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => {
              const meta = LTM_CATEGORY_META[cat];
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter((prev) => (prev === cat ? 'all' : cat))}
                  className={`h-8 px-3 rounded-full text-[11px] font-semibold border transition-colors ${
                    active
                      ? 'text-white border-transparent'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                  }`}
                  style={active ? { backgroundColor: meta.color } : undefined}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: '중요도 전체' },
                { id: '3plus', label: '★3+' },
                { id: '4plus', label: '★4+' },
                { id: '5', label: '★5' },
                { id: 'pinned', label: '고정됨' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  setImportanceFilter((prev) => (prev === opt.id ? 'all' : opt.id))
                }
                className={`h-7 px-2.5 rounded-full text-[11px] font-semibold border transition-colors ${
                  importanceFilter === opt.id
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-600 dark:text-amber-300'
                    : 'kora-btn-glass text-slate-500 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* MAIN CONSTELLATION STAR CHART + SELECTED DETAIL INSPECTOR */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Interactive Constellation Graph Canvas */}
          <section className="lg:col-span-8 kora-surface rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-slate-200/60 dark:border-white/[0.08] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  상호작용 별자리 그래프
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  별을 누르면 해당 3~5턴 기억의 상세 내용과 관계가 열립니다 · 드래그 이동 · 두 손가락 핀치 줌
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setZoom((z) => clampZoom(z + 0.25))}
                  className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-200"
                  aria-label="확대"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => clampZoom(z - 0.25))}
                  className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-200"
                  aria-label="축소"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setFocusedAnchorId(null);
                  }}
                  className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-200"
                  aria-label="화면 초기화"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 min-h-[340px] sm:min-h-[430px] bg-[#060B1A]/92 dark:bg-[#040713]/88 select-none overflow-hidden">
              {filteredMemories.length === 0 ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
                  <Sparkles className="w-7 h-7 text-indigo-400/75" />
                  <p className="text-sm font-semibold text-slate-100">
                    아직 기록된 별자리 기억이 없습니다
                  </p>
                  <p className="text-xs text-slate-400 max-w-sm">
                    {ltmSettings.turnInterval}턴마다 자동 요약되거나 상단에서 직접 추가할 수 있습니다.
                  </p>
                </div>
              ) : (
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${graph.width} ${graph.height}`}
                  className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                >
                  <defs>
                    <radialGradient id="koraStarGlow" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
                      <stop offset="45%" stopColor="#818CF8" stopOpacity="0.34" />
                      <stop offset="100%" stopColor="#818CF8" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="koraNightNebula" cx="50%" cy="46%" r="62%">
                      <stop offset="0%" stopColor="rgba(99, 102, 241, 0.16)" />
                      <stop offset="55%" stopColor="rgba(30, 58, 138, 0.08)" />
                      <stop offset="100%" stopColor="rgba(4, 7, 19, 0)" />
                    </radialGradient>
                  </defs>

                  {/* Deep Sky Nebula Backdrop */}
                  <rect width={graph.width} height={graph.height} fill="url(#koraNightNebula)" />

                  {/* Faint Background Field Stars */}
                  <g opacity="0.72">
                    {BG_STARS.map((s) => (
                      <circle
                        key={s.id}
                        className="kora-ltm-bg-star"
                        cx={s.x}
                        cy={s.y}
                        r={s.r}
                        fill="#E2E8F0"
                        opacity={s.opacity}
                      />
                    ))}
                  </g>

                  {/* Pan & Zoom Constellation Group */}
                  <g
                    transform={`translate(${graph.width / 2 + pan.x * zoom}, ${
                      graph.height / 2 + pan.y * zoom
                    }) scale(${zoom}) translate(${-graph.width / 2}, ${-graph.height / 2})`}
                  >
                    {/* Constellation Filaments */}
                    {graph.edges.map((edge) => {
                      const isSelectedEdge =
                        selectedMemoryId && edge.memoryId === selectedMemoryId;
                      const isCharBridge = edge.kind === 'char_bridge';
                      const isTimeline = edge.kind === 'timeline';
                      const dimmed =
                        Boolean(selectedMemoryId) &&
                        !isSelectedEdge &&
                        !isCharBridge;

                      return (
                        <line
                          key={edge.id}
                          x1={edge.x1}
                          y1={edge.y1}
                          x2={edge.x2}
                          y2={edge.y2}
                          stroke={edge.color}
                          strokeWidth={
                            isSelectedEdge ? 2.1 : isCharBridge ? 1.5 : isTimeline ? 0.9 : 1.1
                          }
                          strokeDasharray={
                            isTimeline ? '3 5' : isCharBridge ? '6 4' : undefined
                          }
                          opacity={
                            isSelectedEdge ? 0.95 : dimmed ? 0.22 : isCharBridge ? 0.65 : 0.56
                          }
                        />
                      );
                    })}

                    {/* Episode Memory Stars */}
                    {graph.stars.map((pt) => {
                      const isSelected = pt.memory.id === selectedMemoryId;
                      const linkedToFocusedAnchor =
                        !focusedAnchorId ||
                        pt.memory.participants.some((p) => p.id === focusedAnchorId) ||
                        pt.memory.interactions.some(
                          (l) =>
                            l.fromId === focusedAnchorId || l.toId === focusedAnchorId
                        );
                      const hasCharToChar = pt.memory.interactions.some(
                        (l) => l.isCharToChar
                      );

                      return (
                        <g
                          key={pt.memory.id}
                          data-star-interactive="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedMemoryId(pt.memory.id);
                            setEditingId(null);
                            setShowSourceExcerpt(false);
                          }}
                          className="cursor-pointer"
                          opacity={linkedToFocusedAnchor ? 1 : 0.24}
                        >
                          {/* Soft Halo */}
                          <circle
                            data-star-interactive="true"
                            cx={pt.x}
                            cy={pt.y}
                            r={isSelected ? pt.radius * 3.1 : pt.radius * 2.1}
                            fill={pt.color}
                            opacity={isSelected ? 0.26 : 0.12}
                          />

                          {/* Selection Orbit Ring */}
                          {isSelected && (
                            <circle
                              data-star-interactive="true"
                              cx={pt.x}
                              cy={pt.y}
                              r={pt.radius + 7}
                              fill="none"
                              stroke="#FFFFFF"
                              strokeWidth="1.2"
                              strokeDasharray="3 3"
                              opacity="0.85"
                            />
                          )}

                          {/* 4-point Star Flare for High Importance or Pinned */}
                          {(pt.memory.importance >= 4 || pt.memory.pinned || isSelected) && (
                            <path
                              data-star-interactive="true"
                              d={`M ${pt.x} ${pt.y - pt.radius * 2.1} L ${pt.x + 1.8} ${pt.y - 1.8} L ${pt.x + pt.radius * 2.1} ${pt.y} L ${pt.x + 1.8} ${pt.y + 1.8} L ${pt.x} ${pt.y + pt.radius * 2.1} L ${pt.x - 1.8} ${pt.y + 1.8} L ${pt.x - pt.radius * 2.1} ${pt.y} L ${pt.x - 1.8} ${pt.y - 1.8} Z`}
                              fill={pt.color}
                              opacity={isSelected ? 0.85 : 0.45}
                            />
                          )}

                          {/* Core Luminous Star */}
                          <circle
                            data-star-interactive="true"
                            cx={pt.x}
                            cy={pt.y}
                            r={pt.radius}
                            fill={pt.color}
                            stroke="#FFFFFF"
                            strokeWidth={isSelected ? 1.8 : 0.9}
                          />

                          {/* Inner White Stellar Core */}
                          <circle
                            data-star-interactive="true"
                            cx={pt.x}
                            cy={pt.y}
                            r={Math.max(2, pt.radius * 0.42)}
                            fill="#FFFFFF"
                            opacity="0.92"
                          />

                          {/* Invisible enlarged touch hitbox */}
                          <circle
                            data-star-interactive="true"
                            cx={pt.x}
                            cy={pt.y}
                            r={22}
                            fill="transparent"
                          />

                          {/* Concise Star Label */}
                          <text
                            data-star-interactive="true"
                            x={pt.x}
                            y={pt.y + pt.radius + 14}
                            textAnchor="middle"
                            fill={isSelected ? '#FFFFFF' : 'rgba(226, 232, 240, 0.84)'}
                            fontSize={isSelected ? 11.5 : 10}
                            fontWeight={isSelected ? 700 : 500}
                          >
                            {pt.memory.title.length > 14
                              ? `${pt.memory.title.slice(0, 14)}…`
                              : pt.memory.title}
                          </text>
                          {hasCharToChar && (
                            <text
                              data-star-interactive="true"
                              x={pt.x}
                              y={pt.y + pt.radius + 25}
                              textAnchor="middle"
                              fill="#5EEAD4"
                              fontSize="8.5"
                              opacity="0.82"
                            >
                              캐릭터간 교류
                            </text>
                          )}
                        </g>
                      );
                    })}

                    {/* Major Entity Anchor Stars (User & Characters) */}
                    {graph.anchors.map((anchor) => {
                      const isUser = anchor.kind === 'user';
                      const isFocused = focusedAnchorId === anchor.id;
                      const r = isUser ? 16 : 14;
                      return (
                        <g
                          key={anchor.id}
                          data-star-interactive="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedAnchorId((prev) =>
                              prev === anchor.id ? null : anchor.id
                            );
                          }}
                          className="cursor-pointer"
                        >
                          <circle
                            data-star-interactive="true"
                            cx={anchor.x}
                            cy={anchor.y}
                            r={r + 12}
                            fill={anchor.color}
                            opacity={isFocused ? 0.25 : 0.11}
                          />
                          <circle
                            data-star-interactive="true"
                            cx={anchor.x}
                            cy={anchor.y}
                            r={r}
                            fill={isUser ? '#1E293B' : '#0F172A'}
                            stroke={anchor.color}
                            strokeWidth={isFocused ? 2.5 : 1.7}
                          />
                          <text
                            data-star-interactive="true"
                            x={anchor.x}
                            y={anchor.y + 4}
                            textAnchor="middle"
                            fill="#F8FAFC"
                            fontSize="10.5"
                            fontWeight="700"
                          >
                            {anchor.name.slice(0, 2)}
                          </text>
                          <text
                            data-star-interactive="true"
                            x={anchor.x}
                            y={anchor.y - r - 8}
                            textAnchor="middle"
                            fill="#F8FAFC"
                            fontSize="11.5"
                            fontWeight="700"
                          >
                            {anchor.name}
                            {isUser ? ' (나)' : ''}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </svg>
              )}
            </div>

            {/* Clean Unboxed Relation Legend Footer */}
            <div className="px-4 py-2 border-t border-slate-200/60 dark:border-white/[0.08] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              {(Object.keys(RELATION_META) as LtmRelationType[]).map((key) => (
                <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: RELATION_META[key].color }}
                  />
                  {RELATION_META[key].label}
                </span>
              ))}
            </div>
          </section>

          {/* Right Detail Panel for Clicked Star */}
          <section className="lg:col-span-4 kora-surface rounded-2xl p-4 flex flex-col justify-between gap-3">
            {!selectedMemory ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  별을 선택해 주세요
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  기억 항목을 선택하면 요약과 관계 정보가 표시됩니다.
                </p>
              </div>
            ) : editingId === selectedMemory.id ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    기억 내용 수정
                  </h2>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    취소
                  </button>
                </div>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs font-semibold text-slate-900 dark:text-white"
                />
                <div className="flex gap-2">
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as LtmCategory)}
                    className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {LTM_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={editEmotion}
                    onChange={(e) => setEditEmotion(e.target.value)}
                    placeholder="감정"
                    className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                  <select
                    value={editImportance}
                    onChange={(e) =>
                      setEditImportance(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                    }
                    className="kora-input h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        중요도 {n}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={3}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  placeholder="핵심 요약"
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white leading-relaxed"
                />
                {settings && (
                  <MlKitTextAssistBar
                    value={editSummary}
                    onChange={setEditSummary}
                    settings={settings}
                    models={models}
                    actions={['stt', 'proofread', 'rewrite', 'summarize']}
                    summarizeInputType="conversation"
                    compact
                  />
                )}
                <textarea
                  rows={4}
                  value={editDetail}
                  onChange={(e) => setEditDetail(e.target.value)}
                  placeholder="상세 기록"
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white leading-relaxed"
                />
                {settings && (
                  <MlKitTextAssistBar
                    value={editDetail}
                    onChange={setEditDetail}
                    settings={settings}
                    models={models}
                    actions={['stt', 'proofread', 'rewrite', 'summarize']}
                    summarizeInputType="article"
                    compact
                  />
                )}
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="kora-btn-primary w-full min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  수정 저장
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-3 overflow-y-auto max-h-[420px] pr-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        {(() => {
                          const catMeta = LTM_CATEGORY_META[inferLtmCategory(selectedMemory)];
                          return (
                            <span
                              className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold"
                              style={{ backgroundColor: catMeta.bg, color: catMeta.color }}
                            >
                              {catMeta.label}
                            </span>
                          );
                        })()}
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono bg-amber-500/12 text-amber-600 dark:text-amber-300">
                          {'★'.repeat(selectedMemory.importance)}
                          {'☆'.repeat(5 - selectedMemory.importance)}
                        </span>
                      </div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                        {selectedMemory.title}
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        {selectedMemory.scope === 'group' ? '그룹 채팅' : '1:1 채팅'} ·{' '}
                        {selectedMemory.sessionName} · 턴 {selectedMemory.turnRange[0]}–
                        {selectedMemory.turnRange[1]}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        감정: {selectedMemory.emotion} · {selectedMemory.createdAt}
                      </p>
                    </div>
                    {settings && (
                      <MlKitTtsButton
                        text={`${selectedMemory.title}. ${selectedMemory.summary}${
                          selectedMemory.detail && selectedMemory.detail !== selectedMemory.summary
                            ? `. ${selectedMemory.detail}`
                            : ''
                        }`}
                        itemId={`ltm-${selectedMemory.id}`}
                        settings={settings}
                        models={models}
                        compact
                      />
                    )}
                  </div>

                  {/* Summary */}
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      핵심 요약 (프롬프트 주입 내용)
                    </p>
                    <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                      {selectedMemory.summary}
                    </p>
                  </div>

                  {/* Detailed Memory */}
                  {selectedMemory.detail && selectedMemory.detail !== selectedMemory.summary && (
                    <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        상세 기억 내용
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {selectedMemory.detail}
                      </p>
                    </div>
                  )}

                  {/* Interactions (User <-> Char AND Char <-> Char) */}
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      연결된 상호작용 ({selectedMemory.interactions.length})
                    </p>
                    {selectedMemory.interactions.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        기록된 상호작용 링크가 없습니다.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedMemory.interactions.map((link, idx) => {
                          const meta = RELATION_META[link.relationType];
                          return (
                            <div
                              key={`${link.fromId}-${link.toId}-${idx}`}
                              className="p-2.5 rounded-xl bg-white/30 dark:bg-white/[0.04] border border-white/50 dark:border-white/[0.09] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-900 dark:text-white truncate">
                                  {link.fromName} ↔ {link.toName}
                                </span>
                                <span
                                  className="text-[11px] font-semibold shrink-0"
                                  style={{ color: meta.color }}
                                >
                                  {meta.label}
                                  {link.isCharToChar ? ' · 캐릭터간' : ''}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                                {link.label}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Keywords */}
                  {selectedMemory.keywords.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        키워드: {selectedMemory.keywords.join(' · ')}
                      </p>
                    </div>
                  )}

                  {/* Source Turn Excerpt Toggle */}
                  {selectedMemory.sourceExcerpt && (
                    <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setShowSourceExcerpt((v) => !v)}
                        className="text-[11px] font-semibold text-[#3B9EFF] hover:underline"
                      >
                        {showSourceExcerpt ? '원본 대화 발췌 숨기기' : '원본 3~5턴 대화 발췌 보기'}
                      </button>
                      {showSourceExcerpt && (
                        <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-white/25 dark:bg-black/25 p-2.5 rounded-xl whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                          {selectedMemory.sourceExcerpt}
                        </pre>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMemory({
                        ...selectedMemory,
                        pinned: !selectedMemory.pinned,
                      })
                    }
                    className={`flex-1 min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      selectedMemory.pinned
                        ? 'border border-amber-400/55 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    {selectedMemory.pinned ? '상시 기억 고정됨' : '상시 고정'}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditMemory(selectedMemory)}
                    className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    편집
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextId =
                        filteredMemories.find((m) => m.id !== selectedMemory.id)?.id ||
                        null;
                      onDeleteMemory(selectedMemory.id);
                      setSelectedMemoryId(nextId);
                    }}
                    className="kora-btn-glass min-h-[38px] min-w-[38px] rounded-xl text-slate-500 hover:text-rose-500 flex items-center justify-center"
                    aria-label="기억 삭제"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}
          </section>
        </div>

        {/* BOTTOM SECTION: Accumulated Memory List */}
        <section className="kora-surface rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                누적된 장기기억 리스트
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                표시 중 {filteredMemories.length}개 / 전체 {memories.length}개
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="기억 제목 · 내용 · 인물 · 키워드 검색..."
                className="kora-input w-full h-9 pl-8 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {filteredMemories.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              조건에 맞는 누적 기억이 없습니다.
            </p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-white/[0.08]">
              {filteredMemories.map((mem) => {
                const isSelected = mem.id === selectedMemoryId;
                const dominantRel = mem.interactions[0]?.relationType || 'neutral';
                const relMeta = RELATION_META[dominantRel];
                const catMeta = LTM_CATEGORY_META[inferLtmCategory(mem)];
                const hasCharToChar = mem.interactions.some((l) => l.isCharToChar);

                return (
                  <div
                    key={mem.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => focusStarInView(mem.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        focusStarInView(mem.id);
                      }
                    }}
                    className={`w-full text-left py-3 px-2.5 rounded-xl transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/12 dark:bg-indigo-400/14'
                        : 'hover:bg-white/30 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: relMeta.color }}
                        />
                        <span
                          className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0"
                          style={{ backgroundColor: catMeta.bg, color: catMeta.color }}
                        >
                          {catMeta.label}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {mem.title}
                        </h3>
                        {mem.pinned && (
                          <Pin className="w-3 h-3 text-amber-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                        {mem.summary}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {mem.scope === 'group' ? '그룹' : '1:1'} · {mem.sessionName} · 턴{' '}
                        {mem.turnRange[0]}–{mem.turnRange[1]} · {mem.emotion}
                        {hasCharToChar ? ' · 캐릭터간 상호작용 포함' : ''} · {mem.createdAt}
                      </p>
                    </div>

                    <div className="shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1.5">
                      <div className="text-right space-y-0.5">
                        <p
                          className="text-xs font-semibold whitespace-nowrap"
                          style={{ color: relMeta.color }}
                        >
                          {relMeta.label}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          관계 {mem.interactions.length} · {'★'.repeat(mem.importance)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateMemory({ ...mem, pinned: !mem.pinned });
                          }}
                          className={`h-7 px-2 rounded-lg text-[10.5px] font-semibold flex items-center gap-1 transition-colors ${
                            mem.pinned
                              ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-400/40'
                              : 'kora-btn-glass text-slate-500 dark:text-slate-400'
                          }`}
                          title={mem.pinned ? '고정 해제' : '상시 고정'}
                        >
                          <Pin className="w-3 h-3" />
                          {mem.pinned ? '고정됨' : '고정'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMemory(mem.id);
                            if (selectedMemoryId === mem.id) {
                              setSelectedMemoryId(
                                filteredMemories.find((x) => x.id !== mem.id)?.id || null
                              );
                            }
                          }}
                          className="kora-btn-glass h-7 w-7 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                          title="기억 삭제"
                          aria-label="기억 삭제"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
