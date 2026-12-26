import { useCallback, useMemo, useState } from 'react';
import type { RuntimeSettingsResponse, UpdateRuntimeSettingsRequest } from '../../interfaces';
import { getRuntimeSettings, updateRuntimeSettings } from '../../services/settings.service';
import { getErrorMessage } from '../../utils/errors';
import { useAsyncResource } from '../useAsyncResource';
import { useNotification } from '../useNotification';

export interface RuntimeSettingsDraft {
  ollamaDefaultModel: string;
  cloudDefaultModel: string;
  cloudMonthlyBudgetUsd: string;
  morningBriefingHour: string;
  summaryModel: string;
}

function toDraft(data: RuntimeSettingsResponse | null): RuntimeSettingsDraft {
  return {
    ollamaDefaultModel: data?.overrides.ollamaDefaultModel ?? '',
    cloudDefaultModel: data?.overrides.cloudDefaultModel ?? '',
    cloudMonthlyBudgetUsd:
      data?.overrides.cloudMonthlyBudgetUsd !== null && data?.overrides.cloudMonthlyBudgetUsd !== undefined
        ? String(data.overrides.cloudMonthlyBudgetUsd)
        : '',
    morningBriefingHour:
      data?.overrides.morningBriefingHour !== null && data?.overrides.morningBriefingHour !== undefined
        ? String(data.overrides.morningBriefingHour)
        : '',
    summaryModel: data?.overrides.taskModels.summary ?? '',
  };
}

/** Loads and updates non-secret runtime settings (admin only). */
export function useRuntimeSettings() {
  const notification = useNotification();
  const resource = useAsyncResource<RuntimeSettingsResponse>(
    (signal) => getRuntimeSettings({ signal }),
    'runtime-settings',
    'No se pudo cargar la configuración de runtime',
  );
  const [draft, setDraft] = useState<Partial<RuntimeSettingsDraft>>({});
  const [saving, setSaving] = useState(false);

  const values = useMemo<RuntimeSettingsDraft>(
    () => ({ ...toDraft(resource.data), ...draft }),
    [resource.data, draft],
  );

  const setField = useCallback((field: keyof RuntimeSettingsDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const save = useCallback(async () => {
    const body: UpdateRuntimeSettingsRequest = {};
    body.ollamaDefaultModel = values.ollamaDefaultModel.trim() || null;

    if (resource.data?.effective.cloudEnabled) {
      body.cloudDefaultModel = values.cloudDefaultModel.trim() || null;
      const budgetText = values.cloudMonthlyBudgetUsd.trim();
      if (budgetText) {
        const parsed = Number(budgetText);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
          notification.error('El presupuesto mensual debe ser un número entre 0 y 1000 USD.');
          return;
        }
        body.cloudMonthlyBudgetUsd = parsed;
      } else {
        body.cloudMonthlyBudgetUsd = null;
      }
    }

    const hourText = values.morningBriefingHour.trim();
    if (hourText) {
      const parsed = Number(hourText);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
        notification.error('La hora del resumen matutino debe ser un entero entre 0 y 23.');
        return;
      }
      body.morningBriefingHour = parsed;
    } else {
      body.morningBriefingHour = null;
    }

    body.taskModels = { summary: values.summaryModel.trim() || null };

    setSaving(true);
    try {
      const updated = await updateRuntimeSettings(body);
      resource.setData(updated);
      setDraft({});
      notification.success('Configuración actualizada (sin reiniciar la API).', { title: 'Guardado' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo guardar la configuración' });
    } finally {
      setSaving(false);
    }
  }, [values, resource, notification]);

  const resetToEnv = useCallback(async () => {
    setSaving(true);
    try {
      const updated = await updateRuntimeSettings({
        ollamaDefaultModel: null,
        cloudDefaultModel: null,
        cloudMonthlyBudgetUsd: null,
        morningBriefingHour: null,
        taskModels: { general: null, coding: null, research: null, homelab: null, summary: null },
      });
      resource.setData(updated);
      setDraft({});
      notification.success('Se restauraron los valores definidos en .env.', { title: 'Defaults restaurados' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo restaurar' });
    } finally {
      setSaving(false);
    }
  }, [resource, notification]);

  return {
    data: resource.data,
    loading: resource.loading,
    error: resource.error,
    reload: resource.reload,
    values,
    setField,
    saving,
    save,
    resetToEnv,
  };
}
