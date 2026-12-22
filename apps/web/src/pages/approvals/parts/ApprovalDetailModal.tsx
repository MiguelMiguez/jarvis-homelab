import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { ErrorState } from '../../../components/ErrorState';
import { FormField } from '../../../components/FormField';
import { JsonViewer } from '../../../components/JsonViewer';
import { KeyValueList } from '../../../components/KeyValueList';
import { Loader } from '../../../components/Loader';
import { Modal } from '../../../components/Modal';
import { StatusBadge } from '../../../components/StatusBadge';
import { TextArea } from '../../../components/TextArea';
import { useApprovalDetail } from '../../../hooks/approvals/useApprovals';
import { useNow } from '../../../hooks/useNow';
import { APPROVAL_NOTE_MAX_LENGTH, type ApprovalDetail, type ApproveResult } from '../../../interfaces';
import { formatDateTime, formatRelative } from '../../../utils/format';
import { APPROVAL_STATUS_BADGE, INVOCATION_SOURCE_LABEL, RISK_BADGE } from '../../../utils/labels';

interface DecisionHandlers {
  busy: 'approve' | 'reject' | null;
  error: string | null;
  onApprove: (detail: ApprovalDetail, note: string) => Promise<ApproveResult | null>;
  onReject: (detail: ApprovalDetail, note: string) => Promise<boolean>;
}

interface ApprovalDetailModalProps extends DecisionHandlers {
  approvalId: string | null;
  onClose: () => void;
}

interface DetailBodyProps extends DecisionHandlers {
  approvalId: string;
  onClose: () => void;
}

const DetailBody = ({ approvalId, busy, error, onApprove, onReject, onClose }: DetailBodyProps) => {
  const detail = useApprovalDetail(approvalId);
  const now = useNow();
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [result, setResult] = useState<ApproveResult | null>(null);

  if (detail.loading && !detail.data) return <Loader label="Cargando aprobación…" />;
  if (!detail.data) return <ErrorState size="sm" message={detail.error ?? 'Sin datos'} onRetry={detail.reload} />;

  const data = detail.data;
  const status = APPROVAL_STATUS_BADGE[data.status];
  const risk = RISK_BADGE[data.invocation.riskLevel];
  const isPending = data.status === 'pending' && data.confirmation !== null;
  const expired = now !== null && Date.parse(data.expiresAt) <= now;

  const decide = async () => {
    const action = confirm;
    setConfirm(null);
    if (action === 'approve') {
      const response = await onApprove(data, note);
      if (response) setResult(response);
      detail.reload();
    } else if (action === 'reject') {
      if (await onReject(data, note)) onClose();
    }
  };

  return (
    <div className="approvals-page__detail">
      {data.invocation.source === 'llm' && (
        <Banner variant="warning" title="Propuesta por un modelo">
          Revisá los argumentos: el LLM nunca autoriza acciones, la decisión es tuya.
        </Banner>
      )}
      <KeyValueList
        columns={3}
        items={[
          { label: 'Herramienta', value: data.invocation.toolId, mono: true },
          { label: 'Estado', value: <StatusBadge size="sm" label={status.label} variant={status.variant} /> },
          { label: 'Riesgo', value: <StatusBadge size="sm" label={risk.label} variant={risk.variant} /> },
          { label: 'Origen', value: INVOCATION_SOURCE_LABEL[data.invocation.source] },
          { label: 'Solicitada', value: formatDateTime(data.createdAt) },
          {
            label: 'Vence',
            value: (
              <time dateTime={data.expiresAt} title={formatDateTime(data.expiresAt)}>
                {formatRelative(data.expiresAt)}
              </time>
            ),
          },
          { label: 'Solicitante', value: data.invocation.requestedById, mono: true },
          { label: 'Decidida', value: data.decidedAt ? formatDateTime(data.decidedAt) : '—' },
          { label: 'Decidió', value: data.decidedById ?? '—', mono: true },
          ...(data.decisionNote ? [{ label: 'Nota', value: data.decisionNote, fullWidth: true }] : []),
        ]}
      />
      <JsonViewer title="Argumentos" label="Argumentos de la acción" value={data.invocation.arguments} maxHeight="sm" />

      {result && (
        <>
          <Banner variant="success" title="Aprobada y ejecutada" />
          <JsonViewer title="Resultado" label="Resultado de la acción" value={result.result ?? null} maxHeight="sm" />
        </>
      )}
      {error && <Banner variant="danger">{error}</Banner>}

      {isPending && !result && (
        <>
          {expired && <Banner variant="warning">El plazo venció: la API rechazará la aprobación.</Banner>}
          <FormField label="Nota (opcional)" hint={`Hasta ${APPROVAL_NOTE_MAX_LENGTH} caracteres; queda en la auditoría.`}>
            {(control) => (
              <TextArea
                {...control}
                rows={2}
                maxLength={APPROVAL_NOTE_MAX_LENGTH}
                value={note}
                disabled={busy !== null}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </FormField>
          <div className="approvals-page__decision">
            <Button variant="secondary" icon={X} onClick={() => setConfirm('reject')} loading={busy === 'reject'} disabled={busy !== null}>
              Rechazar
            </Button>
            <Button variant="danger" icon={Check} onClick={() => setConfirm('approve')} loading={busy === 'approve'} disabled={busy !== null}>
              Aprobar y ejecutar
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'approve' ? `Aprobar ${data.invocation.toolId}` : `Rechazar ${data.invocation.toolId}`}
        message={
          confirm === 'approve'
            ? 'La acción se ejecutará en el servidor ahora. Puede pedirse tu contraseña (re-autenticación de 5 minutos).'
            : 'La acción no se ejecutará. La decisión queda auditada.'
        }
        confirmLabel={confirm === 'approve' ? 'Aprobar y ejecutar' : 'Rechazar'}
        variant={confirm === 'approve' ? 'danger' : 'default'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void decide()}
      />
    </div>
  );
};

export const ApprovalDetailModal = ({ approvalId, onClose, ...handlers }: ApprovalDetailModalProps) => (
  <Modal open={approvalId !== null} onClose={onClose} title="Detalle de aprobación" size="lg" dismissible={handlers.busy === null}>
    {approvalId && <DetailBody key={approvalId} approvalId={approvalId} onClose={onClose} {...handlers} />}
  </Modal>
);
