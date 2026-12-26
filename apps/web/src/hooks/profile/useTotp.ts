import { useCallback, useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import type { TotpSetupResponse, TotpStatus } from '../../interfaces';
import { disableTotp, enableTotp, getTotpStatus, setupTotp } from '../../services/auth.service';
import { writeToClipboard } from '../../utils/clipboard';
import { getErrorMessage } from '../../utils/errors';
import { useAsyncResource } from '../useAsyncResource';
import { useNotification } from '../useNotification';

/** Manages TOTP 2FA enrollment, recovery codes display (once) and disablement. */
export function useTotp() {
  const { refresh } = useAuth();
  const notification = useNotification();
  const statusResource = useAsyncResource<TotpStatus>(
    (signal) => getTotpStatus({ signal }),
    'totp-status',
    'No se pudo consultar el estado de 2FA',
  );
  const [setup, setSetup] = useState<TotpSetupResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [working, setWorking] = useState(false);

  const beginSetup = useCallback(async () => {
    setWorking(true);
    try {
      const data = await setupTotp();
      setSetup(data);
      setRecoveryCodes(null);
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo iniciar la configuración 2FA' });
    } finally {
      setWorking(false);
    }
  }, [notification]);

  const cancelSetup = useCallback(() => setSetup(null), []);

  const dismissRecoveryCodes = useCallback(() => setRecoveryCodes(null), []);

  const enable = useCallback(
    async (code: string) => {
      const trimmed = code.trim();
      if (!trimmed) return false;
      setWorking(true);
      try {
        const result = await enableTotp(trimmed);
        setSetup(null);
        setRecoveryCodes(result.recoveryCodes);
        statusResource.setData({
          enabled: true,
          enabledAt: new Date().toISOString(),
          recoveryCodesRemaining: result.recoveryCodes.length,
        });
        await refresh();
        notification.success('Guardá tus códigos de recuperación en un lugar seguro.', { title: '2FA activado' });
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { byStatus: { 401: 'Código TOTP incorrecto.' } }), {
          title: 'No se pudo activar 2FA',
        });
        return false;
      } finally {
        setWorking(false);
      }
    },
    [notification, refresh, statusResource],
  );

  const disable = useCallback(
    async (password: string, code: string) => {
      if (!password || !code.trim()) return false;
      setWorking(true);
      try {
        await disableTotp(password, code.trim());
        setSetup(null);
        setRecoveryCodes(null);
        statusResource.setData({ enabled: false, enabledAt: null, recoveryCodesRemaining: 0 });
        await refresh();
        notification.success('La autenticación en dos pasos quedó desactivada.', { title: '2FA desactivado' });
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { byStatus: { 401: 'Contraseña o código incorrectos.' } }), {
          title: 'No se pudo desactivar 2FA',
        });
        return false;
      } finally {
        setWorking(false);
      }
    },
    [notification, refresh, statusResource],
  );

  const copy = useCallback(
    async (text: string, label: string) => {
      const ok = await writeToClipboard(text);
      if (ok) notification.success(`${label} copiado al portapapeles.`);
      else notification.error('No se pudo copiar al portapapeles.');
    },
    [notification],
  );

  return {
    status: statusResource.data,
    loading: statusResource.loading,
    error: statusResource.error,
    reload: statusResource.reload,
    setup,
    recoveryCodes,
    working,
    beginSetup,
    cancelSetup,
    dismissRecoveryCodes,
    enable,
    disable,
    copy,
  };
}
