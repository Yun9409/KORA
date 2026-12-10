import type { CharacterCard, GroupWorldview } from '../types/studio';

export type WorkshopRagCategory =
  | 'appearance'
  | 'outfit'
  | 'character'
  | 'lorebook'
  | 'worldview';

export type WorkshopVisualMode = 'auto' | 'known_char' | 'custom_rag';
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
  secondaryKeys?: string[];
  selective?: boolean;
  insertionOrder?: number;
  priorityWeight: number;
  alwaysActive?: boolean;
  tokens: string[];
}

export interface WorkshopRagIndex {
  chunks: WorkshopRagChunk[];
  characterChunkCount: number;
  worldviewChunkCount: number;
  lorebookChunkCount: number;
  termDocFreq: Record<string, number>;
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
  preferredCategories?: WorkshopRagCategory[];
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

export interface WorkshopGlobalRagSyncSummary {
  called: boolean;
  characterHits: number;
  lorebookHits: number;
  worldviewHits: number;
  totalHits: number;
  durationMs: number;
  appearanceTags: string[];
  contextTags: string[];
  trace: WorkshopRagTraceEntry;
}

const WORKSHOP_RAG_STORAGE_KEY = 'kora_workshop_global_rag_v1';

export function loadWorkshopGlobalRagEnabled(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(WORKSHOP_RAG_STORAGE_KEY);
      if (raw === '0' || raw === 'false') return false;
      if (raw === '1' || raw === 'true') return true;
    }
  } catch {
    // Ignore storage read failure
  }
  return true;
}

export function saveWorkshopGlobalRagEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WORKSHOP_RAG_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage write failure
  }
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

const STOPWORDS = new Set([
  '그리고',
  '하지만',
  '그러나',
  '있다',
  '없다',
  '하는',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
]);

const KO_PARTICLE_RE =
  /([\uAC00-\uD7A3]{2,})(?:으로|에서|까지|부터|처럼|보다|에게|한테|은|는|이|가|을|를|의|에|로|와|과|도|만)$/;

function tokenizeTerms(text: string): string[] {
  const raw = (text || '')
    .toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .split(/[\s_]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

  const expanded: string[] = [];
  for (const token of raw) {
    expanded.push(token);
    if (token.length >= 3) {
      const m = KO_PARTICLE_RE.exec(token);
      if (m?.[1] && m[1].length >= 2 && !STOPWORDS.has(m[1])) {
        expanded.push(m[1]);
      }
    }
  }
  return Array.from(new Set(expanded));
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
  /(hair|eyes?|eyebrow|skin|build|height|physique|muscular|slender|outfit|costume|armor|cloak|dress|uniform|robe|gi|ears?|tail|wings?|horns?|scar|glasses|aura|saiyan|spiky|earrings?|necklace|pendant|choker|ribbon|hat|beret|gloves?|sword|katana|staff|wand|eyepatch|headphones|mask|tattoo|freckles|머리|헤어|장발|단발|은발|금발|흑발|적발|청발|백발|갈발|눈동자|눈빛|적안|금안|벽안|녹안|자안|오드아이|체형|체격|근육|피부|외형|외모|인상|복장|의상|도복|교복|갑옷|전투복|망토|드레스|정장|코트|후드|꼬리|원숭이\s*꼬리|귀|엘프|고양이|여우|날개|뿔|흉터|안경|초사이어인|사이어인|스카우터|오라|귀걸이|목걸이|펜던트|초커|리본|모자|베레모|장갑|대검|카타나|지팡이|안대|헤드폰|가면|마스크|문신|타투|주근깨)/i;

function looksLikeAppearanceText(text: string): boolean {
  return APPEARANCE_HINT_RE.test(text || '');
}

type ProfileSectionKind =
  | 'appearance'
  | 'personality'
  | 'speech'
  | 'background'
  | 'relation'
  | 'general';

function classifyProfileHeading(heading: string): ProfileSectionKind {
  if (/외형|외모|복장|의상|액세서리|소품|appearance|visual/i.test(heading)) {
    return 'appearance';
  }
  if (/말투|화법|습관|버릇|대사|호칭|speech|dialogue|manner/i.test(heading)) {
    return 'speech';
  }
  if (/성격|내면|가치관|동기|약점|콤플렉스|감정|personality|temperament/i.test(heading)) {
    return 'personality';
  }
  if (/관계|세계관|세력|접점|인물|relation|world|faction/i.test(heading)) {
    return 'relation';
  }
  if (/배경|스토리|과거|목표|출신|사건|backstory|goal|history/i.test(heading)) {
    return 'background';
  }
  return 'general';
}

function splitProfileSections(
  description: string,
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

export function buildWorkshopRagIndex(
  characters: CharacterCard[],
  worldviews: GroupWorldview[],
): WorkshopRagIndex {
  const chunks: WorkshopRagChunk[] = [];
  const termDocFreq: Record<string, number> = Object.create(null);
  let characterChunkCount = 0;
  let worldviewChunkCount = 0;
  let lorebookChunkCount = 0;

  const pushChunk = (chunk: Omit<WorkshopRagChunk, 'tokens'>) => {
    const tokens = tokenizeTerms(
      `${chunk.title} ${chunk.keywords.join(' ')} ${(chunk.secondaryKeys || []).join(' ')} ${chunk.content}`,
    );
    for (const tok of tokens) {
      const prevDf = Object.prototype.hasOwnProperty.call(termDocFreq, tok)
        ? termDocFreq[tok]
        : 0;
      termDocFreq[tok] = prevDf + 1;
    }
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
          priorityWeight: 1.35,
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
        priorityWeight: 1.2,
      });
    }

    if (card.description?.trim()) {
      const sections = splitProfileSections(card.description);
      let descChunkSeq = 0;
      for (const section of sections) {
        const parts = chunkText(section.body, 320);
        for (const [idx, part] of parts.entries()) {
          const isAppearance =
            section.kind === 'appearance'
              ? true
              : section.kind === 'personality' || section.kind === 'speech'
                ? false
                : section.kind === 'general' && looksLikeAppearanceText(part);

          const category: WorkshopRagCategory = isAppearance ? 'appearance' : 'character';
          const priorityWeight =
            section.kind === 'appearance'
              ? 1.25
              : section.kind === 'background' || section.kind === 'relation'
                ? 1.12
                : isAppearance
                  ? 1.2
                  : 1.0;

          const extraKeywords =
            section.kind === 'background' || section.kind === 'relation'
              ? ['세계관', '관계', '배경']
              : [];

          pushChunk({
            id: `char:${card.id}:desc:${descChunkSeq}`,
            category,
            scope: 'character',
            characterId: card.id,
            characterName: card.name,
            title:
              parts.length > 1
                ? `${section.heading} #${idx + 1}`
                : section.heading,
            content: part,
            keywords: [...baseKeywords, ...extraKeywords],
            priorityWeight,
            alwaysActive: descChunkSeq === 0 || (section.kind === 'appearance' && idx === 0),
          });
          descChunkSeq += 1;
        }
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
          priorityWeight: 1.0,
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
          priorityWeight: 1.0,
        });
      }
    }

    const summaryLine = [card.subtitle, ...(card.tags || [])].filter(Boolean).join(', ');
    if (summaryLine) {
      const isAppearance = looksLikeAppearanceText(summaryLine);
      pushChunk({
        id: `char:${card.id}:meta`,
        category: isAppearance ? 'appearance' : 'character',
        scope: 'character',
        characterId: card.id,
        characterName: card.name,
        title: '소개 · 태그',
        content: summaryLine,
        keywords: baseKeywords,
        priorityWeight: isAppearance ? 1.2 : 1.0,
      });
    }

    for (const entry of card.lorebook || []) {
      if (!entry.enabled || !entry.content?.trim()) continue;
      const parts = chunkText(entry.content, 320);
      for (const [idx, part] of parts.entries()) {
        const isAppearance = looksLikeAppearanceText(`${entry.name} ${part}`);
        pushChunk({
          id: `char:${card.id}:lore:${entry.id}:${idx}`,
          category: 'lorebook',
          scope: 'character',
          characterId: card.id,
          characterName: card.name,
          title: parts.length > 1 ? `${entry.name} (${idx + 1})` : entry.name,
          content: part,
          keywords: [...(entry.keys || []), card.name].filter(Boolean),
          secondaryKeys: entry.secondaryKeys,
          selective: entry.selective,
          insertionOrder: entry.insertionOrder,
          priorityWeight: isAppearance ? 1.2 : 1.15,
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
          priorityWeight: 1.1,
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
          priorityWeight: 1.1,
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
          secondaryKeys: entry.secondaryKeys,
          selective: entry.selective,
          insertionOrder: entry.insertionOrder,
          priorityWeight: 1.1,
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
    termDocFreq,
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
  // Signature Accessories & Props
  [/귀걸이|earrings?/i, 'earrings'],
  [/목걸이|펜던트|necklace|pendant/i, 'necklace'],
  [/초커|choker/i, 'choker'],
  [/리본|ribbon/i, 'ribbon'],
  [/모자|베레모|hat|beret/i, 'hat'],
  [/장갑|gloves?/i, 'gloves'],
  [/대검|카타나|\b검\b|sword|katana/i, 'holding sword'],
  [/지팡이|스태프|staff|wand/i, 'magic staff'],
  [/안대|eyepatch/i, 'eyepatch'],
  [/헤드폰|headphones/i, 'headphones'],
  [/가면|마스크|mask/i, 'mask'],
  [/문신|타투|tattoo/i, 'tattoo'],
  [/주근깨|freckles/i, 'freckles'],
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

/**
 * Sanitizes LLM-generated visualAppearance into clean, comma-separated visual Base tags
 * without narrative prose, personality traits, or template macros.
 */
export function sanitizeBaseVisualTags(raw?: string): string {
  if (!raw?.trim()) return '';
  const cleaned = raw
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/^[#*\-\s]+/gm, '')
    .replace(/["'「『」』]/g, '')
    .trim();
  if (!cleaned) return '';

  const segments = cleaned
    .split(/[,;\n\r]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 48)
    .filter((s) => !/(?:이다|한다|한다\.|입니다|습니다|다\.|요\.|[.!?]$)/.test(s));

  const englishDirect = extractInlineEnglishTags(segments.join(', '));
  const mappedVisual = extractVisualAppearanceTags(segments.join(', '));
  return dedupeTags([englishDirect, mappedVisual]).slice(0, 16).join(', ');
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
  const cleanQueryLower = cleanQuery.toLowerCase();
  const queryTerms = tokenizeTerms(combinedQuery);
  const queryHasAppearanceCue = looksLikeAppearanceText(combinedQuery);

  const totalDocs = Math.max(1, index.chunks.length);
  const idf = (term: string): number => {
    const df =
      index.termDocFreq && Object.prototype.hasOwnProperty.call(index.termDocFreq, term)
        ? index.termDocFreq[term]
        : 0;
    return 1 + Math.log((totalDocs + 1) / (df + 1));
  };

  const scored: WorkshopRagHit[] = [];

  for (const chunk of candidates) {
    let score = 0;
    const matchedTerms: string[] = [];

    let kwScore = 0;
    for (const kw of chunk.keywords) {
      const kwLower = kw.trim().toLowerCase();
      if (!kwLower) continue;
      if (queryLower && queryLower.includes(kwLower)) {
        kwScore += 45;
        matchedTerms.push(kw);
      }
    }
    if (kwScore > 0) {
      if (chunk.selective && chunk.secondaryKeys && chunk.secondaryKeys.length > 0) {
        const secondaryMatched = chunk.secondaryKeys.some((sk) => {
          const skLower = sk.trim().toLowerCase();
          return Boolean(skLower && queryLower.includes(skLower));
        });
        if (!secondaryMatched) {
          kwScore = 0;
        }
      }
      score += Math.min(135, kwScore);
    }

    if (cleanQueryLower.length >= 3 && chunk.content.toLowerCase().includes(cleanQueryLower)) {
      score += 32;
      matchedTerms.push(cleanQuery.slice(0, 24));
    }

    if (queryTerms.length > 0) {
      const titleLower = chunk.title.toLowerCase();
      for (const qt of queryTerms) {
        if (titleLower.includes(qt)) {
          score += 24;
          matchedTerms.push(qt);
        }
      }

      const tokenSet = new Set(chunk.tokens);
      let weightedOverlap = 0;
      for (const qt of queryTerms) {
        if (tokenSet.has(qt)) {
          weightedOverlap += idf(qt);
          matchedTerms.push(qt);
        } else if (qt.length >= 2) {
          const partialMatch = chunk.tokens.some(
            (ct) => ct.length >= 3 && (ct.includes(qt) || qt.includes(ct)),
          );
          if (partialMatch) {
            weightedOverlap += 0.65 * idf(qt);
            matchedTerms.push(qt);
          }
        }
      }
      if (weightedOverlap > 0) {
        score += Math.round(
          (weightedOverlap / Math.sqrt(chunk.tokens.length + 4)) * 75,
        );
      }
    }

    if (chunk.alwaysActive) {
      score += 35;
    }

    if (options.allowEmptyQueryFallback && !cleanQuery) {
      if (chunk.category === 'appearance') score += 50;
      else if (chunk.category === 'outfit') score += 30;
      else if (chunk.alwaysActive) score += 28;
    }

    if (score > 0) {
      let weightedScore = score * (chunk.priorityWeight || 1);
      if (
        queryHasAppearanceCue &&
        (chunk.category === 'appearance' || chunk.category === 'outfit')
      ) {
        weightedScore *= 1.25;
      }
      if (options.preferredCategories?.includes(chunk.category)) {
        weightedScore *= 1.2;
      }
      scored.push({
        chunk,
        score: Math.round(weightedScore),
        matchedTerms: Array.from(new Set(matchedTerms)).slice(0, 6),
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.chunk.insertionOrder ?? 9999) - (b.chunk.insertionOrder ?? 9999);
  });

  const hits: WorkshopRagHit[] = [];
  let usedChars = 0;
  for (const hit of scored) {
    if (hits.length >= topK) break;
    const len = hit.chunk.content.length;
    if (usedChars + len > maxChars && hits.length > 0) continue;
    usedChars += len;
    hits.push(hit);
  }

  const dedicatedAppearanceHits = hits.filter(
    (h) => h.chunk.category === 'appearance' || h.chunk.category === 'outfit',
  );
  const appearanceCorpus = (
    dedicatedAppearanceHits.length > 0
      ? dedicatedAppearanceHits
      : hits.filter(
          (h) =>
            h.chunk.category === 'character' || h.chunk.category === 'lorebook',
        )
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

  const escapeRagMarkup = (raw: string) => raw.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const promptContextBlock =
    hits.length > 0
      ? hits
          .map((h) => {
            const scopeTag =
              h.chunk.scope === 'worldview'
                ? `세계관:${escapeRagMarkup(h.chunk.worldviewName || '공유')}`
                : h.chunk.category;
            return `- [${scopeTag} · ${escapeRagMarkup(h.chunk.title)}] ${escapeRagMarkup(h.chunk.content)}`;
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

const DISTINCTIVE_TRAIT_TAGS = new Set([
  'super saiyan',
  'saiyan warrior',
  'scouter',
  'golden aura',
  'glowing energy aura',
  'monkey tail',
  'tail',
  'pointy ears',
  'cat ears',
  'fox ears',
  'wings',
  'horns',
  'scar',
  'glasses',
  'heterochromia',
]);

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

export function runWorkshopGlobalRagSync(
  index: WorkshopRagIndex,
  character: CharacterCard | null | undefined,
  worldview: GroupWorldview | null | undefined,
  enabled: boolean,
): WorkshopGlobalRagSyncSummary {
  const query = [
    character?.name,
    character?.subtitle,
    character?.visualAppearance,
    ...(character?.tags || []),
    character?.scenario?.slice(0, 140),
    worldview?.name,
    worldview?.description?.slice(0, 140),
  ]
    .filter(Boolean)
    .join(' ');

  const keywords = [
    character?.name || '',
    ...(character?.tags || []),
    worldview?.name || '',
  ].filter(Boolean);

  const res = searchWorkshopRag(index, {
    caller: 'global-batch-sync',
    query,
    keywords,
    targetCharacterId: character?.id,
    targetWorldviewId: worldview?.id,
    includeWorldview: true,
    topK: 10,
    maxChars: 2400,
    enabled,
    allowEmptyQueryFallback: true,
  });

  let characterHits = 0;
  let lorebookHits = 0;
  let worldviewHits = 0;
  for (const hit of res.hits) {
    if (hit.chunk.scope === 'worldview' || hit.chunk.category === 'worldview') {
      worldviewHits += 1;
    } else if (hit.chunk.category === 'lorebook') {
      lorebookHits += 1;
    } else {
      characterHits += 1;
    }
  }

  return {
    called: res.trace.called,
    characterHits,
    lorebookHits,
    worldviewHits,
    totalHits: res.hits.length,
    durationMs: res.trace.durationMs,
    appearanceTags: res.appearanceTags,
    contextTags: res.contextTags,
    trace: res.trace,
  };
}

export function composeWorkshopImagePrompt(
  params: ComposeWorkshopImagePromptParams,
): WorkshopImagePromptResult {
  const {
    index,
    character,
    worldview,
    mode = 'auto',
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
    preferredCategories: ['appearance', 'outfit', 'lorebook', 'worldview'],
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

  // Slot 3: RAG appearance tags
  const hasCustomOrFusionCue = CUSTOM_OR_FUSION_CUE_RE.test(
    `${character.name} ${character.visualAppearance || ''} ${character.description || ''} ${(character.tags || []).join(' ')} ${userExtraPrompt || ''}`,
  );
  const hasExplicitOutfitChoice =
    Boolean(outfitExplicitlyOmitted) || Boolean(selectedOutfit);

  let ragAppearance: string[] = [];
  if (ragEnabled) {
    const filteredRagAppearance = ragResult.appearanceTags.filter((tag) =>
      hasExplicitOutfitChoice ? !OUTFIT_TAG_RE.test(tag) : true,
    );
    const shouldIncludeFullRagAppearance =
      mode === 'custom_rag' ||
      baseAppearance.length === 0 ||
      baseAppearance.length < 3 ||
      hasCustomOrFusionCue;

    if (shouldIncludeFullRagAppearance) {
      ragAppearance = filteredRagAppearance;
    } else if (mode === 'auto') {
      // Preserve Base first, while still appending distinctive custom/species trait tags without overwriting Base
      ragAppearance = filteredRagAppearance.filter((tag) =>
        DISTINCTIVE_TRAIT_TAGS.has(tag.toLowerCase()),
      );
    }
  }

  // Slot 4: Auxiliary context / worldview / lorebook tags
  const hasExplicitBg = Boolean(userBackgroundOverride?.trim());
  const ragContext = ragEnabled
    ? ragResult.contextTags.filter((tag) => {
        if (hasExplicitBg && BACKGROUND_TAG_RE.test(tag)) return false;
        if (hasExplicitOutfitChoice && OUTFIT_TAG_RE.test(tag)) return false;
        return true;
      })
    : [];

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
