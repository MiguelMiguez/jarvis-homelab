/** One parsed Server-Sent Event (raw text data, before JSON decoding). */
export interface RawSseEvent {
  event: string;
  data: string;
  id?: string;
}

/**
 * Typed event of a stream whose event names map to JSON payloads, e.g.
 * `SseEvent<{ delta: { text: string } }>` -> `{ event: 'delta'; data: { text: string } }`.
 */
export type SseEvent<TEvents extends object> = {
  [K in keyof TEvents & string]: { event: K; data: TEvents[K] };
}[keyof TEvents & string];

export interface SseStreamOptions<TEvents extends object> {
  body?: unknown;
  signal?: AbortSignal;
  onEvent: (event: SseEvent<TEvents>) => void;
  /** Called once the HTTP response is accepted as an event stream (before the first event). */
  onOpen?: () => void;
}
