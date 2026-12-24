import { describe, expect, it } from 'vitest';
import { sanitizePageSizeOptions } from './pagination';
import { filterRowsByQuery, getRowSearchText, normalizeSearchText } from './tableSearch';
import type { TableColumn } from './types';

interface Row {
  id: number;
  name: string;
  kind: 'read' | 'write';
  tags: string[];
  meta: { nested: string };
}

const ROWS: Row[] = [
  { id: 1, name: 'Canción de Ñandú', kind: 'read', tags: ['música'], meta: { nested: 'oculto' } },
  { id: 2, name: 'nginx-proxy', kind: 'write', tags: ['red', 'web'], meta: { nested: 'oculto' } },
  { id: 3, name: 'Postgres', kind: 'read', tags: [], meta: { nested: 'oculto' } },
];

const COLUMNS: TableColumn<Row>[] = [
  { field: 'name', headerName: 'Nombre' },
  { field: 'kind', headerName: 'Tipo', searchValue: (row) => (row.kind === 'read' ? 'Lectura' : 'Escritura') },
  { field: 'tags', headerName: 'Etiquetas' },
  { field: 'meta', headerName: 'Meta' },
  { field: 'id', headerName: 'Id', searchable: false },
];

const textOf = (row: Row) => getRowSearchText(row, COLUMNS);
const search = (query: string) => filterRowsByQuery(ROWS, query, textOf).map((row) => row.id);

describe('normalizeSearchText', () => {
  it('lowercases and strips accents', () => {
    expect(normalizeSearchText('Canción ÑANDÚ')).toBe('cancion nandu');
  });
});

describe('filterRowsByQuery', () => {
  it('returns the same rows for an empty or blank query', () => {
    expect(filterRowsByQuery(ROWS, '', textOf)).toBe(ROWS);
    expect(filterRowsByQuery(ROWS, '   ', textOf)).toBe(ROWS);
  });

  it('is case- and accent-insensitive in both directions', () => {
    expect(search('CANCION')).toEqual([1]);
    expect(search('nandu')).toEqual([1]);
    expect(search('NGÍNX')).toEqual([2]);
  });

  it('requires every term (AND) and matches derived/array values', () => {
    expect(search('lectura')).toEqual([1, 3]);
    expect(search('lectura postgres')).toEqual([3]);
    expect(search('web escritura')).toEqual([2]);
  });

  it('ignores non-searchable columns and plain objects', () => {
    expect(search('oculto')).toEqual([]);
    expect(search('2')).toEqual([]);
  });

  it('can restrict to specific fields', () => {
    const byName = (row: Row) => getRowSearchText(row, COLUMNS, ['name']);
    expect(filterRowsByQuery(ROWS, 'lectura', byName)).toEqual([]);
  });
});

describe('sanitizePageSizeOptions', () => {
  it('drops sizes above the DataGrid Community cap and duplicates', () => {
    expect(sanitizePageSizeOptions([50, 100, 200, 50])).toEqual([50, 100]);
  });

  it('falls back to defaults when nothing is valid', () => {
    expect(sanitizePageSizeOptions([500])).toEqual([10, 25, 50, 100]);
  });
});
