import { Save } from 'lucide-react';
import { Card } from '../../../components/Card';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { PROFILE_LIMITS } from '../../../config/limits';
import type { ProfileFieldErrors, ProfileFormField, ProfileFormValues } from '../../../interfaces';

interface ProfileFormSectionProps {
  values: ProfileFormValues;
  errors: ProfileFieldErrors;
  saving: boolean;
  onChange: (field: ProfileFormField, value: string) => void;
  onSubmit: () => void;
}

export const ProfileFormSection = ({ values, errors, saving, onChange, onSubmit }: ProfileFormSectionProps) => {
  const fields: DynamicFormField[] = [
    {
      kind: 'input',
      id: 'timezone',
      label: 'Zona horaria (IANA)',
      hint: 'Ej. America/Argentina/Buenos_Aires',
      required: true,
      maxLength: PROFILE_LIMITS.timezoneMax,
      spellCheck: false,
      value: values.timezone,
      error: errors.timezone,
      onChange: (value) => onChange('timezone', value),
    },
    {
      kind: 'input',
      id: 'locale',
      label: 'Idioma / locale',
      hint: 'Ej. es-AR',
      required: true,
      maxLength: PROFILE_LIMITS.localeMax,
      spellCheck: false,
      value: values.locale,
      error: errors.locale,
      onChange: (value) => onChange('locale', value),
    },
    {
      kind: 'textarea',
      id: 'bio',
      label: 'Sobre vos',
      hint: 'A qué te dedicás, con quién vivís, intereses, equipo del homelab.',
      width: 'full',
      rows: 4,
      maxLength: PROFILE_LIMITS.longTextMax,
      placeholder: 'Ej.: Trabajo en sistemas de lunes a viernes, me interesan el gaming, la domótica y el cine…',
      value: values.bio,
      error: errors.bio,
      onChange: (value) => onChange('bio', value),
    },
    {
      kind: 'textarea',
      id: 'routines',
      label: 'Rutinas diarias',
      hint: 'Horarios habituales (despertar, trabajo, gimnasio, cena, descanso).',
      width: 'full',
      rows: 4,
      maxLength: PROFILE_LIMITS.longTextMax,
      placeholder: 'Ej.: 07:30 me levanto, 09:00–18:00 trabajo, 19:00 entreno, 22:00 pelis o juegos en el TV…',
      value: values.routines,
      error: errors.routines,
      onChange: (value) => onChange('routines', value),
    },
    {
      kind: 'textarea',
      id: 'preferences',
      label: 'Preferencias de respuesta',
      hint: 'Tono, nivel de detalle, idioma o reglas para JARVIS.',
      width: 'full',
      rows: 3,
      maxLength: PROFILE_LIMITS.longTextMax,
      placeholder: 'Ej.: Respuestas directas en español rioplatense, sin rodeos, avisame si algo consume mucha VRAM.',
      value: values.preferences,
      error: errors.preferences,
      onChange: (value) => onChange('preferences', value),
    },
  ];

  return (
    <Card
      title="Quién sos y tus rutinas"
      subtitle="Cuanto más claro sea este marco, mejor se adapta JARVIS a tu día a día."
      headingLevel={2}
    >
      <DynamicForm
        ariaLabel="Perfil y rutinas"
        fields={fields}
        submit={{ label: 'Guardar perfil', icon: Save, loading: saving }}
        onSubmit={onSubmit}
      />
    </Card>
  );
};
