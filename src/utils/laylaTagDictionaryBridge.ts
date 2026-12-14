import { loadActiveKoreanTagDictionary } from '../data/koreanTagCsv';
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
const CUSTOM_DICTS_STORAGE_KEY = 'kora_layla_tag_dicts_v1';

interface StoredDictEntry {
  tags: LaylaImageGenTag[];
  translations: Record<string, string>;
}

let inMemoryFallbackDicts: Record<string, StoredDictEntry> | null = null;

function normalizeTagToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function buildDefaultDictionary(): StoredDictEntry {
  const { entries } = loadActiveKoreanTagDictionary();
  const tags: LaylaImageGenTag[] = [];
  const translations: Record<string, string> = {};
  const seen = new Set<string>();

  entries.forEach((item, idx) => {
    const canonical = normalizeTagToken(item.rawTag || item.tag);
    if (!canonical || seen.has(canonical)) return;
    seen.add(canonical);
    const aliases =
      item.tag && normalizeTagToken(item.tag) !== canonical ? [item.tag] : [];
    tags.push({
      english: canonical,
      category: 0,
      post_count: Math.max(10, 50000 - idx * 50),
      aliases,
    });
    if (item.ko) {
      translations[canonical] = item.ko;
    }
  });

  return { tags, translations };
}

function loadDictsMap(): Record<string, StoredDictEntry> {
  if (inMemoryFallbackDicts) return inMemoryFallbackDicts;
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
  if (!stored[DEFAULT_DICTIONARY_FILENAME]) {
    stored[DEFAULT_DICTIONARY_FILENAME] = buildDefaultDictionary();
  }
  inMemoryFallbackDicts = stored;
  return stored;
}

function persistDictsMap(map: Record<string, StoredDictEntry>): void {
  inMemoryFallbackDicts = map;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_DICTS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore localStorage quota failures
  }
}

export function resetLaylaTagDictionariesForTest(): void {
  inMemoryFallbackDicts = null;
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

function requireDict(filename: string): { key: string; dict: StoredDictEntry; map: Record<string, StoredDictEntry> } {
  const key = validateDictFilename(filename);
  const map = loadDictsMap();
  const dict = map[key];
  if (!dict) {
    throw new Error(`Tag dictionary not found: ${key}`);
  }
  return { key, dict, map };
}

export function getTagDictionaries(): Array<{ dictionary_filename: string }> {
  const map = loadDictsMap();
  return Object.keys(map).map((dictionary_filename) => ({ dictionary_filename }));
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

  const map = loadDictsMap();
  if (replacing !== null && replacing !== undefined) {
    const dict = map[key];
    if (!dict) throw new Error(`Tag dictionary not found: ${key}`);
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
    persistDictsMap(map);
    return cleanTag;
  }

  if (!map[key]) {
    map[key] = { tags: [], translations: {} };
  }
  const dict = map[key];
  if (dict.tags.some((t) => t.english === cleanTag.english)) {
    throw new Error(`Duplicate tag name: ${cleanTag.english}`);
  }
  dict.tags.unshift(cleanTag);
  persistDictsMap(map);
  return cleanTag;
}

export function deleteTag(dictionaryFilename: string, english: string): boolean {
  const { dict, map } = requireDict(dictionaryFilename);
  const idx = dict.tags.findIndex((t) => t.english === english);
  if (idx < 0) return false;
  dict.tags.splice(idx, 1);
  delete dict.translations[english];
  persistDictsMap(map);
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
    let secondary: string | undefined = tr || undefined;

    if (hasNonAscii) {
      const compactTr = tr.toLowerCase().replace(/\s+/g, '');
      if (compactTr && compactTr.includes(compactQuery)) {
        matchType = 'translation';
        score = compactTr === compactQuery ? 200 : 120;
        secondary = tr;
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
            secondary = alias;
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
