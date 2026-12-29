import { AlertTriangle, Bell, CalendarDays, CheckCircle2 } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { Stack } from '../../../components/Stack';
import { StatCard } from '../../../components/StatCard';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import type {
  AgendaCalendarEvent,
  AgendaReminderItem,
  AgendaReport,
  Task,
} from '../../../interfaces';
import { formatDateTime } from '../../../utils/format';

const PRIORITY_BADGE = {
  urgent: { label: 'Urgente', variant: 'danger' as const },
  high: { label: 'Alta', variant: 'warning' as const },
  medium: { label: 'Media', variant: 'accent' as const },
  low: { label: 'Baja', variant: 'neutral' as const },
};

const TASK_COLS: TableColumn<Task>[] = [
  { field: 'title', headerName: 'Tarea', flex: 1.5, minWidth: 160, ellipsis: true },
  {
    field: 'priority',
    headerName: 'Prioridad',
    minWidth: 100,
    renderCell: (row) => {
      const b = PRIORITY_BADGE[row.priority];
      return <StatusBadge size="sm" label={b.label} variant={b.variant} />;
    },
  },
  {
    field: 'dueAt',
    headerName: 'Vence',
    minWidth: 140,
    mono: true,
    valueGetter: (row) => (row.dueAt ? formatDateTime(new Date(row.dueAt)) : 'Sin fecha'),
  },
];

const REMINDER_COLS: TableColumn<AgendaReminderItem>[] = [
  { field: 'title', headerName: 'Recordatorio', flex: 1.5, minWidth: 160, ellipsis: true },
  {
    field: 'dueAt',
    headerName: 'Cuándo',
    minWidth: 140,
    mono: true,
    valueGetter: (row) => formatDateTime(new Date(row.dueAt)),
  },
];

const CALENDAR_COLS: TableColumn<AgendaCalendarEvent>[] = [
  { field: 'summary', headerName: 'Evento', flex: 1.4, minWidth: 160, ellipsis: true },
  { field: 'calendarName', headerName: 'Calendario', minWidth: 130, hideBelow: 'sm' },
  { field: 'start', headerName: 'Inicio', minWidth: 140, mono: true },
];

export const AgendaSection = ({ agenda }: { agenda: AgendaReport }) => (
  <Stack gap="md">
    <div className="productivity-page__stats">
      <StatCard
        label="Tareas vencidas"
        value={agenda.overdueTasks.length}
        icon={AlertTriangle}
        status={agenda.overdueTasks.length > 0 ? 'danger' : 'success'}
      />
      <StatCard
        label={`Próximas (${agenda.days} d)`}
        value={agenda.upcomingTasks.length}
        icon={CheckCircle2}
        status="accent"
      />
      <StatCard
        label="Recordatorios"
        value={agenda.pendingReminders.length}
        icon={Bell}
        status="neutral"
      />
      <StatCard
        label="Eventos calendario"
        value={agenda.calendarAvailable ? agenda.calendarEvents.length : null}
        icon={CalendarDays}
        description={agenda.calendarAvailable ? 'Google Calendar vía HA' : 'HA no disponible'}
      />
    </div>

    <div className="productivity-page__grid">
      <Card title="Tareas vencidas" headingLevel={2}>
        {agenda.overdueTasks.length === 0 ? (
          <EmptyState size="sm" icon={CheckCircle2} title="Sin tareas vencidas" />
        ) : (
          <Table
            ariaLabel="Tareas vencidas"
            rows={agenda.overdueTasks}
            columns={TASK_COLS}
            getRowId={(r) => r.id}
            density="compact"
            pageSizeOptions={[5, 10]}
          />
        )}
      </Card>

      <Card title="Próximas y prioritarias" headingLevel={2}>
        {agenda.upcomingTasks.length === 0 ? (
          <EmptyState size="sm" icon={CheckCircle2} title="Nada urgente en agenda" />
        ) : (
          <Table
            ariaLabel="Tareas próximas"
            rows={agenda.upcomingTasks}
            columns={TASK_COLS}
            getRowId={(r) => r.id}
            density="compact"
            pageSizeOptions={[5, 10]}
          />
        )}
      </Card>
    </div>

    <div className="productivity-page__grid">
      <Card title="Recordatorios pendientes" headingLevel={2}>
        {agenda.pendingReminders.length === 0 ? (
          <EmptyState size="sm" icon={Bell} title="Sin recordatorios próximos" />
        ) : (
          <Table
            ariaLabel="Recordatorios pendientes"
            rows={agenda.pendingReminders}
            columns={REMINDER_COLS}
            getRowId={(r) => r.id}
            density="compact"
            pageSizeOptions={[5, 10]}
          />
        )}
      </Card>

      <Card title="Google Calendar (vía Home Assistant)" headingLevel={2}>
        {agenda.calendarEvents.length === 0 ? (
          <EmptyState
            size="sm"
            icon={CalendarDays}
            title={agenda.calendarAvailable ? 'Sin eventos próximos' : 'Calendario no disponible'}
          />
        ) : (
          <Table
            ariaLabel="Eventos de calendario"
            rows={agenda.calendarEvents}
            columns={CALENDAR_COLS}
            getRowId={(r) => `${r.calendarId}:${r.start}:${r.summary}`}
            density="compact"
            pageSizeOptions={[5, 10]}
          />
        )}
      </Card>
    </div>
  </Stack>
);
