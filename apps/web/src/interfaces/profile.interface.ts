export type MemoryCategory = 'general' | 'preference' | 'routine' | 'fact' | 'project' | 'decision';
export type MemoryKind = 'fact' | 'preference' | 'decision' | 'hypothesis';
export type MemoryStatus = 'active' | 'outdated';
export type MemoryStatusFilter = MemoryStatus | 'all';
export type MemorySource = 'user' | 'assistant';
export type KnowledgeSourceType = 'note' | 'project_doc' | 'conversation_summary';
export type ReminderStatus = 'pending' | 'completed' | 'cancelled';

export interface UserProfile {
  timezone: string;
  locale: string;
  bio: string;
  routines: string;
  preferences: string;
  ntfyTopic?: string | null;
  quietHoursStart?: number | null;
  quietHoursEnd?: number | null;
  updatedAt: string | null;
}

export interface UpdateProfileRequest {
  timezone?: string;
  locale?: string;
  bio?: string;
  routines?: string;
  preferences?: string;
  ntfyTopic?: string | null;
  quietHoursStart?: number | null;
  quietHoursEnd?: number | null;
}

export interface UserMemory {
  id: string;
  category: MemoryCategory;
  kind: MemoryKind;
  status: MemoryStatus;
  project: string | null;
  sourceDetail: string | null;
  supersededById: string | null;
  content: string;
  source: MemorySource;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryConflict {
  id: string;
  content: string;
  category: MemoryCategory;
  kind: MemoryKind;
  project: string | null;
}

export interface CreateMemoryResponse extends UserMemory {
  potentialConflicts?: MemoryConflict[];
}

export interface CreateMemoryRequest {
  category?: MemoryCategory;
  kind?: MemoryKind;
  project?: string;
  sourceDetail?: string;
  supersedesId?: string;
  content: string;
}

export interface UpdateMemoryRequest {
  content?: string;
  category?: MemoryCategory;
  kind?: MemoryKind;
  status?: MemoryStatus;
  project?: string | null;
}

export interface KnowledgeDocumentSummary {
  sourceType: KnowledgeSourceType;
  sourceKey: string;
  title: string;
  project: string | null;
  chunkCount: number;
  updatedAt: string;
}

export interface KnowledgeDocumentDetail extends KnowledgeDocumentSummary {
  content: string;
}

export interface UpsertKnowledgeDocumentRequest {
  title: string;
  content: string;
  project?: string;
  sourceType?: KnowledgeSourceType;
  sourceKey?: string;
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
  knowledgeDocs: KnowledgeDocumentSummary[];
  reminders: Reminder[];
}

export type ProfileFormValues = Pick<UserProfile, 'timezone' | 'locale' | 'bio' | 'routines' | 'preferences'>;
export type ProfileFormField = keyof ProfileFormValues;
export type ProfileFieldErrors = Partial<Record<ProfileFormField, string>>;

export interface MemoryDraft {
  category: MemoryCategory;
  kind: MemoryKind;
  project: string;
  content: string;
}

export interface KnowledgeDraft {
  sourceType: KnowledgeSourceType;
  title: string;
  project: string;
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
