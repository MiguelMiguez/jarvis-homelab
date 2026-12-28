import { ToolError } from '../tool-error.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export function normalizeLookup(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toSlug(value: string): string {
  return normalizeLookup(value).replace(/\s+/g, '-');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length]!;
}

function tokenOverlapScore(target: string, candidate: string): number {
  const targetTokens = new Set(target.split(' ').filter((t) => t.length >= 2));
  const candidateTokens = new Set(candidate.split(' ').filter((t) => t.length >= 2));
  if (targetTokens.size === 0 || candidateTokens.size === 0) return 0;
  let shared = 0;
  for (const t of targetTokens) {
    if (candidateTokens.has(t)) {
      shared += 1;
      continue;
    }
    // Accept close voice-transcription typos per token (e.g. "improved" vs "improvements").
    for (const c of candidateTokens) {
      if (t.length >= 5 && c.length >= 5 && (c.startsWith(t.slice(0, 5)) || t.startsWith(c.slice(0, 5)))) {
        shared += 0.8;
        break;
      }
      if (t.length >= 4 && c.length >= 4 && levenshtein(t, c) <= 2) {
        shared += 0.7;
        break;
      }
    }
  }
  return shared / Math.max(targetTokens.size, candidateTokens.size);
}

export interface ResolveEntityOptions<T> {
  label: string;
  getId: (item: T) => string;
  getNames: (item: T) => string[];
  formatCandidate?: (item: T) => string;
}

/**
 * Resolves a single user-owned entity by UUID or fuzzy human name/title:
 * exact UUID → exact normalized name → exact slug → unique substring → unique Levenshtein ≤ 2 →
 * unique token overlap (≥ 0.6). Throws ToolError('invalid_arguments') listing up to 8 real
 * candidates when missing or ambiguous.
 */
export function resolveUniqueEntity<T>(
  items: readonly T[],
  rawQuery: string,
  options: ResolveEntityOptions<T>,
): T {
  const query = rawQuery.trim();
  if (!query) {
    throw new ToolError('invalid_arguments', `Indicá el ID o nombre de ${options.label}.`);
  }

  const formatList = (list: readonly T[]): string =>
    list
      .slice(0, 8)
      .map((item) =>
        options.formatCandidate
          ? options.formatCandidate(item)
          : `"${options.getNames(item)[0] ?? options.getId(item)}" (${options.getId(item)})`,
      )
      .join(', ');

  if (isUuid(query)) {
    const byId = items.find((item) => options.getId(item).toLowerCase() === query.toLowerCase());
    if (byId) return byId;
    throw new ToolError(
      'invalid_arguments',
      items.length > 0
        ? `No se encontró ${options.label} con ID "${query}". Disponibles: ${formatList(items)}.`
        : `No se encontró ${options.label} con ID "${query}" (no hay registros).`,
    );
  }

  const target = normalizeLookup(query);
  const targetSlug = toSlug(query);
  if (!target) {
    throw new ToolError('invalid_arguments', `Indicá un ID o nombre válido para ${options.label}.`);
  }

  const normalizedNames = (item: T): string[] => options.getNames(item).map(normalizeLookup).filter(Boolean);

  // 1) Exact normalized match
  const exact = items.filter((item) => normalizedNames(item).some((n) => n === target));
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) {
    throw new ToolError(
      'invalid_arguments',
      `Hay más de ${options.label} con el nombre "${query}": ${formatList(exact)}. Indicá el ID exacto.`,
    );
  }

  // 2) Exact slug match
  const slugMatch = items.filter((item) => options.getNames(item).some((n) => toSlug(n) === targetSlug));
  if (slugMatch.length === 1) return slugMatch[0]!;

  // 3) Unique substring match
  const substring = items.filter((item) =>
    normalizedNames(item).some((n) => n.includes(target) || target.includes(n)),
  );
  if (substring.length === 1) return substring[0]!;

  // 4) Close typo (Levenshtein <= 2)
  const closeTypo = items.filter((item) =>
    normalizedNames(item).some((n) => n.length >= 4 && target.length >= 4 && levenshtein(n, target) <= 2),
  );
  if (closeTypo.length === 1) return closeTypo[0]!;

  // 5) Token overlap fallback for speech-to-text variations (e.g. "Improved Home Lab" -> "improvements Home Lab")
  const scored = items
    .map((item) => ({
      item,
      score: Math.max(0, ...normalizedNames(item).map((n) => tokenOverlapScore(target, n))),
    }))
    .filter((entry) => entry.score >= 0.6)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 1) return scored[0]!.item;
  if (scored.length > 1 && scored[0]!.score - scored[1]!.score >= 0.25) return scored[0]!.item;

  if (substring.length > 1) {
    throw new ToolError(
      'invalid_arguments',
      `La búsqueda "${query}" coincide con varios registros de ${options.label}: ${formatList(substring)}. Indicá el título o ID exacto.`,
    );
  }
  if (scored.length > 1) {
    throw new ToolError(
      'invalid_arguments',
      `La búsqueda "${query}" es ambigua para ${options.label}: ${formatList(scored.map((s) => s.item))}. Indicá el título o ID exacto.`,
    );
  }

  throw new ToolError(
    'invalid_arguments',
    items.length > 0
      ? `No se encontró ${options.label} para "${query}". Disponibles: ${formatList(items)}.`
      : `No hay registros de ${options.label} disponibles.`,
  );
}
