import { RotateCcw, Save, Settings } from 'lucide-react';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { ErrorState } from '../../../components/ErrorState';
import { KeyValueList } from '../../../components/KeyValueList';
import { Loader } from '../../../components/Loader';
import { Stack } from '../../../components/Stack';
import { useRuntimeSettings } from '../../../hooks/ai/useRuntimeSettings';
import { formatDateTime } from '../../../utils/format';

/** Admin-only runtime settings persisted in PostgreSQL (no secrets). */
export const RuntimeSettingsSection = () => {
  const settings = useRuntimeSettings();

  if (settings.loading && !settings.data) return <Loader label="Cargando configuración de runtime…" />;
  if (settings.error && !settings.data) return <ErrorState message={settings.error} onRetry={settings.reload} />;
  if (!settings.data) return null;

  const { effective, updatedAt } = settings.data;

  const fields: DynamicFormField[] = [
    {
      kind: 'input',
      id: 'ollamaDefaultModel',
      label: 'Modelo local por defecto (Ollama)',
      width: 'md',
      maxLength: 128,
      placeholder: effective.ollamaDefaultModel,
      hint: 'Dejá vacío para usar OLLAMA_DEFAULT_MODEL (.env).',
      value: settings.values.ollamaDefaultModel,
      onChange: (value) => settings.setField('ollamaDefaultModel', value),
    },
    {
      kind: 'input',
      id: 'summaryModel',
      label: 'Modelo para resúmenes (local)',
      width: 'md',
      maxLength: 128,
      placeholder: effective.ollamaDefaultModel,
      hint: 'Opcional; si está vacío usa el modelo local por defecto.',
      value: settings.values.summaryModel,
      onChange: (value) => settings.setField('summaryModel', value),
    },
    {
      kind: 'input',
      id: 'morningBriefingHour',
      label: 'Hora del resumen matutino (0–23)',
      width: 'sm',
      maxLength: 2,
      placeholder: String(effective.morningBriefingHour),
      value: settings.values.morningBriefingHour,
      onChange: (value) => settings.setField('morningBriefingHour', value),
    },
  ];

  if (effective.cloudEnabled) {
    fields.push(
      {
        kind: 'input',
        id: 'cloudDefaultModel',
        label: 'Modelo cloud por defecto',
        width: 'md',
        maxLength: 128,
        placeholder: effective.cloudDefaultModel ?? '',
        hint: 'Dejá vacío para usar CLOUD_DEFAULT_MODEL (.env).',
        value: settings.values.cloudDefaultModel,
        onChange: (value) => settings.setField('cloudDefaultModel', value),
      },
      {
        kind: 'input',
        id: 'cloudMonthlyBudgetUsd',
        label: 'Presupuesto cloud mensual (USD)',
        width: 'sm',
        maxLength: 10,
        placeholder: effective.cloudMonthlyBudgetUsd !== null ? String(effective.cloudMonthlyBudgetUsd) : '0',
        value: settings.values.cloudMonthlyBudgetUsd,
        onChange: (value) => settings.setField('cloudMonthlyBudgetUsd', value),
      },
    );
  }

  return (
    <Card
      title="Configuración en tiempo de ejecución"
      subtitle="Ajustes no secretos guardados en PostgreSQL que sobrescriben los valores de .env sin reiniciar la API."
      headingLevel={2}
      actions={
        <Button
          variant="ghost"
          size="sm"
          icon={RotateCcw}
          disabled={settings.saving}
          onClick={() => void settings.resetToEnv()}
        >
          Restaurar .env
        </Button>
      }
    >
      <Stack gap="md">
        <Banner variant="info" icon={Settings} title="Sin secretos">
          Las claves API y contraseñas siguen viviendo únicamente en el entorno del servidor (Ansible Vault / .env).
        </Banner>

        <KeyValueList
          columns={2}
          items={[
            { label: 'Ollama efectivo', value: effective.ollamaDefaultModel, mono: true },
            { label: 'Resumen matutino efectivo', value: `${effective.morningBriefingHour}:00 hs`, mono: true },
            {
              label: 'Modelo cloud efectivo',
              value: effective.cloudEnabled ? (effective.cloudDefaultModel ?? '—') : 'Cloud deshabilitado',
              mono: effective.cloudEnabled,
            },
            {
              label: 'Última actualización',
              value: updatedAt ? formatDateTime(updatedAt) : 'Valores de .env',
              mono: Boolean(updatedAt),
            },
          ]}
        />

        <DynamicForm
          ariaLabel="Editar configuración en tiempo de ejecución"
          layout="stacked"
          fields={fields}
          submit={{ label: 'Guardar cambios', icon: Save, loading: settings.saving }}
          onSubmit={() => void settings.save()}
        />
      </Stack>
    </Card>
  );
};
