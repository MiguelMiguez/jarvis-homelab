import { DataGrid, type GridColDef } from '@mui/x-data-grid';
import { esES } from '@mui/x-data-grid/locales';
import { BREAKPOINT_MAX_QUERIES } from '../../config/breakpoints';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { cx } from '../../utils/classNames';
import { getColumnVisibilityModel } from './columnVisibility';
import type { TableColumn, TableProps, TableRowAction, TableRowModel } from './types';
import './Table.css';

const ACTIONS_FIELD = '__actions';
const ACTION_COLUMN_WIDTH_PER_ITEM = 44;
const ACTION_COLUMN_PADDING = 16;
const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

const BASE_LOCALE_TEXT = esES.components.MuiDataGrid.defaultProps.localeText;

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
 * MUI X DataGrid wrapper. Data, pagination and states come from props; colors come from the
 * MUI theme built from CSS variables (theme/MuiThemeBridge) plus Table.css overrides.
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
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  onRowClick,
  rowActions,
  emptyLabel = 'Sin registros',
  density = 'standard',
  height = 'md',
  hideFooter = false,
  className,
}: TableProps<T>) => {
  const gridColumns: GridColDef<T>[] = columns.map((column) => toGridColumn(column));
  if (rowActions && rowActions.length > 0) gridColumns.push(toActionsColumn(rowActions));
  const belowSm = useMediaQuery(BREAKPOINT_MAX_QUERIES.sm);
  const belowMd = useMediaQuery(BREAKPOINT_MAX_QUERIES.md);
  const columnVisibilityModel = getColumnVisibilityModel(columns, { sm: belowSm, md: belowMd });
  const serverMode = paginationMode === 'server';
  const unknownTotal = serverMode && rowCount === undefined;
  // Without a footer there is no pagination UI: show up to the MUI DataGrid Community cap (100)
  // instead of truncating lists like the Tools catalog to pageSizeOptions[0] (10).
  const effectivePageSizeOptions = hideFooter && !pageSizeOptions.includes(100) ? [...pageSizeOptions, 100] : pageSizeOptions;
  const initialPageSize = hideFooter ? 100 : (effectivePageSizeOptions[0] ?? 25);

  return (
    <div
      className={cx(
        'table',
        `table--height-${height}`,
        onRowClick && 'table--clickable',
        className,
      )}
    >
      <DataGrid<T>
        aria-label={ariaLabel}
        rows={rows}
        columns={gridColumns}
        columnVisibilityModel={columnVisibilityModel}
        getRowId={getRowId}
        loading={loading}
        density={density}
        paginationMode={paginationMode}
        rowCount={serverMode ? (unknownTotal ? -1 : rowCount) : undefined}
        paginationMeta={unknownTotal ? { hasNextPage: hasNextPage ?? false } : undefined}
        paginationModel={paginationModel}
        onPaginationModelChange={onPaginationModelChange}
        pageSizeOptions={effectivePageSizeOptions}
        initialState={paginationModel ? undefined : { pagination: { paginationModel: { page: 0, pageSize: initialPageSize } } }}
        onRowClick={onRowClick ? (params) => onRowClick(params.row) : undefined}
        onCellKeyDown={
          onRowClick
            ? (params, event) => {
                if (event.key === 'Enter' && params.field !== ACTIONS_FIELD) onRowClick(params.row);
              }
            : undefined
        }
        localeText={{ ...BASE_LOCALE_TEXT, noRowsLabel: emptyLabel }}
        hideFooter={hideFooter}
        disableColumnMenu
        disableRowSelectionOnClick
      />
    </div>
  );
};
