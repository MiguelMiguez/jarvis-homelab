import { Brain, Plus, Trash2 } from 'lucide-react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { EmptyState } from '../../../components/EmptyState';
import type { SelectOption } from '../../../components/Select';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { PROFILE_LIMITS } from '../../../config/limits';
import type { MemoryCategory, MemoryDraft, UserMemory } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';
import { MEMORY_CATEGORY_BADGE, MEMORY_SOURCE_LABEL } from '../../../utils/labels';

const CATEGORY_OPTIONS: readonly SelectOption[] = [
  { value: 'general', label: 'General' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'routine', label: 'Rutina' },
  { value: 'fact', label: 'Dato personal' },
  { value: 'project', label: 'Proyecto' },
];

const isMemoryCategory = (value: string): value is MemoryCategory => value in MEMORY_CATEGORY_BADGE;

const COLUMNS: TableColumn<UserMemory>[] = [
  { field: 'content', headerName: 'Recuerdo', flex: 2, minWidth: 240, ellipsis: true, sortable: false },
  {
    field: 'category',
    headerName: 'Categoría',
    minWidth: 130,
    valueGetter: (row) => MEMORY_CATEGORY_BADGE[row.category].label,
    renderCell: (row) => {
      const badge = MEMORY_CATEGORY_BADGE[row.category];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'source', headerName: 'Origen', minWidth: 160, valueGetter: (row) => MEMORY_SOURCE_LABEL[row.source] },
  { field: 'updatedAt', headerName: 'Actualizado', minWidth: 170, mono: true, valueGetter: (row) => formatDateTime(row.updatedAt) },
];

interface MemoriesSectionProps {
  memories: readonly UserMemory[];
  draft: MemoryDraft;
  onDraftChange: <K extends keyof MemoryDraft>(field: K, value: MemoryDraft[K]) => void;
  adding: boolean;
  onAdd: () => void;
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
      kind: 'input',
      id: 'content',
      label: 'Nuevo recuerdo',
      maxLength: PROFILE_LIMITS.memoryContentMax,
      placeholder: 'Ej.: Prefiero películas en idioma original con subtítulos en español',
      value: draft.content,
      onChange: (value) => onDraftChange('content', value),
    },
  ];

  return (
    <Card
      title="Memoria persistente"
      subtitle="Hechos y preferencias que vos cargás o que JARVIS guarda cuando le pedís que recuerde algo."
      headingLevel={2}
    >
      <Stack>
        <DynamicForm
          ariaLabel="Agregar recuerdo"
          layout="inline"
          fields={fields}
          submit={{ label: 'Agregar', icon: Plus, loading: adding, disabled: !draft.content.trim() }}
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
            search={{ placeholder: 'Buscar recuerdo, categoría u origen…' }}
            emptyLabel="Sin recuerdos guardados"
            rowActions={[{ icon: Trash2, label: 'Eliminar recuerdo', tone: 'danger', onClick: onRequestDelete }]}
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
