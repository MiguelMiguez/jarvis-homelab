import { createTheme, type Theme as MuiTheme } from '@mui/material/styles';
import type { Theme } from '../types';
import { readCssLengthPx, readCssVars } from '../utils/cssTokens';

const RADIUS_FALLBACK_PX = 8;

/**
 * MUI theme (used only by the DataGrid) built from the active CSS variables, so tables follow
 * index.css in both themes. MUI needs concrete colors for its palette math (alpha, contrast),
 * hence resolved values instead of `var(--...)` strings. Rebuilt whenever the theme changes.
 */
export function buildMuiTheme(mode: Theme): MuiTheme {
  const t = readCssVars({
    accent: '--color-accent',
    accentHover: '--color-accent-hover',
    onAccent: '--color-text-on-accent',
    success: '--color-success',
    warning: '--color-warning',
    danger: '--color-danger',
    info: '--color-info',
    bgBase: '--color-bg-base',
    bgSurface: '--color-bg-surface',
    bgHover: '--color-bg-hover',
    bgActive: '--color-bg-active',
    border: '--color-border',
    textPrimary: '--color-text-primary',
    textSecondary: '--color-text-secondary',
    textMuted: '--color-text-muted',
    fontSans: '--font-family-sans',
  });

  return createTheme({
    palette: {
      mode,
      primary: { main: t.accent, dark: t.accentHover, contrastText: t.onAccent },
      success: { main: t.success },
      warning: { main: t.warning },
      error: { main: t.danger },
      info: { main: t.info },
      background: { default: t.bgBase, paper: t.bgSurface },
      text: { primary: t.textPrimary, secondary: t.textSecondary, disabled: t.textMuted },
      divider: t.border,
      action: { hover: t.bgHover, selected: t.bgActive },
    },
    typography: { fontFamily: t.fontSans },
    shape: { borderRadius: readCssLengthPx('--radius-md', RADIUS_FALLBACK_PX) },
  });
}
