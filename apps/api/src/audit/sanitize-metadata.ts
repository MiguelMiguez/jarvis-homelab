/**
 * Makes arbitrary metadata safe to persist in audit_events: removes secrets by key name,
 * bounds size and depth, and converts non-JSON values. Audit rows are immutable, so anything
 * written here can never be removed: err on the side of redacting.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const REDACTED = '[REDACTED]';
export const MAX_METADATA_BYTES = 8_192;
const MAX_DEPTH = 5;
const MAX_STRING_LENGTH = 1_000;
const MAX_ENTRIES = 50;

// Compared against the key lowercased without "_" / "-"; a key is secret if it ends with one.
const SECRET_KEY_SUFFIXES = [
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'credentials',
  'privatekey',
  'hash',
  'totp',
  'otp',
];

export function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export function sanitizeMetadata(input: Record<string, unknown> | undefined): {
  [key: string]: JsonValue;
} {
  if (input === undefined) return {};
  const sanitized = sanitizeValue(input, 0, new WeakSet()) as { [key: string]: JsonValue };
  const bytes = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
  if (bytes > MAX_METADATA_BYTES) {
    return { truncated: true, originalBytes: bytes };
  }
  return sanitized;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): JsonValue {
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case 'string':
      return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'object':
      break;
    default:
      // functions, symbols
      return null;
  }

  const obj = value as object;
  if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? null : obj.toISOString();
  if (obj instanceof Error) return { name: obj.name };
  if (seen.has(obj)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[MaxDepth]';
  seen.add(obj);

  if (Array.isArray(obj)) {
    const items = obj.slice(0, MAX_ENTRIES).map((item) => sanitizeValue(item, depth + 1, seen));
    seen.delete(obj);
    return items;
  }

  const result: { [key: string]: JsonValue } = {};
  for (const [key, item] of Object.entries(obj).slice(0, MAX_ENTRIES)) {
    result[key] = isSecretKey(key) ? REDACTED : sanitizeValue(item, depth + 1, seen);
  }
  // Only ancestors count as circular; the same object may legitimately appear twice.
  seen.delete(obj);
  return result;
}
