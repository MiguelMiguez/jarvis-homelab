export type MemoryCategory = 'general' | 'preference' | 'routine' | 'fact' | 'project';
export type MemorySource = 'user' | 'assistant';
export type ReminderStatus = 'pending' | 'completed' | 'cancelled';

export interface UserProfile {
  timezone: string;
  locale: string;
  bio: string;
  routines: string;
  preferences: string;
  updatedAt: string | null;
}

export interface UpdateProfileRequest {
  timezone?: string;
  locale?: string;
  bio?: string;
  routines?: string;
  preferences?: string;
}

export interface UserMemory {
  id: string;
  category: MemoryCategory;
  content: string;
  source: MemorySource;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMemoryRequest {
  category?: MemoryCategory;
  content: string;
}

export interface Reminder {
  id: string;
  title: string;
  notes: string | null;
  dueAt: string;
  status: ReminderStatus;
  createdAt: string;
  completedAt: string | null;
}

export interface CreateReminderRequest {
  title: string;
  dueAt: string;
  notes?: string;
}

/** Everything the profile page loads at once. */
export interface ProfileOverview {
  profile: UserProfile;
  memories: UserMemory[];
  reminders: Reminder[];
}

export type ProfileFormValues = Pick<UserProfile, 'timezone' | 'locale' | 'bio' | 'routines' | 'preferences'>;
export type ProfileFormField = keyof ProfileFormValues;
export type ProfileFieldErrors = Partial<Record<ProfileFormField, string>>;

export interface MemoryDraft {
  category: MemoryCategory;
  content: string;
}

export interface ReminderDraft {
  title: string;
  /** `datetime-local` value (local time, no zone). */
  dueAt: string;
}

export interface UpdateReminderRequest {
  title?: string;
  notes?: string;
  dueAt?: string;
  status?: ReminderStatus;
}
