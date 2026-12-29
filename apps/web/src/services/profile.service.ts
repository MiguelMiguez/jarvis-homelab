import type {
  CreateMemoryRequest,
  CreateMemoryResponse,
  CreateReminderRequest,
  KnowledgeDocumentDetail,
  KnowledgeDocumentSummary,
  KnowledgeSourceType,
  MemoryCategory,
  MemoryKind,
  MemoryStatusFilter,
  Reminder,
  ReminderStatus,
  UpdateMemoryRequest,
  UpdateProfileRequest,
  UpdateReminderRequest,
  UpsertKnowledgeDocumentRequest,
  UserMemory,
  UserProfile,
} from '../interfaces';
import { api } from './api';

interface SignalOption {
  signal?: AbortSignal;
}

export function getProfile(options: SignalOption = {}): Promise<UserProfile> {
  return api.get<UserProfile>('/profile', options);
}

export function updateProfile(body: UpdateProfileRequest): Promise<UserProfile> {
  return api.put<UserProfile>('/profile', body);
}

export function listMemories(
  query: {
    category?: MemoryCategory;
    kind?: MemoryKind;
    status?: MemoryStatusFilter;
    project?: string;
    q?: string;
  } = {},
  options: SignalOption = {},
): Promise<UserMemory[]> {
  return api.get<UserMemory[]>('/profile/memories', { ...options, query });
}

export function createMemory(body: CreateMemoryRequest): Promise<CreateMemoryResponse> {
  return api.post<CreateMemoryResponse>('/profile/memories', body);
}

export function updateMemory(id: string, body: UpdateMemoryRequest): Promise<UserMemory> {
  return api.patch<UserMemory>(`/profile/memories/${encodeURIComponent(id)}`, body);
}

export function deleteMemory(id: string): Promise<void> {
  return api.delete<void>(`/profile/memories/${encodeURIComponent(id)}`);
}

export function listKnowledgeDocuments(
  query: { project?: string } = {},
  options: SignalOption = {},
): Promise<KnowledgeDocumentSummary[]> {
  return api.get<KnowledgeDocumentSummary[]>('/profile/knowledge', { ...options, query });
}

export function getKnowledgeDocument(
  sourceType: KnowledgeSourceType,
  sourceKey: string,
  options: SignalOption = {},
): Promise<KnowledgeDocumentDetail> {
  return api.get<KnowledgeDocumentDetail>('/profile/knowledge/document', {
    ...options,
    query: { sourceType, sourceKey },
  });
}

export function upsertKnowledgeDocument(body: UpsertKnowledgeDocumentRequest): Promise<KnowledgeDocumentSummary> {
  return api.post<KnowledgeDocumentSummary>('/profile/knowledge', body);
}

export function deleteKnowledgeDocument(sourceType: KnowledgeSourceType, sourceKey: string): Promise<void> {
  return api.delete<void>('/profile/knowledge', { query: { sourceType, sourceKey } });
}

export function listReminders(
  query: { status?: ReminderStatus } = {},
  options: SignalOption = {},
): Promise<Reminder[]> {
  return api.get<Reminder[]>('/profile/reminders', { ...options, query });
}

export function createReminder(body: CreateReminderRequest): Promise<Reminder> {
  return api.post<Reminder>('/profile/reminders', body);
}

export function updateReminder(id: string, body: UpdateReminderRequest): Promise<Reminder> {
  return api.patch<Reminder>(`/profile/reminders/${encodeURIComponent(id)}`, body);
}

export function deleteReminder(id: string): Promise<void> {
  return api.delete<void>(`/profile/reminders/${encodeURIComponent(id)}`);
}
