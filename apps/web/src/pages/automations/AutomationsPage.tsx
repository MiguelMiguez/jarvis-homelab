import { History, Play, Plus, Power, RefreshCw, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DynamicForm, type DynamicFormField } from '../../components/DynamicForm';
import { ErrorState } from '../../components/ErrorState';
import { Loader } from '../../components/Loader';
import { Modal } from '../../components/Modal';
import { PageHeader } from '../../components/PageHeader';
import { Stack } from '../../components/Stack';
import { StatusBadge } from '../../components/StatusBadge';
import { Table, type TableColumn, type TableRowAction } from '../../components/Table';
import { useAutomations } from '../../hooks/automations/useAutomations';
import type { AutomationActionType, AutomationItem, AutomationRunItem } from '../../interfaces';
import { formatDateTime } from '../../utils/format';

const ACTION_OPTIONS: readonly { value: AutomationActionType; label: string }[] = [
  { value: 'assistant_prompt', label: 'Flujo IA encadenado (web, Notion, Drive…)' },
  { value: 'notify_digest', label: 'Resumen diario (agenda + servidor)' },
  { value: 'notify_message', label: 'Mensaje personalizado por ntfy' },
  { value: 'productivity_agenda', label: 'Agenda de productividad' },
  { value: 'homelab_health_report', label: 'Reporte de salud del homelab' },
  { value: 'endpoints_health_report', label: 'Reporte de servicios internos' },
];

const ACTION_LABELS: Record<AutomationActionType, string> = {
  assistant_prompt: 'Flujo IA (L0/L1)',
  notify_digest: 'Resumen diario',
  notify_message: 'Mensaje ntfy',
  productivity_agenda: 'Agenda',
  homelab_health_report: 'Salud homelab',
  endpoints_health_report: 'Servicios internos',
};

const YES_NO_OPTIONS = [
  { value: 'true', label: 'Sí' },
  { value: 'false', label: 'No' },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')} h`,
}));

const MINUTE_OPTIONS = [
  { value: '0', label: '00' },
  { value: '15', label: '15' },
  { value: '30', label: '30' },
  { value: '45', label: '45' },
];

const RUN_STATUS_BADGE = {
  succeeded: { label: 'OK', variant: 'success' as const },
  failed: { label: 'Falló', variant: 'danger' as const },
  skipped_quiet_hours: { label: 'Silencioso', variant: 'neutral' as const },
};

const RUN_COLUMNS: TableColumn<AutomationRunItem>[] = [
  {
    field: 'startedAt',
    headerName: 'Fecha',
    minWidth: 145,
    mono: true,
    valueGetter: (r) => formatDateTime(new Date(r.startedAt)),
  },
  { field: 'trigger', headerName: 'Origen', minWidth: 95 },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 110,
    renderCell: (row) => {
      const b = RUN_STATUS_BADGE[row.status];
      return <StatusBadge size="sm" dot label={b.label} variant={b.variant} />;
    },
  },
  { field: 'summary', headerName: 'Resumen', flex: 1.5, minWidth: 200, ellipsis: true },
];

export const AutomationsPage = () => {
  const a = useAutomations();
  const [name, setName] = useState('');
  const [actionType, setActionType] = useState<AutomationActionType>('notify_digest');
  const [hour, setHour] = useState('8');
  const [minute, setMinute] = useState('0');
  const [message, setMessage] = useState('');
  const [prompt, setPrompt] = useState('');
  const [notifyOnComplete, setNotifyOnComplete] = useState<'true' | 'false'>('true');
  const [respectQuietHours, setRespectQuietHours] = useState<'true' | 'false'>('true');
  const [confirmDelete, setConfirmDelete] = useState<AutomationItem | null>(null);

  const fields: DynamicFormField[] = [
    { kind: 'input', id: 'auto-name', label: 'Nombre', value: name, onChange: setName, required: true, maxLength: 120, width: 'fill' },
    {
      kind: 'select',
      id: 'auto-action',
      label: 'Acción segura (L0/L1)',
      value: actionType,
      onChange: (v) => setActionType(v as AutomationActionType),
      options: ACTION_OPTIONS,
      width: 'md',
    },
    { kind: 'select', id: 'auto-hour', label: 'Hora', value: hour, onChange: setHour, options: HOUR_OPTIONS, width: 'sm' },
    { kind: 'select', id: 'auto-min', label: 'Minuto', value: minute, onChange: setMinute, options: MINUTE_OPTIONS, width: 'sm' },
    ...(actionType === 'notify_message'
      ? [
          {
            kind: 'input' as const,
            id: 'auto-msg',
            label: 'Mensaje',
            value: message,
            onChange: setMessage,
            maxLength: 1000,
            width: 'full' as const,
          },
        ]
      : []),
    ...(actionType === 'assistant_prompt'
      ? [
          {
            kind: 'textarea' as const,
            id: 'auto-prompt',
            label: 'Instrucción encadenada (L0/L1 local)',
            value: prompt,
            onChange: setPrompt,
            required: true,
            rows: 3,
            maxLength: 1500,
            placeholder:
              'Ej.: Buscá las noticias políticas y económicas más importantes de ayer en Argentina y el mundo, creá una página en Notion con la fecha de hoy y resumí los titulares.',
            width: 'full' as const,
          },
          {
            kind: 'select' as const,
            id: 'auto-notify-complete',
            label: 'Notificar por ntfy al terminar',
            value: notifyOnComplete,
            onChange: (v: string) => setNotifyOnComplete(v === 'false' ? 'false' : 'true'),
            options: YES_NO_OPTIONS,
            width: 'sm' as const,
          },
          {
            kind: 'select' as const,
            id: 'auto-quiet-hours',
            label: 'Respetar horario silencioso',
            value: respectQuietHours,
            onChange: (v: string) => setRespectQuietHours(v === 'false' ? 'false' : 'true'),
            options: YES_NO_OPTIONS,
            width: 'sm' as const,
          },
        ]
      : []),
  ];

  const promptTooShort = actionType === 'assistant_prompt' && prompt.trim().length < 5;

  const handleSubmit = async () => {
    if (!name.trim() || promptTooShort) return;
    const actionConfig =
      actionType === 'assistant_prompt'
        ? { prompt: prompt.trim(), notifyOnComplete: notifyOnComplete === 'true' }
        : actionType === 'notify_message' && message.trim()
          ? { message: message.trim() }
          : {};
    const ok = await a.create({
      name: name.trim(),
      actionType,
      scheduleHour: Number(hour),
      scheduleMinute: Number(minute),
      actionConfig,
      respectQuietHours: respectQuietHours === 'true',
    });
    if (ok) {
      setName('');
      setMessage('');
      setPrompt('');
    }
  };

  const columns: TableColumn<AutomationItem>[] = [
    { field: 'name', headerName: 'Nombre', flex: 1.4, minWidth: 160, ellipsis: true },
    {
      field: 'actionType',
      headerName: 'Acción',
      minWidth: 140,
      valueGetter: (r) => ACTION_LABELS[r.actionType],
    },
    {
      field: 'scheduleHour',
      headerName: 'Horario',
      minWidth: 90,
      mono: true,
      valueGetter: (r) => `${String(r.scheduleHour).padStart(2, '0')}:${String(r.scheduleMinute).padStart(2, '0')}`,
    },
    {
      field: 'enabled',
      headerName: 'Estado',
      minWidth: 110,
      renderCell: (row) => (
        <StatusBadge size="sm" dot label={row.enabled ? 'Activa' : 'Pausada'} variant={row.enabled ? 'success' : 'neutral'} />
      ),
    },
    {
      field: 'lastRunAt',
      headerName: 'Última ejecución',
      minWidth: 150,
      mono: true,
      hideBelow: 'sm',
      valueGetter: (r) => (r.lastRunAt ? formatDateTime(new Date(r.lastRunAt)) : 'Nunca'),
    },
  ];

  const rowActions: TableRowAction<AutomationItem>[] = [
    { icon: Play, label: 'Ejecutar ahora', onClick: (row) => void a.runNow(row), disabled: () => a.saving },
    {
      icon: Power,
      label: 'Activar / pausar',
      onClick: (row) => void a.update(row.id, { enabled: !row.enabled }),
      disabled: () => a.saving,
    },
    { icon: History, label: 'Historial', onClick: (row) => void a.openHistory(row) },
    { icon: Trash2, label: 'Eliminar', tone: 'danger', onClick: (row) => setConfirmDelete(row) },
  ];

  return (
    <Stack as="section" gap="lg">
      <PageHeader
        icon={Zap}
        eyebrow="Proactivo"
        title="Automatizaciones"
        description="Rutinas programadas livianas dentro de NestJS + PostgreSQL (sin contenedores extra)."
        actions={
          <Button variant="secondary" size="sm" icon={RefreshCw} loading={a.loading} onClick={a.reload}>
            Actualizar
          </Button>
        }
      />

      <Banner variant="info" icon={ShieldCheck} title="Catálogo seguro (L0/L1)">
        Las automatizaciones envían notificaciones, reportes de estado y flujos IA locales encadenados (L0/L1, como buscar noticias y crear páginas en Notion), respetando tu configuración de horario silencioso y el Modo Juego. Nunca ejecutan acciones L2/L3 ni comandos del host.
      </Banner>

      <Card title="Nueva automatización" headingLevel={2}>
        <DynamicForm
          ariaLabel="Crear automatización"
          fields={fields}
          submit={{ label: 'Crear automatización', icon: Plus, loading: a.saving, disabled: !name.trim() || promptTooShort }}
          onSubmit={() => void handleSubmit()}
        />
      </Card>

      <Card title="Mis automatizaciones" headingLevel={2}>
        {a.loading && a.items.length === 0 ? (
          <Loader label="Cargando automatizaciones…" />
        ) : a.error && a.items.length === 0 ? (
          <ErrorState size="sm" message={a.error} onRetry={a.reload} />
        ) : (
          <Table
            ariaLabel="Automatizaciones del usuario"
            rows={a.items}
            columns={columns}
            getRowId={(r) => r.id}
            rowActions={rowActions}
            density="compact"
            pageSizeOptions={[10, 25]}
            emptyLabel="Todavía no creaste automatizaciones"
          />
        )}
      </Card>

      <Modal
        open={a.historyTarget !== null}
        onClose={a.closeHistory}
        size="lg"
        title={a.historyTarget ? `Historial · ${a.historyTarget.name}` : 'Historial'}
      >
        {a.runsLoading ? (
          <Loader label="Cargando ejecuciones…" />
        ) : (
          <Table
            ariaLabel="Historial de ejecuciones"
            rows={a.runs}
            columns={RUN_COLUMNS}
            getRowId={(r) => r.id}
            density="compact"
            pageSizeOptions={[10, 25]}
            emptyLabel="Sin ejecuciones registradas todavía"
          />
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Eliminar automatización"
        message={confirmDelete ? `¿Eliminar «${confirmDelete.name}»? También se borrará su historial.` : ''}
        confirmLabel="Eliminar"
        variant="danger"
        loading={a.saving}
        onConfirm={() => {
          if (confirmDelete) void a.remove(confirmDelete.id).then(() => setConfirmDelete(null));
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </Stack>
  );
};
