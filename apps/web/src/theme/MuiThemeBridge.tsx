import { StyledEngineProvider, ThemeProvider as MuiThemeProvider } from '@mui/material/styles';
import { useMemo, type ReactNode } from 'react';
import { useTheme } from '../hooks/useTheme';
import { buildMuiTheme } from './muiTheme';

interface MuiThemeBridgeProps {
  children: ReactNode;
}

/**
 * Feeds MUI (DataGrid) a theme derived from our CSS variables and switches it with ours.
 * `injectFirst` puts MUI's emotion styles before our CSS so component CSS files can override
 * DataGrid classes without CSS-in-JS.
 */
export const MuiThemeBridge = ({ children }: MuiThemeBridgeProps) => {
  const { theme } = useTheme();
  const muiTheme = useMemo(() => buildMuiTheme(theme), [theme]);

  return (
    <StyledEngineProvider injectFirst>
      <MuiThemeProvider theme={muiTheme}>{children}</MuiThemeProvider>
    </StyledEngineProvider>
  );
};
