import { Eye, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../components/Card';
import { DateRangePicker } from '../../components/DateRangePicker';
import { ErrorState } from '../../components/ErrorState';
import { FilterBar } from '../../components/FilterBar';
import { FormField } from '../../components/FormField';
import { Input } from '../../components/Input';
import { PageHeader } from '../../components/PageHeader';
import { Select } from '../../components/Select';
import { StatusBadge } from '../../components/StatusBadge';
import { Table, type TableColumn } from '../../components/Table';
import { useAuditEvents } from '../../hooks/audit/useAuditEvents';
import { AUDIT_OUTCOMES, type AuditEvent, type AuditOutcome } from '../../interfaces';
import { formatDateTime, shortId } from '../../utils/format';
import { AUDIT_OUTCOME_BADGE } from '../../utils/labels';
import { AuditEventModal } from './parts/AuditEventModal';
import './AuditPage.css';

const OUTCOME_OPTIONS = [
  { value: '', label: 'Todos' },
  ...AUDIT_OUTCOMES.map((outcome) => ({ value: outcome, label: AUDIT_OUTCOME_BADGE[outcome].label })),
];

const COLUMNS: TableColumn<AuditEvent>[] = [
  { field: 'occurredAt', headerName: 'Fecha', minWidth: 170, mono: true, sortable: false, valueGetter: (row) => formatDateTime(row.occurredAt) },
  { field: 'action', headerName: 'Acción', flex: 1, minWidth: 180, mono: true, sortable: false },
  {
    field: 'outcome',
    headerName: 'Resultado',
    minWidth: 120,
    sortable: false,
    searchValue: (row) => AUDIT_OUTCOME_BADGE[row.outcome].label,
    renderCell: (row) => {
      const badge = AUDIT_OUTCOME_BADGE[row.outcome];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'actor',
    headerName: 'Actor',
    minWidth: 140,
    sortable: false,
    valueGetter: (row) => (row.actorType === 'system' ? 'sistema' : `usuario ${shortId(row.actorUserId)}`),
  },
  {
    field: 'target',
    headerName: 'Objetivo',
    flex: 1,
    minWidth: 160,
    ellipsis: true,
    sortable: false,
    valueGetter: (row) => (row.targetType ? `${row.targetType}${row.targetId ? ` · ${shortId(row.targetId)}` : ''}` : '—'),
  },
  { field: 'ipAddress', headerName: 'IP', minWidth: 120, mono: true, sortable: false, valueGetter: (row) => row.ipAddress ?? '—' },
];

export const AuditPage = () => {
  const audit = useAuditEvents();
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const { draft, updateDraft, errors } = audit;

  return (
    <section className="audit-page">
      <PageHeader
        icon={ScrollText}
        eyebrow="Administración"
        title="Auditoría"
        description="Registro inmutable de acciones y llamadas a herramientas, más recientes primero."
      />

      <FilterBar ariaLabel="Filtros de auditoría" onApply={audit.apply} onReset={audit.reset} disabled={audit.loading}>
        <FormField label="Acción" error={errors.action} hint="Exacta, p. ej. auth.login">
          {(control) => (
            <Input
              {...control}
              value={draft.action}
              placeholder="dominio.accion"
              spellCheck={false}
              onChange={(event) => updateDraft('action', event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Usuario (UUID)" error={errors.actorUserId}>
          {(control) => (
            <Input
              {...control}
              value={draft.actorUserId}
              spellCheck={false}
              onChange={(event) => updateDraft('actorUserId', event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Resultado">
          {(control) => (
            <Select
              {...control}
              options={OUTCOME_OPTIONS}
              value={draft.outcome}
              onChange={(event) => updateDraft('outcome', event.target.value as AuditOutcome | '')}
            />
          )}
        </FormField>
        <DateRangePicker
          legend="Rango de fechas"
          type="datetime-local"
          value={{ from: draft.from, to: draft.to }}
          onChange={(range) => {
            updateDraft('from', range.from);
            updateDraft('to', range.to);
          }}
          hint="Hora local; 'Hasta' es exclusivo"
          className="audit-page__range"
        />
      </FilterBar>

      <Card padding="none">
        {audit.error && audit.rows.length === 0 ? (
          <ErrorState size="sm" message={audit.error} onRetry={audit.refetch} />
        ) : (
          <Table
            ariaLabel="Eventos de auditoría"
            rows={audit.rows}
            columns={COLUMNS}
            loading={audit.loading}
            paginationMode="server"
            paginationModel={audit.paginationModel}
            onPaginationModelChange={audit.setPaginationModel}
            hasNextPage={audit.hasNextPage}
            pageSizeOptions={[25, 50, 100]}
            search={{ placeholder: 'Buscar en esta página…', ariaLabel: 'Buscar en la página actual de eventos' }}
            onRowClick={setSelected}
            rowActions={[{ icon: Eye, label: 'Ver detalle', onClick: setSelected }]}
            density="compact"
            emptyLabel="No hay eventos con estos filtros"
          />
        )}
      </Card>

      <AuditEventModal event={selected} onClose={() => setSelected(null)} />
    </section>
  );
};
