/** Mirrors apps/api auth DTOs (CurrentUserDto, LoginDto, ReauthenticateDto, TOTP DTOs) and Prisma `UserRole`. */

export const USER_ROLES = ['admin', 'member'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  totpEnabled?: boolean;
}

export interface LoginCredentials {
  username: string;
  password: string;
  totpCode?: string;
}

export interface ReauthenticateRequest {
  password: string;
  totpCode?: string;
}

export interface TotpStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

export interface TotpSetupResponse {
  secret: string;
  otpauthUri: string;
}

export interface TotpEnableResponse {
  enabled: boolean;
  recoveryCodes: string[];
}

export interface TotpDisableRequest {
  password: string;
  code: string;
}

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  user: CurrentUser | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  reauthenticate: (password: string, totpCode?: string) => Promise<void>;
  /** Re-reads /auth/me (e.g. after a role or TOTP change). */
  refresh: () => Promise<void>;
  hasRole: (roles: readonly UserRole[]) => boolean;
}
