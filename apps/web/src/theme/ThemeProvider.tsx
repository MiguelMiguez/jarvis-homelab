import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ThemeContextValue } from '../interfaces';
import type { Theme } from '../types';
import { ThemeContext } from './ThemeContext';
import { THEME_STORAGE_KEY, applyTheme, isTheme, persistTheme, readStoredTheme } from './themeStorage';

interface ThemeProviderProps {
  children: ReactNode;
}

/**
 * Owns the active theme. `data-theme` is written synchronously in setTheme (before React
 * re-renders) so consumers that read CSS variables during render (MUI theme, chart palette)
 * always see the new values.
 */
export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);

  const setTheme = useCallback((next: Theme) => {
    applyTheme(next);
    persistTheme(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [setTheme, theme]);

  // Keep several open tabs in sync.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && isTheme(event.newValue)) {
        applyTheme(event.newValue);
        setThemeState(event.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};
