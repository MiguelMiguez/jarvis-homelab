/** Mirrors apps/api auth DTOs (CurrentUserDto, LoginDto, ReauthenticateDto) and Prisma `UserRole`. */

export const USER_ROLES = ['admin', 'member'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface ReauthenticateRequest {
  password: string;
}

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  user: CurrentUser | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  reauthenticate: (password: string) => Promise<void>;
  /** Re-reads /auth/me (e.g. after a role change). */
  refresh: () => Promise<void>;
  hasRole: (roles: readonly UserRole[]) => boolean;
}
