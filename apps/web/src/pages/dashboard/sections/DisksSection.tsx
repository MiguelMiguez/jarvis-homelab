import { HardDrive } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { ProgressBar } from '../../../components/ProgressBar';
import type { DisksSection as DisksSectionData } from '../../../interfaces';
import { formatBytes, formatPercent } from '../../../utils/format';
import { usageStatus } from '../../../utils/status';
import { UnavailableNotice } from './UnavailableNotice';

interface DisksSectionProps {
  disks: DisksSectionData;
}

export const DisksSection = ({ disks }: DisksSectionProps) => (
  <Card title="Almacenamiento" subtitle="Rutas configuradas en SYSTEM_DISK_PATHS" headingLevel={2}>
    {!disks.available ? (
      <UnavailableNotice subject="Discos" reason={disks.reason} />
    ) : disks.items.length === 0 ? (
      <EmptyState size="sm" icon={HardDrive} title="No hay rutas de disco configuradas" />
    ) : (
      <ul className="dashboard-page__disks">
        {disks.items.map((disk) => (
          <li key={disk.path} className="dashboard-page__disk">
            <ProgressBar
              label={disk.path}
              value={disk.usedPercent}
              valueText={`${formatPercent(disk.usedPercent)} · ${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              variant={usageStatus(disk.usedPercent)}
            />
            <span className="dashboard-page__disk-free">Libre: {formatBytes(disk.availableBytes)}</span>
          </li>
        ))}
      </ul>
    )}
  </Card>
);
