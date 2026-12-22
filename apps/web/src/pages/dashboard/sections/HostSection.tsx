import { Clock, Cpu, MemoryStick } from 'lucide-react';
import { Card } from '../../../components/Card';
import { Gauge } from '../../../components/Gauge';
import { ProgressBar } from '../../../components/ProgressBar';
import { StatCard } from '../../../components/StatCard';
import type { HostSection as HostSectionData } from '../../../interfaces';
import { formatBytes, formatDuration, formatNumber, formatPercent } from '../../../utils/format';
import { usageStatus } from '../../../utils/status';
import { UnavailableNotice } from './UnavailableNotice';

interface HostSectionProps {
  host: HostSectionData;
}

export const HostSection = ({ host }: HostSectionProps) => {
  if (!host.available) {
    return (
      <Card title="Host" headingLevel={2}>
        <UnavailableNotice subject="Host" reason={host.reason} />
      </Card>
    );
  }

  const { cpu, memory, api, uptimeSeconds } = host;
  const cpuPercent = Math.min(cpu.loadPerCore1m * 100, 100);
  const [load1, load5, load15] = cpu.loadAverage;

  return (
    <section className="dashboard-page__host" aria-labelledby="dashboard-host-title">
      <h2 id="dashboard-host-title" className="sr-only">
        Host
      </h2>
      <Card className="dashboard-page__gauge-card" padding="md">
        <Gauge
          label="Carga por núcleo (1 min)"
          value={cpuPercent}
          valueText={formatNumber(cpu.loadPerCore1m, 2)}
          unit="/ núcleo"
          variant={usageStatus(cpuPercent)}
          description={`Promedios 1/5/15 min: ${formatNumber(load1, 1)} · ${formatNumber(load5, 1)} · ${formatNumber(load15, 1)} — ${cpu.cores} núcleos`}
        />
      </Card>
      <Card className="dashboard-page__gauge-card" padding="md">
        <Gauge
          label="Memoria RAM"
          value={memory.usedPercent}
          valueText={formatNumber(memory.usedPercent, 1)}
          unit="%"
          variant={usageStatus(memory.usedPercent)}
          description={`${formatBytes(memory.totalBytes - memory.availableBytes)} de ${formatBytes(memory.totalBytes)}`}
        />
      </Card>
      <StatCard
        label="Memoria de la API"
        icon={MemoryStick}
        value={formatBytes(api.rssBytes)}
        status={api.usedPercentOfLimit !== null ? usageStatus(api.usedPercentOfLimit) : 'neutral'}
        description={api.memoryLimitBytes === null ? 'Sin límite de memoria (cgroup)' : `Límite: ${formatBytes(api.memoryLimitBytes)}`}
      >
        {api.usedPercentOfLimit !== null && (
          <ProgressBar
            label="Uso del límite"
            value={api.usedPercentOfLimit}
            valueText={formatPercent(api.usedPercentOfLimit)}
            variant={usageStatus(api.usedPercentOfLimit)}
            size="sm"
          />
        )}
      </StatCard>
      <StatCard
        label="Uptime del host"
        icon={Clock}
        value={formatDuration(uptimeSeconds)}
        status="accent"
        description={
          <span className="dashboard-page__cpu-model">
            <Cpu aria-hidden="true" /> {cpu.model}
          </span>
        }
      />
    </section>
  );
};
