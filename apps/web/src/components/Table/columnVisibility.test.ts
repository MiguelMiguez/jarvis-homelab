import { describe, expect, it } from 'vitest';
import { getColumnVisibilityModel } from './columnVisibility';
import type { TableColumn } from './types';

interface Row {
  id: string;
}

const NONE = { sm: false, md: false } as const;
const BELOW_MD = { sm: false, md: true } as const;
const BELOW_SM = { sm: true, md: true } as const;

describe('getColumnVisibilityModel', () => {
  it('returns undefined when no column is responsive (DataGrid default behaviour)', () => {
    const columns: TableColumn<Row>[] = [{ field: 'id', headerName: 'Id' }];
    expect(getColumnVisibilityModel(columns, BELOW_SM)).toBeUndefined();
  });

  it('keeps every column visible on wide screens', () => {
    const columns: TableColumn<Row>[] = [
      { field: 'id', headerName: 'Id' },
      { field: 'detail', headerName: 'Detalle', hideBelow: 'sm' },
    ];
    expect(getColumnVisibilityModel(columns, NONE)).toEqual({});
  });

  it('hides each column only below its own breakpoint', () => {
    const columns: TableColumn<Row>[] = [
      { field: 'id', headerName: 'Id' },
      { field: 'detail', headerName: 'Detalle', hideBelow: 'sm' },
      { field: 'extra', headerName: 'Extra', hideBelow: 'md' },
    ];
    expect(getColumnVisibilityModel(columns, BELOW_MD)).toEqual({ extra: false });
    expect(getColumnVisibilityModel(columns, BELOW_SM)).toEqual({ detail: false, extra: false });
  });
});
