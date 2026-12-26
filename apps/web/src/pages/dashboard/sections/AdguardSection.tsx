import { RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ErrorState } from '../../../components/ErrorState';
import { KeyValueList } from '../../../components/KeyValueList';
import { Loader } from '../../../components/Loader';
import { Stack } from '../../../components/Stack';
import { StatCard } from '../../../components/StatCard';
import { StatusBadge } from '../../../components/StatusBadge';
import { useAdguardStats } from '../../../hooks/dashboard/useAdguardStats';
import { formatNumber } from '../../../utils/format';
import { UnavailableNotice } from './UnavailableNotice';

export const AdguardSection = () => {
  const adguard = useAdguardStats(true);
  const stats = adguard.data;

  return (
    <Card
      title="AdGuard Home (DNS)"
      subtitle="Estadísticas de bloqueo del tailnet (solo lectura)"
      headingLevel={2}
      actions={
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={adguard.loading} onClick={adguard.reload}>
          Actualizar
        </Button>
      }
    >
      {adguard.loading && !stats ? (
        <Loader label="Consultando AdGuard Home…" />
      ) : adguard.error && !stats ? (
        <ErrorState size="sm" message={adguard.error} onRetry={adguard.reload} />
      ) : stats && stats.available ? (
        <Stack gap="md">
          <StatusBadge
            size="sm"
            dot
            variant={stats.running && stats.protectionEnabled ? 'success' : 'warning'}
            label={
              stats.running && stats.protectionEnabled
                ? 'Protección activa'
                : stats.running
                  ? 'Protección en pausa'
                  : 'Detenido'
            }
          />
          <StatCard
            label="Bloqueo DNS"
            value={stats.blockedPercent}
            unit="%"
            icon={ShieldCheck}
            description={`${formatNumber(stats.blockedFiltering)} bloqueadas de ${formatNumber(stats.totalQueries)} · ${stats.avgProcessingMs} ms prom.`}
          />
          {stats.topBlockedDomains.length > 0 && (
            <KeyValueList
              dense
              columns={2}
              items={stats.topBlockedDomains.map((item) => ({
                id: item.domain,
                label: item.domain,
                value: formatNumber(item.count),
                mono: true,
              }))}
            />
          )}
        </Stack>
      ) : (
        <UnavailableNotice subject="AdGuard Home" reason={stats?.reason} />
      )}
    </Card>
  );
};
