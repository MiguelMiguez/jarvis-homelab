import { useCallback, useEffect, useState } from 'react';
import type {
  AutomationItem,
  AutomationRunItem,
  CreateAutomationRequest,
  UpdateAutomationRequest,
} from '../../interfaces';
import * as service from '../../services/automation.service';
import { getErrorMessage } from '../../utils/errors';
import { useNotification } from '../useNotification';

export function useAutomations() {
  const notification = useNotification();
  const [reloadTick, setReloadTick] = useState(0);
  const [items, setItems] = useState<AutomationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [historyTarget, setHistoryTarget] = useState<AutomationItem | null>(null);
  const [runs, setRuns] = useState<AutomationRunItem[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    service
      .listAutomations({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setItems(result);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudieron cargar las automatizaciones.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, []);

  const create = useCallback(
    async (body: CreateAutomationRequest) => {
      setSaving(true);
      try {
        await service.createAutomation(body);
        notification.success('Automatización creada.');
        setReloadTick((n) => n + 1);
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo crear la automatización.' }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notification],
  );

  const update = useCallback(
    async (id: string, body: UpdateAutomationRequest) => {
      setSaving(true);
      try {
        await service.updateAutomation(id, body);
        notification.success('Automatización actualizada.');
        setReloadTick((n) => n + 1);
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo actualizar la automatización.' }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notification],
  );

  const remove = useCallback(
    async (id: string) => {
      setSaving(true);
      try {
        await service.deleteAutomation(id);
        notification.success('Automatización eliminada.');
        setReloadTick((n) => n + 1);
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo eliminar la automatización.' }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notification],
  );

  const runNow = useCallback(
    async (item: AutomationItem) => {
      setSaving(true);
      try {
        const run = await service.runAutomationNow(item.id);
        if (run.status === 'succeeded') {
          notification.success(run.summary, { title: item.name });
        } else {
          notification.info(run.summary, { title: item.name });
        }
        setReloadTick((n) => n + 1);
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo ejecutar la automatización.' }));
      } finally {
        setSaving(false);
      }
    },
    [notification],
  );

  const openHistory = useCallback(
    async (item: AutomationItem) => {
      setHistoryTarget(item);
      setRuns([]);
      setRunsLoading(true);
      try {
        const result = await service.listAutomationRuns(item.id);
        setRuns(result);
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo cargar el historial.' }));
      } finally {
        setRunsLoading(false);
      }
    },
    [notification],
  );

  const closeHistory = useCallback(() => {
    setHistoryTarget(null);
    setRuns([]);
  }, []);

  return {
    items,
    loading,
    error,
    saving,
    reload,
    create,
    update,
    remove,
    runNow,
    historyTarget,
    runs,
    runsLoading,
    openHistory,
    closeHistory,
  };
}
