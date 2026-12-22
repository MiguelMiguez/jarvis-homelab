import { describe, expect, it } from 'vitest';
import { safeRedirectTarget } from './navigation';

describe('safeRedirectTarget', () => {
  it.each(['/chat', '/chat/abc?x=1#y', '/audit?type=auth.login'])('keeps same-app path %s', (from) => {
    expect(safeRedirectTarget({ from })).toBe(from);
  });

  it.each([
    ['absolute URL', 'https://evil.example'],
    ['javascript URL', 'javascript:alert(1)'],
    ['protocol-relative', '//evil.example'],
    ['backslash (normalized to //)', '/\\evil.example'],
    ['tab inside', '/\t/evil.example'],
    ['newline', '/chat\nfoo'],
    ['relative', 'chat'],
    ['login page', '/login'],
    ['login with query', '/login?from=/x'],
    ['too long', `/${'a'.repeat(3000)}`],
  ])('falls back to the dashboard for %s', (_label, from) => {
    expect(safeRedirectTarget({ from })).toBe('/');
  });

  it.each([null, undefined, 'x', 1, {}, { from: 1 }])('falls back for state %o', (state) => {
    expect(safeRedirectTarget(state)).toBe('/');
  });
});
