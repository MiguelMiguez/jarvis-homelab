import type { Theme } from '../types';
import { readCssVar, readCssVars } from './cssTokens';

export interface ChartPalette {
  theme: Theme;
  /** Ordered series colors (--color-chart-1..6). */
  series: string[];
  grid: string;
  axis: string;
  tooltipBackground: string;
  tooltipBorder: string;
  tooltipText: string;
  success: string;
  warning: string;
  danger: string;
  fontFamily: string;
  /** Fill opacity of stacked areas (--chart-area-opacity). */
  areaOpacity: number;
}

const SERIES_TOKENS = [
  '--color-chart-1',
  '--color-chart-2',
  '--color-chart-3',
  '--color-chart-4',
  '--color-chart-5',
  '--color-chart-6',
] as const;

/** Concrete colors for Recharts (SVG attributes), resolved from the active theme's CSS variables. */
export function getChartPalette(theme: Theme): ChartPalette {
  const tokens = readCssVars({
    grid: '--color-chart-grid',
    axis: '--color-chart-axis',
    tooltipBackground: '--color-bg-elevated',
    tooltipBorder: '--color-border-strong',
    tooltipText: '--color-text-primary',
    success: '--color-success',
    warning: '--color-warning',
    danger: '--color-danger',
    fontFamily: '--font-family-sans',
  });
  const areaOpacity = Number.parseFloat(readCssVar('--chart-area-opacity'));
  return {
    theme,
    series: SERIES_TOKENS.map((token) => readCssVar(token)),
    ...tokens,
    areaOpacity: Number.isFinite(areaOpacity) ? areaOpacity : 0.2,
  };
}
