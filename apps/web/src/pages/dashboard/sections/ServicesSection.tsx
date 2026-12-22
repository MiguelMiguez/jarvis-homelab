import { Card } from '../../../components/Card';
import { KeyValueList } from '../../../components/KeyValueList';
import { StatusBadge } from '../../../components/StatusBadge';
import { Banner } from '../../../components/Banner';
import type { BackupStatus, DatabaseSection, GpuSection } from '../../../interfaces';
import { formatDateTime, formatDuration, formatNumber, formatRelative } from '../../../utils/format';
import { UnavailableNotice } from './UnavailableNotice';

interface ServicesSectionProps {
  database: DatabaseSection;
  gpu: GpuSection;
  backups: BackupStatus;
}

/** Database, GPU and backups: small status cards. */
export const ServicesSection = ({ database, gpu, backups }: ServicesSectionProps) => (
  <>
    <Card title="Base de datos" headingLevel={2}>
      {database.available ? (
        <StatusBadge
          dot
          label={database.state === 'up' ? 'PostgreSQL operativo' : 'PostgreSQL caído'}
          variant={database.state === 'up' ? 'success' : 'danger'}
        />
      ) : (
        <UnavailableNotice subject="Base de datos" reason={database.reason} />
      )}
    </Card>

    <Card title="GPU" subtitle="Requiere el agente de host (Fase 8)" headingLevel={2}>
      {gpu.available ? (
        <StatusBadge dot label="Disponible" variant="success" />
      ) : (
        <UnavailableNotice subject="GPU" reason={gpu.reason} />
      )}
    </Card>

    <Card title="Backups" subtitle="restic en el host" headingLevel={2}>
      {!backups.available ? (
        <UnavailableNotice subject="Backups" reason={backups.reason} />
      ) : (
        <div className="dashboard-page__backups">
          {backups.stale && (
            <Banner variant="warning" title="Backup desactualizado">
              El último backup exitoso fue {formatRelative(backups.lastSuccessAt)}. Las ejecuciones posteriores fallaron o
              no corrieron.
            </Banner>
          )}
          <KeyValueList
            dense
            items={[
              {
                label: 'Último éxito',
                value: (
                  <time dateTime={backups.lastSuccessAt} title={formatDateTime(backups.lastSuccessAt)}>
                    {formatRelative(backups.lastSuccessAt)}
                  </time>
                ),
              },
              { label: 'Antigüedad', value: formatDuration(backups.ageSeconds) },
              { label: 'Snapshots', value: formatNumber(backups.snapshotCount) },
              {
                label: 'Estado',
                value: (
                  <StatusBadge
                    size="sm"
                    label={backups.stale ? 'Desactualizado' : backups.status}
                    variant={backups.stale ? 'warning' : 'success'}
                  />
                ),
              },
              { label: 'Repositorio', value: backups.repository, mono: true, fullWidth: true },
            ]}
          />
        </div>
      )}
    </Card>
  </>
);
