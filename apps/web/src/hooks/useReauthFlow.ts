import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { isReauthRequired, notifyUnauthorized } from '../services/api';
import { resolveReauthFailure } from '../services/auth.service';
import { getErrorMessage } from '../utils/errors';

export type ReauthCancelReason = 'cancelled' | 'session_expired' | 'superseded' | 'unmounted';

/**
 * Rejection of runWithReauth() when the step-up did not complete: the user closed the dialog,
 * the session expired (the app redirects to /login), another prompt replaced it, or the screen
 * unmounted. Callers treat it as "nothing happened" (no error toast).
 */
export class ReauthCancelledError extends Error {
  override readonly name: string = 'ReauthCancelledError';
  readonly reason: ReauthCancelReason;

  constructor(reason: ReauthCancelReason = 'cancelled') {
    super(`Re-authentication ${reason}`);
    this.reason = reason;
  }
}

export function isReauthCancelled(error: unknown): error is ReauthCancelledError {
  return error instanceof ReauthCancelledError;
}

export interface ReauthDialogState {
  open: boolean;
  submitting: boolean;
  totpRequired: boolean;
  error: string | null;
  onSubmit: (password: string, totpCode?: string) => void;
  onCancel: () => void;
}

export interface UseReauthFlowResult {
  /**
   * Runs `action`; if the API answers 403 `reauthentication_required`, opens the dialog, calls
   * POST /auth/reauthenticate with the password (and TOTP if enabled) and retries `action` once.
   */
  runWithReauth: <T>(action: () => Promise<T>) => Promise<T>;
  /** Spread onto <ReauthDialog />. */
  dialog: ReauthDialogState;
}

interface PendingAction {
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

const REAUTH_ERROR_MESSAGES = {
  byStatus: {
    401: 'Contraseña o código 2FA incorrectos',
    429: 'Demasiados intentos. Esperá unos minutos antes de reintentar.',
  },
};

export function useReauthFlow(): UseReauthFlowResult {
  const { user, reauthenticate } = useAuth();
  const pending = useRef<PendingAction | null>(null);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [totpRequired, setTotpRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Clears the prompt and rejects its promise. */
  const abandon = useCallback((reason: ReauthCancelReason) => {
    const current = pending.current;
    pending.current = null;
    setOpen(false);
    setSubmitting(false);
    setTotpRequired(false);
    setError(null);
    current?.reject(new ReauthCancelledError(reason));
  }, []);

  // Leaving the screen must not leave callers awaiting forever (nor run the action later).
  useEffect(
    () => () => {
      pending.current?.reject(new ReauthCancelledError('unmounted'));
      pending.current = null;
    },
    [],
  );

  const runWithReauth = useCallback(
    <T,>(action: () => Promise<T>): Promise<T> => {
      return action().catch((reason: unknown) => {
        if (!isReauthRequired(reason)) throw reason;
        // Only one step-up at a time: a previous prompt is replaced.
        pending.current?.reject(new ReauthCancelledError('superseded'));
        return new Promise<T>((resolve, reject) => {
          pending.current = { run: action, resolve: (value) => resolve(value as T), reject };
          setTotpRequired(Boolean(user?.totpEnabled));
          setError(null);
          setOpen(true);
        });
      });
    },
    [user?.totpEnabled],
  );

  const onSubmit = useCallback(
    (password: string, totpCode?: string) => {
      const current = pending.current;
      if (!current) return;
      setSubmitting(true);
      setError(null);
      reauthenticate(password, totpCode)
        .then(() => {
          // Cancelled, replaced or unmounted while the password was being checked: do nothing.
          if (pending.current !== current) return;
          pending.current = null;
          setOpen(false);
          setSubmitting(false);
          setTotpRequired(false);
          current.run().then(current.resolve, current.reject);
        })
        .catch(async (reason: unknown) => {
          const kind = await resolveReauthFailure(reason);
          if (pending.current !== current) return;
          if (kind === 'session_expired') {
            abandon('session_expired');
            notifyUnauthorized();
            return;
          }
          setSubmitting(false);
          if (kind === 'totp_required') {
            setTotpRequired(true);
            setError('Ingresá el código de tu app autenticadora (o un código de recuperación).');
            return;
          }
          setError(getErrorMessage(reason, REAUTH_ERROR_MESSAGES));
        });
    },
    [reauthenticate, abandon],
  );

  const onCancel = useCallback(() => abandon('cancelled'), [abandon]);

  return { runWithReauth, dialog: { open, submitting, totpRequired, error, onSubmit, onCancel } };
}
