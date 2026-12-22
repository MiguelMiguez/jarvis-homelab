import type { ToolInvocation } from '../../../interfaces';

/** Execution time, or null when the invocation never ran (pending, rejected, expired). */
export function invocationDurationMs(invocation: Pick<ToolInvocation, 'startedAt' | 'finishedAt'>): number | null {
  if (!invocation.startedAt || !invocation.finishedAt) return null;
  const ms = Date.parse(invocation.finishedAt) - Date.parse(invocation.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}
