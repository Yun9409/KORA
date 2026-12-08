import type { CharacterCard, GroupWorldview } from '../types/studio';

export type WorkshopRagCategory =
  | 'appearance'
  | 'outfit'
  | 'character'
  | 'lorebook'
  | 'worldview';

export type WorkshopVisualMode = 'known_char' | 'custom_rag';
export type WorkshopSheetPreset = 'portrait' | 'sheet' | 'full_body' | 'scene';

export interface WorkshopRagChunk {
  id: string;
  category: WorkshopRagCategory;
  scope: 'character' | 'worldview';
  characterId?: string;
  characterName?: string;
  worldviewId?: string;
  worldviewName?: string;
  title: string;
  content: string;
  keywords: string[];
  alwaysActive?: boolean;
  tokens: string[];
}

export interface WorkshopRagIndex {
  chunks: WorkshopRagChunk[];
  characterChunkCount: number;
  worldviewChunkCount: number;
  lorebookChunkCount: number;
  builtAt: number;
}

export interface WorkshopRagQueryOptions {
  caller: string;
  query: string;
  keywords?: string[];
  targetCharacterId?: string;
  targetWorldviewId?: string;
  includeWorldview?: boolean;
  categories?: WorkshopRagCategory[];
  topK?: number;
  maxChars?: number;
  enabled?: boolean;
  allowEmptyQueryFallback?: boolean;
}

export interface WorkshopRagHit {
  chunk: WorkshopRagChunk;
  score: number;
  matchedTerms: string[];
}

export interface WorkshopRagTraceEntry {
  id: string;
  timestamp: string;
  caller: string;
  called: boolean;
  querySummary: string;
  hitCount: number;
  totalIndexed: number;
  scopedCandidates: number;
  appearanceSummary: string;
  contextSummary: string;
  durationMs: number;
  hitTitles: string[];
}

export interface WorkshopRagSearchResult {
  hits: WorkshopRagHit[];
  appearanceTags: string[];
  contextTags: string[];
  promptContextBlock: string;
  trace: WorkshopRagTraceEntry;
}

export interface ComposeWorkshopImagePromptParams {
  index: WorkshopRagIndex;
  character: CharacterCard;
  worldview?: GroupWorldview | null;
  mode: WorkshopVisualMode;
  sheetPreset: WorkshopSheetPreset;
  selectedOutfit?: { name: string; prompt: string } | null;
  outfitExplicitlyOmitted?: boolean;
  userPoseOverride?: string;
  userBackgroundOverride?: string;
  userExtraPrompt?: string;
  ragEnabled?: boolean;
}

export interface WorkshopImagePromptResult {
  prompt: string;
  mode: WorkshopVisualMode;
  usedRagAppearance: boolean;
  slots: {
    userOverride: string[];
    baseAppearance: string[];
    ragAppearance: string[];
    ragContext: string[];
    sheetFraming: string[];
  };
  ragResult: WorkshopRagSearchResult;
}

const MAX_TRACE_ENTRIES = 30;
const ragTraceBuffer: WorkshopRagTraceEntry[] = [];

export function getWorkshopRagLogs(): WorkshopRagTraceEntry[] {
  return [...ragTraceBuffer];
}

export function clearWorkshopRagLogs(): void {
  ragTraceBuffer.length = 0;
}

function recordWorkshopRagTrace(trace: WorkshopRagTraceEntry): void {
  ragTraceBuffer.unshift(trace);
  if (ragTraceBuffer.length > MAX_TRACE_ENTRIES) {
    ragTraceBuffer.length = MAX_TRACE_ENTRIES;
  }
  console.info(
    `[KORA:WorkshopRAG] called=${trace.called} caller=${trace.caller} hits=${trace.hitCount} (scoped=${trace.scopedCandidates}/${trace.totalIndexed}) duration=${trace.durationMs}ms | query="${trace.querySummary}" | appearance="${trace.appearanceSummary}" | context="${trace.contextSummary}"`,
  );
}

function tokenizeTerms(text: string): string[] {
  const raw = (text || '')
    .toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .split(/[\s_]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
  return Array.from(new Set(raw));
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
            chunks.push(part.slice(i, i + maxChars).trim());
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
            chunks.push(part.slice(i, i + maxChars).trim());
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

const APPEARANCE_HINT_RE =
  /(hair|eyes?|eyebrow|skin|build|height|physique|muscular|slender|outfit|costume|armor|cloak|dress|uniform|robe|gi|ears?|tail|wings?|horns?|scar|glasses|aura|saiyan|spiky|머리|헤어|장발|단발|은발|금발|흑발|적발|청발|백발|갈발|눈동자|눈빛|적안|금안|벽안|녹안|자안|오드아이|체형|체격|근육|피부|외형|외모|인상|복장|의상|도복|교복|갑옷|전투복|망토|드레스|정장|코트|후드|꼬리|원숭이\s*꼬리|귀|엘프|고양이|여우|날개|뿔|흉터|안경|초사이어인|사이어인|스카우터|오라)/i;

function looksLikeAppearanceText(text: string): boolean {
  return APPEARANCE_HINT_RE.test(text || '');
}

export function buildWorkshopRagIndex(
  characters: CharacterCard[],
  worldviews: GroupWorldview[],
): WorkshopRagIndex {
  const chunks: WorkshopRagChunk[] = [];
  let characterChunkCount = 0;
  let worldviewChunkCount = 0;
  let lorebookChunkCount = 0;

  const pushChunk = (chunk: Omit<WorkshopRagChunk, 'tokens'>) => {
    const tokens = tokenizeTerms(
      `${chunk.title} ${chunk.keywords.join(' ')} ${chunk.content}`,
    );
    chunks.push({ ...chunk, tokens });
    if (chunk.scope === 'worldview') {
      worldviewChunkCount += 1;
    } else {
      characterChunkCount += 1;
      if (chunk.category === 'lorebook') {
        lorebookChunkCount += 1;
      }
    }
  };

  for (const card of characters) {
    const baseKeywords = [card.name, ...(card.tags || [])].filter(Boolean);

    if (card.visualAppearance?.trim()) {
      for (const [idx, part] of chunkText(card.visualAppearance, 320).entries()) {
        pushChunk({
          id: `char:${card.id}:visual:${idx}`,
          category: 'appearance',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: '고정 외형 (Base)',
          content: part,
          keywords: [...baseKeywords, '외형', 'appearance'],
          alwaysActive: true,
        });
      }
    }

    for (const outfit of card.visualOutfits || []) {
      const outfitText = [outfit.name, outfit.prompt].filter(Boolean).join(': ').trim();
      if (!outfitText) continue;
      pushChunk({
        id: `char:${card.id}:outfit:${outfit.id}`,
        category: 'outfit',
        scope: 'character',
        characterId: card.id,
        characterName: card.name,
        title: `의상: ${outfit.name || '기본'}`,
        content: outfit.prompt?.trim() || outfit.name,
        keywords: [...baseKeywords, outfit.name, '의상', '복장', 'outfit'].filter(Boolean),
      });
    }

    if (card.description?.trim()) {
      for (const [idx, part] of chunkText(card.description, 320).entries()) {
        const isAppearance = looksLikeAppearanceText(part);
        pushChunk({
          id: `char:${card.id}:desc:${idx}`,
          category: isAppearance ? 'appearance' : 'character',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: isAppearance ? `캐릭터 외형·특징 #${idx + 1}` : `상세 설정 #${idx + 1}`,
          content: part,
          keywords: baseKeywords,
          alwaysActive: idx === 0,
        });
      }
    }

    if (card.personality?.trim()) {
      for (const [idx, part] of chunkText(card.personality, 320).entries()) {
        pushChunk({
          id: `char:${card.id}:pers:${idx}`,
          category: 'character',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: '성격 · 말투',
          content: part,
          keywords: baseKeywords,
        });
      }
    }

    if (card.scenario?.trim()) {
      for (const [idx, part] of chunkText(card.scenario, 320).entries()) {
        pushChunk({
          id: `char:${card.id}:scen:${idx}`,
          category: 'character',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: '시나리오 · 상황',
          content: part,
          keywords: baseKeywords,
        });
      }
    }

    const summaryLine = [card.subtitle, ...(card.tags || [])].filter(Boolean).join(', ');
    if (summaryLine) {
      pushChunk({
        id: `char:${card.id}:meta`,
        category: looksLikeAppearanceText(summaryLine) ? 'appearance' : 'character',
        scope: 'character',
        characterId: card.id,
        characterName: card.name,
        title: '소개 · 태그',
        content: summaryLine,
        keywords: baseKeywords,
      });
    }

    for (const entry of card.lorebook || []) {
      if (!entry.enabled || !entry.content?.trim()) continue;
      const parts = chunkText(entry.content, 320);
      for (const [idx, part] of parts.entries()) {
        const isAppearance = looksLikeAppearanceText(`${entry.name} ${part}`);
        pushChunk({
          id: `char:${card.id}:lore:${entry.id}:${idx}`,
          category: isAppearance ? 'appearance' : 'lorebook',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: parts.length > 1 ? `${entry.name} (${idx + 1})` : entry.name,
          content: part,
          keywords: [...(entry.keys || []), card.name].filter(Boolean),
          alwaysActive: Boolean(entry.alwaysActive || entry.constant),
        });
      }
    }
  }

  for (const world of worldviews) {
    const worldKeys = [world.name].filter(Boolean);
    if (world.description?.trim()) {
      for (const [idx, part] of chunkText(world.description, 320).entries()) {
        pushChunk({
          id: `world:${world.id}:desc:${idx}`,
          category: 'worldview',
          scope: 'worldview',
          worldviewId: world.id,
          worldviewName: world.name,
          title: `세계관: ${world.name}`,
          content: part,
          keywords: worldKeys,
          alwaysActive: idx === 0,
        });
      }
    }

    if (world.scenario?.trim()) {
      for (const [idx, part] of chunkText(world.scenario, 320).entries()) {
        pushChunk({
          id: `world:${world.id}:scen:${idx}`,
          category: 'worldview',
          scope: 'worldview',
          worldviewId: world.id,
          worldviewName: world.name,
          title: `세계관 시나리오: ${world.name}`,
          content: part,
          keywords: worldKeys,
          alwaysActive: true,
        });
      }
    }

    for (const entry of world.lorebook || []) {
      if (!entry.enabled || !entry.content?.trim()) continue;
      const parts = chunkText(entry.content, 320);
      for (const [idx, part] of parts.entries()) {
        pushChunk({
          id: `world:${world.id}:lore:${entry.id}:${idx}`,
          category: 'worldview',
          scope: 'worldview',
          worldviewId: world.id,
          worldviewName: world.name,
          title: parts.length > 1 ? `공유 로어: ${entry.name} (${idx + 1})` : `공유 로어: ${entry.name}`,
          content: part,
          keywords: [...(entry.keys || []), world.name].filter(Boolean),
          alwaysActive: Boolean(entry.alwaysActive || entry.constant),
        });
      }
    }
  }

  return {
    chunks,
    characterChunkCount,
    worldviewChunkCount,
    lorebookChunkCount,
    builtAt: Date.now(),
  };
}

const VISUAL_APPEARANCE_MAP: Array<[RegExp, string]> = [
  // Hair colors & styles
  [/은발|백은발|silver\s*hair/i, 'silver hair'],
  [/백발|white\s*hair/i, 'white hair'],
  [/금발|노란\s*머리|황금빛\s*머리|blonde\s*hair|golden\s*hair/i, 'blonde hair'],
  [/흑발|검은\s*머리|black\s*hair/i, 'black hair'],
  [/적발|붉은\s*머리|빨간\s*머리|red\s*hair|crimson\s*hair/i, 'red hair'],
  [/청발|파란\s*머리|푸른\s*머리|blue\s*hair/i, 'blue hair'],
  [/분홍\s*머리|핑크\s*머리|pink\s*hair/i, 'pink hair'],
  [/보라\s*머리|자줏빛\s*머리|purple\s*hair/i, 'purple hair'],
  [/녹발|초록\s*머리|green\s*hair/i, 'green hair'],
  [/갈발|갈색\s*머리|brown\s*hair/i, 'brown hair'],
  [/장발|긴\s*머리|long\s*hair/i, 'long hair'],
  [/단발|짧은\s*머리|short\s*hair/i, 'short hair'],
  [/뾰족한\s*머리|곤두선\s*머리|spiky\s*hair/i, 'spiky hair'],
  [/트윈테일|양갈래|twintails/i, 'twintails'],
  [/포니테일|ponytail/i, 'ponytail'],
  // Eyes
  [/적안|붉은\s*눈|빨간\s*눈|red\s*eyes|crimson\s*eyes/i, 'red eyes'],
  [/금안|황금\s*눈|노란\s*눈|golden\s*eyes|amber\s*eyes/i, 'golden eyes'],
  [/벽안|파란\s*눈|푸른\s*눈|blue\s*eyes/i, 'blue eyes'],
  [/녹안|청록\s*눈|초록\s*눈|에메랄드\s*눈|green\s*eyes|emerald\s*eyes/i, 'green eyes'],
  [/자안|보라\s*눈|purple\s*eyes|violet\s*eyes/i, 'purple eyes'],
  [/흑안|검은\s*눈|black\s*eyes/i, 'black eyes'],
  [/오드아이|heterochromia/i, 'heterochromia'],
  // Dragon Ball / Fantasy / Traits / Body
  [/초사이어인|슈퍼\s*사이어인|super\s*saiyan/i, 'super saiyan'],
  [/사이어인|saiyan/i, 'saiyan warrior'],
  [/스카우터|scouter/i, 'scouter'],
  [/황금\s*오라|황금빛\s*기|golden\s*aura/i, 'golden aura'],
  [/오라|기\s*방출|energy\s*aura/i, 'glowing energy aura'],
  [/원숭이\s*꼬리|monkey\s*tail/i, 'monkey tail'],
  [/꼬리|tail/i, 'tail'],
  [/엘프\s*귀|뾰족한\s*귀|pointy\s*ears|elf\s*ears/i, 'pointy ears'],
  [/고양이\s*귀|네코미미|cat\s*ears/i, 'cat ears'],
  [/여우\s*귀|fox\s*ears/i, 'fox ears'],
  [/날개|wings/i, 'wings'],
  [/뿔|horns/i, 'horns'],
  [/흉터|scar/i, 'scar'],
  [/안경|glasses/i, 'glasses'],
  [/근육질|건장한|muscular/i, 'muscular build'],
  [/날씬한|가녀린|slender/i, 'slender build'],
  // Outfits
  [/사이어인\s*전투복|전투\s*갑옷|battle\s*armor|saiyan\s*armor/i, 'saiyan battle armor'],
  [/무술\s*도복|도복|martial\s*arts\s*gi|\bgi\b/i, 'martial arts gi'],
  [/교복|school\s*uniform/i, 'school uniform'],
  [/갑옷|아머|armor/i, 'armor'],
  [/망토|cloak|cape/i, 'cloak'],
  [/드레스|dress/i, 'dress'],
  [/정장|수트|suit/i, 'suit'],
  [/코트|coat/i, 'coat'],
  [/후드|hoodie/i, 'hoodie'],
  [/한복|hanbok/i, 'hanbok'],
  [/기모노|유카타|kimono/i, 'kimono'],
  [/메이드복|maid\s*outfit/i, 'maid outfit'],
];

const CONTEXT_HINT_MAP: Array<[RegExp, string]> = [
  [/아카데미|학원|학교|academy|school/i, 'academy setting'],
  [/도서관|아카이브|library/i, 'grand library'],
  [/왕궁|성채|궁전|castle|palace/i, 'royal castle'],
  [/숲|삼림|forest/i, 'mystic forest'],
  [/심야|밤|야간|야경|night|midnight/i, 'night atmosphere'],
  [/비\s*오는|우천|빗속|rainy|rain/i, 'rainy weather'],
  [/사이버펑크|네온|cyberpunk|neon/i, 'neon cyberpunk city'],
  [/판타지|마법|fantasy|magic/i, 'fantasy world'],
  [/우주|행성|성간|space|planet/i, 'outer space'],
  [/전장|폐허|파괴된|battlefield|ruins/i, 'battlefield ruins'],
  [/골동품|고풍|antique/i, 'antique shop interior'],
  [/여관|주점|tavern|inn/i, 'cozy tavern'],
  [/신전|성당|temple|cathedral/i, 'ancient temple'],
  [/도시|거리|골목|city|street|alley/i, 'city street'],
  [/바다|해변|ocean|beach/i, 'coastal beach'],
  [/설원|눈보라|snow/i, 'snowy landscape'],
];

const OUTFIT_TAG_RE =
  /\b(armor|gi|uniform|cloak|cape|dress|suit|coat|hoodie|hanbok|kimono|maid|outfit|robe|skirt|blazer|shirt|jacket|attire|costume)\b/i;

const BACKGROUND_TAG_RE =
  /\b(setting|library|castle|palace|forest|night|rainy|weather|city|space|planet|battlefield|ruins|shop|interior|tavern|inn|temple|cathedral|street|alley|beach|landscape|background|outdoors|indoors)\b/i;

export function dedupeTags(lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const clean = (raw || '').trim().replace(/^,+|,+$/g, '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function extractInlineEnglishTags(text: string): string[] {
  const clean = (text || '').replace(/\{\{[^}]+\}\}/g, ' ');
  const parts = clean.split(/[,;\n\r]+/);
  const tags: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.length < 2 || trimmed.length > 42) continue;
    if (!/[a-zA-Z]/.test(trimmed)) continue;
    if (/[\uAC00-\uD7A3]/.test(trimmed)) continue;
    if (/[:=]|https?:\/\//i.test(trimmed)) continue;
    tags.push(trimmed);
  }
  return tags;
}

export function extractVisualAppearanceTags(text: string): string[] {
  const found: string[] = [];
  for (const [re, tag] of VISUAL_APPEARANCE_MAP) {
    if (re.test(text)) {
      found.push(tag);
    }
  }
  const inlineEnglish = extractInlineEnglishTags(text).filter(
    (t) => !BACKGROUND_TAG_RE.test(t),
  );
  return dedupeTags([found, inlineEnglish]).slice(0, 18);
}

export function extractContextTags(text: string): string[] {
  const found: string[] = [];
  for (const [re, tag] of CONTEXT_HINT_MAP) {
    if (re.test(text)) {
      found.push(tag);
    }
  }
  return dedupeTags([found]).slice(0, 10);
}

function splitUserPromptTags(text?: string): string[] {
  if (!text?.trim()) return [];
  return text
    .split(/[,\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function searchWorkshopRag(
  index: WorkshopRagIndex,
  options: WorkshopRagQueryOptions,
): WorkshopRagSearchResult {
  const start =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  const topK = options.topK ?? 6;
  const maxChars = options.maxChars ?? 1800;
  const cleanQuery = (options.query || '').trim();
  const querySummary = (cleanQuery || '(빈 쿼리)').slice(0, 72);

  if (options.enabled === false) {
    const durationMs = Math.max(
      0,
      Math.round(
        ((typeof performance !== 'undefined' ? performance.now() : Date.now()) -
          start) *
          10,
      ) / 10,
    );
    const trace: WorkshopRagTraceEntry = {
      id: `rag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      caller: options.caller,
      called: false,
      querySummary,
      hitCount: 0,
      totalIndexed: index.chunks.length,
      scopedCandidates: 0,
      appearanceSummary: '비활성화됨',
      contextSummary: '비활성화됨',
      durationMs,
      hitTitles: [],
    };
    recordWorkshopRagTrace(trace);
    return {
      hits: [],
      appearanceTags: [],
      contextTags: [],
      promptContextBlock: '',
      trace,
    };
  }

  // Strict scope isolation: never mix another character's chunks into targetCharacterId
  const candidates = index.chunks.filter((chunk) => {
    if (options.categories && !options.categories.includes(chunk.category)) {
      return false;
    }
    if (options.targetCharacterId) {
      if (chunk.scope === 'character') {
        return chunk.characterId === options.targetCharacterId;
      }
      if (options.includeWorldview === false) {
        return false;
      }
      return (
        !options.targetWorldviewId ||
        chunk.worldviewId === options.targetWorldviewId
      );
    }
    if (chunk.scope !== 'worldview' || options.includeWorldview === false) {
      return false;
    }
    return (
      !options.targetWorldviewId ||
      chunk.worldviewId === options.targetWorldviewId
    );
  });

  const combinedQuery = [cleanQuery, ...(options.keywords || [])]
    .filter(Boolean)
    .join(' ');
  const queryLower = combinedQuery.toLowerCase();
  const queryTerms = tokenizeTerms(combinedQuery);

  const scored: WorkshopRagHit[] = [];

  for (const chunk of candidates) {
    let score = 0;
    const matchedTerms: string[] = [];

    for (const kw of chunk.keywords) {
      const kwLower = kw.trim().toLowerCase();
      if (!kwLower) continue;
      if (queryLower && queryLower.includes(kwLower)) {
        score += 40;
        matchedTerms.push(kw);
      }
    }

    if (queryTerms.length > 0) {
      const titleLower = chunk.title.toLowerCase();
      for (const qt of queryTerms) {
        if (titleLower.includes(qt)) {
          score += 20;
          matchedTerms.push(qt);
        }
      }

      const tokenSet = new Set(chunk.tokens);
      let overlap = 0;
      for (const qt of queryTerms) {
        if (tokenSet.has(qt)) {
          overlap += 1;
          matchedTerms.push(qt);
        }
      }
      if (overlap > 0) {
        score += Math.round(
          (overlap / Math.sqrt(chunk.tokens.length + 4)) * 90,
        );
      }
    }

    if (chunk.alwaysActive) {
      score += 35;
    }

    if (
      options.allowEmptyQueryFallback &&
      !cleanQuery &&
      (chunk.category === 'appearance' ||
        chunk.category === 'outfit' ||
        chunk.alwaysActive)
    ) {
      score += chunk.category === 'appearance' ? 50 : 25;
    }

    if (score > 0) {
      scored.push({
        chunk,
        score,
        matchedTerms: Array.from(new Set(matchedTerms)).slice(0, 6),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const hits: WorkshopRagHit[] = [];
  let usedChars = 0;
  for (const hit of scored) {
    if (hits.length >= topK) break;
    const len = hit.chunk.content.length;
    if (usedChars + len > maxChars && hits.length > 0) continue;
    usedChars += len;
    hits.push(hit);
  }

  const appearanceCorpus = hits
    .filter(
      (h) =>
        h.chunk.category === 'appearance' ||
        h.chunk.category === 'outfit' ||
        h.chunk.category === 'character' ||
        h.chunk.category === 'lorebook',
    )
    .map((h) => h.chunk.content)
    .join('\n');

  const contextCorpus = hits
    .filter(
      (h) =>
        h.chunk.category === 'worldview' ||
        h.chunk.category === 'lorebook' ||
        h.chunk.category === 'character',
    )
    .map((h) => h.chunk.content)
    .join('\n');

  const appearanceTags = extractVisualAppearanceTags(appearanceCorpus);
  const contextTags = extractContextTags(contextCorpus);

  const promptContextBlock =
    hits.length > 0
      ? hits
          .map((h) => {
            const scopeTag =
              h.chunk.scope === 'worldview'
                ? `세계관:${h.chunk.worldviewName || '공유'}`
                : h.chunk.category;
            return `- [${scopeTag} · ${h.chunk.title}] ${h.chunk.content}`;
          })
          .join('\n')
      : '';

  const durationMs = Math.max(
    0,
    Math.round(
      ((typeof performance !== 'undefined' ? performance.now() : Date.now()) -
        start) *
        10,
    ) / 10,
  );

  const trace: WorkshopRagTraceEntry = {
    id: `rag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString(),
    caller: options.caller,
    called: true,
    querySummary,
    hitCount: hits.length,
    totalIndexed: index.chunks.length,
    scopedCandidates: candidates.length,
    appearanceSummary:
      appearanceTags.slice(0, 5).join(', ') || '없음',
    contextSummary:
      contextTags.slice(0, 5).join(', ') ||
      (hits[0]?.chunk.title ? hits[0].chunk.title : '없음'),
    durationMs,
    hitTitles: hits.map((h) => h.chunk.title),
  };
  recordWorkshopRagTrace(trace);

  return {
    hits,
    appearanceTags,
    contextTags,
    promptContextBlock,
    trace,
  };
}

const CUSTOM_OR_FUSION_CUE_RE =
  /드래곤볼|사이어인|초사이어인|오리지널|자캐|커스텀|혼혈|조합|미등록|saiyan|dragon\s*ball|original\s*character|\boc\b|custom/i;

const SHEET_FRAMING_MAP: Record<WorkshopSheetPreset, string[]> = {
  portrait: ['upper body portrait', 'detailed face', 'looking at viewer'],
  sheet: [
    'character reference sheet',
    'multiple views',
    'front view',
    'side view',
    'full body',
    'clean simple background',
  ],
  full_body: ['full body illustration', 'balanced composition'],
  scene: [],
};

export function composeWorkshopImagePrompt(
  params: ComposeWorkshopImagePromptParams,
): WorkshopImagePromptResult {
  const {
    index,
    character,
    worldview,
    mode,
    sheetPreset,
    selectedOutfit,
    outfitExplicitlyOmitted,
    userPoseOverride,
    userBackgroundOverride,
    userExtraPrompt,
    ragEnabled = true,
  } = params;

  const combinedQuery = [
    character.name,
    character.visualAppearance,
    selectedOutfit?.name,
    selectedOutfit?.prompt,
    userPoseOverride,
    userBackgroundOverride,
    userExtraPrompt,
    character.description?.slice(0, 260),
    character.scenario?.slice(0, 180),
  ]
    .filter(Boolean)
    .join(' ');

  const ragResult = searchWorkshopRag(index, {
    caller: `workshop-image:${mode}`,
    query: combinedQuery,
    keywords: [character.name, ...(character.tags || [])].filter(Boolean),
    targetCharacterId: character.id,
    targetWorldviewId: worldview?.id,
    includeWorldview: true,
    topK: 8,
    maxChars: 2200,
    enabled: ragEnabled,
    allowEmptyQueryFallback: true,
  });

  // Slot 1: User-specified overrides (highest priority)
  const outfitUserTags =
    !outfitExplicitlyOmitted && selectedOutfit
      ? splitUserPromptTags(selectedOutfit.prompt || selectedOutfit.name)
      : [];
  const userOverride = dedupeTags([
    splitUserPromptTags(userExtraPrompt),
    outfitUserTags,
    splitUserPromptTags(userPoseOverride),
    splitUserPromptTags(userBackgroundOverride),
  ]);

  // Slot 2: Base fixed appearance (always preserved first when defined)
  const baseAppearance = splitUserPromptTags(character.visualAppearance);

  // Slot 3: RAG appearance tags (used in custom_rag mode, or in known_char when Base is missing/sparse or custom/DragonBall fusion)
  const hasCustomOrFusionCue = CUSTOM_OR_FUSION_CUE_RE.test(
    `${character.name} ${character.visualAppearance || ''} ${character.description || ''} ${(character.tags || []).join(' ')} ${userExtraPrompt || ''}`,
  );
  const shouldUseRagAppearance =
    mode === 'custom_rag' ||
    baseAppearance.length === 0 ||
    baseAppearance.length < 3 ||
    hasCustomOrFusionCue;

  const hasExplicitOutfitChoice =
    Boolean(outfitExplicitlyOmitted) || Boolean(selectedOutfit);
  const ragAppearance = shouldUseRagAppearance
    ? ragResult.appearanceTags.filter((tag) =>
        hasExplicitOutfitChoice ? !OUTFIT_TAG_RE.test(tag) : true,
      )
    : [];

  // Slot 4: Auxiliary context / worldview / lorebook tags
  const hasExplicitBg = Boolean(userBackgroundOverride?.trim());
  const ragContext = ragResult.contextTags.filter((tag) => {
    if (hasExplicitBg && BACKGROUND_TAG_RE.test(tag)) return false;
    if (hasExplicitOutfitChoice && OUTFIT_TAG_RE.test(tag)) return false;
    return true;
  });

  // Slot 5: Sheet / framing tags
  const sheetFraming = SHEET_FRAMING_MAP[sheetPreset] || [];

  const finalTags = dedupeTags([
    userOverride,
    baseAppearance,
    ragAppearance,
    sheetFraming,
    ragContext,
  ]);

  return {
    prompt: finalTags.join(', '),
    mode,
    usedRagAppearance: ragAppearance.length > 0,
    slots: {
      userOverride,
      baseAppearance,
      ragAppearance,
      ragContext,
      sheetFraming,
    },
    ragResult,
  };
}
