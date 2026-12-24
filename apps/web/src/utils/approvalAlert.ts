/**
 * How many approvals arrived between two readings of the pending count. Returns 0 on the first
 * reading (previous unknown), when the count is unknown/disabled, or when it stayed equal or
 * decreased (approved/rejected/expired).
 */
export function countNewApprovals(previous: number | null, next: number | null): number {
  if (previous === null || next === null) return 0;
  return Math.max(0, next - previous);
}

const TITLE_COUNT_PREFIX = /^\(\d+\+?\)\s+/;

/** "(3) JARVIS" while there are pending items; strips a previous prefix; caps at 99+. */
export function formatTitleWithCount(title: string, count: number | null): string {
  const base = title.replace(TITLE_COUNT_PREFIX, '');
  if (!count || count <= 0) return base;
  return `(${count > 99 ? '99+' : count}) ${base}`;
}

/** Toast text for newly arrived approvals. */
export function newApprovalsMessage(added: number): string {
  return added === 1 ? 'Nueva aprobación pendiente' : `${added} nuevas aprobaciones pendientes`;
}
