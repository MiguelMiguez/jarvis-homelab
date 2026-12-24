import type { TableColumn } from './types';

const DIACRITICS = /[\u0300-\u036f]/g;
const WHITESPACE = /\s+/;

/** Lowercases and strips accents so "Canción" matches "cancion". */
export function normalizeSearchText(text: string): string {
  return text.normalize('NFD').replace(DIACRITICS, '').toLowerCase();
}

/** Plain text of a cell value; objects other than arrays are ignored (no "[object Object]"). */
function toSearchable(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (Array.isArray(value)) return value.map(toSearchable).filter(Boolean).join(' ');
  return '';
}

/**
 * Text a row exposes to the search box: per column `searchValue` → `valueGetter` → raw `row[field]`.
 * `fields` restricts the columns considered.
 */
export function getRowSearchText<T extends object>(
  row: T,
  columns: readonly TableColumn<T>[],
  fields?: readonly string[],
): string {
  const parts: string[] = [];
  for (const column of columns) {
    if (column.searchable === false) continue;
    if (fields && !fields.includes(column.field)) continue;
    const value = column.searchValue
      ? column.searchValue(row)
      : column.valueGetter
        ? column.valueGetter(row)
        : (row as Record<string, unknown>)[column.field];
    const text = toSearchable(value);
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

/**
 * Case- and accent-insensitive filter. Every whitespace-separated term must appear in the row text
 * (AND). A blank query returns the same `rows` reference.
 */
export function filterRowsByQuery<T>(rows: readonly T[], query: string, getText: (row: T) => string): readonly T[] {
  const terms = normalizeSearchText(query).split(WHITESPACE).filter(Boolean);
  if (terms.length === 0) return rows;
  return rows.filter((row) => {
    const text = normalizeSearchText(getText(row));
    return terms.every((term) => text.includes(term));
  });
}
