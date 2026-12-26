import { useCallback, useEffect, useState } from 'react';
import type {
  AgendaReport,
  CreateNoteRequest,
  CreateProjectRequest,
  CreateTaskRequest,
  Note,
  Project,
  Task,
  UpdateProjectRequest,
  UpdateTaskRequest,
} from '../../interfaces';
import * as service from '../../services/productivity.service';
import { getErrorMessage } from '../../utils/errors';
import { useNotification } from '../useNotification';

export function useProductivity() {
  const notification = useNotification();
  const [reloadTick, setReloadTick] = useState(0);
  const [agenda, setAgenda] = useState<AgendaReport | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      service.getAgenda(7, { signal: controller.signal }),
      service.listProjects({ signal: controller.signal }),
      service.listTasks({ signal: controller.signal }),
      service.listNotes({ signal: controller.signal }),
    ])
      .then(([nextAgenda, nextProjects, nextTasks, nextNotes]) => {
        if (controller.signal.aborted) return;
        setAgenda(nextAgenda);
        setProjects(nextProjects);
        setTasks(nextTasks);
        setNotes(nextNotes);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudo cargar productividad.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, []);

  const runMutation = useCallback(
    async <T,>(action: () => Promise<T>, successMessage: string, fallbackError: string): Promise<boolean> => {
      setSaving(true);
      try {
        await action();
        notification.success(successMessage);
        setReloadTick((n) => n + 1);
        return true;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: fallbackError }));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notification],
  );

  const createProject = useCallback(
    (body: CreateProjectRequest) =>
      runMutation(() => service.createProject(body), 'Proyecto creado.', 'No se pudo crear el proyecto.'),
    [runMutation],
  );

  const updateProject = useCallback(
    (id: string, body: UpdateProjectRequest) =>
      runMutation(() => service.updateProject(id, body), 'Proyecto actualizado.', 'No se pudo actualizar el proyecto.'),
    [runMutation],
  );

  const deleteProject = useCallback(
    (id: string) =>
      runMutation(() => service.deleteProject(id), 'Proyecto eliminado.', 'No se pudo eliminar el proyecto.'),
    [runMutation],
  );

  const createTask = useCallback(
    (body: CreateTaskRequest) =>
      runMutation(() => service.createTask(body), 'Tarea creada.', 'No se pudo crear la tarea.'),
    [runMutation],
  );

  const updateTask = useCallback(
    (id: string, body: UpdateTaskRequest) =>
      runMutation(() => service.updateTask(id, body), 'Tarea actualizada.', 'No se pudo actualizar la tarea.'),
    [runMutation],
  );

  const deleteTask = useCallback(
    (id: string) => runMutation(() => service.deleteTask(id), 'Tarea eliminada.', 'No se pudo eliminar la tarea.'),
    [runMutation],
  );

  const createNote = useCallback(
    (body: CreateNoteRequest) =>
      runMutation(
        () => service.createNote(body),
        'Nota guardada e indexada en RAG local.',
        'No se pudo guardar la nota.',
      ),
    [runMutation],
  );

  const deleteNote = useCallback(
    (id: string) => runMutation(() => service.deleteNote(id), 'Nota eliminada.', 'No se pudo eliminar la nota.'),
    [runMutation],
  );

  return {
    agenda,
    projects,
    tasks,
    notes,
    loading,
    error,
    saving,
    reload,
    createProject,
    updateProject,
    deleteProject,
    createTask,
    updateTask,
    deleteTask,
    createNote,
    deleteNote,
  };
}
