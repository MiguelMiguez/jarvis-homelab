import { BookOpen, Plus, Trash2 } from 'lucide-react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { EmptyState } from '../../../components/EmptyState';
import type { SelectOption } from '../../../components/Select';
import { Stack } from '../../../components/Stack';
import { Table, type TableColumn } from '../../../components/Table';
import { PROFILE_LIMITS } from '../../../config/limits';
import type { KnowledgeDocumentSummary, KnowledgeDraft, KnowledgeSourceType } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';
import { KNOWLEDGE_SOURCE_LABEL } from '../../../utils/labels';

const SOURCE_TYPE_OPTIONS: readonly SelectOption[] = [
  { value: 'note', label: 'Nota técnica' },
  { value: 'project_doc', label: 'Doc. de proyecto' },
  { value: 'conversation_summary', label: 'Resumen de chat' },
];

const isSourceType = (value: string): value is KnowledgeSourceType => value in KNOWLEDGE_SOURCE_LABEL;

interface KnowledgeRow extends KnowledgeDocumentSummary {
  id: string;
}

const COLUMNS: TableColumn<KnowledgeRow>[] = [
  { field: 'title', headerName: 'Título', flex: 2, minWidth: 220, ellipsis: true },
  {
    field: 'sourceType',
    headerName: 'Tipo',
    minWidth: 140,
    valueGetter: (row) => KNOWLEDGE_SOURCE_LABEL[row.sourceType],
  },
  {
    field: 'project',
    headerName: 'Proyecto',
    minWidth: 130,
    valueGetter: (row) => row.project ?? '—',
  },
  { field: 'chunkCount', headerName: 'Fragmentos', minWidth: 110, mono: true },
  {
    field: 'updatedAt',
    headerName: 'Actualizado',
    minWidth: 165,
    mono: true,
    valueGetter: (row) => formatDateTime(row.updatedAt),
  },
];

interface KnowledgeSectionProps {
  documents: readonly KnowledgeDocumentSummary[];
  draft: KnowledgeDraft;
  onDraftChange: <K extends keyof KnowledgeDraft>(field: K, value: KnowledgeDraft[K]) => void;
  saving: boolean;
  onSave: () => void;
  pendingDelete: KnowledgeDocumentSummary | null;
  deleting: boolean;
  onRequestDelete: (doc: KnowledgeDocumentSummary) => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

export const KnowledgeSection = ({
  documents,
  draft,
  onDraftChange,
  saving,
  onSave,
  pendingDelete,
  deleting,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: KnowledgeSectionProps) => {
  const rows: KnowledgeRow[] = documents.map((doc) => ({ ...doc, id: `${doc.sourceType}:${doc.sourceKey}` }));

  const fields: DynamicFormField[] = [
    {
      kind: 'select',
      id: 'sourceType',
      label: 'Tipo',
      width: 'sm',
      options: SOURCE_TYPE_OPTIONS,
      value: draft.sourceType,
      onChange: (value) => {
        if (isSourceType(value)) onDraftChange('sourceType', value);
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
      id: 'title',
      label: 'Título del documento',
      width: 'fill',
      maxLength: PROFILE_LIMITS.knowledgeTitleMax,
      placeholder: 'Ej.: Decisiones de red y Caddy',
      value: draft.title,
      onChange: (value) => onDraftChange('title', value),
    },
    {
      kind: 'textarea',
      id: 'content',
      label: 'Contenido a indexar',
      width: 'full',
      rows: 5,
      maxLength: PROFILE_LIMITS.knowledgeContentMax,
      placeholder: 'Pegá notas técnicas, arquitectura o decisiones. Se fragmenta e indexa automáticamente para consultas locales.',
      value: draft.content,
      onChange: (value) => onDraftChange('content', value),
    },
  ];

  return (
    <Card
      title="Base de conocimiento (RAG local)"
      subtitle="Notas técnicas y documentación que JARVIS recupera automáticamente en tus chats locales cuando son relevantes."
      headingLevel={2}
    >
      <Stack>
        <DynamicForm
          ariaLabel="Indexar documento"
          layout="stacked"
          fields={fields}
          submit={{
            label: 'Indexar documento',
            icon: Plus,
            loading: saving,
            disabled: !draft.title.trim() || !draft.content.trim(),
          }}
          onSubmit={onSave}
        />
        {rows.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="Sin documentos indexados"
            description="Agregá notas o documentación de tus proyectos para que JARVIS las cite al responder."
          />
        ) : (
          <Table
            ariaLabel="Documentos indexados"
            rows={rows}
            columns={COLUMNS}
            pageSizeOptions={[10, 25, 50]}
            search={{ placeholder: 'Buscar por título o proyecto…' }}
            emptyLabel="Sin documentos indexados"
            rowActions={[
              {
                icon: Trash2,
                label: 'Eliminar documento',
                tone: 'danger',
                onClick: (row) => onRequestDelete(row),
              },
            ]}
          />
        )}
      </Stack>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Eliminar documento"
        message={
          pendingDelete
            ? `Se eliminarán todos los fragmentos indexados de “${pendingDelete.title}”. Esta acción no se puede deshacer.`
            : undefined
        }
        confirmLabel="Eliminar"
        variant="danger"
        loading={deleting}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
    </Card>
  );
};
