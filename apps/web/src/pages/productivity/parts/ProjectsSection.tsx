import { Archive, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../../components/DynamicForm';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn, type TableRowAction } from '../../../components/Table';
import type { CreateProjectRequest, Project, UpdateProjectRequest } from '../../../interfaces';

const STATUS_BADGE = {
  active: { label: 'Activo', variant: 'success' as const },
  paused: { label: 'Pausado', variant: 'warning' as const },
  completed: { label: 'Completado', variant: 'accent' as const },
  archived: { label: 'Archivado', variant: 'neutral' as const },
};

interface ProjectsSectionProps {
  projects: Project[];
  saving: boolean;
  onCreate: (body: CreateProjectRequest) => Promise<boolean>;
  onUpdate: (id: string, body: UpdateProjectRequest) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

export const ProjectsSection = ({ projects, saving, onCreate, onUpdate, onDelete }: ProjectsSectionProps) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null);

  const fields: DynamicFormField[] = [
    { kind: 'input', id: 'project-name', label: 'Nombre', value: name, onChange: setName, required: true, maxLength: 120, width: 'fill' },
    { kind: 'input', id: 'project-desc', label: 'Descripción', value: description, onChange: setDescription, maxLength: 2000, width: 'full' },
  ];

  const handleSubmit = async () => {
    if (!name.trim()) return;
    const ok = await onCreate({ name: name.trim(), description: description.trim() || undefined });
    if (ok) {
      setName('');
      setDescription('');
    }
  };

  const columns: TableColumn<Project>[] = [
    { field: 'name', headerName: 'Proyecto', flex: 1.3, minWidth: 160, ellipsis: true },
    { field: 'description', headerName: 'Descripción', flex: 1.5, minWidth: 180, ellipsis: true, hideBelow: 'sm' },
    {
      field: 'status',
      headerName: 'Estado',
      minWidth: 120,
      renderCell: (row) => {
        const b = STATUS_BADGE[row.status];
        return <StatusBadge size="sm" dot label={b.label} variant={b.variant} />;
      },
    },
    { field: 'openTaskCount', headerName: 'Tareas abiertas', minWidth: 110, align: 'right', mono: true },
    { field: 'noteCount', headerName: 'Notas', minWidth: 80, align: 'right', mono: true },
  ];

  const rowActions: TableRowAction<Project>[] = [
    {
      icon: Archive,
      label: 'Archivar / activar',
      onClick: (row) => void onUpdate(row.id, { status: row.status === 'archived' ? 'active' : 'archived' }),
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
      <Card title="Nuevo proyecto" headingLevel={2}>
        <DynamicForm
          ariaLabel="Crear proyecto"
          fields={fields}
          submit={{ label: 'Crear proyecto', icon: Plus, loading: saving, disabled: !name.trim() }}
          onSubmit={() => void handleSubmit()}
        />
      </Card>

      <Card title="Proyectos" headingLevel={2}>
        <Table
          ariaLabel="Proyectos personales"
          rows={projects}
          columns={columns}
          getRowId={(r) => r.id}
          rowActions={rowActions}
          density="compact"
          pageSizeOptions={[10, 25]}
          emptyLabel="Todavía no creaste proyectos"
        />
      </Card>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Eliminar proyecto"
        message={
          confirmDelete
            ? `¿Eliminar «${confirmDelete.name}»? Sus tareas y notas quedarán sin proyecto.`
            : ''
        }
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
