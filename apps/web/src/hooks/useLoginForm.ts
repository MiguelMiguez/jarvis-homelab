import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/useAuth';
import type { LoginCredentials } from '../interfaces';
import { getErrorMessage } from '../utils/errors';

/** Mirrors apps/api LoginDto bounds (length only; format rules stay server-side). */
const USERNAME_MAX_LENGTH = 64;
const PASSWORD_MAX_LENGTH = 256;

export interface LoginFieldErrors {
  username?: string;
  password?: string;
}

const LOGIN_ERROR_MESSAGES = {
  byStatus: {
    401: 'Usuario o contraseña incorrectos.',
    429: 'Demasiados intentos fallidos. Esperá unos minutos y volvé a intentar.',
  },
  fallback: 'No se pudo iniciar sesión.',
};

function validate(values: LoginCredentials): LoginFieldErrors {
  const errors: LoginFieldErrors = {};
  if (!values.username.trim()) errors.username = 'Ingresá tu usuario.';
  else if (values.username.length > USERNAME_MAX_LENGTH) errors.username = 'Usuario demasiado largo.';
  if (!values.password) errors.password = 'Ingresá tu contraseña.';
  else if (values.password.length > PASSWORD_MAX_LENGTH) errors.password = 'Contraseña demasiado larga.';
  return errors;
}

export function useLoginForm(onSuccess: () => void) {
  const { login } = useAuth();
  const [values, setValues] = useState<LoginCredentials>({ username: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const setField = (field: keyof LoginCredentials, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validate(values);
    setFieldErrors(errors);
    setFormError(null);
    if (errors.username || errors.password) return;

    setSubmitting(true);
    try {
      await login({ username: values.username.trim(), password: values.password });
      onSuccess();
    } catch (error) {
      setFormError(getErrorMessage(error, LOGIN_ERROR_MESSAGES));
      setValues((current) => ({ ...current, password: '' }));
    } finally {
      setSubmitting(false);
    }
  };

  return { values, setField, fieldErrors, formError, submitting, handleSubmit };
}
