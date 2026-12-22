import { PROFILE_LIMITS } from '../config/limits';
import type { ProfileFieldErrors, ProfileFormValues } from '../interfaces';

/** Client-side checks before PUT /profile (length/emptiness only; the API validates the rest). */
export function validateProfileForm(values: ProfileFormValues): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {};
  const timezone = values.timezone.trim();
  const locale = values.locale.trim();

  if (!timezone) errors.timezone = 'Ingresá una zona horaria.';
  else if (timezone.length > PROFILE_LIMITS.timezoneMax) errors.timezone = 'Zona horaria demasiado larga.';

  if (!locale) errors.locale = 'Ingresá un idioma / locale.';
  else if (locale.length < PROFILE_LIMITS.localeMin || locale.length > PROFILE_LIMITS.localeMax) {
    errors.locale = `Debe tener entre ${PROFILE_LIMITS.localeMin} y ${PROFILE_LIMITS.localeMax} caracteres.`;
  }

  for (const field of ['bio', 'routines', 'preferences'] as const) {
    if (values[field].length > PROFILE_LIMITS.longTextMax) {
      errors[field] = `Máximo ${PROFILE_LIMITS.longTextMax} caracteres.`;
    }
  }
  return errors;
}

export function hasFieldErrors(errors: ProfileFieldErrors): boolean {
  return Object.values(errors).some(Boolean);
}
