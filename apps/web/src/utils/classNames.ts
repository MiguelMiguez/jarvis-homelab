/** Joins truthy class names: cx('a', cond && 'b', undefined) -> 'a b'. */
export function cx(...names: ReadonlyArray<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}
