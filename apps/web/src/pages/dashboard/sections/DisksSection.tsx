import { HardDrive } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { ProgressBar } from '../../../components/ProgressBar';
import { StatusBadge } from '../../../components/StatusBadge';
import type { DiskUsage, DisksSection as DisksSectionData } from '../../../interfaces';
import { formatBytes, formatPercent } from '../../../utils/format';
import { DISK_UNMOUNTED_BADGE } from '../../../utils/labels';
import { usageStatus } from '../../../utils/status';
import { UnavailableNotice } from './UnavailableNotice';

interface DisksSectionProps {
  disks: DisksSectionData;
}

const DiskItem = ({ disk }: { disk: DiskUsage }) => {
  const title = disk.label && disk.label !== disk.path ? `${disk.label} · ${disk.path}` : disk.path;
  const unmounted = disk.mounted === false;
  return (
    <li className="dashboard-page__disk">
      {unmounted ? (
        <span className="dashboard-page__disk-title">{title}</span>
      ) : (
        <ProgressBar
          label={title}
          value={disk.usedPercent}
          valueText={`${formatPercent(disk.usedPercent)} · ${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
          variant={usageStatus(disk.usedPercent)}
        />
      )}
      <span className="dashboard-page__disk-meta">
        {unmounted && <StatusBadge size="sm" label={DISK_UNMOUNTED_BADGE.label} variant={DISK_UNMOUNTED_BADGE.variant} />}
        {disk.fsType && <StatusBadge size="sm" label={disk.fsType} variant="neutral" />}
        {!unmounted && <span className="dashboard-page__disk-free">Libre: {formatBytes(disk.availableBytes)}</span>}
      </span>
    </li>
  );
};

export const DisksSection = ({ disks }: DisksSectionProps) => (
  <Card title="Almacenamiento" subtitle="Puntos de montaje del host" headingLevel={2}>
    {!disks.available ? (
      <UnavailableNotice subject="Discos" reason={disks.reason} />
    ) : disks.items.length === 0 ? (
      <EmptyState size="sm" icon={HardDrive} title="No hay discos configurados" />
    ) : (
      <ul className="dashboard-page__disks">
        {disks.items.map((disk) => (
          <DiskItem key={disk.path} disk={disk} />
        ))}
      </ul>
    )}
  </Card>
);
