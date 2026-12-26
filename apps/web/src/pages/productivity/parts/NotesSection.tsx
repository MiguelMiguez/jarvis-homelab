import { Eye, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { MarkdownContent } from '../../../components/MarkdownContent';
import { Modal } from '../../../components/Modal';
import { Stack } from '../../../components/Stack';
import { Table, type TableColumn, type TableRowAction } from '../../../components/Table';
import type { CreateNoteRequest, Note, Project } from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';
import { parseMessageMarkdown } from '../../../utils/markdown';

interface NotesSectionProps {
  notes: Note[];
  projects: Project[];
  saving: boolean;
  onCreate: (body: CreateNoteRequest) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

export const NotesSection = ({ notes, projects, saving, onCreate, onDelete }: NotesSectionProps) => {
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [content, setContent] = useState('');
  const [previewNote, setPreviewNote] = useState<Note | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Note | null>(null);

  const fields: DynamicFormField[] = [
    { kind: 'input', id: 'note-title', label: 'Título', value: title, onChange: setTitle, required: true, maxLength: 200, width: 'fill' },
    {
      kind: 'select',
      id: 'note-project',
      label: 'Proyecto',
      value: projectId,
      onChange: setProjectId,
      options: [{ value: '', label: 'Sin proyecto' }, ...projects.map((p) => ({ value: p.id, label: p.name }))],
      width: 'md',
    },
    {
      kind: 'input',
      id: 'note-tags',
      label: 'Etiquetas (coma)',
      value: tagsRaw,
      onChange: setTagsRaw,
      placeholder: 'homelab, ideas',
      width: 'md',
    },
    {
      kind: 'textarea',
      id: 'note-content',
      label: 'Contenido (Markdown)',
      value: content,
      onChange: setContent,
      required: true,
      rows: 5,
      maxLength: 32_000,
      width: 'full',
    },
  ];

  const handleSubmit = async () => {
    if (!title.trim() || !content.trim()) return;
    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10);
    const ok = await onCreate({
      title: title.trim(),
      content: content.trim(),
      projectId: projectId || undefined,
      tags,
    });
    if (ok) {
      setTitle('');
      setTagsRaw('');
      setContent('');
    }
  };

  const columns: TableColumn<Note>[] = [
    { field: 'title', headerName: 'Título', flex: 1.5, minWidth: 180, ellipsis: true },
    { field: 'projectName', headerName: 'Proyecto', minWidth: 120, hideBelow: 'sm', valueGetter: (r) => r.projectName ?? '—' },
    {
      field: 'tags',
      headerName: 'Etiquetas',
      minWidth: 140,
      hideBelow: 'sm',
      valueGetter: (r) => (r.tags.length > 0 ? r.tags.join(', ') : '—'),
    },
    {
      field: 'updatedAt',
      headerName: 'Actualizada',
      minWidth: 145,
      mono: true,
      hideBelow: 'sm',
      valueGetter: (r) => formatDateTime(new Date(r.updatedAt)),
    },
  ];

  const rowActions: TableRowAction<Note>[] = [
    { icon: Eye, label: 'Ver nota', onClick: (row) => setPreviewNote(row) },
    { icon: Trash2, label: 'Eliminar', tone: 'danger', onClick: (row) => setConfirmDelete(row) },
  ];

  return (
    <Stack gap="lg">
      <Card
        title="Nueva nota"
        subtitle="Se indexa automáticamente en el RAG local para usarla en chat y voz."
        headingLevel={2}
      >
        <DynamicForm
          ariaLabel="Crear nota"
          fields={fields}
          submit={{ label: 'Guardar nota', icon: Plus, loading: saving, disabled: !title.trim() || !content.trim() }}
          onSubmit={() => void handleSubmit()}
        />
      </Card>

      <Card title="Notas guardadas" headingLevel={2}>
        <Table
          ariaLabel="Notas personales"
          rows={notes}
          columns={columns}
          getRowId={(r) => r.id}
          rowActions={rowActions}
          density="compact"
          pageSizeOptions={[10, 25]}
          search={{ placeholder: 'Buscar notas…', ariaLabel: 'Buscar notas' }}
          emptyLabel="Todavía no guardaste notas"
        />
      </Card>

      <Modal
        open={previewNote !== null}
        onClose={() => setPreviewNote(null)}
        size="lg"
        title={previewNote?.title ?? 'Nota'}
        description={previewNote?.projectName ? `Proyecto: ${previewNote.projectName}` : undefined}
      >
        {previewNote && <MarkdownContent blocks={parseMessageMarkdown(previewNote.content)} />}
      </Modal>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Eliminar nota"
        message={confirmDelete ? `¿Eliminar «${confirmDelete.title}»? También se quitará del RAG local.` : ''}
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
