import { HardDrive } from 'lucide-react';
import { Banner } from '../../../components/Banner';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import type { SmartCounter, SmartDiskStatus, SmartSection as SmartSectionData, SmartSeverity } from '../../../interfaces';
import { formatDateTime, formatDuration, formatHours, formatNumber, formatPercent, formatTemperature } from '../../../utils/format';
import {
  severityVariant,
  smartCounterSeverity,
  smartDiskSeverity,
  smartTemperatureSeverity,
  smartWearSeverity,
  summarizeSmart,
} from '../../../utils/hardware';
import { SMART_HEALTH_BADGE, SMART_POWER_MODE_LABEL, SMART_PROTOCOL_LABEL, SMART_SEVERITY_BADGE } from '../../../utils/labels';
import { UnavailableNotice } from './UnavailableNotice';

const DASH = '—';

/** Plain text when ok; a colored badge when the value needs attention. */
const SeverityValue = ({ text, severity }: { text: string; severity: SmartSeverity }) =>
  severity === 'ok' ? text : <StatusBadge size="sm" label={text} variant={severityVariant(severity)} />;

const counterColumn = (field: SmartCounter, headerName: string): TableColumn<SmartDiskStatus> => ({
  field,
  headerName,
  minWidth: 110,
  align: 'right',
  mono: true,
  hideBelow: 'sm',
  searchable: false,
  renderCell: (row) => <SeverityValue text={formatNumber(row[field])} severity={smartCounterSeverity(field, row[field])} />,
});

const BASE_COLUMNS: TableColumn<SmartDiskStatus>[] = [
  {
    field: 'label',
    headerName: 'Disco',
    flex: 1,
    minWidth: 150,
    ellipsis: true,
    valueGetter: (row) => (row.label === row.name ? row.name : `${row.label} (${row.name})`),
  },
  {
    field: 'health',
    headerName: 'Salud',
    minWidth: 120,
    searchValue: (row) => SMART_HEALTH_BADGE[row.health].label,
    renderCell: (row) => {
      const badge = SMART_HEALTH_BADGE[row.health];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'severity',
    headerName: 'Diagnóstico',
    minWidth: 130,
    sortable: false,
    searchValue: (row) => SMART_SEVERITY_BADGE[smartDiskSeverity(row)].label,
    renderCell: (row) => {
      const badge = SMART_SEVERITY_BADGE[smartDiskSeverity(row)];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'model', headerName: 'Modelo', flex: 1, minWidth: 160, ellipsis: true, hideBelow: 'md', valueGetter: (row) => row.model ?? DASH },
  { field: 'mountPoint', headerName: 'Montaje', minWidth: 120, mono: true, hideBelow: 'md', valueGetter: (row) => row.mountPoint ?? DASH },
  {
    field: 'temperatureC',
    headerName: 'Temp.',
    minWidth: 100,
    align: 'right',
    mono: true,
    searchable: false,
    renderCell: (row) => (
      <SeverityValue text={formatTemperature(row.temperatureC, 0)} severity={smartTemperatureSeverity(row.temperatureC)} />
    ),
  },
  {
    field: 'powerOnHours',
    headerName: 'Encendido',
    minWidth: 150,
    align: 'right',
    mono: true,
    hideBelow: 'sm',
    searchable: false,
    renderCell: (row) => formatHours(row.powerOnHours),
  },
  {
    field: 'wearPercent',
    headerName: 'Desgaste',
    minWidth: 100,
    align: 'right',
    mono: true,
    hideBelow: 'sm',
    searchable: false,
    renderCell: (row) => <SeverityValue text={formatPercent(row.wearPercent, 0)} severity={smartWearSeverity(row.wearPercent)} />,
  },
  counterColumn('reallocatedSectors', 'Reasignados'),
  counterColumn('pendingSectors', 'Pendientes'),
  counterColumn('mediaErrors', 'Errores'),
  {
    field: 'protocol',
    headerName: 'Protocolo',
    minWidth: 100,
    hideBelow: 'md',
    valueGetter: (row) => SMART_PROTOCOL_LABEL[row.protocol],
  },
  {
    field: 'powerMode',
    headerName: 'Energía',
    minWidth: 110,
    hideBelow: 'md',
    valueGetter: (row) => SMART_POWER_MODE_LABEL[row.powerMode],
  },
];

const SERIAL_COLUMN: TableColumn<SmartDiskStatus> = {
  field: 'serial',
  headerName: 'Serie',
  minWidth: 130,
  mono: true,
  ellipsis: true,
  hideBelow: 'md',
  valueGetter: (row) => row.serial ?? DASH,
};

const BY_ID_COLUMN: TableColumn<SmartDiskStatus> = {
  field: 'byId',
  headerName: 'by-id',
  flex: 1,
  minWidth: 200,
  mono: true,
  ellipsis: true,
  hideBelow: 'md',
  valueGetter: (row) => row.byId ?? DASH,
};

/** serial/byId are null for non-admin roles: their columns only appear when some disk reports them. */
const columnsFor = (disks: readonly SmartDiskStatus[]): TableColumn<SmartDiskStatus>[] => [
  ...BASE_COLUMNS,
  ...(disks.some((disk) => disk.serial !== null) ? [SERIAL_COLUMN] : []),
  ...(disks.some((disk) => disk.byId !== null) ? [BY_ID_COLUMN] : []),
];

const getRowId = (row: SmartDiskStatus) => row.name;

export const SmartSection = ({ smart }: { smart: SmartSectionData }) => {
  if (!smart.available) {
    return (
      <Card title="Salud de discos (SMART)" headingLevel={2}>
        <UnavailableNotice subject="SMART" reason={smart.reason} />
      </Card>
    );
  }

  const summary = summarizeSmart(smart.disks);
  const age = formatDuration(smart.ageSeconds);
  const problemsBadge =
    summary.count === 0
      ? { label: 'Sin problemas', variant: 'success' as const }
      : { label: `${summary.count} con problemas`, variant: severityVariant(summary.worst) };

  return (
    <Card
      title="Salud de discos (SMART)"
      subtitle={
        <time dateTime={smart.collectedAt} title={formatDateTime(smart.collectedAt)}>
          Lectura de hace {age}
        </time>
      }
      headingLevel={2}
      actions={
        <span className="dashboard-page__badges">
          {smart.stale && <StatusBadge size="sm" dot label="Desactualizado" variant="warning" />}
          <StatusBadge size="sm" label={problemsBadge.label} variant={problemsBadge.variant} />
        </span>
      }
    >
      <div className="dashboard-page__stack">
        {smart.stale && (
          <Banner variant="warning" title={`Datos desactualizados (hace ${age})`}>
            El chequeo SMART corre cada 30 minutos; las últimas ejecuciones fallaron o no corrieron.
          </Banner>
        )}
        {smart.disks.length === 0 ? (
          <EmptyState size="sm" icon={HardDrive} title="No se informaron discos" />
        ) : (
          <Table
            ariaLabel="Salud SMART de los discos"
            rows={smart.disks}
            columns={columnsFor(smart.disks)}
            getRowId={getRowId}
            density="compact"
            search={{ placeholder: 'Disco, modelo, salud…', ariaLabel: 'Buscar disco' }}
          />
        )}
      </div>
    </Card>
  );
};
