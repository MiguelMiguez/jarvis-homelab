import { Network, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../../components/Button';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Loader } from '../../../components/Loader';
import { Modal } from '../../../components/Modal';
import { Select } from '../../../components/Select';
import { TextArea } from '../../../components/TextArea';
import type {
  AutomationActionType,
  KnowledgeSourceType,
  MemoryCategory,
  MemoryKind,
  MemoryStatus,
  Project,
  ProjectStatus,
  ReminderStatus,
  TaskPriority,
  TaskStatus,
} from '../../../interfaces';
import {
  buildGraphFocusUrlFromRecord,
  columnOptionsForKind,
  KIND_SINGULAR,
  type KanbanEntityKind,
  type KanbanRecord,
} from '../kanbanMappers';

interface EntityEditorModalProps {
  open: boolean;
  kind: KanbanEntityKind;
  record: KanbanRecord | null;
  initialColumnId?: string;
  projects: readonly Project[];
  saving: boolean;
  onClose: () => void;
  onSave: (kind: KanbanEntityKind, existing: KanbanRecord | null, payload: Record<string, unknown>) => Promise<boolean>;
  onDelete: (record: KanbanRecord) => Promise<boolean>;
  onLoadKnowledgeContent: (sourceType: KnowledgeSourceType, sourceKey: string) => Promise<string>;
  onNavigateToGraph: (url: string) => void;
}

const PRIORITY_OPTIONS: { value: TaskPriority; label: string }[] = [
  { value: 'low', label: 'Baja' },
  { value: 'medium', label: 'Media' },
  { value: 'high', label: 'Alta' },
  { value: 'urgent', label: 'Urgente' },
];

const MEMORY_CATEGORY_OPTIONS: { value: MemoryCategory; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'routine', label: 'Rutina' },
  { value: 'fact', label: 'Hecho' },
  { value: 'project', label: 'Proyecto' },
  { value: 'decision', label: 'Decisión' },
];

const MEMORY_KIND_OPTIONS: { value: MemoryKind; label: string }[] = [
  { value: 'fact', label: 'Hecho' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'decision', label: 'Decisión' },
  { value: 'hypothesis', label: 'Hipótesis' },
];

const ACTION_TYPE_OPTIONS: { value: AutomationActionType; label: string }[] = [
  { value: 'assistant_prompt', label: 'Prompt con asistente (IA + herramientas)' },
  { value: 'notify_digest', label: 'Resumen matutino' },
  { value: 'notify_message', label: 'Mensaje fijo (ntfy)' },
  { value: 'homelab_health_report', label: 'Salud del homelab' },
  { value: 'endpoints_health_report', label: 'Estado de endpoints' },
  { value: 'productivity_agenda', label: 'Agenda de productividad' },
];

function toDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoOrNull(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function initialDraftFor(kind: KanbanEntityKind, record: KanbanRecord | null, initialColumnId?: string) {
  const fallbackStatus = initialColumnId ?? columnOptionsForKind(kind)[0]?.value ?? '';
  if (!record) {
    return {
      title: '',
      body: '',
      status: fallbackStatus,
      projectId: '',
      projectName: '',
      tagsText: '',
      priority: 'medium' as TaskPriority,
      dueAt: kind === 'reminder' ? toDatetimeLocal(new Date(Date.now() + 3600_000).toISOString()) : '',
      memoryCategory: 'general' as MemoryCategory,
      memoryKind: 'fact' as MemoryKind,
      knowledgeSourceKey: '',
      scheduleHour: '8',
      scheduleMinute: '0',
      actionType: 'assistant_prompt' as AutomationActionType,
      actionPrompt: '',
      respectQuietHours: 'true',
    };
  }

  switch (record.kind) {
    case 'project':
      return {
        title: record.data.name,
        body: record.data.description,
        status: record.data.status,
        projectId: '',
        projectName: '',
        tagsText: '',
        priority: 'medium' as TaskPriority,
        dueAt: '',
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: '',
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'task':
      return {
        title: record.data.title,
        body: record.data.notes ?? '',
        status: record.data.status,
        projectId: record.data.projectId ?? '',
        projectName: '',
        tagsText: '',
        priority: record.data.priority,
        dueAt: toDatetimeLocal(record.data.dueAt),
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: '',
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'note':
      return {
        title: record.data.title,
        body: record.data.content,
        status: record.data.pinned ? 'pinned' : 'general',
        projectId: record.data.projectId ?? '',
        projectName: '',
        tagsText: record.data.tags.join(', '),
        priority: 'medium' as TaskPriority,
        dueAt: '',
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: '',
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'memory':
      return {
        title: '',
        body: record.data.content,
        status: record.data.status,
        projectId: '',
        projectName: record.data.project ?? '',
        tagsText: '',
        priority: 'medium' as TaskPriority,
        dueAt: '',
        memoryCategory: record.data.category,
        memoryKind: record.data.kind,
        knowledgeSourceKey: '',
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'knowledge':
      return {
        title: record.data.title,
        body: '',
        status: record.data.sourceType,
        projectId: '',
        projectName: record.data.project ?? '',
        tagsText: '',
        priority: 'medium' as TaskPriority,
        dueAt: '',
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: record.data.sourceKey,
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'reminder':
      return {
        title: record.data.title,
        body: record.data.notes ?? '',
        status: record.data.status,
        projectId: '',
        projectName: '',
        tagsText: '',
        priority: 'medium' as TaskPriority,
        dueAt: toDatetimeLocal(record.data.dueAt),
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: '',
        scheduleHour: '8',
        scheduleMinute: '0',
        actionType: 'assistant_prompt' as AutomationActionType,
        actionPrompt: '',
        respectQuietHours: 'true',
      };
    case 'automation':
      return {
        title: record.data.name,
        body: record.data.description,
        status: record.data.enabled ? 'enabled' : 'paused',
        projectId: '',
        projectName: '',
        tagsText: '',
        priority: 'medium' as TaskPriority,
        dueAt: '',
        memoryCategory: 'general' as MemoryCategory,
        memoryKind: 'fact' as MemoryKind,
        knowledgeSourceKey: '',
        scheduleHour: String(record.data.scheduleHour),
        scheduleMinute: String(record.data.scheduleMinute),
        actionType: record.data.actionType,
        actionPrompt: String(record.data.actionConfig.prompt ?? record.data.actionConfig.message ?? ''),
        respectQuietHours: record.data.respectQuietHours ? 'true' : 'false',
      };
  }
}

export const EntityEditorModal = ({
  open,
  kind,
  record,
  initialColumnId,
  projects,
  saving,
  onClose,
  onSave,
  onDelete,
  onLoadKnowledgeContent,
  onNavigateToGraph,
}: EntityEditorModalProps) => {
  const initial = initialDraftFor(kind, record, initialColumnId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [loadingDoc, setLoadingDoc] = useState(() => open && record?.kind === 'knowledge');
  const [validationError, setValidationError] = useState<string | null>(null);

  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [status, setStatus] = useState(initial.status);
  const [projectId, setProjectId] = useState(initial.projectId);
  const [projectName, setProjectName] = useState(initial.projectName);
  const [tagsText, setTagsText] = useState(initial.tagsText);
  const [priority, setPriority] = useState<TaskPriority>(initial.priority);
  const [dueAt, setDueAt] = useState(initial.dueAt);
  const [memoryCategory, setMemoryCategory] = useState<MemoryCategory>(initial.memoryCategory);
  const [memoryKind, setMemoryKind] = useState<MemoryKind>(initial.memoryKind);
  const knowledgeSourceKey = initial.knowledgeSourceKey;
  const [scheduleHour, setScheduleHour] = useState(initial.scheduleHour);
  const [scheduleMinute, setScheduleMinute] = useState(initial.scheduleMinute);
  const [actionType, setActionType] = useState<AutomationActionType>(initial.actionType);
  const [actionPrompt, setActionPrompt] = useState(initial.actionPrompt);
  const [respectQuietHours, setRespectQuietHours] = useState(initial.respectQuietHours);

  useEffect(() => {
    if (!open || record?.kind !== 'knowledge') return;
    let cancelled = false;
    onLoadKnowledgeContent(record.data.sourceType, record.data.sourceKey)
      .then((content) => {
        if (!cancelled) setBody(content);
      })
      .catch(() => {
        if (!cancelled) setValidationError('No se pudo cargar el contenido completo del documento RAG.');
      })
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, record, onLoadKnowledgeContent]);

  const projectOptions = [
    { value: '', label: 'Sin proyecto' },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

  const handleSubmit = async () => {
    setValidationError(null);
    let payload: Record<string, unknown> = {};

    switch (kind) {
      case 'project': {
        if (!title.trim()) {
          setValidationError('El nombre del proyecto es obligatorio.');
          return;
        }
        payload = {
          name: title.trim(),
          description: body.trim(),
          status: status as ProjectStatus,
        };
        break;
      }
      case 'task': {
        if (!title.trim()) {
          setValidationError('El título de la tarea es obligatorio.');
          return;
        }
        payload = {
          title: title.trim(),
          notes: body.trim() || (record ? null : undefined),
          projectId: projectId || null,
          priority,
          dueAt: toIsoOrNull(dueAt),
          ...(record && { status: status as TaskStatus }),
        };
        break;
      }
      case 'note': {
        if (!title.trim() || !body.trim()) {
          setValidationError('Título y contenido son obligatorios.');
          return;
        }
        const tags = tagsText
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean)
          .slice(0, 10);
        payload = {
          title: title.trim(),
          content: body.trim(),
          projectId: projectId || null,
          tags,
          pinned: status === 'pinned',
        };
        break;
      }
      case 'memory': {
        if (!body.trim()) {
          setValidationError('El texto del recuerdo es obligatorio.');
          return;
        }
        payload = {
          content: body.trim(),
          category: memoryCategory,
          kind: memoryKind,
          project: projectName.trim() || (record ? null : undefined),
          ...(record && { status: status as MemoryStatus }),
        };
        break;
      }
      case 'knowledge': {
        if (!title.trim() || !body.trim()) {
          setValidationError('Título y contenido son obligatorios.');
          return;
        }
        payload = {
          title: title.trim(),
          content: body.trim(),
          sourceType: (status as KnowledgeSourceType) || 'note',
          project: projectName.trim() || undefined,
          ...(knowledgeSourceKey && { sourceKey: knowledgeSourceKey }),
        };
        break;
      }
      case 'reminder': {
        const dueIso = toIsoOrNull(dueAt);
        if (!title.trim() || !dueIso) {
          setValidationError('Indicá título y fecha/hora válidas.');
          return;
        }
        payload = {
          title: title.trim(),
          notes: body.trim() || undefined,
          dueAt: dueIso,
          ...(record && { status: status as ReminderStatus }),
        };
        break;
      }
      case 'automation': {
        if (!title.trim()) {
          setValidationError('El nombre de la automatización es obligatorio.');
          return;
        }
        const hour = Math.max(0, Math.min(23, Number.parseInt(scheduleHour, 10) || 0));
        const minute = Math.max(0, Math.min(59, Number.parseInt(scheduleMinute, 10) || 0));
        const baseConfig = record?.kind === 'automation' ? { ...record.data.actionConfig } : {};
        if (actionType === 'assistant_prompt') {
          baseConfig.prompt = actionPrompt.trim();
        } else if (actionType === 'notify_message') {
          baseConfig.message = actionPrompt.trim();
        }
        payload = {
          name: title.trim(),
          description: body.trim(),
          enabled: status === 'enabled',
          scheduleHour: hour,
          scheduleMinute: minute,
          actionType,
          actionConfig: baseConfig,
          respectQuietHours: respectQuietHours === 'true',
        };
        break;
      }
    }

    const ok = await onSave(kind, record, payload);
    if (ok) onClose();
  };

  const handleConfirmDelete = async () => {
    if (!record) return;
    const ok = await onDelete(record);
    setConfirmDelete(false);
    if (ok) onClose();
  };

  const modalTitle = record ? `Editar ${KIND_SINGULAR[kind]}` : `Nuevo ${KIND_SINGULAR[kind]}`;
  const columnOptions = columnOptionsForKind(kind);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={modalTitle}
        size="md"
        dismissible={!saving}
        footer={
          <div className="kanban-editor__footer">
            <div className="kanban-editor__footer-start">
              {record && (
                <>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    disabled={saving}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Eliminar
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Network}
                    disabled={saving}
                    onClick={() => {
                      onClose();
                      onNavigateToGraph(buildGraphFocusUrlFromRecord(record));
                    }}
                  >
                    Ver en mapa mental
                  </Button>
                </>
              )}
            </div>
            <div className="kanban-editor__footer-end">
              <Button variant="secondary" size="sm" disabled={saving} onClick={onClose}>
                Cancelar
              </Button>
              <Button variant="primary" size="sm" loading={saving} disabled={loadingDoc} onClick={() => void handleSubmit()}>
                Guardar
              </Button>
            </div>
          </div>
        }
      >
        {loadingDoc ? (
          <Loader label="Cargando documento RAG…" layout="block" />
        ) : (
          <div className="kanban-editor__form">
            {validationError && <p className="kanban-editor__error">{validationError}</p>}

            {kind !== 'memory' && (
              <FormField label={kind === 'project' || kind === 'automation' ? 'Nombre' : 'Título'} required>
                <Input value={title} onChange={(event) => setTitle(event.target.value)} />
              </FormField>
            )}

            <FormField label={kind === 'note' ? 'Columna' : kind === 'knowledge' ? 'Tipo de documento' : 'Estado'}>
              <Select
                options={columnOptions}
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              />
            </FormField>

            {kind === 'task' && (
              <>
                <div className="kanban-editor__row">
                  <FormField label="Prioridad">
                    <Select
                      options={PRIORITY_OPTIONS}
                      value={priority}
                      onChange={(event) => setPriority(event.target.value as TaskPriority)}
                    />
                  </FormField>
                  <FormField label="Proyecto">
                    <Select
                      options={projectOptions}
                      value={projectId}
                      onChange={(event) => setProjectId(event.target.value)}
                    />
                  </FormField>
                </div>
                <FormField label="Vencimiento">
                  <Input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
                </FormField>
              </>
            )}

            {kind === 'note' && (
              <div className="kanban-editor__row">
                <FormField label="Proyecto">
                  <Select
                    options={projectOptions}
                    value={projectId}
                    onChange={(event) => setProjectId(event.target.value)}
                  />
                </FormField>
                <FormField label="Etiquetas (separadas por coma)">
                  <Input
                    value={tagsText}
                    placeholder="docker, homelab, idea"
                    onChange={(event) => setTagsText(event.target.value)}
                  />
                </FormField>
              </div>
            )}

            {kind === 'memory' && (
              <div className="kanban-editor__row">
                <FormField label="Categoría">
                  <Select
                    options={MEMORY_CATEGORY_OPTIONS}
                    value={memoryCategory}
                    onChange={(event) => setMemoryCategory(event.target.value as MemoryCategory)}
                  />
                </FormField>
                <FormField label="Tipo">
                  <Select
                    options={MEMORY_KIND_OPTIONS}
                    value={memoryKind}
                    onChange={(event) => setMemoryKind(event.target.value as MemoryKind)}
                  />
                </FormField>
                <FormField label="Proyecto (opcional)">
                  <Input value={projectName} onChange={(event) => setProjectName(event.target.value)} />
                </FormField>
              </div>
            )}

            {kind === 'knowledge' && (
              <div className="kanban-editor__row">
                <FormField label="Proyecto (opcional)">
                  <Input value={projectName} onChange={(event) => setProjectName(event.target.value)} />
                </FormField>
                {knowledgeSourceKey && (
                  <FormField label="Clave sourceKey">
                    <Input value={knowledgeSourceKey} disabled />
                  </FormField>
                )}
              </div>
            )}

            {kind === 'reminder' && (
              <FormField label="Fecha y hora" required>
                <Input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
              </FormField>
            )}

            {kind === 'automation' && (
              <>
                <div className="kanban-editor__row">
                  <FormField label="Hora (0–23)">
                    <Input
                      type="number"
                      min={0}
                      max={23}
                      value={scheduleHour}
                      onChange={(event) => setScheduleHour(event.target.value)}
                    />
                  </FormField>
                  <FormField label="Minuto (0–59)">
                    <Input
                      type="number"
                      min={0}
                      max={59}
                      value={scheduleMinute}
                      onChange={(event) => setScheduleMinute(event.target.value)}
                    />
                  </FormField>
                  <FormField label="Horario silencioso">
                    <Select
                      options={[
                        { value: 'true', label: 'Respetar' },
                        { value: 'false', label: 'Ignorar' },
                      ]}
                      value={respectQuietHours}
                      onChange={(event) => setRespectQuietHours(event.target.value)}
                    />
                  </FormField>
                </div>
                <FormField label="Tipo de acción">
                  <Select
                    options={ACTION_TYPE_OPTIONS}
                    value={actionType}
                    onChange={(event) => setActionType(event.target.value as AutomationActionType)}
                  />
                </FormField>
                {(actionType === 'assistant_prompt' || actionType === 'notify_message') && (
                  <FormField label={actionType === 'assistant_prompt' ? 'Prompt del asistente' : 'Mensaje fijo'}>
                    <TextArea
                      rows={4}
                      value={actionPrompt}
                      onChange={(event) => setActionPrompt(event.target.value)}
                    />
                  </FormField>
                )}
              </>
            )}

            <FormField
              label={
                kind === 'note' || kind === 'knowledge'
                  ? 'Contenido'
                  : kind === 'memory'
                    ? 'Texto del recuerdo'
                    : kind === 'project' || kind === 'automation'
                      ? 'Descripción'
                      : 'Notas'
              }
              required={kind === 'note' || kind === 'knowledge' || kind === 'memory'}
            >
              <TextArea
                rows={kind === 'note' || kind === 'knowledge' ? 8 : 4}
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            </FormField>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDelete}
        title={`Eliminar ${KIND_SINGULAR[kind]}`}
        message="Esta acción eliminará el elemento permanentemente de tu cuenta."
        confirmLabel="Eliminar"
        variant="danger"
        loading={saving}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
};
