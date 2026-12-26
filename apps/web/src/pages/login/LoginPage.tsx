import { AlertCircle, AtSign, Bot, KeyRound, Lock } from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { Input } from '../../components/Input';
import { Loader } from '../../components/Loader';
import { ThemeToggle } from '../../components/ThemeToggle';
import { APP_NAME } from '../../config/navigation';
import { useLoginForm } from '../../hooks/useLoginForm';
import { useTheme } from '../../hooks/useTheme';
import { safeRedirectTarget } from '../../utils/navigation';
import './LoginPage.css';

export const LoginPage = () => {
  const { status } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  // Only same-app paths (no open redirect).
  const target = safeRedirectTarget(location.state);
  const { values, totpRequired, setField, fieldErrors, formError, submitting, handleSubmit } = useLoginForm(() =>
    navigate(target, { replace: true }),
  );

  if (status === 'loading') return <Loader layout="page" label="Verificando sesión…" />;
  if (status === 'authenticated' && !submitting) return <Navigate to={target} replace />;

  return (
    <div className="login-page">
      <div className="login-page__theme">
        <ThemeToggle theme={theme} onToggle={toggleTheme} size="sm" />
      </div>

      <main className="login-page__card">
        <header className="login-page__brand">
          <span className="login-page__logo" aria-hidden="true">
            <Bot />
          </span>
          <h1 className="login-page__title">{APP_NAME}</h1>
          <p className="login-page__subtitle">Ingresá para administrar el homelab</p>
        </header>

        <form className="login-page__form" onSubmit={(event) => void handleSubmit(event)} noValidate>
          {formError && (
            <div className="login-page__alert" role="alert">
              <AlertCircle className="login-page__alert-icon" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <FormField label="Usuario" error={fieldErrors.username} required>
            {(control) => (
              <Input
                {...control}
                name="username"
                icon={AtSign}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={64}
                value={values.username}
                disabled={submitting}
                onChange={(event) => setField('username', event.target.value)}
              />
            )}
          </FormField>

          <FormField label="Contraseña" error={fieldErrors.password} required>
            {(control) => (
              <Input
                {...control}
                name="password"
                type="password"
                icon={Lock}
                autoComplete="current-password"
                maxLength={256}
                value={values.password}
                disabled={submitting}
                onChange={(event) => setField('password', event.target.value)}
              />
            )}
          </FormField>

          {totpRequired && (
            <FormField
              label="Código 2FA / recuperación"
              error={fieldErrors.totpCode}
              required
            >
              {(control) => (
                <Input
                  {...control}
                  name="totpCode"
                  type="text"
                  icon={KeyRound}
                  autoComplete="one-time-code"
                  maxLength={32}
                  placeholder="123456"
                  value={values.totpCode ?? ''}
                  disabled={submitting}
                  onChange={(event) => setField('totpCode', event.target.value)}
                />
              )}
            </FormField>
          )}

          <Button type="submit" size="lg" fullWidth loading={submitting}>
            Iniciar sesión
          </Button>
        </form>
      </main>

      <p className="login-page__footnote">Acceso solo por red privada (Tailscale / LAN).</p>
    </div>
  );
};
