import { Bell, Brain, Lock, User } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../components/Banner';
import { ErrorState } from '../../components/ErrorState';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { Stack } from '../../components/Stack';
import { TabPanel, Tabs, type TabItem } from '../../components/Tabs';
import { useMemoryActions, useProfileForm, useProfileOverview, useReminderActions } from '../../hooks/profile/useProfile';
import { MemoriesSection } from './parts/MemoriesSection';
import { ProfileFormSection } from './parts/ProfileFormSection';
import { RemindersSection } from './parts/RemindersSection';

const TAB_PREFIX = 'profile';

export const ProfilePage = () => {
  const overview = useProfileOverview();
  const form = useProfileForm(overview.data?.profile ?? null, overview.update);
  const memoryActions = useMemoryActions(overview.update);
  const reminderActions = useReminderActions(overview.update);
  const [activeTab, setActiveTab] = useState('profile');

  if (overview.loading && !overview.data) return <Loader label="Cargando perfil personal…" />;
  if (!overview.data) return <ErrorState message={overview.error ?? 'No se pudo cargar tu perfil'} onRetry={overview.reload} />;

  const { memories, reminders } = overview.data;
  const tabs: readonly TabItem[] = [
    { id: 'profile', label: 'Perfil y rutinas', icon: User },
    { id: 'memories', label: 'Memoria', icon: Brain, badge: memories.length },
    { id: 'reminders', label: 'Recordatorios', icon: Bell, badge: reminders.length },
  ];

  return (
    <Stack as="section" gap="lg">
      <PageHeader
        icon={User}
        eyebrow="Asistente"
        title="Mi perfil y memoria"
        description="Contexto personal, rutinas y recuerdos que JARVIS usa automáticamente con modelos locales."
      />

      <Banner variant="info" icon={Lock} title="Privacidad">
        Estos datos viven únicamente en tu PostgreSQL local (con backup restic) y nunca se envían a proveedores en la nube.
      </Banner>

      <Tabs items={tabs} activeId={activeTab} onChange={setActiveTab} ariaLabel="Secciones de perfil" idPrefix={TAB_PREFIX} />

      <TabPanel idPrefix={TAB_PREFIX} tabId="profile" activeId={activeTab}>
        <ProfileFormSection
          values={form.values}
          errors={form.fieldErrors}
          saving={form.saving}
          onChange={form.setField}
          onSubmit={() => void form.save()}
        />
      </TabPanel>

      <TabPanel idPrefix={TAB_PREFIX} tabId="memories" activeId={activeTab}>
        <MemoriesSection
          memories={memories}
          draft={memoryActions.draft}
          onDraftChange={memoryActions.setDraftField}
          adding={memoryActions.adding}
          onAdd={() => void memoryActions.add()}
          pendingDelete={memoryActions.pendingDelete}
          deleting={memoryActions.deleting}
          onRequestDelete={memoryActions.requestDelete}
          onCancelDelete={memoryActions.cancelDelete}
          onConfirmDelete={() => void memoryActions.confirmDelete()}
        />
      </TabPanel>

      <TabPanel idPrefix={TAB_PREFIX} tabId="reminders" activeId={activeTab}>
        <RemindersSection
          reminders={reminders}
          draft={reminderActions.draft}
          onDraftChange={reminderActions.setDraftField}
          adding={reminderActions.adding}
          onAdd={() => void reminderActions.add()}
          completingId={reminderActions.completingId}
          onComplete={(reminder) => void reminderActions.complete(reminder)}
        />
      </TabPanel>
    </Stack>
  );
};
