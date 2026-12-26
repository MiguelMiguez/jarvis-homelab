import { CalendarDays, CheckSquare, FileText, FolderKanban, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { TabPanel, Tabs, type TabItem } from '../../components/Tabs';
import { useProductivity } from '../../hooks/productivity/useProductivity';
import { AgendaSection } from './parts/AgendaSection';
import { NotesSection } from './parts/NotesSection';
import { ProjectsSection } from './parts/ProjectsSection';
import { TasksSection } from './parts/TasksSection';
import './ProductivityPage.css';

type TabId = 'agenda' | 'tasks' | 'projects' | 'notes';

export const ProductivityPage = () => {
  const [tab, setTab] = useState<TabId>('agenda');
  const p = useProductivity();

  const tabs: TabItem[] = [
    { id: 'agenda', label: 'Agenda', icon: CalendarDays },
    { id: 'tasks', label: 'Tareas', icon: CheckSquare },
    { id: 'projects', label: 'Proyectos', icon: FolderKanban },
    { id: 'notes', label: 'Notas', icon: FileText },
  ];

  return (
    <section className="productivity-page">
      <PageHeader
        icon={CheckSquare}
        eyebrow="Personal"
        title="Productividad"
        description="Agenda unificada (tareas, recordatorios y Google Calendar), proyectos y notas indexadas en RAG local."
        actions={
          <Button variant="secondary" size="sm" icon={RefreshCw} loading={p.loading} onClick={p.reload}>
            Actualizar
          </Button>
        }
      />

      {p.loading && !p.agenda ? (
        <Loader label="Cargando productividad…" />
      ) : p.error && !p.agenda ? (
        <ErrorState message={p.error} onRetry={p.reload} />
      ) : (
        <>
          <Tabs
            items={tabs}
            activeId={tab}
            onChange={(id) => setTab(id as TabId)}
            ariaLabel="Secciones de productividad"
            idPrefix="productivity"
          />
          <TabPanel idPrefix="productivity" tabId="agenda" activeId={tab}>
            {p.agenda && <AgendaSection agenda={p.agenda} />}
          </TabPanel>
          <TabPanel idPrefix="productivity" tabId="tasks" activeId={tab}>
            <TasksSection
              tasks={p.tasks}
              projects={p.projects}
              saving={p.saving}
              onCreate={p.createTask}
              onUpdate={p.updateTask}
              onDelete={p.deleteTask}
            />
          </TabPanel>
          <TabPanel idPrefix="productivity" tabId="projects" activeId={tab}>
            <ProjectsSection
              projects={p.projects}
              saving={p.saving}
              onCreate={p.createProject}
              onUpdate={p.updateProject}
              onDelete={p.deleteProject}
            />
          </TabPanel>
          <TabPanel idPrefix="productivity" tabId="notes" activeId={tab}>
            <NotesSection
              notes={p.notes}
              projects={p.projects}
              saving={p.saving}
              onCreate={p.createNote}
              onDelete={p.deleteNote}
            />
          </TabPanel>
        </>
      )}
    </section>
  );
};
