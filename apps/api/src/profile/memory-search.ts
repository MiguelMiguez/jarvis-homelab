export type SearchMatchType = 'hybrid' | 'semantic' | 'lexical';

export interface RankedItem<T> {
  item: T;
  score: number;
  matchType: SearchMatchType;
}

const STOPWORDS = new Set([
  // Spanish
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'en', 'con', 'sin',
  'por', 'para', 'que', 'es', 'son', 'fue', 'ser', 'esta', 'este', 'estos', 'estas', 'eso', 'esa',
  'mi', 'tu', 'su', 'mis', 'tus', 'sus', 'me', 'te', 'se', 'nos', 'lo', 'le', 'les', 'si', 'no',
  'mas', 'muy', 'pero', 'como', 'cuando', 'donde', 'sobre', 'entre', 'hasta', 'desde', 'ya', 'o', 'y',
  // English
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'has', 'have', 'not',
  'but', 'you', 'your', 'our', 'their', 'can', 'will', 'into', 'about', 'all', 'its', 'one', 'two',
]);

/** Lowercases, strips diacritics, removes punctuation and short/common stopwords. */
export function tokenizeForMatch(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  const rawTokens = normalized.split(/[^a-z0-9_]+/u);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of rawTokens) {
    const cleaned = token.replace(/^_+|_+$/g, '');
    if (cleaned.length < 2 || STOPWORDS.has(cleaned) || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

/** Simple lexical overlap score in [0, 1] used for conflict checks and fallback ranking. */
export function lexicalOverlapScore(query: string, content: string, project?: string | null): number {
  const qTokens = tokenizeForMatch(query);
  if (qTokens.length === 0) return 0;
  const hayTokens = new Set(tokenizeForMatch(project ? `${project} ${content}` : content));
  if (hayTokens.size === 0) return 0;
  let hits = 0;
  for (const token of qTokens) {
    if (hayTokens.has(token)) hits++;
  }
  return hits / qTokens.length;
}

/**
 * Reciprocal Rank Fusion (RRF) combining lexical and semantic ranked lists.
 * Returns items ordered by descending fused score.
 */
export function fuseReciprocalRank<T extends { id: string }>(
  lexicalRanked: readonly T[],
  semanticRanked: readonly T[],
  options: { k?: number; kindWeight?: (item: T) => number } = {},
): RankedItem<T>[] {
  const k = options.k ?? 60;
  const weightOf = options.kindWeight ?? (() => 1);
  const map = new Map<string, { item: T; score: number; hasLexical: boolean; hasSemantic: boolean }>();

  lexicalRanked.forEach((item, index) => {
    const entry = map.get(item.id) ?? { item, score: 0, hasLexical: false, hasSemantic: false };
    entry.score += 1 / (k + index + 1);
    entry.hasLexical = true;
    map.set(item.id, entry);
  });

  semanticRanked.forEach((item, index) => {
    const entry = map.get(item.id) ?? { item, score: 0, hasLexical: false, hasSemantic: false };
    entry.score += 1 / (k + index + 1);
    entry.hasSemantic = true;
    map.set(item.id, entry);
  });

  const fused: RankedItem<T>[] = [];
  for (const entry of map.values()) {
    const matchType: SearchMatchType =
      entry.hasLexical && entry.hasSemantic ? 'hybrid' : entry.hasSemantic ? 'semantic' : 'lexical';
    fused.push({
      item: entry.item,
      score: Number((entry.score * weightOf(entry.item)).toFixed(6)),
      matchType,
    });
  }
  return fused.sort((a, b) => b.score - a.score);
}

/**
 * Splits a document into overlapping text chunks trying to keep paragraphs and sentences intact.
 */
export function chunkDocument(content: string, maxChars = 800, overlapChars = 120): string[] {
  const text = content.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  if (text.length <= maxChars) return [text];

  const safeOverlap = Math.min(Math.max(0, overlapChars), Math.floor(maxChars / 2));
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const units: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxChars) {
      units.push(paragraph);
      continue;
    }
    const sentences = paragraph
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sentence of sentences) {
      if (sentence.length <= maxChars) {
        units.push(sentence);
      } else {
        // Hard split extremely long unbroken lines.
        let pos = 0;
        while (pos < sentence.length) {
          const end = Math.min(pos + maxChars, sentence.length);
          const slice = sentence.slice(pos, end).trim();
          if (slice) units.push(slice);
          if (end >= sentence.length) break;
          pos = Math.max(pos + 1, end - safeOverlap);
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const unit of units) {
    if (!current) {
      current = unit;
      continue;
    }
    const candidate = `${current}\n\n${unit}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    chunks.push(current);
    const tail = safeOverlap > 0 ? current.slice(-safeOverlap).trim() : '';
    const withOverlap = tail ? `${tail}\n\n${unit}` : unit;
    current = withOverlap.length <= maxChars ? withOverlap : unit;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export interface ConflictCandidate {
  id: string;
  content: string;
  category: string;
  project: string | null;
}

/**
 * Finds active memories that look very similar to a newly created memory within the same
 * category or project (Jaccard token similarity >= 0.6), so the user/assistant can mark old ones outdated.
 */
export function findPotentialConflictIds(
  candidate: { content: string; category: string; project?: string | null },
  existing: readonly ConflictCandidate[],
  options: { excludeId?: string; threshold?: number; max?: number } = {},
): string[] {
  const threshold = options.threshold ?? 0.6;
  const max = options.max ?? 3;
  const newTokens = new Set(tokenizeForMatch(candidate.content));
  if (newTokens.size < 2) return [];

  const normalizedProject = candidate.project?.trim().toLowerCase() || null;
  const matches: { id: string; similarity: number }[] = [];

  for (const item of existing) {
    if (options.excludeId && item.id === options.excludeId) continue;
    const itemProject = item.project?.trim().toLowerCase() || null;
    const sameScope = item.category === candidate.category || (normalizedProject !== null && itemProject === normalizedProject);
    if (!sameScope) continue;

    const existingTokens = new Set(tokenizeForMatch(item.content));
    if (existingTokens.size < 2) continue;

    let intersection = 0;
    for (const token of newTokens) {
      if (existingTokens.has(token)) intersection++;
    }
    const union = newTokens.size + existingTokens.size - intersection;
    const jaccard = union === 0 ? 0 : intersection / union;
    if (jaccard >= threshold) {
      matches.push({ id: item.id, similarity: jaccard });
    }
  }

  return matches
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, max)
    .map((m) => m.id);
}
