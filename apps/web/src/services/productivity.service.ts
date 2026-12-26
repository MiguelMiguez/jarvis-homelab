import type {
  AgendaReport,
  CreateNoteRequest,
  CreateProjectRequest,
  CreateTaskRequest,
  Note,
  Project,
  Task,
  UpdateNoteRequest,
  UpdateProjectRequest,
  UpdateTaskRequest,
} from '../interfaces';
import { api } from './api';

interface SignalOption {
  signal?: AbortSignal;
}

export function getAgenda(days = 7, options: SignalOption = {}): Promise<AgendaReport> {
  return api.get<AgendaReport>(`/productivity/agenda?days=${days}`, options);
}

export function listProjects(options: SignalOption = {}): Promise<Project[]> {
  return api.get<Project[]>('/productivity/projects', options);
}

export function createProject(body: CreateProjectRequest): Promise<Project> {
  return api.post<Project>('/productivity/projects', body);
}

export function updateProject(id: string, body: UpdateProjectRequest): Promise<Project> {
  return api.patch<Project>(`/productivity/projects/${encodeURIComponent(id)}`, body);
}

export function deleteProject(id: string): Promise<void> {
  return api.delete<void>(`/productivity/projects/${encodeURIComponent(id)}`);
}

export function listTasks(options: SignalOption = {}): Promise<Task[]> {
  return api.get<Task[]>('/productivity/tasks', options);
}

export function createTask(body: CreateTaskRequest): Promise<Task> {
  return api.post<Task>('/productivity/tasks', body);
}

export function updateTask(id: string, body: UpdateTaskRequest): Promise<Task> {
  return api.patch<Task>(`/productivity/tasks/${encodeURIComponent(id)}`, body);
}

export function deleteTask(id: string): Promise<void> {
  return api.delete<void>(`/productivity/tasks/${encodeURIComponent(id)}`);
}

export function listNotes(options: SignalOption = {}): Promise<Note[]> {
  return api.get<Note[]>('/productivity/notes', options);
}

export function createNote(body: CreateNoteRequest): Promise<Note> {
  return api.post<Note>('/productivity/notes', body);
}

export function updateNote(id: string, body: UpdateNoteRequest): Promise<Note> {
  return api.patch<Note>(`/productivity/notes/${encodeURIComponent(id)}`, body);
}

export function deleteNote(id: string): Promise<void> {
  return api.delete<void>(`/productivity/notes/${encodeURIComponent(id)}`);
}
