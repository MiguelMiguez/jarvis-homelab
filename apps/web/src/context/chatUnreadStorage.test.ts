import { describe, expect, it } from 'vitest';
import { parseStoredUnread } from './chatUnreadStorage';

describe('parseStoredUnread', () => {
  it('accepts a JSON array of ids', () => {
    expect(parseStoredUnread('["3f2a-1","b"]')).toEqual(['3f2a-1', 'b']);
  });

  it('drops malformed values and entries', () => {
    expect(parseStoredUnread(null)).toEqual([]);
    expect(parseStoredUnread('{')).toEqual([]);
    expect(parseStoredUnread('{"a":1}')).toEqual([]);
    expect(parseStoredUnread('["ok", 3, "<script>", ""]')).toEqual(['ok']);
  });
});
