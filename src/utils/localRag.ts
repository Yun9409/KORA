import type { ChatMessage, LorebookEntry, LorebookSettings } from '../types/studio';
import { estimateTextTokens } from './localBackends';

export interface RagHit {
  source: 'lorebook' | 'memory';
  title: string;
  content: string;
  score: number;
  insertionOrder?: number;
}

function tokenizeKoreanAndLatin(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deterministicPercent(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100;
}

function doesKeyMatch(
  haystack: string,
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
  return haystack.toLowerCase().includes(key.toLowerCase());
}

/**
 * PocketRisu-authentic Lorebook scanner + lightweight on-device RAG retrieval.
 * Supports:
 * - Constant / AlwaysActive entries
 * - Primary keys + Selective (`AND` secondaryKeys)
 * - Regex keys, Case-Sensitive matching, Full-Word matching, Activation Probability (%)
 * - Recursive Scanning (up to 3 passes where activated lorebook content triggers chained lorebooks)
 * - Token Budget cap (`tokenBudget` tokens ~= `tokenBudget * 3.5` chars) & Insertion Order sorting
 */
export function retrieveLocalContext(
  query: string,
  lorebook: LorebookEntry[],
  history: ChatMessage[],
  loreSettings?: LorebookSettings,
  maxMemoryHits = 3,
  options?: { firstMessageDisabled?: boolean }
): RagHit[] {
  const settings: LorebookSettings = {
    scanDepth: loreSettings?.scanDepth ?? 6,
    tokenBudget: loreSettings?.tokenBudget ?? 2048,
    recursiveScanning: loreSettings?.recursiveScanning ?? true,
    fullWordMatching: loreSettings?.fullWordMatching ?? false,
  };

  const activeHistory = history.filter(
    (m, idx) => !m.disabled && !(options?.firstMessageDisabled && idx === 0)
  );
  const scanWindowText = [
    query,
    ...activeHistory.slice(-Math.max(1, settings.scanDepth)).map((m) => m.content),
  ]
    .filter(Boolean)
    .join('\n');

  const queryTokens = Array.from(new Set(tokenizeKoreanAndLatin(scanWindowText)));
  const activatedIds = new Set<string>();
  const activatedEntries: Array<{ entry: LorebookEntry; score: number }> = [];

  const checkEntryAgainstCorpus = (entry: LorebookEntry, corpus: string): number | null => {
    if (!entry.enabled || activatedIds.has(entry.id)) return null;

    // Activation probability gate (default 100%)
    const pct = entry.activationPercent ?? 100;
    if (pct < 100) {
      if (pct <= 0) return null;
      const roll = deterministicPercent(`${entry.id}:${activeHistory.length}`);
      if (roll >= pct) return null;
    }

    if (entry.alwaysActive || entry.constant) {
      return 100;
    }

    const matchOpts = {
      caseSensitive: entry.caseSensitive,
      useRegex: entry.useRegex,
      fullWordMatching: settings.fullWordMatching,
    };

    const primaryMatched = entry.keys.some((k) => doesKeyMatch(corpus, k, matchOpts));
    if (primaryMatched) {
      if (entry.selective && entry.secondaryKeys && entry.secondaryKeys.length > 0) {
        const secondaryMatched = entry.secondaryKeys.some((sk) =>
          doesKeyMatch(corpus, sk, matchOpts)
        );
        if (!secondaryMatched) return null;
      }
      return 90;
    }

    return null;
  };

  // Pass 1: Scan recent conversation window
  for (const entry of lorebook) {
    const score = checkEntryAgainstCorpus(entry, scanWindowText);
    if (score !== null) {
      activatedIds.add(entry.id);
      activatedEntries.push({ entry, score });
    }
  }

  // Pass 2..3: Recursive lorebook scanning (if enabled)
  if (settings.recursiveScanning && activatedEntries.length > 0) {
    for (let pass = 0; pass < 3; pass++) {
      const combinedCorpus = `${scanWindowText}\n${activatedEntries
        .map((x) => x.entry.content)
        .join('\n')}`;
      let newlyAdded = 0;
      for (const entry of lorebook) {
        const score = checkEntryAgainstCorpus(entry, combinedCorpus);
        if (score !== null) {
          activatedIds.add(entry.id);
          activatedEntries.push({ entry, score: score - (pass + 1) * 3 });
          newlyAdded++;
        }
      }
      if (newlyAdded === 0) break;
    }
  }

  // Lexical BM25-lite fallback for untagged lorebooks without explicit keys
  if (queryTokens.length > 0) {
    for (const entry of lorebook) {
      if (!entry.enabled || activatedIds.has(entry.id) || entry.keys.length > 0) continue;
      const docTokens = new Set(tokenizeKoreanAndLatin(`${entry.name} ${entry.content}`));
      let overlap = 0;
      for (const t of queryTokens) {
        if (docTokens.has(t)) overlap++;
      }
      if (overlap >= 2) {
        activatedIds.add(entry.id);
        activatedEntries.push({ entry, score: Math.min(75, overlap * 18) });
      }
    }
  }

  // Sort by RisuAI / SillyTavern insertionOrder ascending, while respecting tokenBudget
  activatedEntries.sort((a, b) => a.entry.insertionOrder - b.entry.insertionOrder);

  const maxBudgetTokens =
    settings.tokenBudget > 0 ? Math.max(128, settings.tokenBudget) : Infinity;
  let usedTokens = 0;
  const hits: RagHit[] = [];

  for (const { entry, score } of activatedEntries) {
    const entryTokens = estimateTextTokens(entry.content);
    if (!entry.alwaysActive && !entry.constant && usedTokens + entryTokens > maxBudgetTokens && hits.length > 0) {
      continue;
    }
    usedTokens += entryTokens;
    hits.push({
      source: 'lorebook',
      title: entry.name,
      content: entry.content,
      score,
      insertionOrder: entry.insertionOrder,
    });
  }

  // 2. Older chat turns outside immediate scanDepth window (local long-term memory RAG)
  const olderTurns = activeHistory.slice(
    0,
    Math.max(0, activeHistory.length - Math.max(4, settings.scanDepth))
  );
  if (queryTokens.length > 0 && olderTurns.length > 0 && maxMemoryHits > 0) {
    const scoredMemories: RagHit[] = [];
    for (let i = 0; i < olderTurns.length; i++) {
      const msg = olderTurns[i];
      const docTokens = tokenizeKoreanAndLatin(msg.content);
      if (docTokens.length === 0) continue;
      const docSet = new Set(docTokens);
      let matches = 0;
      for (const qt of queryTokens) {
        if (docSet.has(qt)) matches++;
      }
      if (matches > 0) {
        const score = Math.round((matches / Math.sqrt(docTokens.length + 4)) * 100);
        if (score >= 12) {
          scoredMemories.push({
            source: 'memory',
            title: `이전 대화 기억 #${i + 1}`,
            content: msg.content.slice(0, 240),
            score,
          });
        }
      }
    }
    scoredMemories
      .sort((a, b) => b.score - a.score)
      .slice(0, maxMemoryHits)
      .forEach((m) => hits.push(m));
  }

  return hits;
}
