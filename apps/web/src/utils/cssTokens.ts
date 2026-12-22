/**
 * Runtime access to the design tokens declared in index.css. Used by libraries that need
 * concrete values instead of `var(--...)` (MUI palette math, Recharts SVG attributes).
 * Read after `data-theme` is applied on <html> so the active theme's values are returned.
 */

const ROOT_FONT_SIZE_FALLBACK_PX = 16;

function rootElement(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.documentElement;
}

/** Resolved value of a custom property, e.g. readCssVar('--color-accent') -> '#38bdf8'. */
export function readCssVar(name: `--${string}`, fallback = ''): string {
  const root = rootElement();
  if (!root) return fallback;
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  return value || fallback;
}

/** Reads a set of tokens at once: readCssVars({ accent: '--color-accent' }). */
export function readCssVars<TKeys extends string>(
  map: Record<TKeys, `--${string}`>,
): Record<TKeys, string> {
  const result = {} as Record<TKeys, string>;
  for (const key of Object.keys(map) as TKeys[]) {
    result[key] = readCssVar(map[key]);
  }
  return result;
}

/** Converts a px/rem length token into pixels (MUI `shape.borderRadius` needs a number). */
export function readCssLengthPx(name: `--${string}`, fallbackPx: number): number {
  const raw = readCssVar(name);
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return fallbackPx;
  if (raw.endsWith('rem')) {
    const root = rootElement();
    const rootSize = root
      ? Number.parseFloat(getComputedStyle(root).fontSize) || ROOT_FONT_SIZE_FALLBACK_PX
      : ROOT_FONT_SIZE_FALLBACK_PX;
    return value * rootSize;
  }
  return value;
}
