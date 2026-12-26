import { Save } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../../components/Card';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { useNotification } from '../../../hooks/useNotification';
import type { ProfileOverviewUpdater } from '../../../hooks/profile/useProfile';
import type { UserProfile } from '../../../interfaces';
import { updateProfile } from '../../../services/profile.service';
import { getErrorMessage } from '../../../utils/errors';

const HOUR_OPTIONS = [
  { value: '', label: 'Desactivado' },
  ...Array.from({ length: 24 }, (_, h) => ({
    value: String(h),
    label: `${String(h).padStart(2, '0')}:00`,
  })),
];

interface NotificationsSectionProps {
  profile: UserProfile;
  onUpdate: ProfileOverviewUpdater;
}

export const NotificationsSection = ({ profile, onUpdate }: NotificationsSectionProps) => {
  const notification = useNotification();
  const [ntfyTopic, setNtfyTopic] = useState(profile.ntfyTopic ?? '');
  const [quietStart, setQuietStart] = useState(
    profile.quietHoursStart !== null && profile.quietHoursStart !== undefined ? String(profile.quietHoursStart) : '',
  );
  const [quietEnd, setQuietEnd] = useState(
    profile.quietHoursEnd !== null && profile.quietHoursEnd !== undefined ? String(profile.quietHoursEnd) : '',
  );
  const [saving, setSaving] = useState(false);

  const fields: DynamicFormField[] = [
    {
      kind: 'input',
      id: 'ntfy-topic',
      label: 'Tópico ntfy personal',
      hint: 'Opcional (a-z, 0-9, _, -). Permite recibir recordatorios y automatizaciones propias.',
      placeholder: 'ej. jarvis-miguel',
      maxLength: 64,
      value: ntfyTopic,
      onChange: setNtfyTopic,
      width: 'fill',
    },
    {
      kind: 'select',
      id: 'quiet-start',
      label: 'Horario silencioso desde',
      value: quietStart,
      onChange: setQuietStart,
      options: HOUR_OPTIONS,
      width: 'sm',
    },
    {
      kind: 'select',
      id: 'quiet-end',
      label: 'Horario silencioso hasta',
      value: quietEnd,
      onChange: setQuietEnd,
      options: HOUR_OPTIONS,
      width: 'sm',
    },
  ];

  const handleSubmit = async () => {
    setSaving(true);
    try {
      const updated = await updateProfile({
        ntfyTopic: ntfyTopic.trim() || null,
        quietHoursStart: quietStart === '' ? null : Number(quietStart),
        quietHoursEnd: quietEnd === '' ? null : Number(quietEnd),
      });
      onUpdate((current) => ({ ...current, profile: updated }));
      notification.success('Preferencias de notificaciones guardadas.');
    } catch (reason) {
      notification.error(getErrorMessage(reason, { fallback: 'No se pudieron guardar las preferencias.' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Notificaciones y horario silencioso"
      subtitle="Configurá tu tópico ntfy privado y la franja horaria donde no se envían alertas programadas."
      headingLevel={2}
    >
      <DynamicForm
        ariaLabel="Preferencias de notificaciones"
        fields={fields}
        submit={{ label: 'Guardar notificaciones', icon: Save, loading: saving }}
        onSubmit={() => void handleSubmit()}
      />
    </Card>
  );
};
