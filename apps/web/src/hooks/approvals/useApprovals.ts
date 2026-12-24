import { useCallback, useEffect, useState } from 'react';
import type { Approval, ApprovalDetail, ApprovalStatus, ApproveResult } from '../../interfaces';
import { approveApproval, getApproval, listApprovals, rejectApproval } from '../../services/approvals.service';
import { emitAppEvent, onAppEvent } from '../../utils/appEvents';
import { getErrorMessage } from '../../utils/errors';
import { useAsyncResource } from '../useAsyncResource';
import { useNotification } from '../useNotification';
import { usePolling } from '../usePolling';
import { isReauthCancelled, useReauthFlow } from '../useReauthFlow';

export function useApprovals(status: ApprovalStatus) {
  const resource = useAsyncResource<Approval[]>(
    (signal) => listApprovals(status, { signal }),
    status,
    'No se pudieron cargar las aprobaciones',
  );
  const { reload } = resource;
  useEffect(() => onAppEvent('approvals:changed', reload), [reload]);
  return resource;
}

/** Detail with the signed confirmation (needed to approve). */
export function useApprovalDetail(id: string | null) {
  return useAsyncResource<ApprovalDetail>(
    (signal) => getApproval(id ?? '', { signal }),
    id,
    'No se pudo cargar la aprobación',
  );
}

const DECISION_ERRORS = {
  byCode: {
    approval_expired: 'La aprobación venció: la acción no se ejecutó.',
    approval_not_pending: 'La aprobación ya fue decidida.',
    invalid_confirmation: 'La confirmación no es válida. Volvé a abrir la aprobación.',
    execution_failed: 'La acción se aprobó pero falló al ejecutarse.',
    timeout: 'La acción tardó demasiado.',
  },
  byStatus: { 410: 'La aprobación venció: la acción no se ejecutó.', 409: 'La aprobación ya fue decidida.' },
  fallback: 'No se pudo registrar la decisión.',
};

/**
 * Approve (L2 execution, requires step-up ≤ 5 min via runWithReauth) or reject. Emits
 * `approvals:changed` so lists and the sidebar badge refresh.
 */
export function useApprovalActions() {
  const notification = useNotification();
  const { runWithReauth, dialog } = useReauthFlow();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const approve = useCallback(
    async (detail: ApprovalDetail, note: string): Promise<ApproveResult | null> => {
      if (!detail.confirmation) {
        setError('La aprobación ya no está pendiente.');
        return null;
      }
      const confirmation = detail.confirmation;
      setBusy('approve');
      setError(null);
      try {
        const result = await runWithReauth(() =>
          approveApproval(detail.id, { confirmation, note: note.trim() || undefined }),
        );
        notification.success('Acción aprobada y ejecutada.', { title: detail.invocation.toolId });
        emitAppEvent('approvals:changed');
        return result;
      } catch (reason) {
        if (!isReauthCancelled(reason)) {
          const message = getErrorMessage(reason, DECISION_ERRORS);
          setError(message);
          notification.error(message, { title: 'No se aprobó' });
          emitAppEvent('approvals:changed');
        }
        return null;
      } finally {
        setBusy(null);
      }
    },
    [runWithReauth, notification],
  );

  const reject = useCallback(
    async (approval: Approval, note: string): Promise<boolean> => {
      setBusy('reject');
      setError(null);
      try {
        await rejectApproval(approval.id, { note: note.trim() || undefined });
        notification.info('Acción rechazada. No se ejecutó nada.', { title: approval.invocation.toolId });
        emitAppEvent('approvals:changed');
        return true;
      } catch (reason) {
        const message = getErrorMessage(reason, DECISION_ERRORS);
        setError(message);
        notification.error(message, { title: 'No se rechazó' });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [notification],
  );

  const clearError = useCallback(() => setError(null), []);

  return { approve, reject, busy, error, clearError, reauthDialog: dialog };
}

const BADGE_INTERVAL_MS = 60_000;

/**
 * Pending approvals count for the sidebar badge and the new-approval alert (admin only, light
 * polling + app events). Keeps polling while the tab is hidden so the chime/title still update.
 */
export function usePendingApprovalsCount(enabled: boolean): number | null {
  const { data, refresh } = usePolling(async (signal) => (await listApprovals('pending', { signal })).length, {
    intervalMs: BADGE_INTERVAL_MS,
    enabled,
    pauseWhenHidden: false,
    errorFallback: '',
  });
  useEffect(() => onAppEvent('approvals:changed', refresh), [refresh]);
  return enabled ? data : null;
}
