import { describe, expect, it } from 'vitest';
import { countNewApprovals, formatTitleWithCount, newApprovalsMessage } from './approvalAlert';

describe('countNewApprovals', () => {
  it.each([
    ['initial load', null, 3, 0],
    ['disabled / unknown', 2, null, 0],
    ['both unknown', null, null, 0],
    ['unchanged', 2, 2, 0],
    ['decrease', 3, 1, 0],
    ['decrease to zero', 1, 0, 0],
    ['one new', 0, 1, 1],
    ['several new', 2, 5, 3],
  ])('%s: %o -> %o = %i', (_label, previous, next, expected) => {
    expect(countNewApprovals(previous, next)).toBe(expected);
  });
});

describe('formatTitleWithCount', () => {
  it('prefixes the count', () => {
    expect(formatTitleWithCount('JARVIS', 3)).toBe('(3) JARVIS');
  });

  it('replaces an existing prefix instead of stacking', () => {
    expect(formatTitleWithCount('(3) JARVIS', 4)).toBe('(4) JARVIS');
    expect(formatTitleWithCount('(99+) JARVIS', 2)).toBe('(2) JARVIS');
  });

  it.each([0, null])('removes the prefix for %o', (count) => {
    expect(formatTitleWithCount('(3) JARVIS', count)).toBe('JARVIS');
  });

  it('caps at 99+', () => {
    expect(formatTitleWithCount('JARVIS', 120)).toBe('(99+) JARVIS');
  });
});

describe('newApprovalsMessage', () => {
  it('uses singular and plural forms', () => {
    expect(newApprovalsMessage(1)).toBe('Nueva aprobación pendiente');
    expect(newApprovalsMessage(3)).toBe('3 nuevas aprobaciones pendientes');
  });
});
