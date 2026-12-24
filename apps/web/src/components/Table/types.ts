import type { GridValidRowModel } from '@mui/x-data-grid';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Breakpoint } from '../../types';

export type TableRowModel = GridValidRowModel;
export type TableRowId = string | number;

/** Which "below breakpoint" media queries currently match. */
export type ActiveBreakpoints = Readonly<Record<Breakpoint, boolean>>;

/** DataGrid visibility model (`field → visible`); only fields hidden at the current width are listed. */
export type ColumnVisibilityModel = Record<string, boolean>;

export interface TableColumn<T> {
  field: string;
  headerName: string;
  flex?: number;
  width?: number;
  minWidth?: number;
  align?: 'left' | 'center' | 'right';
  sortable?: boolean;
  /** Derived text value (also used for sorting in client mode). */
  valueGetter?: (row: T) => string | number | null | undefined;
  /** Custom cell (badge, link...); takes precedence over `ellipsis`. */
  renderCell?: (row: T) => ReactNode;
  /** Single-line truncation with the full text in `title`. */
  ellipsis?: boolean;
  /** Monospace + tabular numbers (ids, sizes, timestamps). */
  mono?: boolean;
  /**
   * Low-priority column: hidden below this breakpoint (--breakpoint-sm / --breakpoint-md) so narrow
   * screens show the essential columns. Remaining overflow scrolls inside the table, never the page.
   */
  hideBelow?: Breakpoint;
  /** Text matched by the header search (default: `valueGetter`, else `row[field]`). Use it for badge columns. */
  searchValue?: (row: T) => string | number | null | undefined;
  /** Set to false to exclude this column from the header search. Default true. */
  searchable?: boolean;
}

/**
 * Header search box. Client-side by default: rows are filtered (case/accent-insensitive, every term
 * must match) over the columns' values and the page resets to 0. With server/cursor pagination the
 * filter applies to the currently loaded page.
 */
export interface TableSearchConfig<T> {
  placeholder?: string;
  /** Accessible name of the input. Default "Buscar en la tabla". */
  ariaLabel?: string;
  /** Controlled query; pair with `onChange`. Uncontrolled when omitted. */
  value?: string;
  onChange?: (value: string) => void;
  /**
   * 'client' (default): Table filters `rows`. 'server': the parent applies the query (e.g. API
   * param) and resets its own pagination; Table only renders the input.
   */
  mode?: 'client' | 'server';
  /** Restricts the default matching to these column fields. */
  fields?: readonly string[];
  /** Full override of the text matched per row (ignores `fields` and column settings). */
  getSearchText?: (row: T) => string;
  /** Overlay text when the query matches nothing. Default: `Sin resultados para «query»`. */
  noResultsLabel?: (query: string) => string;
}

export interface TableRowAction<T> {
  icon: LucideIcon;
  label: string;
  onClick: (row: T) => void;
  disabled?: (row: T) => boolean;
  tone?: 'default' | 'danger';
}

export interface TablePaginationModel {
  page: number;
  pageSize: number;
}

export interface TableProps<T extends TableRowModel> {
  /** Accessible name of the grid. */
  ariaLabel: string;
  rows: readonly T[];
  columns: readonly TableColumn<T>[];
  getRowId?: (row: T) => TableRowId;
  loading?: boolean;
  /** 'server': parent paginates (requires paginationModel + onPaginationModelChange). */
  paginationMode?: 'client' | 'server';
  /** Known total (offset APIs). Omit for cursor APIs and pass `hasNextPage` instead. */
  rowCount?: number;
  /** Cursor APIs: unknown total; enables "next" while true. */
  hasNextPage?: boolean;
  /** Controlled pagination (required in server mode). Uncontrolled in client mode when omitted. */
  paginationModel?: TablePaginationModel;
  onPaginationModelChange?: (model: TablePaginationModel) => void;
  /** Sizes above 100 (DataGrid Community cap) are dropped. Pagination footer is always shown. */
  pageSizeOptions?: readonly number[];
  onRowClick?: (row: T) => void;
  rowActions?: readonly TableRowAction<T>[];
  /** Overlay text when there are no rows at all. */
  emptyLabel?: string;
  density?: 'compact' | 'standard' | 'comfortable';
  /** Header search box; enabled by default, `false` hides it. */
  search?: TableSearchConfig<T> | false;
  /** Extra controls rendered in the header next to the search (e.g. a SegmentedControl). */
  headerActions?: ReactNode;
  className?: string;
}
