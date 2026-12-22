import { describe, expect, it } from 'vitest';
import { ApiError } from '../services/api';
import { getErrorMessage, isChunkLoadError } from './errors';

describe('isChunkLoadError', () => {
  it('recognises failed dynamic imports across browsers', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/AiPage-x.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
  });

  it('ignores ordinary errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError('string')).toBe(false);
  });
});

describe('getErrorMessage', () => {
  it('prefers code, then status overrides, then the server message', () => {
    const error = new ApiError({ status: 401, code: 'unauthorized', message: 'Invalid credentials' });
    expect(getErrorMessage(error, { byCode: { unauthorized: 'A' }, byStatus: { 401: 'B' } })).toBe('A');
    expect(getErrorMessage(error, { byStatus: { 401: 'B' } })).toBe('B');
    expect(getErrorMessage(error)).toBe('Invalid credentials');
    expect(getErrorMessage(new Error('x'), { fallback: 'F' })).toBe('F');
  });
});
