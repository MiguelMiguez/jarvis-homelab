/** MUI X DataGrid Community rejects page sizes above 100. */
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE_OPTIONS: readonly number[] = [10, 25, 50, 100];

/** Keeps valid, unique page sizes within the Community cap (falls back to the defaults). */
export function sanitizePageSizeOptions(options: readonly number[] | undefined): number[] {
  const valid = (options ?? []).filter(
    (size, index, all) => Number.isInteger(size) && size > 0 && size <= MAX_PAGE_SIZE && all.indexOf(size) === index,
  );
  return valid.length > 0 ? valid : [...DEFAULT_PAGE_SIZE_OPTIONS];
}
