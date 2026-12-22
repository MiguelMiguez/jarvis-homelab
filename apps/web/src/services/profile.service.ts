import type {
  CreateMemoryRequest,
  CreateReminderRequest,
  MemoryCategory,
  Reminder,
  ReminderStatus,
  UpdateProfileRequest,
  UpdateReminderRequest,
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
  query: { category?: MemoryCategory; q?: string } = {},
  options: SignalOption = {},
): Promise<UserMemory[]> {
  return api.get<UserMemory[]>('/profile/memories', { ...options, query });
}

export function createMemory(body: CreateMemoryRequest): Promise<UserMemory> {
  return api.post<UserMemory>('/profile/memories', body);
}

export function deleteMemory(id: string): Promise<void> {
  return api.delete<void>(`/profile/memories/${encodeURIComponent(id)}`);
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
