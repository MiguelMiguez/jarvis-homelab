import { useContext } from 'react';
import type { ThemeContextValue } from '../interfaces';
import { ThemeContext } from '../theme/ThemeContext';

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside <ThemeProvider>');
  return context;
}
