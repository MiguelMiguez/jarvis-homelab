import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AutomationItem,
  CreateAutomationRequest,
  CreateMemoryRequest,
  CreateNoteRequest,
  CreateProjectRequest,
  CreateReminderRequest,
  CreateTaskRequest,
  KnowledgeDocumentSummary,
  KnowledgeSourceType,
  Note,
  Project,
  Reminder,
  Task,
  UpdateAutomationRequest,
  UpdateMemoryRequest,
  UpdateNoteRequest,
  UpdateProjectRequest,
  UpdateReminderRequest,
  UpdateTaskRequest,
  UpsertKnowledgeDocumentRequest,
  UserMemory,
} from '../../interfaces';
import {
  buildAllRecords,
  type KanbanEntityKind,
  type KanbanRecord,
} from '../../pages/kanban/kanbanMappers';
import {
  createAutomation,
  deleteAutomation,
  listAutomations,
  runAutomationNow,
  updateAutomation,
} from '../../services/automation.service';
import {
  createNote,
  createProject,
  createTask,
  deleteNote,
  deleteProject,
  deleteTask,
  listNotes,
  listProjects,
  listTasks,
  updateNote,
  updateProject,
  updateTask,
} from '../../services/productivity.service';
import {
  createMemory,
  createReminder,
  deleteKnowledgeDocument,
  deleteMemory,
  deleteReminder,
  getKnowledgeDocument,
  listKnowledgeDocuments,
  listMemories,
  listReminders,
  updateMemory,
  updateReminder,
  upsertKnowledgeDocument,
} from '../../services/profile.service';
import { getErrorMessage } from '../../utils/errors';
import { useNotification } from '../useNotification';

/** Loads and mutates all 7 personal entity collections powering `/kanban`. */
export function useKanbanBoard() {
  const notification = useNotification();
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeDocumentSummary[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const [p, t, n, m, k, r, a] = await Promise.all([
        listProjects({ signal }),
        listTasks({ signal }),
        listNotes({ signal }),
        listMemories({ status: 'all' }, { signal }),
        listKnowledgeDocuments({}, { signal }),
        listReminders({}, { signal }),
        listAutomations({ signal }),
      ]);
      if (signal?.aborted) return;
      setProjects(p);
      setTasks(t);
      setNotes(n);
      setMemories(m);
      setKnowledge(k);
      setReminders(r);
      setAutomations(a);
    } catch (reason) {
      if (signal?.aborted) return;
      setError(getErrorMessage(reason, { fallback: 'No se pudo cargar el tablero.' }));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => loadAll(controller.signal));
    return () => controller.abort();
  }, [loadAll]);

  const records = useMemo(
    () => buildAllRecords({ projects, tasks, notes, memories, knowledge, reminders, automations }),
    [projects, tasks, notes, memories, knowledge, reminders, automations],
  );

  const reload = useCallback(() => loadAll(), [loadAll]);

  const moveCard = useCallback(
    async (cardId: string, targetColumnId: string) => {
      const record = records.find((item) => item.cardId === cardId);
      if (!record || record.kind === 'knowledge') return;

      try {
        switch (record.kind) {
          case 'task': {
            const prev = record.data.status;
            const next = targetColumnId as Task['status'];
            setTasks((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: next } : item)));
            try {
              const updated = await updateTask(record.data.id, { status: next });
              setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setTasks((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: prev } : item)));
              throw reason;
            }
            break;
          }
          case 'project': {
            const prev = record.data.status;
            const next = targetColumnId as Project['status'];
            setProjects((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: next } : item)));
            try {
              const updated = await updateProject(record.data.id, { status: next });
              setProjects((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setProjects((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: prev } : item)));
              throw reason;
            }
            break;
          }
          case 'note': {
            const prev = record.data.pinned;
            const next = targetColumnId === 'pinned';
            setNotes((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, pinned: next } : item)));
            try {
              const updated = await updateNote(record.data.id, { pinned: next });
              setNotes((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setNotes((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, pinned: prev } : item)));
              throw reason;
            }
            break;
          }
          case 'memory': {
            const prev = record.data.status;
            const next = targetColumnId as UserMemory['status'];
            setMemories((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: next } : item)));
            try {
              const updated = await updateMemory(record.data.id, { status: next });
              setMemories((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setMemories((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: prev } : item)));
              throw reason;
            }
            break;
          }
          case 'reminder': {
            const prev = record.data.status;
            const next = targetColumnId as Reminder['status'];
            setReminders((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: next } : item)));
            try {
              const updated = await updateReminder(record.data.id, { status: next });
              setReminders((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setReminders((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, status: prev } : item)));
              throw reason;
            }
            break;
          }
          case 'automation': {
            const prev = record.data.enabled;
            const next = targetColumnId === 'enabled';
            setAutomations((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, enabled: next } : item)));
            try {
              const updated = await updateAutomation(record.data.id, { enabled: next });
              setAutomations((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
            } catch (reason) {
              setAutomations((curr) => curr.map((item) => (item.id === record.data.id ? { ...item, enabled: prev } : item)));
              throw reason;
            }
            break;
          }
        }
        notification.success('Estado actualizado.');
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo mover la tarjeta.' }));
      }
    },
    [notification, records],
  );

  const loadKnowledgeContent = useCallback(async (sourceType: KnowledgeSourceType, sourceKey: string): Promise<string> => {
    const detail = await getKnowledgeDocument(sourceType, sourceKey);
    return detail.content;
  }, []);

  const saveEntity = useCallback(
    async (
      kind: KanbanEntityKind,
      existing: KanbanRecord | null,
      payload:
        | CreateProjectRequest
        | UpdateProjectRequest
        | CreateTaskRequest
        | UpdateTaskRequest
        | CreateNoteRequest
        | UpdateNoteRequest
        | CreateMemoryRequest
        | UpdateMemoryRequest
        | UpsertKnowledgeDocumentRequest
        | CreateReminderRequest
        | UpdateReminderRequest
        | CreateAutomationRequest
        | UpdateAutomationRequest,
    ): Promise<boolean> => {
      setSaving(true);
      try {
        switch (kind) {
          case 'project': {
            if (existing?.kind === 'project') {
              await updateProject(existing.data.id, payload as UpdateProjectRequest);
            } else {
              await createProject(payload as CreateProjectRequest);
            }
            break;
          }
          case 'task': {
            if (existing?.kind === 'task') {
              await updateTask(existing.data.id, payload as UpdateTaskRequest);
            } else {
              await createTask(payload as CreateTaskRequest);
            }
            break;
          }
          case 'note': {
            if (existing?.kind === 'note') {
              await updateNote(existing.data.id, payload as UpdateNoteRequest);
            } else {
              await createNote(payload as CreateNoteRequest);
            }
            break;
          }
          case 'memory': {
            if (existing?.kind === 'memory') {
              await updateMemory(existing.data.id, payload as UpdateMemoryRequest);
            } else {
              await createMemory(payload as CreateMemoryRequest);
            }
            break;
          }
          case 'knowledge': {
            await upsertKnowledgeDocument(payload as UpsertKnowledgeDocumentRequest);
            break;
          }
          case 'reminder': {
            if (existing?.kind === 'reminder') {
              await updateReminder(existing.data.id, payload as UpdateReminderRequest);
            } else {
              await createReminder(payload as CreateReminderRequest);
            }
            break;
          }
          case 'automation': {
            if (existing?.kind === 'automation') {
              await updateAutomation(existing.data.id, payload as UpdateAutomationRequest);
            } else {
              await createAutomation(payload as CreateAutomationRequest);
            }
            break;
          }
        }
        await loadAll();
        notification.success(existing ? 'Cambios guardados.' : 'Elemento creado.');
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo guardar los cambios.' }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [loadAll, notification],
  );

  const deleteEntity = useCallback(
    async (record: KanbanRecord): Promise<boolean> => {
      setSaving(true);
      try {
        switch (record.kind) {
          case 'project':
            await deleteProject(record.data.id);
            break;
          case 'task':
            await deleteTask(record.data.id);
            break;
          case 'note':
            await deleteNote(record.data.id);
            break;
          case 'memory':
            await deleteMemory(record.data.id);
            break;
          case 'knowledge':
            await deleteKnowledgeDocument(record.data.sourceType, record.data.sourceKey);
            break;
          case 'reminder':
            await deleteReminder(record.data.id);
            break;
          case 'automation':
            await deleteAutomation(record.data.id);
            break;
        }
        await loadAll();
        notification.success('Elemento eliminado.');
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo eliminar el elemento.' }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [loadAll, notification],
  );

  const runAutomation = useCallback(
    async (id: string) => {
      try {
        await runAutomationNow(id);
        await loadAll();
        notification.success('Automatización ejecutada.');
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo ejecutar la automatización.' }));
      }
    },
    [loadAll, notification],
  );

  return {
    projects,
    records,
    loading,
    saving,
    error,
    reload,
    moveCard,
    saveEntity,
    deleteEntity,
    loadKnowledgeContent,
    runAutomation,
  };
}
