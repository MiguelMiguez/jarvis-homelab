import { useCallback, useState } from 'react';
import type {
  KnowledgeDocumentSummary,
  KnowledgeDraft,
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
  deleteKnowledgeDocument,
  deleteMemory,
  deleteReminder,
  getProfile,
  listKnowledgeDocuments,
  listMemories,
  listReminders,
  updateMemory,
  updateProfile,
  updateReminder,
  upsertKnowledgeDocument,
} from '../../services/profile.service';
import { getErrorMessage } from '../../utils/errors';
import { hasFieldErrors, validateProfileForm } from '../../utils/profileValidation';
import { useAsyncResource } from '../useAsyncResource';
import { useNotification } from '../useNotification';

/** Applies a local change to the loaded overview (no-op while nothing is loaded). */
export type ProfileOverviewUpdater = (update: (current: ProfileOverview) => ProfileOverview) => void;

/** Profile + memories + RAG knowledge docs + pending reminders, loaded together. */
export function useProfileOverview() {
  const resource = useAsyncResource<ProfileOverview>(
    async (signal) => {
      const [profile, memories, knowledgeDocs, reminders] = await Promise.all([
        getProfile({ signal }),
        listMemories({ status: 'all' }, { signal }),
        listKnowledgeDocuments({}, { signal }),
        listReminders({ status: 'pending' }, { signal }),
      ]);
      return { profile, memories, knowledgeDocs, reminders };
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

const EMPTY_MEMORY_DRAFT: MemoryDraft = { category: 'general', kind: 'fact', project: '', content: '' };

/** Add enriched memories, toggle active/outdated status, and delete behind a confirmation dialog. */
export function useMemoryActions(update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<MemoryDraft>(EMPTY_MEMORY_DRAFT);
  const [adding, setAdding] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<UserMemory | null>(null);
  const [deleting, setDeleting] = useState(false);

  const setDraftField = useCallback(<K extends keyof MemoryDraft>(field: K, value: MemoryDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const add = async () => {
    const content = draft.content.trim();
    if (!content) return;
    const project = draft.project.trim() || undefined;
    setAdding(true);
    try {
      const created = await createMemory({
        category: draft.category,
        kind: draft.kind,
        project,
        content,
      });
      const { potentialConflicts, ...memory } = created;
      update((current) => ({ ...current, memories: [memory, ...current.memories] }));
      setDraft((current) => ({ ...current, content: '' }));
      if (potentialConflicts && potentialConflicts.length > 0) {
        notification.warning(
          `Se detectaron ${potentialConflicts.length} recuerdo(s) activo(s) similar(es). Revisá si conviene marcarlos como desactualizados.`,
          { title: 'Recuerdo guardado con posible conflicto' },
        );
      } else {
        notification.success('Recuerdo guardado en tu memoria local.', { title: 'Recuerdo agregado' });
      }
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo guardar' });
    } finally {
      setAdding(false);
    }
  };

  const toggleOutdated = async (memory: UserMemory) => {
    const nextStatus = memory.status === 'active' ? 'outdated' : 'active';
    setTogglingId(memory.id);
    try {
      const updated = await updateMemory(memory.id, { status: nextStatus });
      update((current) => ({
        ...current,
        memories: current.memories.map((item) => (item.id === memory.id ? updated : item)),
      }));
      notification.success(
        nextStatus === 'outdated'
          ? 'Recuerdo marcado como desactualizado (no se usará en nuevos chats).'
          : 'Recuerdo reactivado.',
      );
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo actualizar' });
    } finally {
      setTogglingId(null);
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
    togglingId,
    toggleOutdated,
    pendingDelete,
    requestDelete: setPendingDelete,
    cancelDelete,
    confirmDelete,
    deleting,
  };
}

const EMPTY_KNOWLEDGE_DRAFT: KnowledgeDraft = { sourceType: 'note', title: '', project: '', content: '' };

/** Index/replace and delete personal RAG knowledge documents. */
export function useKnowledgeActions(update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<KnowledgeDraft>(EMPTY_KNOWLEDGE_DRAFT);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<KnowledgeDocumentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const setDraftField = useCallback(<K extends keyof KnowledgeDraft>(field: K, value: KnowledgeDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const save = async () => {
    const title = draft.title.trim();
    const content = draft.content.trim();
    if (!title || !content) return;
    setSaving(true);
    try {
      const saved = await upsertKnowledgeDocument({
        sourceType: draft.sourceType,
        title,
        project: draft.project.trim() || undefined,
        content,
      });
      update((current) => {
        const filtered = current.knowledgeDocs.filter(
          (doc) => !(doc.sourceType === saved.sourceType && doc.sourceKey === saved.sourceKey),
        );
        return { ...current, knowledgeDocs: [saved, ...filtered] };
      });
      setDraft((current) => ({ ...current, title: '', content: '' }));
      notification.success(`Documento indexado en ${saved.chunkCount} fragmento(s).`, { title: 'Conocimiento guardado' });
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo indexar' });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const { sourceType, sourceKey } = pendingDelete;
    setDeleting(true);
    try {
      await deleteKnowledgeDocument(sourceType, sourceKey);
      update((current) => ({
        ...current,
        knowledgeDocs: current.knowledgeDocs.filter(
          (doc) => !(doc.sourceType === sourceType && doc.sourceKey === sourceKey),
        ),
      }));
      notification.success('Documento eliminado de la base de conocimiento.');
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
    saving,
    save,
    pendingDelete,
    requestDelete: setPendingDelete,
    cancelDelete,
    confirmDelete,
    deleting,
  };
}

const EMPTY_REMINDER_DRAFT: ReminderDraft = { title: '', dueAt: '' };

const byDueDate = (a: Reminder, b: Reminder) => a.dueAt.localeCompare(b.dueAt);

/** Create pending reminders, mark them completed, or delete them. */
export function useReminderActions(update: ProfileOverviewUpdater) {
  const notification = useNotification();
  const [draft, setDraft] = useState<ReminderDraft>(EMPTY_REMINDER_DRAFT);
  const [adding, setAdding] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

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

  const remove = async (reminder: Reminder) => {
    setDeletingId(reminder.id);
    try {
      await deleteReminder(reminder.id);
      update((current) => ({ ...current, reminders: current.reminders.filter((item) => item.id !== reminder.id) }));
      notification.success('Recordatorio eliminado.');
    } catch (reason) {
      notification.error(getErrorMessage(reason), { title: 'No se pudo eliminar' });
    } finally {
      setDeletingId(null);
    }
  };

  return { draft, setDraftField, adding, add, completingId, complete, deletingId, remove };
}
