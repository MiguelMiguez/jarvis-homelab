import { Cpu } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { Gauge } from '../../../components/Gauge';
import { KeyValueList } from '../../../components/KeyValueList';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import type { GpuProcess, GpuSection as GpuSectionData } from '../../../interfaces';
import { formatBytes, formatNumber, formatPercent, formatWatts } from '../../../utils/format';
import {
  GPU_TEMPERATURE_THRESHOLDS,
  optionalUsageStatus,
  powerUsagePercent,
  temperatureStatus,
  usageStatus,
} from '../../../utils/status';
import { UnavailableNotice } from './UnavailableNotice';

const PROCESS_COLUMNS: TableColumn<GpuProcess>[] = [
  { field: 'pid', headerName: 'PID', minWidth: 90, mono: true },
  { field: 'name', headerName: 'Proceso', flex: 1, minWidth: 140, mono: true, ellipsis: true },
  {
    field: 'usedVramBytes',
    headerName: 'VRAM',
    minWidth: 110,
    align: 'right',
    mono: true,
    renderCell: (row) => formatBytes(row.usedVramBytes),
  },
];

const getProcessId = (row: GpuProcess) => row.pid;

export const GpuSection = ({ gpu }: { gpu: GpuSectionData }) => {
  if (!gpu.available) {
    return (
      <Card title="GPU" headingLevel={2}>
        <UnavailableNotice subject="GPU" reason={gpu.reason} />
      </Card>
    );
  }

  const powerPercent = powerUsagePercent(gpu.powerDrawWatts, gpu.powerLimitWatts);

  return (
    <Card
      title="GPU"
      subtitle={gpu.name}
      headingLevel={2}
      actions={gpu.pstate ? <StatusBadge size="sm" label={`Estado ${gpu.pstate}`} variant="accent" /> : undefined}
    >
      <div className="dashboard-page__stack">
        <KeyValueList
          dense
          columns={3}
          items={[
            { label: 'Modelo', value: gpu.name },
            { label: 'Driver', value: gpu.driverVersion, mono: true },
            { label: 'Estado de energía', value: gpu.pstate ?? '—', mono: true },
            { label: 'Uso del controlador de memoria', value: formatPercent(gpu.memoryUtilizationPercent, 0) },
            { label: 'VRAM libre', value: formatBytes(gpu.vramFreeBytes) },
            { label: 'Procesos', value: formatNumber(gpu.processes.length) },
          ]}
        />

        <div className="dashboard-page__gauges">
          <Gauge
            size="sm"
            label="Utilización"
            value={gpu.utilizationPercent ?? 0}
            valueText={formatNumber(gpu.utilizationPercent)}
            unit={gpu.utilizationPercent === null ? undefined : '%'}
            variant={optionalUsageStatus(gpu.utilizationPercent)}
          />
          <Gauge
            size="sm"
            label="VRAM"
            value={gpu.vramUsedPercent}
            valueText={formatNumber(gpu.vramUsedPercent, 1)}
            unit="%"
            variant={usageStatus(gpu.vramUsedPercent)}
            description={`${formatBytes(gpu.vramUsedBytes)} de ${formatBytes(gpu.vramTotalBytes)}`}
          />
          <Gauge
            size="sm"
            label="Temperatura"
            value={gpu.temperatureC ?? 0}
            valueText={formatNumber(gpu.temperatureC)}
            unit={gpu.temperatureC === null ? undefined : '°C'}
            variant={temperatureStatus(gpu.temperatureC, GPU_TEMPERATURE_THRESHOLDS)}
          />
          <Gauge
            size="sm"
            label="Consumo"
            value={powerPercent ?? 0}
            valueText={formatNumber(gpu.powerDrawWatts, 1)}
            unit={gpu.powerDrawWatts === null ? undefined : 'W'}
            variant={optionalUsageStatus(powerPercent)}
            description={gpu.powerLimitWatts === null ? 'Sin límite informado' : `Límite: ${formatWatts(gpu.powerLimitWatts)}`}
          />
          <Gauge
            size="sm"
            label="Ventilador"
            value={gpu.fanSpeedPercent ?? 0}
            valueText={formatNumber(gpu.fanSpeedPercent)}
            unit={gpu.fanSpeedPercent === null ? undefined : '%'}
            variant={gpu.fanSpeedPercent === null ? 'neutral' : 'info'}
          />
        </div>

        {gpu.processes.length === 0 ? (
          <EmptyState size="sm" icon={Cpu} title="Ningún proceso usa la GPU" />
        ) : (
          <Table
            ariaLabel="Procesos en la GPU"
            rows={gpu.processes}
            columns={PROCESS_COLUMNS}
            getRowId={getProcessId}
            density="compact"
            search={false}
          />
        )}
      </div>
    </Card>
  );
};
