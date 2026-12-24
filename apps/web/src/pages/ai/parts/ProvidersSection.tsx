import { Cpu } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { ErrorState } from '../../../components/ErrorState';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { useProviderModels } from '../../../hooks/ai/useAiResources';
import type { ModelInfo, ProviderInfo } from '../../../interfaces';
import { formatBytes, formatUsd } from '../../../utils/format';

const PROVIDER_COLUMNS: TableColumn<ProviderInfo>[] = [
  {
    field: 'id',
    headerName: 'Proveedor',
    flex: 1,
    minWidth: 150,
    searchValue: (row) => (row.isDefault ? `${row.id} Predeterminado` : row.id),
    renderCell: (row) => (
      <span className="ai-page__provider-id">
        <code>{row.id}</code>
        {row.isDefault && <StatusBadge size="sm" label="Predeterminado" variant="accent" />}
      </span>
    ),
  },
  {
    field: 'locality',
    headerName: 'Ubicación',
    minWidth: 110,
    searchValue: (row) => (row.locality === 'local' ? 'Local' : 'Nube'),
    renderCell: (row) => (
      <StatusBadge size="sm" label={row.locality === 'local' ? 'Local' : 'Nube'} variant={row.locality === 'local' ? 'success' : 'info'} />
    ),
  },
  { field: 'defaultModel', headerName: 'Modelo por defecto', flex: 1, minWidth: 160, mono: true, ellipsis: true },
  {
    field: 'capabilities',
    headerName: 'Capacidades',
    flex: 1,
    minWidth: 200,
    sortable: false,
    searchValue: (row) =>
      [row.capabilities.streaming && 'Streaming', row.capabilities.tools && 'Tools', row.capabilities.vision && 'Visión']
        .filter(Boolean)
        .join(' '),
    renderCell: (row) => (
      <span className="ai-page__capabilities">
        {row.capabilities.streaming && <StatusBadge size="sm" label="Streaming" variant="neutral" />}
        {row.capabilities.tools && <StatusBadge size="sm" label="Tools" variant="neutral" />}
        {row.capabilities.vision && <StatusBadge size="sm" label="Visión" variant="neutral" />}
      </span>
    ),
  },
  { field: 'maxConcurrency', headerName: 'Concurrencia', minWidth: 110, align: 'right' },
  {
    field: 'monthlyBudgetUsd',
    headerName: 'Presupuesto mensual',
    minWidth: 150,
    align: 'right',
    valueGetter: (row) => (row.monthlyBudgetUsd === null ? '—' : formatUsd(row.monthlyBudgetUsd)),
  },
];

const MODEL_COLUMNS: TableColumn<ModelInfo>[] = [
  { field: 'id', headerName: 'Modelo', flex: 1, minWidth: 200, mono: true, ellipsis: true },
  {
    field: 'sizeBytes',
    headerName: 'Tamaño',
    minWidth: 120,
    align: 'right',
    valueGetter: (row) => (row.sizeBytes === undefined ? '—' : formatBytes(row.sizeBytes)),
  },
];

const getProviderId = (row: ProviderInfo) => row.id;

interface ProvidersSectionProps {
  providers: ProviderInfo[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export const ProvidersSection = ({ providers, loading, error, onRetry, selectedId, onSelect }: ProvidersSectionProps) => {
  const models = useProviderModels(selectedId);

  return (
    <div className="ai-page__providers">
      <Card title="Proveedores" subtitle="Seleccioná uno para ver sus modelos" headingLevel={2} padding="sm">
        {error && providers.length === 0 ? (
          <ErrorState size="sm" message={error} onRetry={onRetry} />
        ) : (
          <Table
            ariaLabel="Proveedores de IA"
            rows={providers}
            columns={PROVIDER_COLUMNS}
            getRowId={getProviderId}
            loading={loading}
            onRowClick={(row) => onSelect(row.id)}
            search={{ placeholder: 'Buscar proveedor…' }}
            emptyLabel="No hay proveedores habilitados"
          />
        )}
      </Card>

      <Card
        title={selectedId ? `Modelos de ${selectedId}` : 'Modelos'}
        subtitle={selectedId ? 'Disponibles en el proveedor' : undefined}
        headingLevel={2}
        padding="sm"
      >
        {!selectedId ? (
          <EmptyState size="sm" icon={Cpu} title="Elegí un proveedor" />
        ) : models.error ? (
          <ErrorState size="sm" message={models.error} onRetry={models.reload} />
        ) : (
          <Table
            ariaLabel={`Modelos de ${selectedId}`}
            rows={models.data ?? []}
            columns={MODEL_COLUMNS}
            loading={models.loading}
            density="compact"
            search={{ placeholder: 'Buscar modelo…' }}
            emptyLabel="El proveedor no informó modelos"
          />
        )}
      </Card>
    </div>
  );
};
