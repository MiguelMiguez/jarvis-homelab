import { Bell, Check, Plus, Trash2 } from 'lucide-react';
import { Card } from '../../../components/Card';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { EmptyState } from '../../../components/EmptyState';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { PROFILE_LIMITS } from '../../../config/limits';
import type { Reminder, ReminderDraft } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';

const COLUMNS: TableColumn<Reminder>[] = [
  { field: 'title', headerName: 'Recordatorio', flex: 1, minWidth: 200, ellipsis: true },
  { field: 'notes', headerName: 'Notas', flex: 1, minWidth: 180, ellipsis: true, sortable: false, valueGetter: (row) => row.notes ?? '—' },
  { field: 'dueAt', headerName: 'Para', minWidth: 170, mono: true, valueGetter: (row) => formatDateTime(row.dueAt) },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 120,
    sortable: false,
    renderCell: () => <StatusBadge size="sm" label="Pendiente" variant="warning" />,
  },
];

interface RemindersSectionProps {
  reminders: readonly Reminder[];
  draft: ReminderDraft;
  onDraftChange: (field: keyof ReminderDraft, value: string) => void;
  adding: boolean;
  onAdd: () => void;
  /** Reminder whose completion is in flight (its action is disabled). */
  completingId: string | null;
  onComplete: (reminder: Reminder) => void;
  /** Reminder whose deletion is in flight (its action is disabled). */
  deletingId: string | null;
  onDelete: (reminder: Reminder) => void;
}

export const RemindersSection = ({
  reminders,
  draft,
  onDraftChange,
  adding,
  onAdd,
  completingId,
  onComplete,
  deletingId,
  onDelete,
}: RemindersSectionProps) => {
  const fields: DynamicFormField[] = [
    {
      kind: 'input',
      id: 'title',
      label: 'Recordatorio',
      maxLength: PROFILE_LIMITS.reminderTitleMax,
      placeholder: 'Ej.: Correr memtest86+ en el servidor',
      value: draft.title,
      onChange: (value) => onDraftChange('title', value),
    },
    {
      kind: 'input',
      id: 'dueAt',
      label: 'Fecha y hora',
      type: 'datetime-local',
      width: 'md',
      value: draft.dueAt,
      onChange: (value) => onDraftChange('dueAt', value),
    },
  ];

  return (
    <Card title="Recordatorios pendientes" subtitle="También podés crearlos y completarlos conversando con JARVIS." headingLevel={2}>
      <Stack>
        <DynamicForm
          ariaLabel="Crear recordatorio"
          layout="inline"
          fields={fields}
          submit={{ label: 'Crear', icon: Plus, loading: adding, disabled: !draft.title.trim() || !draft.dueAt }}
          onSubmit={onAdd}
        />
        {reminders.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="No tenés recordatorios pendientes"
            description="Creá uno arriba o pedile a JARVIS en el chat que te recuerde algo."
          />
        ) : (
          <Table
            ariaLabel="Recordatorios pendientes"
            rows={reminders}
            columns={COLUMNS}
            pageSizeOptions={[10, 25, 50]}
            search={{ placeholder: 'Buscar recordatorio…' }}
            emptyLabel="No tenés recordatorios pendientes"
            rowActions={[
              {
                icon: Check,
                label: 'Marcar como completado',
                onClick: onComplete,
                disabled: (row) => (completingId !== null && row.id === completingId) || deletingId === row.id,
              },
              {
                icon: Trash2,
                label: 'Eliminar',
                tone: 'danger',
                onClick: onDelete,
                disabled: (row) => (deletingId !== null && row.id === deletingId) || completingId === row.id,
              },
            ]}
          />
        )}
      </Stack>
    </Card>
  );
};
