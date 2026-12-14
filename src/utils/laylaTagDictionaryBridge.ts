import {
  getActiveTagDictionaryPresetId,
  getCachedTagDictionaryPreset,
  loadActiveKoreanTagDictionary,
  loadActiveKoreanTagDictionaryAsync,
  loadTagDictionaryPresetAsync,
  parseKoreanTagRichText,
  type KoreanTagEntry,
  type TagDictionaryPresetId,
} from '../data/koreanTagCsv';
import { normalizeMiniAppRelativePath } from './laylaMiniAppStore';

export interface LaylaImageGenTag {
  english: string;
  category: number;
  post_count: number;
  aliases: string[];
}

export interface LaylaImageGenTagSuggestion {
  replacement_tag: string;
  primary_text: string;
  secondary_text?: string;
  match_type: 'fuzzy' | 'alias' | 'translation' | 'correction' | 'embedding';
  category: number;
  post_count: number;
  score: number;
}

const DEFAULT_DICTIONARY_FILENAME = 'danbooru/tags.csv';
const BETTERWAIFU_DICTIONARY_FILENAME = 'betterwaifu/tags_kr.csv';
const DANBOORU_FULL_DICTIONARY_FILENAME = 'danbooru/tags_kr_full.csv';
const CUSTOM_DICTS_STORAGE_KEY = 'kora_layla_tag_dicts_v1';

interface StoredDictEntry {
  tags: LaylaImageGenTag[];
  translations: Record<string, string>;
}

const builtEntryViewCache = new WeakMap<KoreanTagEntry[], StoredDictEntry>();
let inMemoryCustomDicts: Record<string, StoredDictEntry> | null = null;

function normalizeTagToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function buildDictFromKoreanEntries(entries: KoreanTagEntry[]): StoredDictEntry {
  const cached = builtEntryViewCache.get(entries);
  if (cached) return cached;

  const tags: LaylaImageGenTag[] = [];
  const translations: Record<string, string> = {};
  const seen = new Set<string>();

  for (let idx = 0; idx < entries.length; idx++) {
    const item = entries[idx];
    const canonical = normalizeTagToken(item.rawTag || item.tag);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    const aliases =
      item.tag && normalizeTagToken(item.tag) !== canonical ? [item.tag] : [];
    tags.push({
      english: canonical,
      category: item.tagCategory ?? 0,
      post_count: item.postCount ?? Math.max(10, 50000 - idx * 50),
      aliases,
    });
    if (item.ko) {
      translations[canonical] = item.ko;
    }
  }

  const built: StoredDictEntry = { tags, translations };
  builtEntryViewCache.set(entries, built);
  return built;
}

function resolveBuiltinPresetForFilename(key: string): TagDictionaryPresetId | null {
  if (key === DEFAULT_DICTIONARY_FILENAME) return getActiveTagDictionaryPresetId();
  if (key === BETTERWAIFU_DICTIONARY_FILENAME) return 'betterwaifu_kr';
  if (key === DANBOORU_FULL_DICTIONARY_FILENAME) return 'danbooru_kr';
  return null;
}

export async function ensureLaylaTagDictionaryLoaded(
  dictionaryFilename: string = DEFAULT_DICTIONARY_FILENAME
): Promise<void> {
  const key = validateDictFilename(dictionaryFilename || DEFAULT_DICTIONARY_FILENAME);
  const preset = resolveBuiltinPresetForFilename(key);
  if (!preset) return;
  if (key === DEFAULT_DICTIONARY_FILENAME) {
    await loadActiveKoreanTagDictionaryAsync();
  } else {
    await loadTagDictionaryPresetAsync(preset);
  }
}

function loadCustomDictsMap(): Record<string, StoredDictEntry> {
  if (inMemoryCustomDicts) return inMemoryCustomDicts;
  let stored: Record<string, StoredDictEntry> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(CUSTOM_DICTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, StoredDictEntry>;
        if (parsed && typeof parsed === 'object') stored = parsed;
      }
    }
  } catch {
    stored = {};
  }
  inMemoryCustomDicts = stored;
  return stored;
}

function persistCustomDictsMap(map: Record<string, StoredDictEntry>): void {
  inMemoryCustomDicts = map;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_DICTS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore localStorage quota failures
  }
}

export function resetLaylaTagDictionariesForTest(): void {
  inMemoryCustomDicts = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CUSTOM_DICTS_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

function validateDictFilename(filename: string): string {
  return normalizeMiniAppRelativePath(filename, false);
}

function getBuiltinDictEntrySync(key: string): StoredDictEntry | null {
  const preset = resolveBuiltinPresetForFilename(key);
  if (!preset) return null;
  const cached = getCachedTagDictionaryPreset(preset);
  if (cached) return buildDictFromKoreanEntries(cached.entries);
  if (key === DEFAULT_DICTIONARY_FILENAME) {
    return buildDictFromKoreanEntries(loadActiveKoreanTagDictionary().entries);
  }
  return buildDictFromKoreanEntries(loadActiveKoreanTagDictionary().entries);
}

function requireDict(filename: string): {
  key: string;
  dict: StoredDictEntry;
  customMap: Record<string, StoredDictEntry>;
} {
  const key = validateDictFilename(filename);
  const customMap = loadCustomDictsMap();
  if (customMap[key]) {
    return { key, dict: customMap[key], customMap };
  }
  const builtin = getBuiltinDictEntrySync(key);
  if (builtin) {
    return { key, dict: builtin, customMap };
  }
  throw new Error(`Tag dictionary not found: ${key}`);
}

export function getTagDictionaries(): Array<{ dictionary_filename: string }> {
  const customMap = loadCustomDictsMap();
  const names = new Set<string>([
    DEFAULT_DICTIONARY_FILENAME,
    BETTERWAIFU_DICTIONARY_FILENAME,
    DANBOORU_FULL_DICTIONARY_FILENAME,
    ...Object.keys(customMap),
  ]);
  return Array.from(names).map((dictionary_filename) => ({ dictionary_filename }));
}

export function getTags(
  dictionaryFilename: string,
  options: { offset?: number; limit?: number; category?: number | null } = {}
) {
  const { key, dict } = requireDict(dictionaryFilename);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.max(0, Math.floor(options.limit ?? 50));
  const cat = options.category;
  const filtered =
    cat === null || cat === undefined
      ? dict.tags
      : dict.tags.filter((t) => t.category === cat);
  return {
    dictionary_filename: key,
    tags: limit === 0 ? [] : filtered.slice(offset, offset + limit),
    total: filtered.length,
    offset,
    limit,
  };
}

export function getTag(
  dictionaryFilename: string,
  english: string
): LaylaImageGenTag | null {
  const { dict } = requireDict(dictionaryFilename);
  const target = english.trim();
  return dict.tags.find((t) => t.english === target) ?? null;
}

export function upsertTag(
  dictionaryFilename: string,
  tag: LaylaImageGenTag,
  replacing: string | null = null
): LaylaImageGenTag {
  const key = validateDictFilename(dictionaryFilename);
  if (!tag || typeof tag.english !== 'string' || !tag.english.trim()) {
    throw new Error('Tag english name must be a non-empty string.');
  }
  if (!Number.isInteger(tag.category) || tag.category < 0) {
    throw new Error('Tag category must be a non-negative integer.');
  }
  if (!Number.isInteger(tag.post_count) || tag.post_count < 0) {
    throw new Error('Tag post_count must be a non-negative integer.');
  }
  const cleanTag: LaylaImageGenTag = {
    english: tag.english.trim(),
    category: tag.category,
    post_count: tag.post_count,
    aliases: Array.isArray(tag.aliases)
      ? tag.aliases.map((a) => String(a).trim()).filter(Boolean)
      : [],
  };

  const customMap = loadCustomDictsMap();
  if (replacing !== null && replacing !== undefined) {
    let dict = customMap[key];
    if (!dict) {
      const builtin = getBuiltinDictEntrySync(key);
      if (!builtin) throw new Error(`Tag dictionary not found: ${key}`);
      dict = {
        tags: [...builtin.tags],
        translations: { ...builtin.translations },
      };
      customMap[key] = dict;
    }
    const idx = dict.tags.findIndex((t) => t.english === replacing);
    if (idx < 0) throw new Error(`Replacement target tag not found: ${replacing}`);
    if (
      cleanTag.english !== replacing &&
      dict.tags.some((t) => t.english === cleanTag.english)
    ) {
      throw new Error(`Duplicate tag name: ${cleanTag.english}`);
    }
    if (cleanTag.english !== replacing && dict.translations[replacing]) {
      dict.translations[cleanTag.english] = dict.translations[replacing];
      delete dict.translations[replacing];
    }
    dict.tags[idx] = cleanTag;
    persistCustomDictsMap(customMap);
    return cleanTag;
  }

  if (!customMap[key]) {
    const builtin = getBuiltinDictEntrySync(key);
    customMap[key] = builtin
      ? { tags: [...builtin.tags], translations: { ...builtin.translations } }
      : { tags: [], translations: {} };
  }
  const dict = customMap[key];
  if (dict.tags.some((t) => t.english === cleanTag.english)) {
    throw new Error(`Duplicate tag name: ${cleanTag.english}`);
  }
  dict.tags.unshift(cleanTag);
  persistCustomDictsMap(customMap);
  return cleanTag;
}

export function deleteTag(dictionaryFilename: string, english: string): boolean {
  const { key, dict, customMap } = requireDict(dictionaryFilename);
  const idx = dict.tags.findIndex((t) => t.english === english);
  if (idx < 0) return false;
  if (!customMap[key]) {
    customMap[key] = {
      tags: [...dict.tags],
      translations: { ...dict.translations },
    };
  }
  const target = customMap[key];
  target.tags.splice(idx, 1);
  delete target.translations[english];
  persistCustomDictsMap(customMap);
  return true;
}

export function searchTags(
  dictionaryFilename: string,
  query: string,
  options: {
    mode?: 'prefix' | 'name';
    offset?: number;
    limit?: number;
    category?: number | null;
  } = {}
) {
  const { key, dict } = requireDict(dictionaryFilename);
  const rawQuery = typeof query === 'string' ? query.trim() : '';
  if (!rawQuery) {
    throw new Error('searchTags requires a non-empty query.');
  }
  const mode = options.mode === 'prefix' ? 'prefix' : 'name';
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.max(0, Math.floor(options.limit ?? 50));
  const cat = options.category;
  const normQuery = normalizeTagToken(rawQuery);

  const exact: LaylaImageGenTag[] = [];
  const rest: LaylaImageGenTag[] = [];

  for (const t of dict.tags) {
    if (cat !== null && cat !== undefined && t.category !== cat) continue;
    const normEnglish = normalizeTagToken(t.english);
    const normAliases = t.aliases.map(normalizeTagToken);
    if (normEnglish === normQuery) {
      exact.push(t);
      continue;
    }
    const matched =
      mode === 'prefix'
        ? normEnglish.startsWith(normQuery) ||
          normAliases.some((a) => a.startsWith(normQuery))
        : normEnglish.includes(normQuery) ||
          normAliases.some((a) => a.includes(normQuery));
    if (matched) rest.push(t);
  }

  const all = [...exact, ...rest];
  return {
    dictionary_filename: key,
    query: rawQuery,
    mode,
    tags: limit === 0 ? [] : all.slice(offset, offset + limit),
    total: all.length,
    offset,
    limit,
  };
}

function fuzzySubsequenceScore(candidate: string, query: string): number {
  let qi = 0;
  let consecutive = 0;
  let best = 0;
  for (let i = 0; i < candidate.length && qi < query.length; i++) {
    if (candidate[i] === query[qi]) {
      qi++;
      consecutive++;
      if (consecutive > best) best = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi < query.length) return 0;
  return 25 + best * 10 - Math.min(20, candidate.length - query.length);
}

function formatTranslationSecondaryText(rawTr: string): string | undefined {
  if (!rawTr) return undefined;
  const rich = parseKoreanTagRichText(rawTr);
  const parts: string[] = [];
  if (rich.category) parts.push(`[${rich.category}]`);
  if (rich.keywords) parts.push(rich.keywords);
  if (rich.description) parts.push(`— ${rich.description}`);
  return parts.length > 0 ? parts.join(' ') : rawTr;
}

export function suggestTags(
  dictionaryFilename: string,
  query: string,
  options: { limit?: number } = {}
): LaylaImageGenTagSuggestion[] {
  const { dict } = requireDict(dictionaryFilename);
  const limit = Math.max(0, Math.floor(options.limit ?? 40));
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (!trimmed || limit === 0) return [];

  const hasNonAscii = /[^\x00-\x7f]/.test(trimmed);
  const normQuery = normalizeTagToken(trimmed);
  const compactQuery = trimmed.toLowerCase().replace(/\s+/g, '');
  const scored: LaylaImageGenTagSuggestion[] = [];

  for (const t of dict.tags) {
    const tr = dict.translations[t.english] || '';
    const normEn = normalizeTagToken(t.english);
    let score = 0;
    let matchType: LaylaImageGenTagSuggestion['match_type'] = 'fuzzy';
    let secondary: string | undefined = formatTranslationSecondaryText(tr);

    if (hasNonAscii && tr) {
      const compactTr = tr.toLowerCase().replace(/\s+/g, '');
      if (compactTr.includes(compactQuery)) {
        const rich = parseKoreanTagRichText(tr);
        const compactKw = (rich.keywords || '').toLowerCase().replace(/\s+/g, '');
        matchType = 'translation';
        score =
          compactKw === compactQuery
            ? 210
            : compactKw.includes(compactQuery)
              ? 165
              : compactTr === compactQuery
                ? 200
                : 120;
      }
    }

    if (score === 0) {
      if (normEn === normQuery) {
        score = 220;
        matchType = 'fuzzy';
      } else if (normEn.startsWith(normQuery)) {
        score = 160;
        matchType = 'fuzzy';
      } else if (normEn.includes(normQuery)) {
        score = 120;
        matchType = 'fuzzy';
      } else {
        for (const alias of t.aliases) {
          const normAl = normalizeTagToken(alias);
          if (normAl === normQuery || normAl.startsWith(normQuery) || normAl.includes(normQuery)) {
            score = normAl === normQuery ? 170 : 110;
            matchType = 'alias';
            secondary = secondary || alias;
            break;
          }
        }
      }
      if (score === 0 && !hasNonAscii) {
        const fz = fuzzySubsequenceScore(normEn, normQuery);
        if (fz > 0) {
          score = fz;
          matchType = 'fuzzy';
        }
      }
    }

    if (score > 0) {
      const popBoost = Math.log10(Math.max(1, t.post_count) + 1) * 4;
      scored.push({
        replacement_tag: t.english,
        primary_text: t.english,
        ...(secondary ? { secondary_text: secondary } : {}),
        match_type: matchType,
        category: t.category,
        post_count: t.post_count,
        score: Math.round((score + popBoost) * 100) / 100,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.post_count - a.post_count);
  return scored.slice(0, limit);
}
