/**
 * sessionStorage of the "new reply" markers (conversation ids only, never message text), so a
 * page reload keeps them for this tab. Drafts are kept in memory only: they may contain sensitive
 * text and must not outlive the session.
 */
export const CHAT_UNREAD_STORAGE_KEY = 'jarvis.chat.unread';
const MAX_STORED_IDS = 100;
const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export function parseStoredUnread(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((id): id is string => typeof id === 'string' && ID_PATTERN.test(id)).slice(0, MAX_STORED_IDS);
  } catch {
    return [];
  }
}

export function readStoredUnread(): string[] {
  try {
    return parseStoredUnread(window.sessionStorage.getItem(CHAT_UNREAD_STORAGE_KEY));
  } catch {
    return []; // storage disabled
  }
}

export function persistUnread(ids: readonly string[]): void {
  try {
    if (ids.length === 0) window.sessionStorage.removeItem(CHAT_UNREAD_STORAGE_KEY);
    else window.sessionStorage.setItem(CHAT_UNREAD_STORAGE_KEY, JSON.stringify(ids.slice(0, MAX_STORED_IDS)));
  } catch {
    /* storage disabled: markers still work for this page load */
  }
}
