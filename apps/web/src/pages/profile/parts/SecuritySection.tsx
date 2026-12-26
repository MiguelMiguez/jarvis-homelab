import { Copy, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { DynamicForm } from '../../../components/DynamicForm';
import { ErrorState } from '../../../components/ErrorState';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { KeyValueList } from '../../../components/KeyValueList';
import { Loader } from '../../../components/Loader';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import type { TotpSetupResponse, TotpStatus } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';

interface SecuritySectionProps {
  status: TotpStatus | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  setup: TotpSetupResponse | null;
  recoveryCodes: readonly string[] | null;
  working: boolean;
  onBeginSetup: () => void;
  onCancelSetup: () => void;
  onDismissRecoveryCodes: () => void;
  onEnable: (code: string) => Promise<boolean>;
  onDisable: (password: string, code: string) => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
}

/** TOTP 2FA configuration panel using existing presentational components only (no raw HTML). */
export const SecuritySection = ({
  status,
  loading,
  error,
  onRetry,
  setup,
  recoveryCodes,
  working,
  onBeginSetup,
  onCancelSetup,
  onDismissRecoveryCodes,
  onEnable,
  onDisable,
  onCopy,
}: SecuritySectionProps) => {
  const [confirmCode, setConfirmCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');

  if (loading && !status) return <Loader label="Consultando estado de seguridad…" />;
  if (error && !status) return <ErrorState message={error} onRetry={onRetry} />;
  if (!status) return null;

  const handleEnableSubmit = () => {
    void onEnable(confirmCode).then((ok) => {
      if (ok) setConfirmCode('');
    });
  };

  const handleDisableSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onDisable(disablePassword, disableCode).then((ok) => {
      if (ok) {
        setDisablePassword('');
        setDisableCode('');
      }
    });
  };

  return (
    <Stack gap="md">
      <Card
        title="Autenticación en dos pasos (TOTP)"
        subtitle="Protegé tu sesión y las aprobaciones L2 con una app autenticadora (Aegis, Bitwarden, Authy, etc.)."
        headingLevel={2}
        actions={
          <StatusBadge
            size="sm"
            label={status.enabled ? 'Activo' : 'Desactivado'}
            variant={status.enabled ? 'success' : 'warning'}
          />
        }
        footer={
          !status.enabled && !setup ? (
            <Button icon={ShieldCheck} loading={working} onClick={onBeginSetup}>
              Configurar 2FA
            </Button>
          ) : undefined
        }
      >
        <KeyValueList
          columns={2}
          items={[
            {
              label: 'Estado',
              value: status.enabled ? 'TOTP habilitado' : 'Solo contraseña',
            },
            {
              label: 'Activado el',
              value: status.enabledAt ? formatDateTime(status.enabledAt) : '—',
              mono: Boolean(status.enabledAt),
            },
            {
              label: 'Códigos de recuperación restantes',
              value: status.enabled ? String(status.recoveryCodesRemaining) : '—',
              mono: true,
            },
          ]}
        />
      </Card>

      {setup && !status.enabled && (
        <Card
          title="Completar vinculación TOTP"
          subtitle="Ingresá la clave secreta o la URI otpauth en tu app autenticadora y confirmá el código generado."
          headingLevel={2}
          footer={
            <>
              <Button variant="secondary" icon={Copy} onClick={() => onCopy(setup.secret, 'Clave secreta')}>
                Copiar clave
              </Button>
              <Button variant="secondary" icon={Copy} onClick={() => onCopy(setup.otpauthUri, 'URI otpauth')}>
                Copiar URI
              </Button>
              <Button variant="ghost" disabled={working} onClick={onCancelSetup}>
                Cancelar
              </Button>
            </>
          }
        >
          <Stack gap="md">
            <Banner variant="info" icon={KeyRound} title="Mostrado una sola vez">
              Esta clave secreta se cifra en PostgreSQL y no vuelve a mostrarse al cerrar esta pantalla.
            </Banner>

            <KeyValueList
              columns={1}
              items={[
                { label: 'Clave secreta (Base32)', value: setup.secret, mono: true, fullWidth: true },
                { label: 'URI otpauth://', value: setup.otpauthUri, mono: true, fullWidth: true },
              ]}
            />

            <DynamicForm
              ariaLabel="Confirmar código TOTP"
              layout="inline"
              fields={[
                {
                  kind: 'input',
                  id: 'totpConfirmCode',
                  label: 'Código de 6 dígitos',
                  width: 'md',
                  maxLength: 32,
                  autoComplete: 'one-time-code',
                  placeholder: '123456',
                  value: confirmCode,
                  onChange: setConfirmCode,
                },
              ]}
              submit={{
                label: 'Activar 2FA',
                icon: ShieldCheck,
                loading: working,
                disabled: confirmCode.trim().length < 6,
              }}
              onSubmit={handleEnableSubmit}
            />
          </Stack>
        </Card>
      )}

      {recoveryCodes && recoveryCodes.length > 0 && (
        <Card
          title="Códigos de recuperación (un solo uso)"
          subtitle="Guardalos en tu gestor de contraseñas. Solo se muestran ahora."
          headingLevel={2}
          footer={
            <>
              <Button
                variant="secondary"
                icon={Copy}
                onClick={() => onCopy(recoveryCodes.join('\n'), 'Códigos de recuperación')}
              >
                Copiar todos
              </Button>
              <Button variant="ghost" onClick={onDismissRecoveryCodes}>
                Ya los guardé
              </Button>
            </>
          }
        >
          <Stack gap="md">
            <Banner variant="warning" icon={KeyRound} title="Guardalos antes de salir">
              Si perdés acceso a tu app autenticadora, estos códigos son la única forma de entrar sin acceso SSH al servidor.
            </Banner>

            <KeyValueList
              columns={2}
              items={recoveryCodes.map((code, index) => ({
                id: `recovery-${index}`,
                label: `Código ${index + 1}`,
                value: code,
                mono: true,
              }))}
            />
          </Stack>
        </Card>
      )}

      {status.enabled && (
        <Card
          title="Desactivar 2FA"
          subtitle="Requiere tu contraseña actual y un código TOTP (o de recuperación)."
          headingLevel={2}
        >
          <form onSubmit={handleDisableSubmit} noValidate>
            <Stack gap="md">
              <FormField label="Contraseña actual" required>
                {(control) => (
                  <Input
                    {...control}
                    type="password"
                    autoComplete="current-password"
                    value={disablePassword}
                    disabled={working}
                    onChange={(event) => setDisablePassword(event.target.value)}
                  />
                )}
              </FormField>

              <FormField label="Código 2FA o de recuperación" required>
                {(control) => (
                  <Input
                    {...control}
                    type="text"
                    autoComplete="one-time-code"
                    maxLength={32}
                    placeholder="123456"
                    value={disableCode}
                    disabled={working}
                    onChange={(event) => setDisableCode(event.target.value)}
                  />
                )}
              </FormField>

              <Button
                type="submit"
                variant="danger"
                icon={ShieldOff}
                loading={working}
                disabled={!disablePassword || !disableCode.trim()}
              >
                Desactivar 2FA
              </Button>
            </Stack>
          </form>
        </Card>
      )}
    </Stack>
  );
};
