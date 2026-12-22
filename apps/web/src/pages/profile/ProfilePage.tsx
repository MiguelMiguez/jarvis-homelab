import { Bell, Brain, Check, Plus, Save, Trash2, User } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { FormField } from '../../components/FormField';
import { Input } from '../../components/Input';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { Select, type SelectOption } from '../../components/Select';
import { StatusBadge } from '../../components/StatusBadge';
import { TabPanel, Tabs, type TabItem } from '../../components/Tabs';
import { TextArea } from '../../components/TextArea';
import { useNotification } from '../../hooks/useNotification';
import type { MemoryCategory, Reminder, UserMemory, UserProfile } from '../../interfaces';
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
import { formatDateTime } from '../../utils/format';
import './ProfilePage.css';

const CATEGORY_OPTIONS: readonly SelectOption[] = [
  { value: 'general', label: 'General' },
  { value: 'preference', label: 'Preferencia' },
  { value: 'routine', label: 'Rutina' },
  { value: 'fact', label: 'Dato personal' },
  { value: 'project', label: 'Proyecto' },
];

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  general: 'General',
  preference: 'Preferencia',
  routine: 'Rutina',
  fact: 'Dato',
  project: 'Proyecto',
};

export const ProfilePage = () => {
  const { notify } = useNotification();
  const [activeTab, setActiveTab] = useState('profile');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Profile form state
  const [timezone, setTimezone] = useState('America/Argentina/Buenos_Aires');
  const [locale, setLocale] = useState('es-AR');
  const [bio, setBio] = useState('');
  const [routines, setRoutines] = useState('');
  const [preferences, setPreferences] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Memories state
  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [memoryCategory, setMemoryCategory] = useState<MemoryCategory>('general');
  const [memoryContent, setMemoryContent] = useState('');
  const [addingMemory, setAddingMemory] = useState(false);

  // Reminders state
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [reminderTitle, setReminderTitle] = useState('');
  const [reminderDue, setReminderDue] = useState('');
  const [addingReminder, setAddingReminder] = useState(false);

  const applyProfile = (p: UserProfile) => {
    setTimezone(p.timezone);
    setLocale(p.locale);
    setBio(p.bio);
    setRoutines(p.routines);
    setPreferences(p.preferences);
  };

  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
        return Promise.all([
          getProfile({ signal: controller.signal }),
          listMemories({}, { signal: controller.signal }),
          listReminders({ status: 'pending' }, { signal: controller.signal }),
        ]);
      })
      .then(([p, m, r]) => {
        if (controller.signal.aborted) return;
        applyProfile(p);
        setMemories(m);
        setReminders(r);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [nonce]);

  const handleSaveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await updateProfile({ timezone, locale, bio, routines, preferences });
      applyProfile(updated);
      notify('success', 'JARVIS usará este contexto en tus chats locales.', { title: 'Perfil guardado' });
    } catch (reason) {
      notify('error', getErrorMessage(reason), { title: 'No se pudo guardar' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddMemory = async (event: FormEvent) => {
    event.preventDefault();
    if (!memoryContent.trim()) return;
    setAddingMemory(true);
    try {
      const created = await createMemory({ category: memoryCategory, content: memoryContent.trim() });
      setMemories((prev) => [created, ...prev]);
      setMemoryContent('');
      notify('success', 'Recuerdo guardado en tu memoria local.', { title: 'Recuerdo agregado' });
    } catch (reason) {
      notify('error', getErrorMessage(reason), { title: 'No se pudo guardar' });
    } finally {
      setAddingMemory(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (reason) {
      notify('error', getErrorMessage(reason), { title: 'No se pudo eliminar' });
    }
  };

  const handleAddReminder = async (event: FormEvent) => {
    event.preventDefault();
    if (!reminderTitle.trim() || !reminderDue) return;
    setAddingReminder(true);
    try {
      const isoDue = new Date(reminderDue).toISOString();
      const created = await createReminder({ title: reminderTitle.trim(), dueAt: isoDue });
      setReminders((prev) => [...prev, created].sort((a, b) => a.dueAt.localeCompare(b.dueAt)));
      setReminderTitle('');
      setReminderDue('');
      notify('success', 'Recordatorio creado.', { title: 'Listo' });
    } catch (reason) {
      notify('error', getErrorMessage(reason), { title: 'No se pudo crear' });
    } finally {
      setAddingReminder(false);
    }
  };

  const handleCompleteReminder = async (id: string) => {
    try {
      await updateReminder(id, { status: 'completed' });
      setReminders((prev) => prev.filter((r) => r.id !== id));
      notify('success', 'Recordatorio marcado como completado.');
    } catch (reason) {
      notify('error', getErrorMessage(reason), { title: 'No se pudo actualizar' });
    }
  };

  const tabs: readonly TabItem[] = [
    { id: 'profile', label: 'Perfil y rutinas', icon: User },
    { id: 'memories', label: 'Memoria', icon: Brain, badge: memories.length },
    { id: 'reminders', label: 'Recordatorios', icon: Bell, badge: reminders.length },
  ];

  if (loading) return <Loader label="Cargando perfil personal…" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="profile-page">
      <PageHeader
        icon={User}
        title="Mi perfil y memoria"
        description="Contexto personal, rutinas y recuerdos que JARVIS usa automáticamente con modelos locales."
      />

      <p className="profile-page__privacy-note">
        Privacidad: estos datos viven únicamente en tu PostgreSQL local (con backup restic) y nunca se envían a proveedores en la nube.
      </p>

      <Tabs items={tabs} activeId={activeTab} onChange={setActiveTab} ariaLabel="Secciones de perfil" idPrefix="profile" />

      <TabPanel idPrefix="profile" tabId="profile" activeId={activeTab}>
        <Card title="Quién sos y tus rutinas" subtitle="Cuanto más claro sea este marco, mejor se adapta JARVIS a tu día a día.">
          <form className="profile-page__form" onSubmit={handleSaveProfile}>
            <div className="profile-page__row">
              <FormField label="Zona horaria (IANA)" hint="Ej. America/Argentina/Buenos_Aires">
                {(props) => <Input {...props} value={timezone} onChange={(e) => setTimezone(e.target.value)} required />}
              </FormField>
              <FormField label="Idioma / locale" hint="Ej. es-AR">
                {(props) => <Input {...props} value={locale} onChange={(e) => setLocale(e.target.value)} required />}
              </FormField>
            </div>

            <FormField label="Sobre vos" hint="A qué te dedicás, con quién vivís, intereses, equipo del homelab.">
              {(props) => (
                <TextArea
                  {...props}
                  rows={4}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Ej.: Trabajo en sistemas de lunes a viernes, me interesan el gaming, la domótica y el cine…"
                />
              )}
            </FormField>

            <FormField label="Rutinas diarias" hint="Horarios habituales (despertar, trabajo, gimnasio, cena, descanso).">
              {(props) => (
                <TextArea
                  {...props}
                  rows={4}
                  value={routines}
                  onChange={(e) => setRoutines(e.target.value)}
                  placeholder="Ej.: 07:30 me levanto, 09:00–18:00 trabajo, 19:00 entreno, 22:00 pelis o juegos en el TV…"
                />
              )}
            </FormField>

            <FormField label="Preferencias de respuesta" hint="Tono, nivel de detalle, idioma o reglas para JARVIS.">
              {(props) => (
                <TextArea
                  {...props}
                  rows={3}
                  value={preferences}
                  onChange={(e) => setPreferences(e.target.value)}
                  placeholder="Ej.: Respuestas directas en español rioplatense, sin rodeos, avisame si algo consume mucha VRAM."
                />
              )}
            </FormField>

            <div className="profile-page__actions">
              <Button type="submit" icon={Save} loading={savingProfile}>
                Guardar perfil
              </Button>
            </div>
          </form>
        </Card>
      </TabPanel>

      <TabPanel idPrefix="profile" tabId="memories" activeId={activeTab}>
        <Card
          title="Memoria persistente"
          subtitle="Hechos y preferencias que vos cargás o que JARVIS guarda cuando le pedís que recuerde algo."
        >
          <form className="profile-page__inline-form" onSubmit={handleAddMemory}>
            <FormField label="Categoría">
              {(props) => (
                <Select
                  {...props}
                  options={CATEGORY_OPTIONS}
                  value={memoryCategory}
                  onChange={(e) => setMemoryCategory(e.target.value as MemoryCategory)}
                />
              )}
            </FormField>
            <FormField label="Nuevo recuerdo">
              {(props) => (
                <Input
                  {...props}
                  value={memoryContent}
                  onChange={(e) => setMemoryContent(e.target.value)}
                  placeholder="Ej.: Prefiero películas en idioma original con subtítulos en español"
                  maxLength={500}
                />
              )}
            </FormField>
            <Button type="submit" icon={Plus} loading={addingMemory} disabled={!memoryContent.trim()}>
              Agregar
            </Button>
          </form>

          {memories.length === 0 ? (
            <EmptyState
              icon={Brain}
              title="Sin recuerdos guardados"
              description="Agregá recuerdos arriba o pedile a JARVIS en el chat que recuerde algo sobre vos."
            />
          ) : (
            <ul className="profile-page__list">
              {memories.map((memory) => (
                <li key={memory.id} className="profile-page__item">
                  <div className="profile-page__item-body">
                    <span>{memory.content}</span>
                    <div className="profile-page__item-meta">
                      <StatusBadge label={CATEGORY_LABELS[memory.category]} variant="info" size="sm" />
                      <span>{memory.source === 'assistant' ? 'Guardado por JARVIS' : 'Cargado por vos'}</span>
                      <span>· {formatDateTime(memory.updatedAt)}</span>
                    </div>
                  </div>
                  <div className="profile-page__item-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Trash2}
                      onClick={() => void handleDeleteMemory(memory.id)}
                      aria-label="Eliminar recuerdo"
                    >
                      Borrar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </TabPanel>

      <TabPanel idPrefix="profile" tabId="reminders" activeId={activeTab}>
        <Card title="Recordatorios pendientes" subtitle="También podés crearlos y completarlos conversando con JARVIS.">
          <form className="profile-page__reminder-form" onSubmit={handleAddReminder}>
            <FormField label="Recordatorio">
              {(props) => (
                <Input
                  {...props}
                  value={reminderTitle}
                  onChange={(e) => setReminderTitle(e.target.value)}
                  placeholder="Ej.: Correr memtest86+ en el servidor"
                  maxLength={200}
                />
              )}
            </FormField>
            <FormField label="Fecha y hora">
              {(props) => (
                <Input
                  {...props}
                  type="datetime-local"
                  value={reminderDue}
                  onChange={(e) => setReminderDue(e.target.value)}
                />
              )}
            </FormField>
            <Button type="submit" icon={Plus} loading={addingReminder} disabled={!reminderTitle.trim() || !reminderDue}>
              Crear
            </Button>
          </form>

          {reminders.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No tenés recordatorios pendientes"
              description="Creá uno arriba o pedile a JARVIS en el chat que te recuerde algo."
            />
          ) : (
            <ul className="profile-page__list">
              {reminders.map((reminder) => (
                <li key={reminder.id} className="profile-page__item">
                  <div className="profile-page__item-body">
                    <strong>{reminder.title}</strong>
                    {reminder.notes && <span>{reminder.notes}</span>}
                    <div className="profile-page__item-meta">
                      <StatusBadge label="Pendiente" variant="warning" size="sm" />
                      <span>Para: {formatDateTime(reminder.dueAt)}</span>
                    </div>
                  </div>
                  <div className="profile-page__item-actions">
                    <Button variant="outline" size="sm" icon={Check} onClick={() => void handleCompleteReminder(reminder.id)}>
                      Completar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </TabPanel>
    </div>
  );
};
