/**
 * In-app notifications between independent screens (e.g. an approval decided on /approvals must
 * refresh the sidebar badge). Payload-free: listeners simply refetch.
 */
export type AppEventName = 'approvals:changed' | 'tools:invoked';

const bus = new EventTarget();

export function emitAppEvent(name: AppEventName): void {
  bus.dispatchEvent(new Event(name));
}

export function onAppEvent(name: AppEventName, listener: () => void): () => void {
  bus.addEventListener(name, listener);
  return () => bus.removeEventListener(name, listener);
}
