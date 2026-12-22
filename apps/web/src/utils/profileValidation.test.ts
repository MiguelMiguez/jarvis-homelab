import { describe, expect, it } from 'vitest';
import type { ProfileFormValues } from '../interfaces';
import { hasFieldErrors, validateProfileForm } from './profileValidation';

const VALID: ProfileFormValues = {
  timezone: 'America/Argentina/Buenos_Aires',
  locale: 'es-AR',
  bio: '',
  routines: '',
  preferences: '',
};

describe('validateProfileForm', () => {
  it('accepts a complete profile', () => {
    const errors = validateProfileForm(VALID);
    expect(errors).toEqual({});
    expect(hasFieldErrors(errors)).toBe(false);
  });

  it('rejects blank timezone and locale', () => {
    const errors = validateProfileForm({ ...VALID, timezone: '   ', locale: '' });
    expect(errors.timezone).toBe('Ingresá una zona horaria.');
    expect(errors.locale).toBe('Ingresá un idioma / locale.');
    expect(hasFieldErrors(errors)).toBe(true);
  });

  it('enforces the API length bounds', () => {
    const errors = validateProfileForm({
      ...VALID,
      timezone: 'x'.repeat(65),
      locale: 'e',
      bio: 'x'.repeat(4001),
    });
    expect(errors.timezone).toBeDefined();
    expect(errors.locale).toBeDefined();
    expect(errors.bio).toBeDefined();
    expect(errors.routines).toBeUndefined();
  });
});
