import type { ActiveBreakpoints, ColumnVisibilityModel, TableColumn } from './types';

/**
 * Hides low-priority columns (`hideBelow`) on narrow viewports. Returns `undefined` when no column
 * opts in, so tables without responsive columns keep DataGrid's default behaviour.
 */
export function getColumnVisibilityModel<T>(
  columns: readonly TableColumn<T>[],
  active: ActiveBreakpoints,
): ColumnVisibilityModel | undefined {
  const responsive = columns.filter((column) => column.hideBelow !== undefined);
  if (responsive.length === 0) return undefined;
  const model: ColumnVisibilityModel = {};
  for (const column of responsive) {
    if (column.hideBelow && active[column.hideBelow]) model[column.field] = false;
  }
  return model;
}
