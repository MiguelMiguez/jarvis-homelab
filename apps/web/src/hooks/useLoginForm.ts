import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/useAuth';
import type { LoginCredentials } from '../interfaces';
import { isApiError } from '../services/api';
import { TOTP_REQUIRED_CODE } from '../services/auth.service';
import { getErrorMessage } from '../utils/errors';

/** Mirrors apps/api LoginDto bounds (length only; format rules stay server-side). */
const USERNAME_MAX_LENGTH = 64;
const PASSWORD_MAX_LENGTH = 256;
const TOTP_MAX_LENGTH = 32;

export interface LoginFieldErrors {
  username?: string;
  password?: string;
  totpCode?: string;
}

const LOGIN_ERROR_MESSAGES = {
  byStatus: {
    401: 'Usuario, contraseña o código 2FA incorrectos.',
    429: 'Demasiados intentos fallidos. Esperá unos minutos y volvé a intentar.',
  },
  fallback: 'No se pudo iniciar sesión.',
};

function validate(values: LoginCredentials, totpRequired: boolean): LoginFieldErrors {
  const errors: LoginFieldErrors = {};
  if (!values.username.trim()) errors.username = 'Ingresá tu usuario.';
  else if (values.username.length > USERNAME_MAX_LENGTH) errors.username = 'Usuario demasiado largo.';
  if (!values.password) errors.password = 'Ingresá tu contraseña.';
  else if (values.password.length > PASSWORD_MAX_LENGTH) errors.password = 'Contraseña demasiado larga.';
  if (totpRequired) {
    const code = values.totpCode?.trim() ?? '';
    if (!code) errors.totpCode = 'Ingresá tu código 2FA o de recuperación.';
    else if (code.length > TOTP_MAX_LENGTH) errors.totpCode = 'Código demasiado largo.';
  }
  return errors;
}

export function useLoginForm(onSuccess: () => void) {
  const { login } = useAuth();
  const [values, setValues] = useState<LoginCredentials>({ username: '', password: '', totpCode: '' });
  const [totpRequired, setTotpRequired] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const setField = (field: keyof LoginCredentials, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validate(values, totpRequired);
    setFieldErrors(errors);
    setFormError(null);
    if (errors.username || errors.password || errors.totpCode) return;

    const trimmedCode = values.totpCode?.trim();
    setSubmitting(true);
    try {
      await login({
        username: values.username.trim(),
        password: values.password,
        ...(trimmedCode ? { totpCode: trimmedCode } : {}),
      });
      onSuccess();
    } catch (error) {
      if (isApiError(error) && error.status === 401 && error.code === TOTP_REQUIRED_CODE) {
        setTotpRequired(true);
        setFormError('Ingresá el código de 6 dígitos de tu app autenticadora (o un código de recuperación).');
        return;
      }
      setFormError(getErrorMessage(error, LOGIN_ERROR_MESSAGES));
      if (totpRequired) {
        setValues((current) => ({ ...current, totpCode: '' }));
      } else {
        setValues((current) => ({ ...current, password: '' }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return { values, totpRequired, setField, fieldErrors, formError, submitting, handleSubmit };
}
