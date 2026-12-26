export type ProjectStatus = 'active' | 'paused' | 'completed' | 'archived';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: ProjectStatus;
  openTaskCount: number;
  noteCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectRequest {
  name: string;
  description?: string;
  status?: ProjectStatus;
}

export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  status?: ProjectStatus;
}

export interface Task {
  id: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  notes: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaskRequest {
  title: string;
  notes?: string;
  projectId?: string | null;
  priority?: TaskPriority;
  dueAt?: string | null;
}

export interface UpdateTaskRequest {
  title?: string;
  notes?: string | null;
  projectId?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueAt?: string | null;
}

export interface Note {
  id: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateNoteRequest {
  title: string;
  content: string;
  projectId?: string | null;
  tags?: string[];
  pinned?: boolean;
}

export interface UpdateNoteRequest {
  title?: string;
  content?: string;
  projectId?: string | null;
  tags?: string[];
  pinned?: boolean;
}

export interface AgendaReminderItem {
  id: string;
  title: string;
  notes: string | null;
  dueAt: string;
}

export interface AgendaCalendarEvent {
  summary: string;
  start: string;
  end: string;
  calendarId: string;
  calendarName: string;
}

export interface AgendaReport {
  generatedAt: string;
  days: number;
  overdueTasks: Task[];
  upcomingTasks: Task[];
  pendingReminders: AgendaReminderItem[];
  calendarEvents: AgendaCalendarEvent[];
  calendarAvailable: boolean;
}
