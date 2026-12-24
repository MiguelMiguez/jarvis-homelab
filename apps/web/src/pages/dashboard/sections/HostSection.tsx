import { Clock, Cpu, MemoryStick, Thermometer } from 'lucide-react';
import { Card } from '../../../components/Card';
import { Gauge } from '../../../components/Gauge';
import { ProgressBar } from '../../../components/ProgressBar';
import { StatCard } from '../../../components/StatCard';
import type { HostSection as HostSectionData } from '../../../interfaces';
import { formatBytes, formatDuration, formatNumber, formatPercent, formatTemperature } from '../../../utils/format';
import { CPU_TEMPERATURE_THRESHOLDS, temperatureStatus, usageStatus } from '../../../utils/status';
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

  const { cpu, memory, api, uptimeSeconds, swap } = host;
  const loadPercent = Math.min(cpu.loadPerCore1m * 100, 100);
  const [load1, load5, load15] = cpu.loadAverage;
  const cpuUsage = cpu.usagePercent ?? null;
  const cpuTemperature = cpu.temperatureC ?? null;

  return (
    <section className="dashboard-page__host" aria-labelledby="dashboard-host-title">
      <h2 id="dashboard-host-title" className="sr-only">
        Host
      </h2>
      {cpuUsage !== null && (
        <Card className="dashboard-page__gauge-card" padding="md">
          <Gauge
            label="Uso de CPU"
            value={cpuUsage}
            valueText={formatNumber(cpuUsage, 1)}
            unit="%"
            variant={usageStatus(cpuUsage)}
            description={`${cpu.cores} núcleos lógicos`}
          />
        </Card>
      )}
      <Card className="dashboard-page__gauge-card" padding="md">
        <Gauge
          label="Carga por núcleo (1 min)"
          value={loadPercent}
          valueText={formatNumber(cpu.loadPerCore1m, 2)}
          unit="/ núcleo"
          variant={usageStatus(loadPercent)}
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
        label="Temperatura de CPU"
        icon={Thermometer}
        value={cpuTemperature === null ? null : formatTemperature(cpuTemperature)}
        status={temperatureStatus(cpuTemperature, CPU_TEMPERATURE_THRESHOLDS)}
        description={
          cpuTemperature === null
            ? 'Sin lectura del sensor principal'
            : `Alerta desde ${formatTemperature(CPU_TEMPERATURE_THRESHOLDS.dangerC, 0)}`
        }
      />
      <StatCard
        label="Swap"
        icon={MemoryStick}
        value={swap ? formatBytes(swap.usedBytes) : null}
        status={swap && swap.totalBytes > 0 ? usageStatus(swap.usedPercent) : 'neutral'}
        description={
          !swap ? 'Sin datos de swap' : swap.totalBytes === 0 ? 'Sin swap configurado' : `de ${formatBytes(swap.totalBytes)} · libre ${formatBytes(swap.freeBytes)}`
        }
      >
        {swap && swap.totalBytes > 0 && (
          <ProgressBar
            label="Uso de swap"
            value={swap.usedPercent}
            valueText={formatPercent(swap.usedPercent)}
            variant={usageStatus(swap.usedPercent)}
            size="sm"
          />
        )}
      </StatCard>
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
