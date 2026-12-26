import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthContextValue, AuthStatus, CurrentUser, LoginCredentials, UserRole } from '../interfaces';
import { isAbortError, setUnauthorizedHandler } from '../services/api';
import * as authService from '../services/auth.service';
import { AuthContext } from './AuthContext';

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Session state. The session itself is the httpOnly cookie set by the API (never readable from
 * JS), so the source of truth is GET /auth/me: called on startup, and any 401 from a regular
 * API call clears the user (ProtectedRoute then redirects to /login).
 */
export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  const applyUser = useCallback((next: CurrentUser | null) => {
    setUser(next);
    setStatus(next ? 'authenticated' : 'anonymous');
  }, []);

  useEffect(() => setUnauthorizedHandler(() => applyUser(null)), [applyUser]);

  useEffect(() => {
    const controller = new AbortController();
    authService
      .me({ signal: controller.signal })
      .then(applyUser)
      .catch((error: unknown) => {
        if (!isAbortError(error)) applyUser(null);
      });
    return () => controller.abort();
  }, [applyUser]);

  const login = useCallback(
    async (credentials: LoginCredentials) => {
      const current = await authService.login(credentials);
      applyUser(current);
      return current;
    },
    [applyUser],
  );

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      applyUser(null);
    }
  }, [applyUser]);

  const refresh = useCallback(async () => {
    try {
      applyUser(await authService.me());
    } catch {
      applyUser(null);
    }
  }, [applyUser]);

  const reauthenticate = useCallback(
    (password: string, totpCode?: string) => authService.reauthenticate(password, totpCode),
    [],
  );

  const hasRole = useCallback((roles: readonly UserRole[]) => user !== null && roles.includes(user.role), [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      isAuthenticated: status === 'authenticated',
      login,
      logout,
      reauthenticate,
      refresh,
      hasRole,
    }),
    [user, status, login, logout, reauthenticate, refresh, hasRole],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
