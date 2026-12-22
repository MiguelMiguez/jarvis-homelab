import { ShieldAlert } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ErrorState } from '../components/ErrorState';
import { Loader } from '../components/Loader';
import { ROUTES } from '../config/routes';
import type { UserRole } from '../interfaces';
import { useAuth } from './useAuth';

export interface ProtectedRouteProps {
  /** Allowed roles; omitted = any authenticated user. UI gate only — the API enforces roles. */
  roles?: readonly UserRole[];
  redirectTo?: string;
}

export interface LoginLocationState {
  from?: string;
}

export const ProtectedRoute = ({ roles, redirectTo = ROUTES.login }: ProtectedRouteProps) => {
  const { status, hasRole } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Loader layout="page" label="Verificando sesión…" />;

  if (status === 'anonymous') {
    const state: LoginLocationState = { from: `${location.pathname}${location.search}` };
    return <Navigate to={redirectTo} replace state={state} />;
  }

  if (roles && !hasRole(roles)) {
    return (
      <ErrorState
        icon={ShieldAlert}
        title="Acceso restringido"
        message="Tu usuario no tiene permisos para ver esta sección."
      />
    );
  }

  return <Outlet />;
};
