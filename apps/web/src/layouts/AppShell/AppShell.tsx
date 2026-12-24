import { Bell, BellOff, LogOut, RefreshCw } from 'lucide-react';
import { Suspense, useCallback, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { ErrorState } from '../../components/ErrorState';
import { Header } from '../../components/Header';
import { IconButton } from '../../components/IconButton';
import type { IndicatorConfig } from '../../components/IndicatorDot';
import { Layout } from '../../components/Layout';
import { Loader } from '../../components/Loader';
import { Sidebar, type SidebarSection } from '../../components/Sidebar';
import { StatusBadge } from '../../components/StatusBadge';
import { ThemeToggle } from '../../components/ThemeToggle';
import { APP_NAME, APP_TAGLINE, BRAND_ICON, NAV_SECTIONS } from '../../config/navigation';
import { ChatGenerationProvider } from '../../context/ChatGenerationProvider';
import { usePendingApprovalsCount } from '../../hooks/approvals/useApprovals';
import { useApprovalAlert } from '../../hooks/approvals/useApprovalAlert';
import { useNotification } from '../../hooks/useNotification';
import { useTheme } from '../../hooks/useTheme';
import { filterNavSections } from '../../utils/navigation';
import { isChunkLoadError } from '../../utils/errors';
import './AppShell.css';

const SIDEBAR_ID = 'app-sidebar';
const ROLE_LABELS = { admin: 'Admin', member: 'Miembro' } as const;
const PENDING_APPROVALS_LABEL = 'Aprobaciones pendientes';

/** Fallback for a section that failed to load or render; the shell stays usable. */
const SectionError = ({ error, onRetry }: { error: Error; onRetry: () => void }) =>
  isChunkLoadError(error) ? (
    <ErrorState
      title="No se pudo cargar la sección"
      message="La conexión falló o la aplicación se actualizó. Recargá la página para obtener la versión actual."
      action={
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => window.location.reload()}>
          Recargar la página
        </Button>
      }
    />
  ) : (
    <ErrorState title="Error al mostrar la sección" message="Ocurrió un error inesperado en esta pantalla." onRetry={onRetry} />
  );

/** Sidebar counter with an accessible description ("3 pendientes"). */
const CountBadge = ({ count }: { count: number }) => (
  <>
    <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
    <span className="sr-only">{`${count} pendientes`}</span>
  </>
);

/** Authenticated frame: wires auth, theme and navigation state into the generic Layout. */
export const AppShell = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const notification = useNotification();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const pendingApprovals = usePendingApprovalsCount(user?.role === 'admin');
  const approvalAlert = useApprovalAlert(pendingApprovals);
  const { hasPending, pulseKey } = approvalAlert;
  const approvalsIndicator = useMemo<IndicatorConfig | undefined>(
    () => (hasPending ? { tone: 'danger', label: PENDING_APPROVALS_LABEL, pulseKey } : undefined),
    [hasPending, pulseKey],
  );
  const sections: SidebarSection[] = useMemo(
    () =>
      filterNavSections(NAV_SECTIONS, user?.role).map((section) => ({
        ...section,
        items: section.items.map((item) =>
          item.id === 'approvals' && pendingApprovals
            ? { ...item, badge: <CountBadge count={pendingApprovals} />, indicator: approvalsIndicator }
            : item,
        ),
      })),
    [user?.role, pendingApprovals, approvalsIndicator],
  );
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      notification.warning('La sesión se cerró localmente, pero el servidor no respondió.');
    } finally {
      setLoggingOut(false);
      setConfirmLogout(false);
    }
  };

  return (
    <ChatGenerationProvider>
      <Layout
        sidebarId={SIDEBAR_ID}
        sidebarOpen={sidebarOpen}
        onSidebarClose={closeSidebar}
        sidebar={
          <Sidebar
            brand={{ title: APP_NAME, subtitle: APP_TAGLINE, icon: BRAND_ICON }}
            sections={sections}
            onNavigate={closeSidebar}
            footer={<span>v{__APP_VERSION__} · local-first</span>}
          />
        }
        header={
          <Header
            onMenuToggle={() => setSidebarOpen((open) => !open)}
            menuExpanded={sidebarOpen}
            menuControls={SIDEBAR_ID}
            menuIndicator={approvalsIndicator}
            actions={
              <>
                {user?.role === 'admin' && (
                  <IconButton
                    icon={approvalAlert.soundEnabled ? Bell : BellOff}
                    label="Sonido de nuevas aprobaciones"
                    pressed={approvalAlert.soundEnabled}
                    onClick={approvalAlert.toggleSound}
                  />
                )}
                <ThemeToggle theme={theme} onToggle={toggleTheme} />
                {user && (
                  <div className="app-shell__user">
                    <span className="app-shell__user-name">{user.displayName}</span>
                    <StatusBadge
                      label={ROLE_LABELS[user.role]}
                      variant={user.role === 'admin' ? 'accent' : 'neutral'}
                      size="sm"
                    />
                  </div>
                )}
                <IconButton icon={LogOut} label="Cerrar sesión" onClick={() => setConfirmLogout(true)} />
              </>
            }
          />
        }
      >
        <ErrorBoundary resetKey={location.pathname} fallback={(error, reset) => <SectionError error={error} onRetry={reset} />}>
          <Suspense fallback={<Loader label="Cargando sección…" />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </Layout>

      <ConfirmDialog
        open={confirmLogout}
        title="Cerrar sesión"
        message="Se revocará la sesión actual en el servidor."
        confirmLabel="Cerrar sesión"
        variant="danger"
        loading={loggingOut}
        onConfirm={() => void handleLogout()}
        onCancel={() => setConfirmLogout(false)}
      />
    </ChatGenerationProvider>
  );
};
