import { Archive, Brain, Plus, Trash2 } from 'lucide-react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { EmptyState } from '../../../components/EmptyState';
import type { SelectOption } from '../../../components/Select';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { PROFILE_LIMITS } from '../../../config/limits';
import type { MemoryCategory, MemoryDraft, MemoryKind, UserMemory } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';
import { MEMORY_CATEGORY_BADGE, MEMORY_KIND_BADGE, MEMORY_SOURCE_LABEL, MEMORY_STATUS_BADGE } from '../../../utils/labels';

const CATEGORY_OPTIONS: readonly SelectOption[] = [
  { value: 'general', label: 'General' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'routine', label: 'Rutina' },
  { value: 'fact', label: 'Dato personal' },
  { value: 'project', label: 'Proyecto' },
  { value: 'decision', label: 'Decisión técnica' },
];

const KIND_OPTIONS: readonly SelectOption[] = [
  { value: 'fact', label: 'Hecho confirmado' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'decision', label: 'Decisión tomada' },
  { value: 'hypothesis', label: 'Hipótesis' },
];

const isMemoryCategory = (value: string): value is MemoryCategory => value in MEMORY_CATEGORY_BADGE;
const isMemoryKind = (value: string): value is MemoryKind => value in MEMORY_KIND_BADGE;

const COLUMNS: TableColumn<UserMemory>[] = [
  { field: 'content', headerName: 'Recuerdo', flex: 2, minWidth: 240, ellipsis: true, sortable: false },
  {
    field: 'category',
    headerName: 'Categoría',
    minWidth: 120,
    valueGetter: (row) => MEMORY_CATEGORY_BADGE[row.category].label,
    renderCell: (row) => {
      const badge = MEMORY_CATEGORY_BADGE[row.category];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'kind',
    headerName: 'Tipo',
    minWidth: 120,
    valueGetter: (row) => MEMORY_KIND_BADGE[row.kind].label,
    renderCell: (row) => {
      const badge = MEMORY_KIND_BADGE[row.kind];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'project',
    headerName: 'Proyecto',
    minWidth: 130,
    valueGetter: (row) => row.project ?? '—',
  },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 130,
    valueGetter: (row) => MEMORY_STATUS_BADGE[row.status].label,
    renderCell: (row) => {
      const badge = MEMORY_STATUS_BADGE[row.status];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'source', headerName: 'Origen', minWidth: 150, valueGetter: (row) => MEMORY_SOURCE_LABEL[row.source] },
  { field: 'updatedAt', headerName: 'Actualizado', minWidth: 165, mono: true, valueGetter: (row) => formatDateTime(row.updatedAt) },
];

interface MemoriesSectionProps {
  memories: readonly UserMemory[];
  draft: MemoryDraft;
  onDraftChange: <K extends keyof MemoryDraft>(field: K, value: MemoryDraft[K]) => void;
  adding: boolean;
  onAdd: () => void;
  togglingId: string | null;
  onToggleOutdated: (memory: UserMemory) => void;
  /** Memory awaiting delete confirmation. */
  pendingDelete: UserMemory | null;
  deleting: boolean;
  onRequestDelete: (memory: UserMemory) => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

export const MemoriesSection = ({
  memories,
  draft,
  onDraftChange,
  adding,
  onAdd,
  togglingId,
  onToggleOutdated,
  pendingDelete,
  deleting,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: MemoriesSectionProps) => {
  const fields: DynamicFormField[] = [
    {
      kind: 'select',
      id: 'category',
      label: 'Categoría',
      width: 'sm',
      options: CATEGORY_OPTIONS,
      value: draft.category,
      onChange: (value) => {
        if (isMemoryCategory(value)) onDraftChange('category', value);
      },
    },
    {
      kind: 'select',
      id: 'kind',
      label: 'Tipo',
      width: 'sm',
      options: KIND_OPTIONS,
      value: draft.kind,
      onChange: (value) => {
        if (isMemoryKind(value)) onDraftChange('kind', value);
      },
    },
    {
      kind: 'input',
      id: 'project',
      label: 'Proyecto (opcional)',
      width: 'sm',
      maxLength: PROFILE_LIMITS.memoryProjectMax,
      placeholder: 'Ej.: jarvis-homelab',
      value: draft.project,
      onChange: (value) => onDraftChange('project', value),
    },
    {
      kind: 'input',
      id: 'content',
      label: 'Nuevo recuerdo',
      width: 'full',
      maxLength: PROFILE_LIMITS.memoryContentMax,
      placeholder: 'Ej.: Elegimos pgvector sobre PostgreSQL 17 para evitar levantar un motor vectorial extra',
      value: draft.content,
      onChange: (value) => onDraftChange('content', value),
    },
  ];

  return (
    <Card
      title="Memoria persistente"
      subtitle="Hechos, preferencias, decisiones e hipótesis con procedencia y búsqueda híbrida selectiva."
      headingLevel={2}
    >
      <Stack>
        <DynamicForm
          ariaLabel="Agregar recuerdo"
          layout="stacked"
          fields={fields}
          submit={{ label: 'Agregar recuerdo', icon: Plus, loading: adding, disabled: !draft.content.trim() }}
          onSubmit={onAdd}
        />
        {memories.length === 0 ? (
          <EmptyState
            icon={Brain}
            title="Sin recuerdos guardados"
            description="Agregá recuerdos arriba o pedile a JARVIS en el chat que recuerde algo sobre vos."
          />
        ) : (
          <Table
            ariaLabel="Recuerdos guardados"
            rows={memories}
            columns={COLUMNS}
            pageSizeOptions={[10, 25, 50]}
            search={{ placeholder: 'Buscar recuerdo, proyecto, categoría u origen…' }}
            emptyLabel="Sin recuerdos guardados"
            rowActions={[
              {
                icon: Archive,
                label: 'Alternar activo / desactualizado',
                disabled: (row) => togglingId === row.id,
                onClick: onToggleOutdated,
              },
              { icon: Trash2, label: 'Eliminar recuerdo', tone: 'danger', onClick: onRequestDelete },
            ]}
          />
        )}
      </Stack>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Eliminar recuerdo"
        message={pendingDelete ? `JARVIS dejará de usar: “${pendingDelete.content}”. Esta acción no se puede deshacer.` : undefined}
        confirmLabel="Eliminar"
        variant="danger"
        loading={deleting}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
    </Card>
  );
};
