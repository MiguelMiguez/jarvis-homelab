import { JsonViewer } from '../../../components/JsonViewer';
import { KeyValueList } from '../../../components/KeyValueList';
import { Modal } from '../../../components/Modal';
import { StatusBadge } from '../../../components/StatusBadge';
import type { AuditEvent } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';
import { AUDIT_OUTCOME_BADGE } from '../../../utils/labels';

interface AuditEventModalProps {
  event: AuditEvent | null;
  onClose: () => void;
}

/** Full event; metadata is already sanitized server-side and shown as JSON text. */
export const AuditEventModal = ({ event, onClose }: AuditEventModalProps) => (
  <Modal open={event !== null} onClose={onClose} title={event ? event.action : 'Evento'} description="Evento de auditoría (append-only)" size="lg">
    {event && (
      <div className="audit-page__detail">
        <KeyValueList
          columns={3}
          items={[
            { label: 'Fecha', value: formatDateTime(event.occurredAt) },
            {
              label: 'Resultado',
              value: (
                <StatusBadge size="sm" label={AUDIT_OUTCOME_BADGE[event.outcome].label} variant={AUDIT_OUTCOME_BADGE[event.outcome].variant} />
              ),
            },
            { label: 'Actor', value: event.actorType === 'system' ? 'Sistema' : 'Usuario' },
            { label: 'Usuario', value: event.actorUserId ?? '—', mono: true },
            { label: 'Objetivo', value: event.targetType ? `${event.targetType}` : '—' },
            { label: 'ID objetivo', value: event.targetId ?? '—', mono: true },
            { label: 'IP', value: event.ipAddress ?? '—', mono: true },
            { label: 'Request ID', value: event.requestId ?? '—', mono: true },
            { label: 'ID', value: event.id, mono: true },
          ]}
        />
        <JsonViewer title="Metadata" label="Metadata del evento" value={event.metadata} wrap />
      </div>
    )}
  </Modal>
);
