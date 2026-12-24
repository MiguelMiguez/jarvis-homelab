import { DataGrid, type GridColDef } from '@mui/x-data-grid';
import { esES } from '@mui/x-data-grid/locales';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BREAKPOINT_MAX_QUERIES } from '../../config/breakpoints';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { cx } from '../../utils/classNames';
import { Input } from '../Input';
import { getColumnVisibilityModel } from './columnVisibility';
import { MAX_PAGE_SIZE, sanitizePageSizeOptions } from './pagination';
import { filterRowsByQuery, getRowSearchText } from './tableSearch';
import type { TableColumn, TablePaginationModel, TableProps, TableRowAction, TableRowModel } from './types';
import './Table.css';

const ACTIONS_FIELD = '__actions';
const ACTION_COLUMN_WIDTH_PER_ITEM = 44;
const ACTION_COLUMN_PADDING = 16;

const BASE_LOCALE_TEXT = esES.components.MuiDataGrid.defaultProps.localeText;

const defaultNoResultsLabel = (query: string) => `Sin resultados para «${query}»`;

function toGridColumn<T extends TableRowModel>(column: TableColumn<T>): GridColDef<T> {
  const { valueGetter, renderCell, ellipsis, mono } = column;
  return {
    field: column.field,
    headerName: column.headerName,
    flex: column.flex,
    width: column.width,
    minWidth: column.minWidth,
    align: column.align,
    headerAlign: column.align,
    sortable: column.sortable ?? true,
    cellClassName: mono ? 'table__cell--mono' : undefined,
    valueGetter: valueGetter ? (_value: unknown, row: T) => valueGetter(row) : undefined,
    renderCell: renderCell
      ? (params) => renderCell(params.row)
      : ellipsis
        ? (params) => {
            const text = params.formattedValue == null ? '' : String(params.formattedValue);
            return (
              <span className="table__cell--ellipsis" title={text}>
                {text}
              </span>
            );
          }
        : undefined,
  };
}

function toActionsColumn<T extends TableRowModel>(actions: readonly TableRowAction<T>[]): GridColDef<T> {
  return {
    field: ACTIONS_FIELD,
    headerName: 'Acciones',
    width: actions.length * ACTION_COLUMN_WIDTH_PER_ITEM + ACTION_COLUMN_PADDING,
    sortable: false,
    filterable: false,
    disableColumnMenu: true,
    align: 'right',
    headerAlign: 'right',
    renderHeader: () => <span className="sr-only">Acciones</span>,
    renderCell: (params) => (
      <span className="table__actions">
        {actions.map(({ icon: Icon, label, onClick, disabled, tone = 'default' }) => (
          <button
            key={label}
            type="button"
            className={cx('table__action', `table__action--${tone}`)}
            aria-label={label}
            title={label}
            disabled={disabled?.(params.row) ?? false}
            onClick={(event) => {
              event.stopPropagation();
              onClick(params.row);
            }}
          >
            <Icon aria-hidden="true" />
          </button>
        ))}
      </span>
    ),
  };
}

/**
 * MUI X DataGrid wrapper. Data, pagination, search and states come from props; colors come from the
 * MUI theme built from CSS variables (theme/MuiThemeBridge) plus Table.css overrides.
 * Always: max height with internal scroll, pagination footer, and (unless `search={false}`) a
 * header search box.
 */
export const Table = <T extends TableRowModel>({
  ariaLabel,
  rows,
  columns,
  getRowId,
  loading = false,
  paginationMode = 'client',
  rowCount,
  hasNextPage,
  paginationModel,
  onPaginationModelChange,
  pageSizeOptions,
  onRowClick,
  rowActions,
  emptyLabel = 'Sin registros',
  density = 'standard',
  search = {},
  headerActions,
  className,
}: TableProps<T>) => {
  const gridColumns: GridColDef<T>[] = columns.map((column) => toGridColumn(column));
  if (rowActions && rowActions.length > 0) gridColumns.push(toActionsColumn(rowActions));
  const belowSm = useMediaQuery(BREAKPOINT_MAX_QUERIES.sm);
  const belowMd = useMediaQuery(BREAKPOINT_MAX_QUERIES.md);
  const columnVisibilityModel = getColumnVisibilityModel(columns, { sm: belowSm, md: belowMd });
  const serverMode = paginationMode === 'server';
  const unknownTotal = serverMode && rowCount === undefined;
  const effectivePageSizeOptions = sanitizePageSizeOptions(pageSizeOptions);

  // Pagination is controlled by the parent when it passes a model; otherwise kept here so a new
  // search query can jump back to the first page.
  const [innerModel, setInnerModel] = useState<TablePaginationModel>(() => ({
    page: 0,
    pageSize: effectivePageSizeOptions[0] ?? MAX_PAGE_SIZE,
  }));
  const effectiveModel = paginationModel ?? innerModel;
  const changePaginationModel = (model: TablePaginationModel) => {
    if (!paginationModel) setInnerModel(model);
    onPaginationModelChange?.(model);
  };

  const searchConfig = search === false ? null : search;
  const [innerQuery, setInnerQuery] = useState('');
  const query = searchConfig?.value ?? innerQuery;
  const trimmedQuery = query.trim();
  const clientFiltering = searchConfig !== null && searchConfig.mode !== 'server';
  const getSearchText = searchConfig?.getSearchText;
  const searchFields = searchConfig?.fields;

  const visibleRows = useMemo(() => {
    if (!clientFiltering) return rows;
    const getText = getSearchText ?? ((row: T) => getRowSearchText(row, columns, searchFields));
    return filterRowsByQuery(rows, query, getText);
  }, [clientFiltering, rows, query, columns, getSearchText, searchFields]);

  const changeQuery = (next: string) => {
    if (searchConfig?.value === undefined) setInnerQuery(next);
    searchConfig?.onChange?.(next);
    // Client pagination pages over the filtered rows: start again from the first page. In server
    // mode the query only filters the loaded page (or the parent refetches), so the page is kept.
    if (!serverMode && effectiveModel.page !== 0) changePaginationModel({ ...effectiveModel, page: 0 });
  };

  const noMatches = trimmedQuery !== '' && (rows.length > 0 || searchConfig?.mode === 'server');
  const noRowsLabel = noMatches
    ? (searchConfig?.noResultsLabel ?? defaultNoResultsLabel)(trimmedQuery)
    : emptyLabel;

  return (
    <div className={cx('table', onRowClick && 'table--clickable', className)}>
      {(searchConfig || headerActions) && (
        <div className="table__header">
          {searchConfig && (
            <search className="table__search">
              <Input
                type="search"
                size="sm"
                icon={Search}
                value={query}
                placeholder={searchConfig.placeholder ?? 'Buscar…'}
                aria-label={searchConfig.ariaLabel ?? 'Buscar en la tabla'}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => changeQuery(event.target.value)}
              />
            </search>
          )}
          {headerActions && <div className="table__header-actions">{headerActions}</div>}
        </div>
      )}
      <DataGrid<T>
        aria-label={ariaLabel}
        rows={visibleRows}
        columns={gridColumns}
        columnVisibilityModel={columnVisibilityModel}
        getRowId={getRowId}
        loading={loading}
        density={density}
        paginationMode={paginationMode}
        rowCount={serverMode ? (unknownTotal ? -1 : rowCount) : undefined}
        paginationMeta={unknownTotal ? { hasNextPage: hasNextPage ?? false } : undefined}
        paginationModel={effectiveModel}
        onPaginationModelChange={changePaginationModel}
        pageSizeOptions={effectivePageSizeOptions}
        onRowClick={onRowClick ? (params) => onRowClick(params.row) : undefined}
        onCellKeyDown={
          onRowClick
            ? (params, event) => {
                if (event.key === 'Enter' && params.field !== ACTIONS_FIELD) onRowClick(params.row);
              }
            : undefined
        }
        localeText={{ ...BASE_LOCALE_TEXT, noRowsLabel }}
        disableColumnMenu
        disableRowSelectionOnClick
      />
    </div>
  );
};
