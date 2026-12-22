/**
 * Pretty JSON for display inside <pre> (rendered as text, never as HTML). Handles values JSON
 * cannot represent (undefined, bigint, cycles) without throwing.
 */
export function toPrettyJson(value: unknown, indent = 2): string {
  if (value === undefined) return '—';
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(
      value,
      (_key, current: unknown) => {
        if (typeof current === 'bigint') return current.toString();
        if (typeof current === 'object' && current !== null) {
          if (seen.has(current)) return '[circular]';
          seen.add(current);
        }
        return current;
      },
      indent,
    );
  } catch {
    return String(value);
  }
}

/** Parses a JSON object typed by the user (tool arguments). */
export function parseJsonObject(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Debe ser un objeto JSON, por ejemplo {"clave": "valor"}.' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `JSON inválido: ${error.message}` : 'JSON inválido.' };
  }
}
