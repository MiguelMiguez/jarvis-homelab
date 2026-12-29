import { Play } from 'lucide-react';
import type { KanbanCardItem, KanbanColumnConfig } from '../../components/KanbanBoard';
import type {
  AutomationItem,
  KnowledgeDocumentSummary,
  KnowledgeGraphNode,
  KnowledgeSourceType,
  Note,
  Project,
  Reminder,
  Task,
  UserMemory,
} from '../../interfaces';
import type { StatusVariant } from '../../types';
import { formatRelative } from '../../utils/format';

export type KanbanEntityKind =
  | 'project'
  | 'task'
  | 'note'
  | 'memory'
  | 'knowledge'
  | 'reminder'
  | 'automation';

export type KanbanViewMode = 'all' | KanbanEntityKind;

export const KANBAN_ENTITY_KINDS: readonly KanbanEntityKind[] = [
  'project',
  'task',
  'note',
  'memory',
  'knowledge',
  'reminder',
  'automation',
];

export const KIND_TITLES: Record<KanbanEntityKind, string> = {
  project: 'Proyectos',
  task: 'Tareas',
  note: 'Notas',
  memory: 'Recuerdos',
  knowledge: 'RAG',
  reminder: 'Recordatorios',
  automation: 'Automatizaciones',
};

export const KIND_SINGULAR: Record<KanbanEntityKind, string> = {
  project: 'Proyecto',
  task: 'Tarea',
  note: 'Nota',
  memory: 'Recuerdo',
  knowledge: 'Documento RAG',
  reminder: 'Recordatorio',
  automation: 'Automatización',
};

export type KanbanRecord =
  | { kind: 'project'; cardId: string; data: Project }
  | { kind: 'task'; cardId: string; data: Task }
  | { kind: 'note'; cardId: string; data: Note }
  | { kind: 'memory'; cardId: string; data: UserMemory }
  | { kind: 'knowledge'; cardId: string; data: KnowledgeDocumentSummary }
  | { kind: 'reminder'; cardId: string; data: Reminder }
  | { kind: 'automation'; cardId: string; data: AutomationItem };

export interface KanbanFilters {
  query: string;
  project: string;
  tag: string;
}

const KIND_BADGE_VARIANT: Record<KanbanEntityKind, StatusVariant> = {
  project: 'accent',
  task: 'info',
  note: 'success',
  memory: 'warning',
  knowledge: 'info',
  reminder: 'danger',
  automation: 'accent',
};

const PRIORITY_VARIANT: Record<Task['priority'], StatusVariant> = {
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
};

const TASK_STATUS_LABEL: Record<Task['status'], string> = {
  todo: 'Por hacer',
  in_progress: 'En progreso',
  done: 'Hecha',
  cancelled: 'Cancelada',
};

const PROJECT_STATUS_LABEL: Record<Project['status'], string> = {
  active: 'Activo',
  paused: 'Pausado',
  completed: 'Completado',
  archived: 'Archivado',
};

const REMINDER_STATUS_LABEL: Record<Reminder['status'], string> = {
  pending: 'Pendiente',
  completed: 'Completado',
  cancelled: 'Cancelado',
};

const KNOWLEDGE_TYPE_LABEL: Record<KnowledgeSourceType, string> = {
  note: 'Nota RAG',
  project_doc: 'Doc proyecto',
  conversation_summary: 'Resumen chat',
};

export function cardIdForKnowledge(sourceType: KnowledgeSourceType, sourceKey: string): string {
  return `knowledge:${sourceType}:${sourceKey}`;
}

export function buildAllRecords(input: {
  projects: readonly Project[];
  tasks: readonly Task[];
  notes: readonly Note[];
  memories: readonly UserMemory[];
  knowledge: readonly KnowledgeDocumentSummary[];
  reminders: readonly Reminder[];
  automations: readonly AutomationItem[];
}): KanbanRecord[] {
  const noteKeys = new Set(input.notes.map((n) => `note:${n.id}`));
  const records: KanbanRecord[] = [];
  for (const p of input.projects) records.push({ kind: 'project', cardId: `project:${p.id}`, data: p });
  for (const t of input.tasks) records.push({ kind: 'task', cardId: `task:${t.id}`, data: t });
  for (const n of input.notes) records.push({ kind: 'note', cardId: `note:${n.id}`, data: n });
  for (const m of input.memories) records.push({ kind: 'memory', cardId: `memory:${m.id}`, data: m });
  for (const k of input.knowledge) {
    if (noteKeys.has(k.sourceKey)) continue;
    records.push({ kind: 'knowledge', cardId: cardIdForKnowledge(k.sourceType, k.sourceKey), data: k });
  }
  for (const r of input.reminders) records.push({ kind: 'reminder', cardId: `reminder:${r.id}`, data: r });
  for (const a of input.automations) records.push({ kind: 'automation', cardId: `automation:${a.id}`, data: a });
  return records;
}

export function isKanbanEntityKind(value: string | null | undefined): value is KanbanEntityKind {
  return Boolean(value && (KANBAN_ENTITY_KINDS as readonly string[]).includes(value));
}

export function columnOptionsForKind(kind: KanbanEntityKind): { value: string; label: string }[] {
  switch (kind) {
    case 'task':
      return [
        { value: 'todo', label: 'Por hacer' },
        { value: 'in_progress', label: 'En progreso' },
        { value: 'done', label: 'Hechas' },
        { value: 'cancelled', label: 'Canceladas' },
      ];
    case 'project':
      return [
        { value: 'active', label: 'Activos' },
        { value: 'paused', label: 'Pausados' },
        { value: 'completed', label: 'Completados' },
        { value: 'archived', label: 'Archivados' },
      ];
    case 'note':
      return [
        { value: 'pinned', label: 'Fijadas' },
        { value: 'general', label: 'Generales' },
      ];
    case 'memory':
      return [
        { value: 'active', label: 'Activos' },
        { value: 'outdated', label: 'Obsoletos' },
      ];
    case 'knowledge':
      return [
        { value: 'note', label: 'Notas RAG' },
        { value: 'project_doc', label: 'Docs de proyecto' },
        { value: 'conversation_summary', label: 'Resúmenes' },
      ];
    case 'reminder':
      return [
        { value: 'pending', label: 'Pendientes' },
        { value: 'completed', label: 'Completados' },
        { value: 'cancelled', label: 'Cancelados' },
      ];
    case 'automation':
      return [
        { value: 'enabled', label: 'Activas' },
        { value: 'paused', label: 'Pausadas' },
      ];
  }
}

export function columnIdForRecord(record: KanbanRecord, viewMode: KanbanViewMode): string {
  if (viewMode === 'all') return record.kind;
  switch (record.kind) {
    case 'task':
      return record.data.status;
    case 'project':
      return record.data.status;
    case 'note':
      return record.data.pinned ? 'pinned' : 'general';
    case 'memory':
      return record.data.status;
    case 'knowledge':
      return record.data.sourceType;
    case 'reminder':
      return record.data.status;
    case 'automation':
      return record.data.enabled ? 'enabled' : 'paused';
  }
}

export function buildKanbanColumns(
  viewMode: KanbanViewMode,
  onAdd: (kind: KanbanEntityKind, initialColumnId?: string) => void,
): KanbanColumnConfig[] {
  if (viewMode === 'all') {
    return KANBAN_ENTITY_KINDS.map((kind) => ({
      id: kind,
      title: KIND_TITLES[kind],
      badgeVariant: KIND_BADGE_VARIANT[kind],
      emptyLabel: `Sin ${KIND_TITLES[kind].toLowerCase()}`,
      addLabel: `Crear ${KIND_SINGULAR[kind].toLowerCase()}`,
      onAdd: () => onAdd(kind),
    }));
  }

  return columnOptionsForKind(viewMode).map((col) => ({
    id: col.value,
    title: col.label,
    badgeVariant:
      col.value === 'done' || col.value === 'completed' || col.value === 'active' || col.value === 'enabled'
        ? 'success'
        : col.value === 'in_progress' || col.value === 'pending' || col.value === 'pinned'
          ? 'accent'
          : col.value === 'paused' || col.value === 'outdated'
            ? 'warning'
            : 'neutral',
    emptyLabel: 'Sin elementos en esta columna',
    addLabel: viewMode === 'knowledge' && col.value === 'conversation_summary' ? undefined : `Agregar ${KIND_SINGULAR[viewMode].toLowerCase()}`,
    onAdd:
      viewMode === 'knowledge' && col.value === 'conversation_summary'
        ? undefined
        : () => onAdd(viewMode, col.value),
  }));
}

function recordMatchesFilters(record: KanbanRecord, filters: KanbanFilters): boolean {
  const q = filters.query.trim().toLowerCase();
  const proj = filters.project.trim().toLowerCase();
  const tag = filters.tag.trim().toLowerCase();

  if (proj) {
    let recProj = '';
    if (record.kind === 'project') recProj = record.data.name;
    else if (record.kind === 'task' || record.kind === 'note') recProj = record.data.projectName ?? '';
    else if (record.kind === 'memory' || record.kind === 'knowledge') recProj = record.data.project ?? '';
    if (recProj.toLowerCase() !== proj) return false;
  }

  if (tag) {
    let tags: string[] = [];
    if (record.kind === 'note') tags = record.data.tags;
    else if (record.kind === 'memory') tags = [record.data.category, record.data.kind];
    else if (record.kind === 'task') tags = [record.data.priority];
    else if (record.kind === 'knowledge') tags = [record.data.sourceType];
    else if (record.kind === 'automation') tags = [record.data.actionType];
    if (!tags.some((t) => t.toLowerCase() === tag)) return false;
  }

  if (!q) return true;
  const hay = (() => {
    switch (record.kind) {
      case 'project':
        return `${record.data.name} ${record.data.description} ${record.data.status}`;
      case 'task':
        return `${record.data.title} ${record.data.notes ?? ''} ${record.data.projectName ?? ''} ${record.data.priority}`;
      case 'note':
        return `${record.data.title} ${record.data.content} ${record.data.projectName ?? ''} ${record.data.tags.join(' ')}`;
      case 'memory':
        return `${record.data.content} ${record.data.category} ${record.data.kind} ${record.data.project ?? ''}`;
      case 'knowledge':
        return `${record.data.title} ${record.data.sourceKey} ${record.data.project ?? ''} ${record.data.sourceType}`;
      case 'reminder':
        return `${record.data.title} ${record.data.notes ?? ''} ${record.data.status}`;
      case 'automation':
        return `${record.data.name} ${record.data.description} ${record.data.actionType}`;
    }
  })().toLowerCase();
  return hay.includes(q);
}

function clip(text: string | null | undefined, max = 140): string | undefined {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function buildKanbanCards(
  records: readonly KanbanRecord[],
  viewMode: KanbanViewMode,
  filters: KanbanFilters,
  highlightedCardId: string | null,
  onRunAutomation?: (automationId: string) => void,
): KanbanCardItem[] {
  const canDrag = viewMode !== 'all' && viewMode !== 'knowledge';
  return records
    .filter((record) => (viewMode === 'all' ? true : record.kind === viewMode))
    .filter((record) => recordMatchesFilters(record, filters))
    .map((record): KanbanCardItem => {
      const columnId = columnIdForRecord(record, viewMode);
      const highlighted = highlightedCardId === record.cardId;
      switch (record.kind) {
        case 'project':
          return {
            id: record.cardId,
            columnId,
            title: record.data.name,
            description: clip(record.data.description),
            badges: [
              { label: PROJECT_STATUS_LABEL[record.data.status], variant: 'neutral' },
              { label: `${record.data.openTaskCount} tareas`, variant: 'info' },
              { label: `${record.data.noteCount} notas`, variant: 'success' },
            ],
            meta: formatRelative(record.data.updatedAt),
            highlighted,
            draggable: canDrag,
          };
        case 'task':
          return {
            id: record.cardId,
            columnId,
            title: record.data.title,
            subtitle: record.data.projectName ?? undefined,
            description: clip(record.data.notes),
            badges: [
              { label: record.data.priority, variant: PRIORITY_VARIANT[record.data.priority] },
              ...(viewMode === 'all' ? [{ label: TASK_STATUS_LABEL[record.data.status], variant: 'neutral' as const }] : []),
            ],
            meta: record.data.dueAt ? `Vence ${formatRelative(record.data.dueAt)}` : formatRelative(record.data.updatedAt),
            highlighted,
            draggable: canDrag,
          };
        case 'note':
          return {
            id: record.cardId,
            columnId,
            title: record.data.title,
            subtitle: record.data.projectName ?? undefined,
            description: clip(record.data.content),
            badges: [
              ...(record.data.pinned ? [{ label: 'Fijada', variant: 'accent' as const }] : []),
              ...record.data.tags.slice(0, 3).map((tag) => ({ label: `#${tag}`, variant: 'neutral' as const })),
            ],
            meta: formatRelative(record.data.updatedAt),
            highlighted,
            draggable: canDrag,
          };
        case 'memory':
          return {
            id: record.cardId,
            columnId,
            title: clip(record.data.content, 64) ?? 'Recuerdo',
            subtitle: record.data.project ?? undefined,
            description: record.data.content.length > 64 ? clip(record.data.content, 160) : undefined,
            badges: [
              { label: record.data.category, variant: 'neutral' },
              { label: record.data.kind, variant: record.data.status === 'active' ? 'info' : 'warning' },
            ],
            meta: formatRelative(record.data.updatedAt),
            highlighted,
            draggable: canDrag,
          };
        case 'knowledge':
          return {
            id: record.cardId,
            columnId,
            title: record.data.title,
            subtitle: record.data.project ?? undefined,
            description: `${record.data.chunkCount} fragmentos · ${record.data.sourceKey}`,
            badges: [{ label: KNOWLEDGE_TYPE_LABEL[record.data.sourceType], variant: 'info' }],
            meta: formatRelative(record.data.updatedAt),
            highlighted,
            draggable: false,
          };
        case 'reminder':
          return {
            id: record.cardId,
            columnId,
            title: record.data.title,
            description: clip(record.data.notes),
            badges: [
              {
                label: REMINDER_STATUS_LABEL[record.data.status],
                variant:
                  record.data.status === 'completed'
                    ? 'success'
                    : record.data.status === 'cancelled'
                      ? 'neutral'
                      : 'warning',
              },
            ],
            meta: `Vence ${formatRelative(record.data.dueAt)}`,
            highlighted,
            draggable: canDrag,
          };
        case 'automation': {
          const schedule = `${String(record.data.scheduleHour).padStart(2, '0')}:${String(record.data.scheduleMinute).padStart(2, '0')}`;
          return {
            id: record.cardId,
            columnId,
            title: record.data.name,
            subtitle: schedule,
            description: clip(record.data.description || record.data.actionType),
            badges: [
              { label: record.data.enabled ? 'Activa' : 'Pausada', variant: record.data.enabled ? 'success' : 'neutral' },
              { label: record.data.actionType, variant: 'accent' },
            ],
            meta: record.data.lastRunAt ? `Últ. ejecución ${formatRelative(record.data.lastRunAt)}` : 'Sin ejecuciones',
            highlighted,
            draggable: canDrag,
            actions: onRunAutomation
              ? [
                  {
                    id: `run-${record.data.id}`,
                    icon: Play,
                    label: `Ejecutar ${record.data.name}`,
                    onClick: () => onRunAutomation(record.data.id),
                  },
                ]
              : undefined,
          };
        }
      }
    });
}

/** Builds a `/kanban?...` link from any node selected in the 3D Knowledge Graph. */
export function buildKanbanLinkFromGraphNode(node: KnowledgeGraphNode): { label: string; to: string } {
  if (node.kind === 'tag') {
    const tag = encodeURIComponent(node.entityId);
    return { label: 'Filtrar etiqueta en tablero', to: `/kanban?tag=${tag}` };
  }
  if (node.kind === 'hub') {
    if (node.id === 'root:user') {
      return { label: 'Abrir tablero completo', to: '/kanban' };
    }
    if (isKanbanEntityKind(node.group)) {
      return { label: 'Ver sección en tablero', to: `/kanban?kind=${node.group}` };
    }
    return { label: 'Abrir tablero', to: '/kanban' };
  }
  if (node.kind === 'knowledge') {
    const sourceType = node.status ?? 'note';
    return {
      label: 'Abrir en tablero',
      to: `/kanban?kind=knowledge&id=${encodeURIComponent(node.entityId)}&sourceType=${encodeURIComponent(sourceType)}`,
    };
  }
  return {
    label: 'Abrir en tablero',
    to: `/kanban?kind=${node.kind}&id=${encodeURIComponent(node.entityId)}`,
  };
}

/** Builds `/graph?focus=<nodeId>` so the editor modal can jump back to the 3D Mind Map. */
export function buildGraphFocusUrlFromRecord(record: KanbanRecord): string {
  return `/graph?focus=${encodeURIComponent(record.cardId)}`;
}
