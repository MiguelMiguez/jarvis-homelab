import { ErrorState } from '../../../components/ErrorState';
import { JsonViewer } from '../../../components/JsonViewer';
import { KeyValueList } from '../../../components/KeyValueList';
import { Loader } from '../../../components/Loader';
import { Modal } from '../../../components/Modal';
import { StatusBadge } from '../../../components/StatusBadge';
import { useToolInvocation } from '../../../hooks/tools/useTools';
import { formatDateTime, formatMs } from '../../../utils/format';
import { INVOCATION_SOURCE_LABEL, INVOCATION_STATUS_BADGE, RISK_BADGE } from '../../../utils/labels';
import { invocationDurationMs } from './invocationDuration';

interface InvocationDetailModalProps {
  invocationId: string | null;
  onClose: () => void;
}

/** GET /tools/invocations/:id — arguments and result rendered as JSON text. */
export const InvocationDetailModal = ({ invocationId, onClose }: InvocationDetailModalProps) => {
  const { data, loading, error, reload } = useToolInvocation(invocationId);

  const renderBody = () => {
    if (loading || (!data && !error)) return <Loader label="Cargando invocación…" />;
    if (error || !data) return <ErrorState size="sm" message={error ?? 'Sin datos'} onRetry={reload} />;
    const status = INVOCATION_STATUS_BADGE[data.status];
    const risk = RISK_BADGE[data.riskLevel];
    return (
      <div className="tools-page__detail">
        <KeyValueList
          columns={3}
          items={[
            { label: 'Herramienta', value: data.toolId, mono: true },
            { label: 'Estado', value: <StatusBadge size="sm" label={status.label} variant={status.variant} /> },
            { label: 'Riesgo', value: <StatusBadge size="sm" label={risk.label} variant={risk.variant} /> },
            { label: 'Origen', value: INVOCATION_SOURCE_LABEL[data.source] },
            { label: 'Creada', value: formatDateTime(data.createdAt) },
            { label: 'Duración', value: formatMs(invocationDurationMs(data)) },
            { label: 'Código de error', value: data.errorCode ?? '—', mono: true },
            { label: 'Solicitada por', value: data.requestedById, mono: true },
            { label: 'Conversación', value: data.conversationId ?? '—', mono: true },
            { label: 'ID', value: data.id, mono: true, fullWidth: true },
          ]}
        />
        <JsonViewer title="Argumentos" label="Argumentos de la invocación" value={data.arguments} maxHeight="sm" />
        <JsonViewer title="Resultado" label="Resultado de la invocación" value={data.result ?? null} />
      </div>
    );
  };

  return (
    <Modal open={invocationId !== null} onClose={onClose} title="Detalle de invocación" size="lg">
      {invocationId && renderBody()}
    </Modal>
  );
};
