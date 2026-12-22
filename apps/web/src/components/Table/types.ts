import type { GridValidRowModel } from '@mui/x-data-grid';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Breakpoint, Size } from '../../types';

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
  paginationModel?: TablePaginationModel;
  onPaginationModelChange?: (model: TablePaginationModel) => void;
  pageSizeOptions?: number[];
  onRowClick?: (row: T) => void;
  rowActions?: readonly TableRowAction<T>[];
  emptyLabel?: string;
  density?: 'compact' | 'standard' | 'comfortable';
  /** Fixed height token, or 'auto' to grow with the rows. */
  height?: Size | 'auto';
  hideFooter?: boolean;
  className?: string;
}
