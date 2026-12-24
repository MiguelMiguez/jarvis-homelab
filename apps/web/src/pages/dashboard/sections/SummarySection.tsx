import { Cpu, HardDrive, MemoryStick, Thermometer } from 'lucide-react';
import { ProgressBar } from '../../../components/ProgressBar';
import { StatCard } from '../../../components/StatCard';
import type { SystemStatus } from '../../../interfaces';
import { formatNumber, formatPercent, formatTemperature } from '../../../utils/format';
import { buildHardwareSummary, severityVariant } from '../../../utils/hardware';
import { GPU_TEMPERATURE_THRESHOLDS, optionalUsageStatus, temperatureStatus } from '../../../utils/status';

interface SummarySectionProps {
  status: Pick<SystemStatus, 'host' | 'gpu' | 'smart'>;
}

/** Quick figures at the top of the dashboard; each card degrades to a dash when its source is missing. */
export const SummarySection = ({ status }: SummarySectionProps) => {
  const summary = buildHardwareSummary(status);
  const { cpuUsagePercent, memoryUsedPercent, gpuTemperatureC, smartProblems } = summary;

  return (
    <section className="dashboard-page__summary" aria-labelledby="dashboard-summary-title">
      <h2 id="dashboard-summary-title" className="sr-only">
        Resumen
      </h2>
      <StatCard
        label="CPU"
        icon={Cpu}
        value={cpuUsagePercent === null ? null : formatPercent(cpuUsagePercent)}
        status={optionalUsageStatus(cpuUsagePercent)}
        description={cpuUsagePercent === null ? 'Sin telemetría de uso' : 'Uso del procesador'}
      >
        {cpuUsagePercent !== null && (
          <ProgressBar label="Uso de CPU" hideLabel value={cpuUsagePercent} variant={optionalUsageStatus(cpuUsagePercent)} size="sm" />
        )}
      </StatCard>
      <StatCard
        label="RAM"
        icon={MemoryStick}
        value={memoryUsedPercent === null ? null : formatPercent(memoryUsedPercent)}
        status={optionalUsageStatus(memoryUsedPercent)}
        description={memoryUsedPercent === null ? 'Host sin datos' : 'Memoria del host en uso'}
      >
        {memoryUsedPercent !== null && (
          <ProgressBar label="Uso de RAM" hideLabel value={memoryUsedPercent} variant={optionalUsageStatus(memoryUsedPercent)} size="sm" />
        )}
      </StatCard>
      <StatCard
        label="Temperatura GPU"
        icon={Thermometer}
        value={gpuTemperatureC === null ? null : formatTemperature(gpuTemperatureC, 0)}
        status={temperatureStatus(gpuTemperatureC, GPU_TEMPERATURE_THRESHOLDS)}
        description={status.gpu.available ? status.gpu.name : 'GPU sin datos'}
      />
      <StatCard
        label="Discos con problemas SMART"
        icon={HardDrive}
        value={smartProblems === null ? null : formatNumber(smartProblems.count)}
        status={smartProblems === null ? 'neutral' : severityVariant(smartProblems.worst)}
        description={
          smartProblems === null
            ? 'SMART sin datos'
            : `de ${formatNumber(smartProblems.total)} discos${status.smart.available && status.smart.stale ? ' · datos desactualizados' : ''}`
        }
      />
    </section>
  );
};
