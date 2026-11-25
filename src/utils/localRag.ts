import type { ChatMessage, LorebookEntry } from '../types/studio';

export interface RagHit {
  source: 'lorebook' | 'memory';
  title: string;
  content: string;
  score: number;
}

function tokenizeKoreanAndLatin(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Lightweight on-device RAG retrieval (0MB extra model weights)
 * Combines CharX/ST Lorebook keyword triggers + BM25-like lexical scoring over past chat turns
 * to keep mobile KV cache footprint compact within 8-10GB RAM/storage budgets.
 */
export function retrieveLocalContext(
  query: string,
  lorebook: LorebookEntry[],
  history: ChatMessage[],
  maxMemoryHits = 3
): RagHit[] {
  const hits: RagHit[] = [];
  const lowerQuery = query.toLowerCase();
  const queryTokens = tokenizeKoreanAndLatin(query);

  // 1. Lorebook entries (constant + keyword match + token overlap)
  for (const entry of lorebook) {
    if (!entry.enabled) continue;
    if (entry.alwaysActive) {
      hits.push({
        source: 'lorebook',
        title: entry.name,
        content: entry.content,
        score: 100,
      });
      continue;
    }

    const keyMatch = entry.keys.some(
      (k) => k.trim() && lowerQuery.includes(k.trim().toLowerCase())
    );
    if (keyMatch) {
      hits.push({
        source: 'lorebook',
        title: entry.name,
        content: entry.content,
        score: 85,
      });
      continue;
    }

    if (queryTokens.length > 0) {
      const docTokens = new Set(tokenizeKoreanAndLatin(`${entry.name} ${entry.content}`));
      let overlap = 0;
      for (const t of queryTokens) {
        if (docTokens.has(t)) overlap++;
      }
      if (overlap >= 2) {
        hits.push({
          source: 'lorebook',
          title: entry.name,
          content: entry.content,
          score: Math.min(75, overlap * 18),
        });
      }
    }
  }

  // 2. Older chat turns outside immediate recent window (local long-term memory RAG)
  const olderTurns = history.slice(0, Math.max(0, history.length - 6));
  if (queryTokens.length > 0 && olderTurns.length > 0) {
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
            content: msg.content.slice(0, 220),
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

  return hits.sort((a, b) => b.score - a.score);
}
