import { Bell, BookOpen, Brain, Lock, ShieldCheck, User } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../components/Banner';
import { ErrorState } from '../../components/ErrorState';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { Stack } from '../../components/Stack';
import { TabPanel, Tabs, type TabItem } from '../../components/Tabs';
import {
  useKnowledgeActions,
  useMemoryActions,
  useProfileForm,
  useProfileOverview,
  useReminderActions,
} from '../../hooks/profile/useProfile';
import { useTotp } from '../../hooks/profile/useTotp';
import { KnowledgeSection } from './parts/KnowledgeSection';
import { MemoriesSection } from './parts/MemoriesSection';
import { NotificationsSection } from './parts/NotificationsSection';
import { ProfileFormSection } from './parts/ProfileFormSection';
import { RemindersSection } from './parts/RemindersSection';
import { SecuritySection } from './parts/SecuritySection';

const TAB_PREFIX = 'profile';

export const ProfilePage = () => {
  const overview = useProfileOverview();
  const form = useProfileForm(overview.data?.profile ?? null, overview.update);
  const memoryActions = useMemoryActions(overview.update);
  const knowledgeActions = useKnowledgeActions(overview.update);
  const reminderActions = useReminderActions(overview.update);
  const totp = useTotp();
  const [activeTab, setActiveTab] = useState('profile');

  if (overview.loading && !overview.data) return <Loader label="Cargando perfil personal…" />;
  if (!overview.data) return <ErrorState message={overview.error ?? 'No se pudo cargar tu perfil'} onRetry={overview.reload} />;

  const { memories, knowledgeDocs, reminders } = overview.data;
  const activeMemories = memories.filter((m) => m.status === 'active').length;
  const tabs: readonly TabItem[] = [
    { id: 'profile', label: 'Perfil y rutinas', icon: User },
    { id: 'memories', label: 'Memoria', icon: Brain, badge: activeMemories },
    { id: 'knowledge', label: 'Conocimiento', icon: BookOpen, badge: knowledgeDocs.length },
    { id: 'reminders', label: 'Recordatorios', icon: Bell, badge: reminders.length },
    { id: 'security', label: 'Seguridad', icon: ShieldCheck },
  ];

  return (
    <Stack as="section" gap="lg">
      <PageHeader
        icon={User}
        eyebrow="Asistente"
        title="Mi perfil y memoria"
        description="Contexto personal, recuerdos con procedencia y base de conocimiento (RAG) usados con modelos locales."
      />

      <Banner variant="info" icon={Lock} title="Privacidad">
        Estos datos viven únicamente en tu PostgreSQL local (con backup restic) y nunca se envían a proveedores en la nube.
      </Banner>

      <Tabs items={tabs} activeId={activeTab} onChange={setActiveTab} ariaLabel="Secciones de perfil" idPrefix={TAB_PREFIX} />

      <TabPanel idPrefix={TAB_PREFIX} tabId="profile" activeId={activeTab}>
        <Stack gap="lg">
          <ProfileFormSection
            values={form.values}
            errors={form.fieldErrors}
            saving={form.saving}
            onChange={form.setField}
            onSubmit={() => void form.save()}
          />
          <NotificationsSection profile={overview.data.profile} onUpdate={overview.update} />
        </Stack>
      </TabPanel>

      <TabPanel idPrefix={TAB_PREFIX} tabId="memories" activeId={activeTab}>
        <MemoriesSection
          memories={memories}
          draft={memoryActions.draft}
          onDraftChange={memoryActions.setDraftField}
          adding={memoryActions.adding}
          onAdd={() => void memoryActions.add()}
          togglingId={memoryActions.togglingId}
          onToggleOutdated={(memory) => void memoryActions.toggleOutdated(memory)}
          pendingDelete={memoryActions.pendingDelete}
          deleting={memoryActions.deleting}
          onRequestDelete={memoryActions.requestDelete}
          onCancelDelete={memoryActions.cancelDelete}
          onConfirmDelete={() => void memoryActions.confirmDelete()}
        />
      </TabPanel>

      <TabPanel idPrefix={TAB_PREFIX} tabId="knowledge" activeId={activeTab}>
        <KnowledgeSection
          documents={knowledgeDocs}
          draft={knowledgeActions.draft}
          onDraftChange={knowledgeActions.setDraftField}
          saving={knowledgeActions.saving}
          onSave={() => void knowledgeActions.save()}
          pendingDelete={knowledgeActions.pendingDelete}
          deleting={knowledgeActions.deleting}
          onRequestDelete={knowledgeActions.requestDelete}
          onCancelDelete={knowledgeActions.cancelDelete}
          onConfirmDelete={() => void knowledgeActions.confirmDelete()}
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
          deletingId={reminderActions.deletingId}
          onDelete={(reminder) => void reminderActions.remove(reminder)}
        />
      </TabPanel>

      <TabPanel idPrefix={TAB_PREFIX} tabId="security" activeId={activeTab}>
        <SecuritySection
          status={totp.status}
          loading={totp.loading}
          error={totp.error}
          onRetry={totp.reload}
          setup={totp.setup}
          recoveryCodes={totp.recoveryCodes}
          working={totp.working}
          onBeginSetup={() => void totp.beginSetup()}
          onCancelSetup={totp.cancelSetup}
          onDismissRecoveryCodes={totp.dismissRecoveryCodes}
          onEnable={totp.enable}
          onDisable={totp.disable}
          onCopy={(text, label) => void totp.copy(text, label)}
        />
      </TabPanel>
    </Stack>
  );
};
