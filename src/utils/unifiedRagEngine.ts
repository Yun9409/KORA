import type {
  CharacterCard,
  EngineSettings,
  GroupWorldview,
  LorebookCategory,
  LorebookEntry,
  LorebookSettings,
  LtmMemoryNode,
} from '../types/studio';
import { inferLtmCategory, LTM_CATEGORY_META } from './ltmEngine';
import { estimateTextTokens } from './localBackends';
import { getEffectiveContextSizeForRuntime } from './onDeviceLifecycle';
import {
  cosineSimilarity,
  embedWithMlKit,
  isMlKitFeatureUsable,
} from './mlKitGenAiService';

export type UnifiedRagSourceType =
  | 'char_profile'
  | 'char_lore'
  | 'world_overview'
  | 'world_lore'
  | 'ltm';

export type UnifiedRagTier = 1 | 2 | 3;
export type UnifiedRagMode = 'solo' | 'group' | 'workshop';
export type UnifiedRagRuntimeProfile = 'litert' | 'llama' | 'aicore' | 'api';

export interface UnifiedRagChunk {
  id: string;
  entityKey: string;
  sourceType: UnifiedRagSourceType;
  scope: 'character' | 'worldview' | 'ltm';
  characterId?: string;
  characterName?: string;
  worldviewId?: string;
  worldviewName?: string;
  ltmNodeId?: string;
  ltmScope?: 'solo' | 'group';
  ltmSessionId?: string;
  ltmPrimaryCharId?: string;
  ltmParticipantCharIds?: string[];
  ltmPinned?: boolean;
  ltmImportance?: 1 | 2 | 3 | 4 | 5;
  ltmTurnRange?: [number, number];
  loreCategory?: LorebookCategory;
  title: string;
  content: string;
  tokens: string[];
  keywords: string[];
  aliases: string[];
  secondaryKeys?: string[];
  selective?: boolean;
  caseSensitive?: boolean;
  useRegex?: boolean;
  activationPercent?: number;
  alwaysInclude: boolean;
  isCoreIdentity?: boolean;
  insertionOrder: number;
  priorityWeight: number;
  termFreqs: Map<string, number>;
  docLength: number;
  tokenCost: number;
  contentHash: string;
}

export interface UnifiedRagHit {
  chunk: UnifiedRagChunk;
  tier: UnifiedRagTier;
  score: number;
  matchedTerms: string[];
  hopFromTitle?: string;
}

export interface UnifiedRagTraceEntry {
  id: string;
  timestamp: string;
  caller: string;
  mode: UnifiedRagMode;
  called: boolean;
  querySummary: string;
  hitCount: number;
  tierCounts: { tier1: number; tier2: number; tier3: number };
  totalIndexed: number;
  scopedCandidates: number;
  totalTokensUsed: number;
  tokenBudget: number;
  runtimeProfile: UnifiedRagRuntimeProfile;
  durationMs: number;
  hitTitles: string[];
  hopLinks: string[];
}

export interface UnifiedRagResult {
  hits: UnifiedRagHit[];
  loreHits: UnifiedRagHit[];
  ltmHits: UnifiedRagHit[];
  tierCounts: { tier1: number; tier2: number; tier3: number };
  totalTokensUsed: number;
  tokenBudget: number;
  runtimeProfile: UnifiedRagRuntimeProfile;
  promptBlock: string;
  trace: UnifiedRagTraceEntry;
}

export interface UnifiedRagSearchOptions {
  caller: string;
  mode: UnifiedRagMode;
  query: string;
  recentTurns?: string[];
  keywords?: string[];
  activeCharacterId?: string;
  participantCharacterIds?: string[];
  linkedCharacterIds?: string[];
  worldviewId?: string;
  sessionId?: string;
  excludeSelfProfileCharId?: string;
  ltmEnabled?: boolean;
  includeCharToCharInSolo?: boolean;
  maxLtmHits?: number;
  activeTurnCount?: number;
  sentHistoryWindow?: number;
  settings?: EngineSettings;
  loreSettings?: LorebookSettings;
  tokenBudgetOverride?: number;
  enabled?: boolean;
  silentPreview?: boolean;
  includeLtm?: boolean;
  includeLore?: boolean;
}

const STOPWORDS = new Set([
  '그리고',
  '하지만',
  '그러나',
  '있다',
  '없다',
  '하는',
  '했다',
  '이다',
  '된다',
  '것이다',
  '그녀',
  '그는',
  '나는',
  '너는',
  '우리',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'are',
  'was',
  'were',
]);

const KO_PARTICLE_RE =
  /([\uAC00-\uD7A3]{2,})(?:으로|에서|까지|부터|처럼|보다|에게|한테|은|는|이|가|을|를|의|에|로|와|과|도|만)$/;

const HAN_OR_HANGUL_RE = /[\uAC00-\uD7A3\u4E00-\u9FFF]/;

function fnv1aHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function deterministicPercent(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100;
}

const chunkEmbeddingCache = new Map<string, number[]>();
const queryEmbeddingCache = new Map<string, number[]>();
const embeddingInFlight = new Set<string>();
let semanticCacheVersion = 0;

function scheduleUnifiedRagEmbeddingWarm(
  queryText: string,
  chunks: UnifiedRagChunk[],
  settings?: EngineSettings
): void {
  if (
    !settings ||
    settings.mlKitGenAi?.enableSemanticRagRerank === false ||
    !isMlKitFeatureUsable('embedding', settings)
  ) {
    return;
  }
  const cleanQ = queryText.trim().slice(0, 500);
  if (cleanQ.length >= 2) {
    const qHash = fnv1aHash(cleanQ);
    if (!queryEmbeddingCache.has(qHash) && !embeddingInFlight.has(`q:${qHash}`)) {
      embeddingInFlight.add(`q:${qHash}`);
      void embedWithMlKit({
        text: cleanQ,
        taskType: 'retrieval_query',
        settings,
        isBackground: true,
      })
        .then((res) => {
          if (res.vector.length > 0) {
            if (queryEmbeddingCache.size >= 40) {
              const first = queryEmbeddingCache.keys().next().value;
              if (first) queryEmbeddingCache.delete(first);
            }
            queryEmbeddingCache.set(qHash, res.vector);
            semanticCacheVersion += 1;
          }
        })
        .catch(() => {})
        .finally(() => embeddingInFlight.delete(`q:${qHash}`));
    }
  }

  let scheduled = 0;
  for (const chunk of chunks) {
    if (scheduled >= 10) break;
    if (chunkEmbeddingCache.has(chunk.contentHash)) continue;
    const inflightKey = `c:${chunk.contentHash}`;
    if (embeddingInFlight.has(inflightKey)) continue;
    const docText = `${chunk.title}\n${chunk.content}`.trim().slice(0, 700);
    if (!docText) continue;
    embeddingInFlight.add(inflightKey);
    scheduled += 1;
    void embedWithMlKit({
      text: docText,
      taskType: 'retrieval_document',
      documentTitle: chunk.title,
      settings,
      isBackground: true,
    })
      .then((res) => {
        if (res.vector.length > 0) {
          if (chunkEmbeddingCache.size >= 400) {
            const first = chunkEmbeddingCache.keys().next().value;
            if (first) chunkEmbeddingCache.delete(first);
          }
          chunkEmbeddingCache.set(chunk.contentHash, res.vector);
          semanticCacheVersion += 1;
        }
      })
      .catch(() => {})
      .finally(() => embeddingInFlight.delete(inflightKey));
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tokenizeUnified(text: string): {
  wordTokens: string[];
  bigramTokens: string[];
  allTokens: string[];
  termFreqs: Map<string, number>;
} {
  const raw = (text || '')
    .toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .split(/[\s_]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

  const wordTokens: string[] = [];
  const bigramTokens: string[] = [];
  const termFreqs = new Map<string, number>();

  const bump = (tok: string) => {
    termFreqs.set(tok, (termFreqs.get(tok) || 0) + 1);
  };

  for (const token of raw) {
    wordTokens.push(token);
    bump(token);

    let stem = token;
    if (token.length >= 3) {
      const m = KO_PARTICLE_RE.exec(token);
      if (m?.[1] && m[1].length >= 2 && !STOPWORDS.has(m[1])) {
        stem = m[1];
        wordTokens.push(stem);
        bump(stem);
      }
    }

    if (stem.length >= 2 && HAN_OR_HANGUL_RE.test(stem)) {
      const maxEnd = Math.min(stem.length - 1, 16);
      for (let i = 0; i < maxEnd; i++) {
        const bg = `2g:${stem.slice(i, i + 2)}`;
        bigramTokens.push(bg);
        bump(bg);
      }
    }
  }

  return {
    wordTokens: Array.from(new Set(wordTokens)),
    bigramTokens: Array.from(new Set(bigramTokens)),
    allTokens: Array.from(termFreqs.keys()),
    termFreqs,
  };
}

function chunkText(text: string, maxChars = 320): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\r?\n{2,}|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      chunks.push(para);
      continue;
    }

    const sentences = para
      .split(/(?<=[.!?。])\s+|(?<=,)\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let buffer = '';
    for (const part of sentences) {
      if (!buffer) {
        if (part.length <= maxChars) {
          buffer = part;
        } else {
          for (let i = 0; i < part.length; i += maxChars) {
            const slice = part.slice(i, i + maxChars).trim();
            if (slice) chunks.push(slice);
          }
        }
        continue;
      }
      if (buffer.length + 1 + part.length <= maxChars) {
        buffer = `${buffer} ${part}`;
      } else {
        chunks.push(buffer);
        if (part.length <= maxChars) {
          buffer = part;
        } else {
          for (let i = 0; i < part.length; i += maxChars) {
            const slice = part.slice(i, i + maxChars).trim();
            if (slice) chunks.push(slice);
          }
          buffer = '';
        }
      }
    }
    if (buffer) {
      chunks.push(buffer);
    }
  }

  return chunks;
}

type ProfileSectionKind =
  | 'appearance'
  | 'personality'
  | 'speech'
  | 'background'
  | 'relation'
  | 'general';

function classifyProfileHeading(heading: string): ProfileSectionKind {
  if (/외형|외모|복장|의상|인상|appearance|visual/i.test(heading)) return 'appearance';
  if (/말투|화법|습관|버릇|대사|호칭|speech|dialogue|manner/i.test(heading)) return 'speech';
  if (/성격|내면|가치관|동기|약점|감정|personality|temperament/i.test(heading)) return 'personality';
  if (/관계|세계관|세력|접점|인물|relation|world|faction/i.test(heading)) return 'relation';
  if (/배경|스토리|과거|목표|출신|사건|backstory|goal|history/i.test(heading)) return 'background';
  return 'general';
}

function splitProfileSections(
  description: string
): Array<{ heading: string; kind: ProfileSectionKind; body: string }> {
  const clean = (description || '').trim();
  if (!clean) return [];

  const lines = clean.split(/\r?\n/);
  const headingLineRe =
    /^(?:#{1,4}\s*(.+?)\s*|\[([^\]\n]{2,40})\]\s*:?|\*\*([^*]{2,40})\*\*\s*:?)$/;

  const sections: Array<{ heading: string; kind: ProfileSectionKind; body: string }> = [];
  let currentHeading = '상세 설정';
  let currentKind: ProfileSectionKind = 'general';
  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join('\n').trim();
    if (body) {
      sections.push({ heading: currentHeading, kind: currentKind, body });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const m = headingLineRe.exec(trimmed);
    if (m) {
      const candidate = (m[1] || m[2] || m[3] || '').trim();
      const detected = classifyProfileHeading(candidate);
      if (detected !== 'general' || candidate.length <= 28) {
        flush();
        currentHeading = candidate || '상세 설정';
        currentKind = detected;
        continue;
      }
    }
    buffer.push(line);
  }
  flush();

  return sections.length > 0
    ? sections
    : [{ heading: '상세 설정', kind: 'general', body: clean }];
}

export function inferLoreCategory(entry: LorebookEntry): LorebookCategory {
  if (entry.category) return entry.category;
  const probe = `${entry.folder || ''} ${entry.name || ''}`.toLowerCase();
  if (/인물|캐릭터|npc|character|person/i.test(probe)) return 'character';
  if (/장소|지역|도시|건물|공간|location|place|area/i.test(probe)) return 'location';
  if (/세력|집단|조직|길드|국가|가문|faction|org|guild/i.test(probe)) return 'faction';
  if (/사건|역사|연대기|전쟁|전설|event|history|lore/i.test(probe)) return 'event';
  if (/규칙|설정|시스템|법칙|능력|마법|기술|rule|system|magic/i.test(probe)) return 'rule';
  return 'general';
}

function doesKeyMatch(
  haystack: string,
  haystackLower: string,
  rawKey: string,
  opts: { caseSensitive?: boolean; useRegex?: boolean; fullWordMatching?: boolean }
): boolean {
  const key = rawKey.trim();
  if (!key) return false;

  if (opts.useRegex || (key.startsWith('/') && key.lastIndexOf('/') > 0)) {
    try {
      let pattern = key;
      let flags = opts.caseSensitive ? '' : 'i';
      if (key.startsWith('/') && key.lastIndexOf('/') > 0) {
        const lastSlash = key.lastIndexOf('/');
        pattern = key.slice(1, lastSlash);
        flags = key.slice(lastSlash + 1) || flags;
      }
      return new RegExp(pattern, flags).test(haystack);
    } catch {
      return false;
    }
  }

  if (opts.fullWordMatching) {
    try {
      const re = new RegExp(
        `(^|[^\\p{L}\\p{N}_])${escapeRegExp(key)}(?=$|[^\\p{L}\\p{N}_])`,
        opts.caseSensitive ? 'u' : 'iu'
      );
      return re.test(haystack);
    } catch {
      // Fallback below
    }
  }

  if (opts.caseSensitive) {
    return haystack.includes(key);
  }
  return haystackLower.includes(key.toLowerCase());
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function computeAdaptiveRagBudget(
  settings?: EngineSettings,
  loreSettings?: LorebookSettings,
  override?: number
): { runtimeProfile: UnifiedRagRuntimeProfile; tokenBudget: number } {
  const runtimeProfile: UnifiedRagRuntimeProfile =
    settings?.activeLlmRuntime === 'aicore'
      ? 'aicore'
      : settings?.activeLlmRuntime === 'litert_native'
        ? 'litert'
        : settings?.activeLlmRuntime === 'llama_native'
          ? 'llama'
          : 'api';

  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return { runtimeProfile, tokenBudget: Math.max(256, Math.round(override)) };
  }

  const ctx = settings
    ? getEffectiveContextSizeForRuntime(settings)
    : runtimeProfile === 'aicore'
      ? 3584
      : runtimeProfile === 'litert'
        ? 4096
        : runtimeProfile === 'llama'
          ? 8192
          : 16384;

  let computed =
    runtimeProfile === 'aicore'
      ? clamp(Math.floor(ctx * 0.14), 280, 520)
      : runtimeProfile === 'litert'
        ? ctx <= 4096
          ? clamp(Math.floor(ctx * 0.14), 320, 560)
          : clamp(Math.floor(ctx * 0.24), 1000, 3200)
        : runtimeProfile === 'llama'
          ? ctx <= 4096
            ? clamp(Math.floor(ctx * 0.22), 450, 960)
            : clamp(Math.floor(ctx * 0.25), 700, 2800)
          : clamp(Math.floor(ctx * 0.28), 1200, 4800);

  if (loreSettings?.tokenBudget && loreSettings.tokenBudget > 0) {
    const capFloor =
      runtimeProfile === 'aicore'
        ? 280
        : runtimeProfile === 'litert' && ctx <= 4096
          ? 320
          : runtimeProfile === 'litert' && ctx > 4096
            ? 1000
            : 420;
    const budgetPad =
      runtimeProfile === 'aicore' || (runtimeProfile === 'litert' && ctx <= 4096) ? 300 : 600;
    computed = Math.min(computed, Math.max(capFloor, loreSettings.tokenBudget + budgetPad));
  }

  return { runtimeProfile, tokenBudget: computed };
}

function computeCharSignature(c: CharacterCard): string {
  const loreSig = (c.lorebook || [])
    .map(
      (l) =>
        `${l.id}:${l.enabled ? 1 : 0}:${l.alwaysActive || l.constant ? 1 : 0}:${l.insertionOrder}:${l.category || ''}:${(l.aliases || []).join(',')}:${l.keys.join(',')}:${l.name}:${fnv1aHash(l.content || '')}`
    )
    .join(';');
  return [
    c.name,
    c.nickname || '',
    c.subtitle || '',
    c.worldviewId || '',
    (c.tags || []).join(','),
    fnv1aHash(c.description || ''),
    fnv1aHash(c.personality || ''),
    fnv1aHash(c.scenario || ''),
    fnv1aHash(c.mesExample || ''),
    fnv1aHash(c.additionalText || ''),
    loreSig,
  ].join('|');
}

function computeWorldSignature(w: GroupWorldview): string {
  const loreSig = (w.lorebook || [])
    .map(
      (l) =>
        `${l.id}:${l.enabled ? 1 : 0}:${l.alwaysActive || l.constant ? 1 : 0}:${l.insertionOrder}:${l.category || ''}:${(l.aliases || []).join(',')}:${l.keys.join(',')}:${l.name}:${fnv1aHash(l.content || '')}`
    )
    .join(';');
  return [
    w.name,
    w.updatedAt || '',
    fnv1aHash(w.description || ''),
    fnv1aHash(w.scenario || ''),
    loreSig,
  ].join('|');
}

function computeLtmSignature(m: LtmMemoryNode): string {
  return [
    m.id,
    m.scope,
    m.sessionId,
    m.primaryCharId || '',
    m.category || '',
    m.pinned ? 1 : 0,
    m.importance,
    m.turnRange.join('-'),
    fnv1aHash(`${m.title}|${m.summary}|${m.keywords.join(',')}|${m.interactions.map((i) => i.label).join(',')}`),
  ].join('|');
}

const MAX_TRACE_ENTRIES = 40;
const unifiedTraceBuffer: UnifiedRagTraceEntry[] = [];

export function getUnifiedRagLogs(): UnifiedRagTraceEntry[] {
  return [...unifiedTraceBuffer];
}

export function clearUnifiedRagLogs(): void {
  unifiedTraceBuffer.length = 0;
}

function recordUnifiedTrace(trace: UnifiedRagTraceEntry): void {
  unifiedTraceBuffer.unshift(trace);
  if (unifiedTraceBuffer.length > MAX_TRACE_ENTRIES) {
    unifiedTraceBuffer.length = MAX_TRACE_ENTRIES;
  }
}

export class UnifiedRagIndex {
  private chunksById = new Map<string, UnifiedRagChunk>();
  private entitySignatures = new Map<string, string>();
  private entityChunkIds = new Map<string, string[]>();
  private invertedIndex = new Map<string, Set<string>>();
  private keywordIndex = new Map<string, Set<string>>();
  private totalDocLength = 0;
  private version = 0;
  private queryMemo = new Map<string, UnifiedRagResult>();

  public getStats(): {
    totalChunks: number;
    charChunks: number;
    loreChunks: number;
    worldChunks: number;
    ltmChunks: number;
    version: number;
  } {
    let charChunks = 0;
    let loreChunks = 0;
    let worldChunks = 0;
    let ltmChunks = 0;
    for (const c of this.chunksById.values()) {
      if (c.sourceType === 'char_profile') charChunks++;
      else if (c.sourceType === 'char_lore') loreChunks++;
      else if (c.sourceType === 'world_overview' || c.sourceType === 'world_lore') worldChunks++;
      else if (c.sourceType === 'ltm') ltmChunks++;
    }
    return {
      totalChunks: this.chunksById.size,
      charChunks,
      loreChunks,
      worldChunks,
      ltmChunks,
      version: this.version,
    };
  }

  public sync(
    characters: CharacterCard[],
    worldviews: GroupWorldview[],
    ltmMemories: LtmMemoryNode[] = []
  ): boolean {
    const incoming = new Map<string, { sig: string; build: () => UnifiedRagChunk[] }>();

    for (const c of characters) {
      const entityKey = `char:${c.id}`;
      incoming.set(entityKey, {
        sig: computeCharSignature(c),
        build: () => this.buildCharacterChunks(entityKey, c),
      });
    }

    for (const w of worldviews) {
      const entityKey = `world:${w.id}`;
      incoming.set(entityKey, {
        sig: computeWorldSignature(w),
        build: () => this.buildWorldviewChunks(entityKey, w),
      });
    }

    for (const m of ltmMemories) {
      const entityKey = `ltm:${m.id}`;
      incoming.set(entityKey, {
        sig: computeLtmSignature(m),
        build: () => [this.buildLtmChunk(entityKey, m)],
      });
    }

    let changed = false;

    for (const existingKey of Array.from(this.entitySignatures.keys())) {
      if (!incoming.has(existingKey)) {
        this.removeEntity(existingKey);
        changed = true;
      }
    }

    for (const [entityKey, item] of incoming.entries()) {
      const prevSig = this.entitySignatures.get(entityKey);
      if (prevSig === item.sig) continue;
      this.removeEntity(entityKey);
      const nextChunks = item.build();
      this.addEntityChunks(entityKey, item.sig, nextChunks);
      changed = true;
    }

    if (changed) {
      this.version += 1;
      this.queryMemo.clear();
    }
    return changed;
  }

  private removeEntity(entityKey: string): void {
    const ids = this.entityChunkIds.get(entityKey);
    if (ids) {
      for (const id of ids) {
        const chunk = this.chunksById.get(id);
        if (!chunk) continue;
        this.totalDocLength = Math.max(0, this.totalDocLength - chunk.docLength);
        for (const tok of chunk.tokens) {
          const set = this.invertedIndex.get(tok);
          if (set) {
            set.delete(id);
            if (set.size === 0) this.invertedIndex.delete(tok);
          }
        }
        for (const kw of [...chunk.keywords, ...chunk.aliases]) {
          const kLower = kw.trim().toLowerCase();
          if (!kLower) continue;
          const set = this.keywordIndex.get(kLower);
          if (set) {
            set.delete(id);
            if (set.size === 0) this.keywordIndex.delete(kLower);
          }
        }
        this.chunksById.delete(id);
      }
      this.entityChunkIds.delete(entityKey);
    }
    this.entitySignatures.delete(entityKey);
  }

  private addEntityChunks(
    entityKey: string,
    sig: string,
    chunks: UnifiedRagChunk[]
  ): void {
    const ids: string[] = [];
    for (const chunk of chunks) {
      this.chunksById.set(chunk.id, chunk);
      ids.push(chunk.id);
      this.totalDocLength += chunk.docLength;

      for (const tok of chunk.tokens) {
        let set = this.invertedIndex.get(tok);
        if (!set) {
          set = new Set<string>();
          this.invertedIndex.set(tok, set);
        }
        set.add(chunk.id);
      }

      for (const kw of [...chunk.keywords, ...chunk.aliases]) {
        const kLower = kw.trim().toLowerCase();
        if (!kLower) continue;
        let set = this.keywordIndex.get(kLower);
        if (!set) {
          set = new Set<string>();
          this.keywordIndex.set(kLower, set);
        }
        set.add(chunk.id);
      }
    }
    this.entityChunkIds.set(entityKey, ids);
    this.entitySignatures.set(entityKey, sig);
  }

  private makeChunk(
    partial: Omit<
      UnifiedRagChunk,
      'tokens' | 'termFreqs' | 'docLength' | 'tokenCost' | 'contentHash'
    >
  ): UnifiedRagChunk {
    const indexText = [
      partial.title,
      partial.keywords.join(' '),
      partial.aliases.join(' '),
      (partial.secondaryKeys || []).join(' '),
      partial.content,
    ]
      .filter(Boolean)
      .join(' ');
    const tok = tokenizeUnified(indexText);
    let docLength = 0;
    for (const freq of tok.termFreqs.values()) {
      docLength += freq;
    }
    return {
      ...partial,
      tokens: tok.allTokens,
      termFreqs: tok.termFreqs,
      docLength: Math.max(1, docLength),
      tokenCost: Math.max(8, estimateTextTokens(`${partial.title}: ${partial.content}`)),
      contentHash: fnv1aHash(partial.content.trim().toLowerCase()),
    };
  }

  private buildCharacterChunks(entityKey: string, card: CharacterCard): UnifiedRagChunk[] {
    const chunks: UnifiedRagChunk[] = [];
    const baseKeywords = Array.from(
      new Set([card.name, card.nickname || '', ...(card.tags || [])].map((s) => s.trim()).filter(Boolean))
    );

    // Core identity skeleton chunk for Tier 1 (never includes visualAppearance / visualOutfits)
    const coreParts = [
      card.subtitle?.trim() ? `소개: ${card.subtitle.trim()}` : '',
      card.personality?.trim()
        ? `성격·말투: ${card.personality.trim().slice(0, 180)}`
        : '',
      !card.personality?.trim() && card.description?.trim()
        ? `개요: ${card.description.trim().slice(0, 180)}`
        : '',
    ].filter(Boolean);

    if (coreParts.length > 0) {
      chunks.push(
        this.makeChunk({
          id: `char:${card.id}:core`,
          entityKey,
          sourceType: 'char_profile',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          worldviewId: card.worldviewId,
          title: `${card.name} 핵심 정체성`,
          content: coreParts.join(' / '),
          keywords: baseKeywords,
          aliases: card.nickname?.trim() ? [card.nickname.trim()] : [],
          alwaysInclude: false,
          isCoreIdentity: true,
          insertionOrder: 5,
          priorityWeight: 1.25,
        })
      );
    }

    if (card.description?.trim()) {
      const sections = splitProfileSections(card.description);
      let seq = 0;
      for (const sec of sections) {
        const parts = chunkText(sec.body, 320);
        for (const [idx, part] of parts.entries()) {
          const weight =
            sec.kind === 'background' || sec.kind === 'relation'
              ? 1.15
              : sec.kind === 'personality' || sec.kind === 'speech'
                ? 1.1
                : 1.0;
          chunks.push(
            this.makeChunk({
              id: `char:${card.id}:desc:${seq}`,
              entityKey,
              sourceType: 'char_profile',
              scope: 'character',
              characterId: card.id,
              characterName: card.name,
              worldviewId: card.worldviewId,
              title: parts.length > 1 ? `${sec.heading} (${idx + 1})` : sec.heading,
              content: part,
              keywords: baseKeywords,
              aliases: [],
              alwaysInclude: false,
              insertionOrder: 15 + seq,
              priorityWeight: weight,
            })
          );
          seq++;
        }
      }
    }

    if (card.personality?.trim()) {
      for (const [idx, part] of chunkText(card.personality, 320).entries()) {
        chunks.push(
          this.makeChunk({
            id: `char:${card.id}:pers:${idx}`,
            entityKey,
            sourceType: 'char_profile',
            scope: 'character',
            characterId: card.id,
            characterName: card.name,
            worldviewId: card.worldviewId,
            title: idx > 0 ? `성격 · 말투 (${idx + 1})` : '성격 · 말투',
            content: part,
            keywords: baseKeywords,
            aliases: [],
            alwaysInclude: false,
            insertionOrder: 30 + idx,
            priorityWeight: 1.05,
          })
        );
      }
    }

    if (card.scenario?.trim()) {
      for (const [idx, part] of chunkText(card.scenario, 320).entries()) {
        chunks.push(
          this.makeChunk({
            id: `char:${card.id}:scen:${idx}`,
            entityKey,
            sourceType: 'char_profile',
            scope: 'character',
            characterId: card.id,
            characterName: card.name,
            worldviewId: card.worldviewId,
            title: idx > 0 ? `기본 시나리오 (${idx + 1})` : '기본 시나리오',
            content: part,
            keywords: baseKeywords,
            aliases: [],
            alwaysInclude: false,
            insertionOrder: 40 + idx,
            priorityWeight: 1.0,
          })
        );
      }
    }

    if (card.additionalText?.trim()) {
      for (const [idx, part] of chunkText(card.additionalText, 320).entries()) {
        chunks.push(
          this.makeChunk({
            id: `char:${card.id}:add:${idx}`,
            entityKey,
            sourceType: 'char_profile',
            scope: 'character',
            characterId: card.id,
            characterName: card.name,
            worldviewId: card.worldviewId,
            title: idx > 0 ? `추가 설정 (${idx + 1})` : '추가 설정',
            content: part,
            keywords: baseKeywords,
            aliases: [],
            alwaysInclude: false,
            insertionOrder: 50 + idx,
            priorityWeight: 1.0,
          })
        );
      }
    }

    for (const entry of card.lorebook || []) {
      if (!entry.enabled || !entry.content?.trim()) continue;
      const category = inferLoreCategory(entry);
      const parts = chunkText(entry.content, 340);
      for (const [idx, part] of parts.entries()) {
        chunks.push(
          this.makeChunk({
            id: `char:${card.id}:lore:${entry.id}:${idx}`,
            entityKey,
            sourceType: 'char_lore',
            scope: 'character',
            characterId: card.id,
            characterName: card.name,
            worldviewId: card.worldviewId,
            loreCategory: category,
            title: parts.length > 1 ? `${entry.name} (${idx + 1})` : entry.name,
            content: part,
            keywords: [...(entry.keys || []), entry.name].filter(Boolean),
            aliases: [...(entry.aliases || [])].filter(Boolean),
            secondaryKeys: entry.secondaryKeys,
            selective: entry.selective,
            caseSensitive: entry.caseSensitive,
            useRegex: entry.useRegex,
            activationPercent: entry.activationPercent,
            alwaysInclude: Boolean(entry.alwaysActive || entry.constant),
            insertionOrder: entry.insertionOrder ?? 100,
            priorityWeight: 1.15,
          })
        );
      }
    }

    return chunks;
  }

  private buildWorldviewChunks(entityKey: string, world: GroupWorldview): UnifiedRagChunk[] {
    const chunks: UnifiedRagChunk[] = [];
    const worldKeys = [world.name].filter(Boolean);

    const overviewParts = [
      world.description?.trim() ? world.description.trim().slice(0, 260) : '',
      world.scenario?.trim() ? `기본 상황: ${world.scenario.trim().slice(0, 160)}` : '',
    ].filter(Boolean);

    if (overviewParts.length > 0) {
      chunks.push(
        this.makeChunk({
          id: `world:${world.id}:core`,
          entityKey,
          sourceType: 'world_overview',
          scope: 'worldview',
          worldviewId: world.id,
          worldviewName: world.name,
          title: `세계관 요약: ${world.name}`,
          content: overviewParts.join(' / '),
          keywords: worldKeys,
          aliases: [],
          alwaysInclude: true,
          isCoreIdentity: true,
          insertionOrder: 8,
          priorityWeight: 1.2,
        })
      );
    }

    if (world.description && world.description.trim().length > 260) {
      for (const [idx, part] of chunkText(world.description, 340).entries()) {
        chunks.push(
          this.makeChunk({
            id: `world:${world.id}:desc:${idx}`,
            entityKey,
            sourceType: 'world_overview',
            scope: 'worldview',
            worldviewId: world.id,
            worldviewName: world.name,
            title: `세계관 설정 (${idx + 1}): ${world.name}`,
            content: part,
            keywords: worldKeys,
            aliases: [],
            alwaysInclude: false,
            insertionOrder: 20 + idx,
            priorityWeight: 1.05,
          })
        );
      }
    }

    for (const entry of world.lorebook || []) {
      if (!entry.enabled || !entry.content?.trim()) continue;
      const category = inferLoreCategory(entry);
      const parts = chunkText(entry.content, 340);
      for (const [idx, part] of parts.entries()) {
        chunks.push(
          this.makeChunk({
            id: `world:${world.id}:lore:${entry.id}:${idx}`,
            entityKey,
            sourceType: 'world_lore',
            scope: 'worldview',
            worldviewId: world.id,
            worldviewName: world.name,
            loreCategory: category,
            title:
              parts.length > 1
                ? `${entry.name} (${idx + 1})`
                : entry.name,
            content: part,
            keywords: [...(entry.keys || []), entry.name].filter(Boolean),
            aliases: [...(entry.aliases || [])].filter(Boolean),
            secondaryKeys: entry.secondaryKeys,
            selective: entry.selective,
            caseSensitive: entry.caseSensitive,
            useRegex: entry.useRegex,
            activationPercent: entry.activationPercent,
            alwaysInclude: Boolean(entry.alwaysActive || entry.constant),
            insertionOrder: entry.insertionOrder ?? 110,
            priorityWeight: 1.15,
          })
        );
      }
    }

    return chunks;
  }

  private buildLtmChunk(entityKey: string, m: LtmMemoryNode): UnifiedRagChunk {
    const participantIds = m.participants
      .filter((p) => p.kind === 'char')
      .map((p) => p.id);
    const participantNames = m.participants
      .filter((p) => p.kind === 'char')
      .map((p) => p.name);
    const catLabel = LTM_CATEGORY_META[inferLtmCategory(m)].label;
    const rels = m.interactions
      .slice(0, 3)
      .map((l) => `${l.fromName}↔${l.toName}: ${l.label}`)
      .join(' / ');
    const content = rels ? `[${catLabel}] ${m.summary} | 관계: ${rels}` : `[${catLabel}] ${m.summary}`;

    return this.makeChunk({
      id: `ltm:${m.id}`,
      entityKey,
      sourceType: 'ltm',
      scope: 'ltm',
      ltmNodeId: m.id,
      ltmScope: m.scope,
      ltmSessionId: m.sessionId,
      ltmPrimaryCharId: m.primaryCharId,
      ltmParticipantCharIds: participantIds,
      ltmPinned: Boolean(m.pinned),
      ltmImportance: m.importance,
      ltmTurnRange: m.turnRange,
      title: m.title,
      content,
      keywords: [...(m.keywords || []), catLabel, ...participantNames].filter(Boolean),
      aliases: [],
      alwaysInclude: Boolean(m.pinned),
      insertionOrder: 200,
      priorityWeight: 1.0 + m.importance * 0.05,
    });
  }

  private isChunkInScope(
    chunk: UnifiedRagChunk,
    opts: UnifiedRagSearchOptions
  ): boolean {
    if (chunk.scope === 'ltm' && (opts.includeLtm === false || opts.ltmEnabled === false)) {
      return false;
    }
    if (chunk.scope !== 'ltm' && opts.includeLore === false) {
      return false;
    }

    if (opts.mode === 'solo') {
      if (chunk.scope === 'character') {
        return Boolean(opts.activeCharacterId && chunk.characterId === opts.activeCharacterId);
      }
      if (chunk.scope === 'worldview') {
        return Boolean(opts.worldviewId && chunk.worldviewId === opts.worldviewId);
      }
      if (chunk.scope === 'ltm') {
        if (opts.sessionId && chunk.ltmSessionId === opts.sessionId) return true;
        if (!opts.activeCharacterId) return false;
        const involvesChar =
          chunk.ltmPrimaryCharId === opts.activeCharacterId ||
          Boolean(chunk.ltmParticipantCharIds?.includes(opts.activeCharacterId));
        if (!involvesChar) return false;
        if (chunk.ltmScope === 'group') {
          return Boolean(opts.includeCharToCharInSolo ?? true);
        }
        if (
          opts.sessionId &&
          chunk.ltmSessionId !== opts.sessionId &&
          chunk.ltmSessionId !== 'manual-solo' &&
          chunk.ltmSessionId !== 'imported' &&
          !chunk.ltmPinned
        ) {
          return false;
        }
        return true;
      }
    }

    if (opts.mode === 'group') {
      const members = new Set(opts.participantCharacterIds || []);
      if (opts.activeCharacterId) members.add(opts.activeCharacterId);

      if (chunk.scope === 'character') {
        return Boolean(chunk.characterId && members.has(chunk.characterId));
      }
      if (chunk.scope === 'worldview') {
        return Boolean(opts.worldviewId && chunk.worldviewId === opts.worldviewId);
      }
      if (chunk.scope === 'ltm') {
        if (opts.sessionId && chunk.ltmSessionId === opts.sessionId) return true;
        if (chunk.ltmPrimaryCharId && members.has(chunk.ltmPrimaryCharId)) return true;
        return Boolean(
          chunk.ltmParticipantCharIds?.some((id) => members.has(id))
        );
      }
    }

    // Workshop mode
    const allowedChars = new Set<string>(opts.participantCharacterIds || []);
    if (opts.activeCharacterId) allowedChars.add(opts.activeCharacterId);
    for (const lid of opts.linkedCharacterIds || []) allowedChars.add(lid);

    if (chunk.scope === 'character') {
      if (allowedChars.size === 0) return true;
      return Boolean(chunk.characterId && allowedChars.has(chunk.characterId));
    }
    if (chunk.scope === 'worldview') {
      if (!opts.worldviewId) return false;
      return chunk.worldviewId === opts.worldviewId;
    }
    if (chunk.scope === 'ltm') {
      if (allowedChars.size === 0) return false;
      if (chunk.ltmPrimaryCharId && allowedChars.has(chunk.ltmPrimaryCharId)) return true;
      return Boolean(
        chunk.ltmParticipantCharIds?.some((id) => allowedChars.has(id))
      );
    }

    return false;
  }

  private passesActivationGate(
    chunk: UnifiedRagChunk,
    turnCount: number
  ): boolean {
    const pct = chunk.activationPercent ?? 100;
    if (pct >= 100) return true;
    if (pct <= 0) return false;
    return deterministicPercent(`${chunk.id}:${turnCount}`) < pct;
  }

  private checkLoreKeyMatch(
    chunk: UnifiedRagChunk,
    corpus: string,
    corpusLower: string,
    fullWordMatching: boolean
  ): { primaryScore: number; matched: string[] } {
    const opts = {
      caseSensitive: chunk.caseSensitive,
      useRegex: chunk.useRegex,
      fullWordMatching,
    };
    const matched: string[] = [];
    let primaryScore = 0;

    for (const kw of chunk.keywords) {
      if (doesKeyMatch(corpus, corpusLower, kw, opts)) {
        primaryScore = Math.max(primaryScore, 90);
        matched.push(kw);
      }
    }
    for (const al of chunk.aliases) {
      if (doesKeyMatch(corpus, corpusLower, al, opts)) {
        primaryScore = Math.max(primaryScore, 78);
        matched.push(al);
      }
    }

    if (primaryScore > 0 && chunk.selective && chunk.secondaryKeys?.length) {
      const ok = chunk.secondaryKeys.some((sk) =>
        doesKeyMatch(corpus, corpusLower, sk, opts)
      );
      if (!ok) return { primaryScore: 0, matched: [] };
    }

    return { primaryScore, matched };
  }

  public search(opts: UnifiedRagSearchOptions): UnifiedRagResult {
    const start =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const { runtimeProfile, tokenBudget } = computeAdaptiveRagBudget(
      opts.settings,
      opts.loreSettings,
      opts.tokenBudgetOverride
    );
    const cleanQuery = (opts.query || '').trim();
    const querySummary = (cleanQuery || '(컨텍스트 자동 검색)').slice(0, 72);

    if (opts.enabled === false) {
      const trace: UnifiedRagTraceEntry = {
        id: `ur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString(),
        caller: opts.caller,
        mode: opts.mode,
        called: false,
        querySummary,
        hitCount: 0,
        tierCounts: { tier1: 0, tier2: 0, tier3: 0 },
        totalIndexed: this.chunksById.size,
        scopedCandidates: 0,
        totalTokensUsed: 0,
        tokenBudget,
        runtimeProfile,
        durationMs: 0,
        hitTitles: [],
        hopLinks: [],
      };
      if (!opts.silentPreview) recordUnifiedTrace(trace);
      return {
        hits: [],
        loreHits: [],
        ltmHits: [],
        tierCounts: { tier1: 0, tier2: 0, tier3: 0 },
        totalTokensUsed: 0,
        tokenBudget,
        runtimeProfile,
        promptBlock: '',
        trace,
      };
    }

    const scanDepth = Math.max(1, opts.loreSettings?.scanDepth ?? 6);
    const recentSlice = (opts.recentTurns || []).slice(-scanDepth);
    const semanticRerankEnabled = Boolean(
      opts.settings &&
        opts.settings.mlKitGenAi?.enableSemanticRagRerank !== false &&
        isMlKitFeatureUsable('embedding', opts.settings)
    );
    const memoKey = [
      this.version,
      semanticRerankEnabled ? semanticCacheVersion : 0,
      opts.mode,
      opts.activeCharacterId || '',
      (opts.participantCharacterIds || []).join(','),
      opts.worldviewId || '',
      opts.sessionId || '',
      opts.excludeSelfProfileCharId || '',
      opts.ltmEnabled === false ? 0 : 1,
      opts.includeLore === false ? 0 : 1,
      opts.maxLtmHits ?? 6,
      tokenBudget,
      cleanQuery.slice(0, 160),
      fnv1aHash(recentSlice.join('\n')),
      (opts.keywords || []).join(','),
    ].join('|');

    const cached = this.queryMemo.get(memoKey);
    if (cached) {
      if (!opts.silentPreview) {
        const clonedTrace: UnifiedRagTraceEntry = {
          ...cached.trace,
          id: `ur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toLocaleTimeString(),
          caller: opts.caller,
        };
        recordUnifiedTrace(clonedTrace);
        return { ...cached, trace: clonedTrace };
      }
      return cached;
    }

    const scopedChunks: UnifiedRagChunk[] = [];
    for (const chunk of this.chunksById.values()) {
      if (this.isChunkInScope(chunk, opts)) {
        scopedChunks.push(chunk);
      }
    }

    const fullWordMatching = Boolean(opts.loreSettings?.fullWordMatching);
    const activeTurnCount = opts.activeTurnCount ?? recentSlice.length;
    const maxLtmHits = Math.max(0, opts.maxLtmHits ?? 6);
    const maxTotalChars = tokenBudget * 4;

    const selectedIds = new Set<string>();
    const seenHashes = new Set<string>();
    const hits: UnifiedRagHit[] = [];
    let usedTokens = 0;
    let ltmCount = 0;

    const tryAddHit = (hit: UnifiedRagHit, tierLimitTokens: number): boolean => {
      if (selectedIds.has(hit.chunk.id)) return false;
      if (seenHashes.has(hit.chunk.contentHash)) return false;
      if (hit.chunk.sourceType === 'ltm' && ltmCount >= maxLtmHits) return false;
      if (usedTokens + hit.chunk.tokenCost > tierLimitTokens && hits.length > 0) {
        return false;
      }
      if ((usedTokens + hit.chunk.tokenCost) * 4 > maxTotalChars && hits.length > 0) {
        return false;
      }
      selectedIds.add(hit.chunk.id);
      seenHashes.add(hit.chunk.contentHash);
      usedTokens += hit.chunk.tokenCost;
      if (hit.chunk.sourceType === 'ltm') ltmCount++;
      hits.push(hit);
      return true;
    };

    // =========================================================================
    // TIER 1: Always-Maintained Core Skeleton (~35% budget)
    // =========================================================================
    const tier1Budget = Math.max(220, Math.floor(tokenBudget * 0.35));
    const tier1Candidates: UnifiedRagChunk[] = [];

    for (const chunk of scopedChunks) {
      if (!this.passesActivationGate(chunk, activeTurnCount)) continue;
      if (
        opts.excludeSelfProfileCharId &&
        chunk.sourceType === 'char_profile' &&
        chunk.characterId === opts.excludeSelfProfileCharId
      ) {
        continue;
      }
      if (chunk.alwaysInclude || chunk.isCoreIdentity || chunk.ltmPinned) {
        tier1Candidates.push(chunk);
      }
    }

    tier1Candidates.sort((a, b) => {
      const aPin = a.ltmPinned ? 0 : a.isCoreIdentity ? 1 : 2;
      const bPin = b.ltmPinned ? 0 : b.isCoreIdentity ? 1 : 2;
      if (aPin !== bPin) return aPin - bPin;
      if (a.insertionOrder !== b.insertionOrder) return a.insertionOrder - b.insertionOrder;
      return b.priorityWeight - a.priorityWeight;
    });

    for (const chunk of tier1Candidates) {
      if (usedTokens >= tier1Budget) break;
      tryAddHit(
        {
          chunk,
          tier: 1,
          score: chunk.ltmPinned ? 130 : chunk.isCoreIdentity ? 115 : 105,
          matchedTerms: [chunk.isCoreIdentity ? '핵심정체성' : chunk.ltmPinned ? '고정기억' : '항상포함'],
        },
        tier1Budget
      );
    }

    // =========================================================================
    // TIER 2: Direct Relevant Chunk Search (BM25 + Exact Keyword/Alias)
    // =========================================================================
    const tier2Limit = Math.floor(tokenBudget * 0.8);
    const scanCorpus = [cleanQuery, ...recentSlice, ...(opts.keywords || [])]
      .filter(Boolean)
      .join('\n');
    const scanCorpusLower = scanCorpus.toLowerCase();
    const qTok = tokenizeUnified(scanCorpus);
    const totalN = Math.max(1, this.chunksById.size);
    const avgDl = Math.max(1, this.totalDocLength / totalN);

    // Narrow candidate pool via inverted & keyword indexes while keeping regex/selective lorebooks reachable
    const scopedIdSet = new Set(scopedChunks.map((c) => c.id));
    const candidateIds = new Set<string>();

    for (const qt of qTok.allTokens) {
      const posting = this.invertedIndex.get(qt);
      if (!posting) continue;
      for (const cid of posting) {
        if (scopedIdSet.has(cid)) candidateIds.add(cid);
      }
    }
    for (const [kwLower, posting] of this.keywordIndex.entries()) {
      if (kwLower.length >= 2 && scanCorpusLower.includes(kwLower)) {
        for (const cid of posting) {
          if (scopedIdSet.has(cid)) candidateIds.add(cid);
        }
      }
    }
    for (const chunk of scopedChunks) {
      if (chunk.useRegex || chunk.sourceType === 'ltm') {
        candidateIds.add(chunk.id);
      }
    }

    const queryEmbedKey = fnv1aHash((cleanQuery || scanCorpus).trim().slice(0, 500));
    const queryVec = semanticRerankEnabled ? queryEmbeddingCache.get(queryEmbedKey) : undefined;
    if (semanticRerankEnabled) {
      if (queryVec) {
        for (const chunk of scopedChunks) {
          if (chunkEmbeddingCache.has(chunk.contentHash)) {
            candidateIds.add(chunk.id);
          }
        }
      }
      if (!opts.silentPreview) {
        scheduleUnifiedRagEmbeddingWarm(cleanQuery || scanCorpus, scopedChunks, opts.settings);
      }
    }

    const droppedUpToTurn =
      opts.activeTurnCount && opts.sentHistoryWindow && opts.sentHistoryWindow > 0
        ? Math.max(0, opts.activeTurnCount - opts.sentHistoryWindow)
        : 0;
    let maxTurnEnd = 1;
    for (const c of scopedChunks) {
      if (c.ltmTurnRange && c.ltmTurnRange[1] > maxTurnEnd) {
        maxTurnEnd = c.ltmTurnRange[1];
      }
    }

    const k1 = 1.5;
    const b = 0.75;
    const tier2Scored: UnifiedRagHit[] = [];

    for (const cid of candidateIds) {
      if (selectedIds.has(cid)) continue;
      const chunk = this.chunksById.get(cid);
      if (!chunk || !this.passesActivationGate(chunk, activeTurnCount)) continue;
      if (
        opts.excludeSelfProfileCharId &&
        chunk.sourceType === 'char_profile' &&
        chunk.characterId === opts.excludeSelfProfileCharId
      ) {
        continue;
      }

      let score = 0;
      const matched: string[] = [];

      // 1. Exact keyword & alias match
      const keyHit = this.checkLoreKeyMatch(chunk, scanCorpus, scanCorpusLower, fullWordMatching);
      if (keyHit.primaryScore > 0) {
        score += keyHit.primaryScore;
        matched.push(...keyHit.matched);
      }

      // 2. Title match
      const titleLower = chunk.title.toLowerCase();
      for (const wt of qTok.wordTokens) {
        if (wt.length >= 2 && titleLower.includes(wt)) {
          score += 22;
          matched.push(wt);
          break;
        }
      }

      // 3. BM25 similarity (word tokens weight 1.0, 2-grams weight 0.35)
      let bm25 = 0;
      for (const wt of qTok.wordTokens) {
        const tf = chunk.termFreqs.get(wt) || 0;
        if (tf === 0) continue;
        const df = this.invertedIndex.get(wt)?.size || 0;
        const idf = Math.log(1 + (totalN - df + 0.5) / (df + 0.5));
        bm25 += (idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + b * (chunk.docLength / avgDl)));
        matched.push(wt);
      }
      for (const bg of qTok.bigramTokens) {
        const tf = chunk.termFreqs.get(bg) || 0;
        if (tf === 0) continue;
        const df = this.invertedIndex.get(bg)?.size || 0;
        const idf = Math.log(1 + (totalN - df + 0.5) / (df + 0.5));
        bm25 += 0.35 * ((idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + b * (chunk.docLength / avgDl))));
      }
      score += Math.round(bm25 * 14);

      // 4. Hybrid ML Kit Embedding cosine similarity rerank boost (when enabled & cached)
      if (queryVec) {
        const chunkVec = chunkEmbeddingCache.get(chunk.contentHash);
        if (chunkVec && chunkVec.length === queryVec.length) {
          const cos = cosineSimilarity(queryVec, chunkVec);
          if (cos > 0.25) {
            score += Math.round((cos - 0.25) * 48);
            matched.push('시맨틱');
          }
        }
      }

      // 5. LTM importance, session affinity & seam bridging (preserves ltmEngine.ts semantics)
      if (chunk.sourceType === 'ltm') {
        score += (chunk.ltmImportance ?? 3) * 6;
        if (opts.sessionId && chunk.ltmSessionId === opts.sessionId) score += 18;
        if (chunk.ltmTurnRange) {
          score += (chunk.ltmTurnRange[1] / Math.max(1, maxTurnEnd)) * 10;
          if (droppedUpToTurn > 0 && opts.sessionId && chunk.ltmSessionId === opts.sessionId) {
            if (chunk.ltmTurnRange[0] <= droppedUpToTurn) score += 12;
            else score -= 16;
          }
        }
      }

      const finalScore = Math.round(score * chunk.priorityWeight);
      if (finalScore >= 14) {
        tier2Scored.push({
          chunk,
          tier: 2,
          score: finalScore,
          matchedTerms: Array.from(new Set(matched)).slice(0, 6),
        });
      }
    }

    tier2Scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.chunk.insertionOrder - b.chunk.insertionOrder;
    });

    const tier2Hits: UnifiedRagHit[] = [];
    for (const hit of tier2Scored) {
      if (usedTokens >= tier2Limit) break;
      if (tryAddHit(hit, tier2Limit)) {
        tier2Hits.push(hit);
      }
    }

    // =========================================================================
    // TIER 3: 1-Hop Chain Link Expansion (remaining budget, max 4 chunks)
    // =========================================================================
    const recursiveEnabled = opts.loreSettings?.recursiveScanning !== false;
    const hopLinks: string[] = [];

    if (recursiveEnabled && tier2Hits.length > 0 && tokenBudget - usedTokens >= 60) {
      const hopSources = tier2Hits.slice(0, 5);
      const tier3Scored: UnifiedRagHit[] = [];

      for (const chunk of scopedChunks) {
        if (selectedIds.has(chunk.id) || seenHashes.has(chunk.contentHash)) continue;
        if (!this.passesActivationGate(chunk, activeTurnCount)) continue;
        if (
          opts.excludeSelfProfileCharId &&
          chunk.sourceType === 'char_profile' &&
          chunk.characterId === opts.excludeSelfProfileCharId
        ) {
          continue;
        }

        let bestHopScore = 0;
        let hopFromTitle = '';
        const matched: string[] = [];

        for (const src of hopSources) {
          if (src.chunk.id === chunk.id) continue;
          const srcText = `${src.chunk.title}\n${src.chunk.content}`;
          const srcLower = srcText.toLowerCase();

          const keyHit = this.checkLoreKeyMatch(chunk, srcText, srcLower, fullWordMatching);
          let localScore = keyHit.primaryScore > 0 ? 72 : 0;
          if (keyHit.matched.length > 0) matched.push(...keyHit.matched);

          const cleanTitle = chunk.title.replace(/\s*\(\d+\)$/, '').trim();
          if (
            localScore === 0 &&
            cleanTitle.length >= 2 &&
            !cleanTitle.includes('핵심 정체성') &&
            srcLower.includes(cleanTitle.toLowerCase())
          ) {
            localScore = 58;
            matched.push(cleanTitle);
          }

          if (localScore > bestHopScore) {
            bestHopScore = localScore;
            hopFromTitle = src.chunk.title;
          }
        }

        if (bestHopScore > 0) {
          tier3Scored.push({
            chunk,
            tier: 3,
            score: Math.round(bestHopScore * chunk.priorityWeight),
            matchedTerms: Array.from(new Set(matched)).slice(0, 4),
            hopFromTitle,
          });
        }
      }

      tier3Scored.sort((a, b) => b.score - a.score);
      const tier3Limit = Math.min(tokenBudget, usedTokens + Math.floor(tokenBudget * 0.25));
      let addedTier3 = 0;
      for (const hit of tier3Scored) {
        if (addedTier3 >= 4) break;
        if (tryAddHit(hit, tier3Limit)) {
          addedTier3++;
          if (hit.hopFromTitle) {
            hopLinks.push(`${hit.hopFromTitle} → ${hit.chunk.title}`);
          }
        }
      }
    }

    const loreHits = hits.filter((h) => h.chunk.sourceType !== 'ltm');
    const ltmHits = hits.filter((h) => h.chunk.sourceType === 'ltm');

    const tierCounts = {
      tier1: hits.filter((h) => h.tier === 1).length,
      tier2: hits.filter((h) => h.tier === 2).length,
      tier3: hits.filter((h) => h.tier === 3).length,
    };

    const promptBlock = hits
      .map((h) => {
        const tierLabel =
          h.tier === 1
            ? '핵심'
            : h.tier === 3
              ? `연관:${h.hopFromTitle || '1-hop'}`
              : '검색';
        const srcLabel =
          h.chunk.sourceType === 'world_overview' || h.chunk.sourceType === 'world_lore'
            ? `세계관:${h.chunk.worldviewName || '공유'}`
            : h.chunk.sourceType === 'char_lore'
              ? `로어:${h.chunk.characterName || '캐릭터'}`
              : h.chunk.sourceType === 'ltm'
                ? '장기기억'
                : `인물:${h.chunk.characterName || '캐릭터'}`;
        return `- [${tierLabel} | ${srcLabel} | ${h.chunk.title}] ${h.chunk.content}`;
      })
      .join('\n');

    const durationMs = Math.max(
      0,
      Math.round(
        ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start) * 10
      ) / 10
    );

    const trace: UnifiedRagTraceEntry = {
      id: `ur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      caller: opts.caller,
      mode: opts.mode,
      called: true,
      querySummary,
      hitCount: hits.length,
      tierCounts,
      totalIndexed: this.chunksById.size,
      scopedCandidates: scopedChunks.length,
      totalTokensUsed: usedTokens,
      tokenBudget,
      runtimeProfile,
      durationMs,
      hitTitles: hits.map((h) => h.chunk.title),
      hopLinks,
    };

    const result: UnifiedRagResult = {
      hits,
      loreHits,
      ltmHits,
      tierCounts,
      totalTokensUsed: usedTokens,
      tokenBudget,
      runtimeProfile,
      promptBlock,
      trace,
    };

    if (this.queryMemo.size >= 24) {
      const oldestKey = this.queryMemo.keys().next().value;
      if (oldestKey) this.queryMemo.delete(oldestKey);
    }
    this.queryMemo.set(memoKey, result);

    if (!opts.silentPreview) {
      recordUnifiedTrace(trace);
    }

    return result;
  }
}

const singletonUnifiedRagEngine = new UnifiedRagIndex();

export function getUnifiedRagEngine(): UnifiedRagIndex {
  return singletonUnifiedRagEngine;
}

export function syncUnifiedRagIndex(
  characters: CharacterCard[],
  worldviews: GroupWorldview[],
  ltmMemories: LtmMemoryNode[] = []
): boolean {
  return singletonUnifiedRagEngine.sync(characters, worldviews, ltmMemories);
}
