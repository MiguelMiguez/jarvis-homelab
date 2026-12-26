import { RefreshCw } from 'lucide-react';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ErrorState } from '../../../components/ErrorState';
import { Loader } from '../../../components/Loader';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { useEndpointsHealth } from '../../../hooks/dashboard/useEndpointsHealth';
import type { EndpointHealthItem } from '../../../interfaces';

const STATUS_BADGE = {
  up: { label: 'Operativo', variant: 'success' as const },
  down: { label: 'Caído', variant: 'danger' as const },
  unconfigured: { label: 'Sin configurar', variant: 'neutral' as const },
};

const COLUMNS: TableColumn<EndpointHealthItem>[] = [
  { field: 'name', headerName: 'Servicio', flex: 1.4, minWidth: 160, ellipsis: true },
  { field: 'category', headerName: 'Área', minWidth: 90, hideBelow: 'sm' },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 135,
    searchValue: (row) => STATUS_BADGE[row.status].label,
    renderCell: (row) => {
      const badge = STATUS_BADGE[row.status];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'latencyMs',
    headerName: 'Latencia',
    minWidth: 95,
    align: 'right',
    mono: true,
    valueGetter: (row) => (row.latencyMs !== null ? `${row.latencyMs} ms` : '—'),
  },
  {
    field: 'detail',
    headerName: 'Detalle',
    flex: 1,
    minWidth: 120,
    ellipsis: true,
    hideBelow: 'sm',
    valueGetter: (row) => row.detail ?? '—',
  },
];

const getRowId = (row: EndpointHealthItem) => row.id;

export const EndpointsHealthSection = () => {
  const health = useEndpointsHealth();
  const report = health.data;

  return (
    <Card
      title="Salud de servicios internos"
      subtitle="Conectividad y latencia entre módulos del homelab"
      headingLevel={2}
      actions={
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={health.loading} onClick={health.reload}>
          Probar
        </Button>
      }
    >
      {health.loading && !report ? (
        <Loader label="Verificando servicios…" />
      ) : health.error && !report ? (
        <ErrorState size="sm" message={health.error} onRetry={health.reload} />
      ) : report ? (
        <Table
          ariaLabel="Salud de servicios internos"
          rows={report.items}
          columns={COLUMNS}
          getRowId={getRowId}
          density="compact"
          pageSizeOptions={[10, 20]}
          headerActions={
            <StatusBadge
              size="sm"
              variant={report.degradedCount === 0 ? 'success' : 'warning'}
              label={`${report.healthyCount} / ${report.totalConfigured} operativos`}
            />
          }
          emptyLabel="No hay servicios configurados"
        />
      ) : null}
    </Card>
  );
};
