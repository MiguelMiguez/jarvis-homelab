import { Thermometer } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { StatCard } from '../../../components/StatCard';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import type {
  TemperatureSensor,
  TemperatureSensorRow,
  TemperaturesSection as TemperaturesSectionData,
} from '../../../interfaces';
import { formatTemperature } from '../../../utils/format';
import { sensorLevel } from '../../../utils/hardware';
import { SENSOR_LEVEL_BADGE } from '../../../utils/labels';
import { CPU_TEMPERATURE_THRESHOLDS, temperatureStatus } from '../../../utils/status';
import { UnavailableNotice } from './UnavailableNotice';

const temperatureColumn = (
  field: 'currentC' | 'highC' | 'critC',
  headerName: string,
  hideBelow?: TableColumn<TemperatureSensorRow>['hideBelow'],
): TableColumn<TemperatureSensorRow> => ({
  field,
  headerName,
  minWidth: 90,
  align: 'right',
  mono: true,
  hideBelow,
  searchable: false,
  renderCell: (row) => formatTemperature(row[field]),
});

const COLUMNS: TableColumn<TemperatureSensorRow>[] = [
  { field: 'label', headerName: 'Sensor', flex: 1, minWidth: 120, ellipsis: true },
  { field: 'chip', headerName: 'Chip', flex: 1, minWidth: 140, mono: true, ellipsis: true, hideBelow: 'sm' },
  temperatureColumn('currentC', 'Actual'),
  temperatureColumn('highC', 'Alto', 'sm'),
  temperatureColumn('critC', 'Crítico', 'sm'),
  {
    field: 'level',
    headerName: 'Estado',
    minWidth: 110,
    sortable: false,
    searchValue: (row) => SENSOR_LEVEL_BADGE[sensorLevel(row)].label,
    renderCell: (row) => {
      const badge = SENSOR_LEVEL_BADGE[sensorLevel(row)];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
];

/** Sensors have no id: chip + label + position is stable within one snapshot. */
const toRows = (sensors: readonly TemperatureSensor[]): TemperatureSensorRow[] =>
  sensors.map((sensor, index) => ({ ...sensor, id: `${sensor.chip}:${sensor.label}:${index}` }));

export const TemperaturesSection = ({ temperatures }: { temperatures: TemperaturesSectionData }) => (
  <Card title="Temperaturas" subtitle="Sensores del host (lm-sensors)" headingLevel={2}>
    {!temperatures.available ? (
      <UnavailableNotice subject="Temperaturas" reason={temperatures.reason} />
    ) : (
      <div className="dashboard-page__stack">
        <StatCard
          label="CPU (sensor principal)"
          icon={Thermometer}
          value={temperatures.cpuC === null ? null : formatTemperature(temperatures.cpuC)}
          status={temperatureStatus(temperatures.cpuC, CPU_TEMPERATURE_THRESHOLDS)}
          description={`Atención desde ${formatTemperature(CPU_TEMPERATURE_THRESHOLDS.warningC, 0)} · alerta desde ${formatTemperature(CPU_TEMPERATURE_THRESHOLDS.dangerC, 0)}`}
        />
        {temperatures.sensors.length === 0 ? (
          <EmptyState size="sm" icon={Thermometer} title="No se informaron sensores" />
        ) : (
          <Table
            ariaLabel="Sensores de temperatura"
            rows={toRows(temperatures.sensors)}
            columns={COLUMNS}
            density="compact"
            search={{ placeholder: 'Sensor, chip, estado…', ariaLabel: 'Buscar sensor' }}
          />
        )}
      </div>
    )}
  </Card>
);
