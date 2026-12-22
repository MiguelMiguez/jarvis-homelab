import { useCallback, useState } from 'react';
import type {
  MemoryDraft,
  ProfileFieldErrors,
  ProfileFormField,
  ProfileFormValues,
  ProfileOverview,
  Reminder,
  ReminderDraft,
  UserMemory,
  UserProfile,
} from '../../interfaces';
import {
  createMemory,
  createReminder,
  deleteMemory,
  getProfile,
  listMemories,
  listReminders,
  updateProfile,
  updateReminder,
} from '../../services/profile.service';
import { getErrorMessage } from '../../utils/errors';
import { hasFieldErrors, validateProfileForm } from '../../utils/profileValidation';
import { useAsyncResource } from '../useAsyncResource';
import { useNotification } from '../useNotification';

/** Applies a local change to the loaded overview (no-op while nothing is loaded). */
export type ProfileOverviewUpdater = (update: (current: ProfileOverview) => ProfileOverview) => void;

/** Profile + memories + pending reminders, loaded together (one loading/error state). */
export function useProfileOverview() {
  const resource = useAsyncResource<ProfileOverview>(
    async (signal) => {
      const [profile, memories, reminders] = await Promise.all([
        getProfile({ signal }),
        listMemories({}, { signal }),
        listReminders({ status: 'pending' }, { signal }),
      ]);
      return { profile, memories, reminders };
    },
    'profile',
    'No se pudo cargar tu perfil',
  );
  const { setData } = resource;
  const update = useCallback<ProfileOverviewUpdater>(
    (apply) => setData((current) => (current ? apply(current) : current)),
    [setData],
  );
  return { ...resource, update };
}

function toFormValues(profile: UserProfile | null): ProfileFormValues {
  return {
    timezone: profile?.timezone ?? '',
    locale: profile?.locale ?? '',
    bio: profile?.bio ?? '',
    routines: profile?.routines ?? '',
    preferences: profile?.preferences ?? '',
  };
}

/**
 * Profile form: unsaved edits live in a draft layered over the loaded profile, so the form shows
 * server values until the user types and survives tab switches (state lives in the page).
 */
export function useProfileForm(profile: UserProfile | null, update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<Partial<ProfileFormValues>>({});
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const values: ProfileFormValues = { ...toFormValues(profile), ...draft };

  const setField = useCallback((field: ProfileFormField, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  }, []);

  const save = async () => {
    const errors = validateProfileForm(values);
    setFieldErrors(errors);
    if (hasFieldErrors(errors)) return;

    setSaving(true);
    try {
      const updated = await updateProfile({ ...values, timezone: values.timezone.trim(), locale: values.locale.trim() });
      update((current) => ({ ...current, profile: updated }));
      setDraft({});
      notification.success('JARVIS usará este contexto en tus chats locales.', { title: 'Perfil guardado' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo guardar' });
    } finally {
      setSaving(false);
    }
  };

  return { values, setField, fieldErrors, saving, save };
}

const EMPTY_MEMORY_DRAFT: MemoryDraft = { category: 'general', content: '' };

/** Add memories and delete them behind a confirmation dialog. */
export function useMemoryActions(update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<MemoryDraft>(EMPTY_MEMORY_DRAFT);
  const [adding, setAdding] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<UserMemory | null>(null);
  const [deleting, setDeleting] = useState(false);

  const setDraftField = useCallback(<K extends keyof MemoryDraft>(field: K, value: MemoryDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const add = async () => {
    const content = draft.content.trim();
    if (!content) return;
    setAdding(true);
    try {
      const created = await createMemory({ category: draft.category, content });
      update((current) => ({ ...current, memories: [created, ...current.memories] }));
      setDraft((current) => ({ ...current, content: '' }));
      notification.success('Recuerdo guardado en tu memoria local.', { title: 'Recuerdo agregado' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo guardar' });
    } finally {
      setAdding(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setDeleting(true);
    try {
      await deleteMemory(id);
      update((current) => ({ ...current, memories: current.memories.filter((memory) => memory.id !== id) }));
      notification.success('Recuerdo eliminado de tu memoria local.');
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo eliminar' });
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  return {
    draft,
    setDraftField,
    adding,
    add,
    pendingDelete,
    requestDelete: setPendingDelete,
    cancelDelete,
    confirmDelete,
    deleting,
  };
}

const EMPTY_REMINDER_DRAFT: ReminderDraft = { title: '', dueAt: '' };

const byDueDate = (a: Reminder, b: Reminder) => a.dueAt.localeCompare(b.dueAt);

/** Create pending reminders and mark them completed. */
export function useReminderActions(update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<ReminderDraft>(EMPTY_REMINDER_DRAFT);
  const [adding, setAdding] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);

  const setDraftField = useCallback((field: keyof ReminderDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const add = async () => {
    const title = draft.title.trim();
    if (!title || !draft.dueAt) return;
    setAdding(true);
    try {
      const created = await createReminder({ title, dueAt: new Date(draft.dueAt).toISOString() });
      update((current) => ({ ...current, reminders: [...current.reminders, created].sort(byDueDate) }));
      setDraft(EMPTY_REMINDER_DRAFT);
      notification.success('Recordatorio creado.', { title: 'Listo' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo crear' });
    } finally {
      setAdding(false);
    }
  };

  const complete = async (reminder: Reminder) => {
    setCompletingId(reminder.id);
    try {
      await updateReminder(reminder.id, { status: 'completed' });
      update((current) => ({ ...current, reminders: current.reminders.filter((item) => item.id !== reminder.id) }));
      notification.success('Recordatorio marcado como completado.');
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo actualizar' });
    } finally {
      setCompletingId(null);
    }
  };

  return { draft, setDraftField, adding, add, completingId, complete };
}
