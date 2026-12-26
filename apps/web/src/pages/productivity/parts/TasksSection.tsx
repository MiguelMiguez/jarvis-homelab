import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn, type TableRowAction } from '../../../components/Table';
import type { CreateTaskRequest, Project, Task, TaskPriority, UpdateTaskRequest } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';

type TaskFilter = 'open' | 'done' | 'all';

const FILTER_OPTIONS: readonly { value: TaskFilter; label: string }[] = [
  { value: 'open', label: 'Abiertas' },
  { value: 'done', label: 'Completadas' },
  { value: 'all', label: 'Todas' },
];

const PRIORITY_OPTIONS: readonly { value: TaskPriority; label: string }[] = [
  { value: 'low', label: 'Baja' },
  { value: 'medium', label: 'Media' },
  { value: 'high', label: 'Alta' },
  { value: 'urgent', label: 'Urgente' },
];

const PRIORITY_BADGE = {
  urgent: { label: 'Urgente', variant: 'danger' as const },
  high: { label: 'Alta', variant: 'warning' as const },
  medium: { label: 'Media', variant: 'accent' as const },
  low: { label: 'Baja', variant: 'neutral' as const },
};

const STATUS_BADGE = {
  todo: { label: 'Pendiente', variant: 'neutral' as const },
  in_progress: { label: 'En curso', variant: 'accent' as const },
  done: { label: 'Hecha', variant: 'success' as const },
  cancelled: { label: 'Cancelada', variant: 'danger' as const },
};

interface TasksSectionProps {
  tasks: Task[];
  projects: Project[];
  saving: boolean;
  onCreate: (body: CreateTaskRequest) => Promise<boolean>;
  onUpdate: (id: string, body: UpdateTaskRequest) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

export const TasksSection = ({ tasks, projects, saving, onCreate, onUpdate, onDelete }: TasksSectionProps) => {
  const [filter, setFilter] = useState<TaskFilter>('open');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [projectId, setProjectId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueAt, setDueAt] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Task | null>(null);

  const visibleTasks = tasks.filter((t) => {
    if (filter === 'open') return t.status === 'todo' || t.status === 'in_progress';
    if (filter === 'done') return t.status === 'done';
    return true;
  });

  const fields: DynamicFormField[] = [
    { kind: 'input', id: 'task-title', label: 'Título', value: title, onChange: setTitle, required: true, maxLength: 200, width: 'fill' },
    {
      kind: 'select',
      id: 'task-project',
      label: 'Proyecto',
      value: projectId,
      onChange: setProjectId,
      options: [{ value: '', label: 'Sin proyecto' }, ...projects.map((p) => ({ value: p.id, label: p.name }))],
      width: 'md',
    },
    {
      kind: 'select',
      id: 'task-priority',
      label: 'Prioridad',
      value: priority,
      onChange: (v) => setPriority(v as TaskPriority),
      options: PRIORITY_OPTIONS,
      width: 'sm',
    },
    {
      kind: 'input',
      type: 'datetime-local',
      id: 'task-due',
      label: 'Vencimiento',
      value: dueAt,
      onChange: setDueAt,
      width: 'md',
    },
    { kind: 'input', id: 'task-notes', label: 'Notas', value: notes, onChange: setNotes, maxLength: 2000, width: 'full' },
  ];

  const handleSubmit = async () => {
    if (!title.trim()) return;
    const ok = await onCreate({
      title: title.trim(),
      notes: notes.trim() || undefined,
      projectId: projectId || undefined,
      priority,
      dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
    });
    if (ok) {
      setTitle('');
      setNotes('');
      setDueAt('');
    }
  };

  const columns: TableColumn<Task>[] = [
    { field: 'title', headerName: 'Tarea', flex: 1.5, minWidth: 180, ellipsis: true },
    { field: 'projectName', headerName: 'Proyecto', minWidth: 120, hideBelow: 'sm', valueGetter: (r) => r.projectName ?? '—' },
    {
      field: 'priority',
      headerName: 'Prioridad',
      minWidth: 105,
      renderCell: (row) => {
        const b = PRIORITY_BADGE[row.priority];
        return <StatusBadge size="sm" label={b.label} variant={b.variant} />;
      },
    },
    {
      field: 'status',
      headerName: 'Estado',
      minWidth: 115,
      renderCell: (row) => {
        const b = STATUS_BADGE[row.status];
        return <StatusBadge size="sm" dot label={b.label} variant={b.variant} />;
      },
    },
    {
      field: 'dueAt',
      headerName: 'Vence',
      minWidth: 145,
      mono: true,
      hideBelow: 'sm',
      valueGetter: (row) => (row.dueAt ? formatDateTime(new Date(row.dueAt)) : '—'),
    },
  ];

  const rowActions: TableRowAction<Task>[] = [
    {
      icon: filter === 'done' ? RotateCcw : Check,
      label: filter === 'done' ? 'Reabrir' : 'Alternar hecha',
      onClick: (row) => void onUpdate(row.id, { status: row.status === 'done' ? 'todo' : 'done' }),
    },
    {
      icon: Trash2,
      label: 'Eliminar',
      tone: 'danger',
      onClick: (row) => setConfirmDelete(row),
    },
  ];

  return (
    <Stack gap="lg">
      <Card title="Nueva tarea" headingLevel={2}>
        <DynamicForm
          ariaLabel="Crear tarea"
          fields={fields}
          submit={{ label: 'Agregar tarea', icon: Plus, loading: saving, disabled: !title.trim() }}
          onSubmit={() => void handleSubmit()}
        />
      </Card>

      <Card title="Mis tareas" headingLevel={2}>
        <Table
          ariaLabel="Tareas personales"
          rows={visibleTasks}
          columns={columns}
          getRowId={(r) => r.id}
          rowActions={rowActions}
          density="compact"
          pageSizeOptions={[10, 25]}
          search={{ placeholder: 'Buscar tareas…', ariaLabel: 'Buscar tareas' }}
          headerActions={
            <SegmentedControl legend="Filtrar tareas" size="sm" options={FILTER_OPTIONS} value={filter} onChange={setFilter} />
          }
          emptyLabel="No hay tareas en esta vista"
        />
      </Card>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Eliminar tarea"
        message={confirmDelete ? `¿Eliminar «${confirmDelete.title}»?` : ''}
        confirmLabel="Eliminar"
        variant="danger"
        loading={saving}
        onConfirm={() => {
          if (confirmDelete) void onDelete(confirmDelete.id).then(() => setConfirmDelete(null));
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </Stack>
  );
};
