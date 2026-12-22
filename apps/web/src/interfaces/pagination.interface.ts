/** Cursor page shared by chat, tools and audit lists. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}
