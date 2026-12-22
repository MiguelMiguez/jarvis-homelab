import { useMemo } from 'react';
import { getChartPalette, type ChartPalette } from '../utils/chartPalette';
import { useTheme } from './useTheme';

/** Recharts colors resolved from CSS tokens; recomputed when the theme changes. */
export function useChartPalette(): ChartPalette {
  const { theme } = useTheme();
  return useMemo(() => getChartPalette(theme), [theme]);
}
