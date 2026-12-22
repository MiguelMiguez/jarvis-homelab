import { Search } from 'lucide-react';
import { Card } from '../../../components/Card';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn } from '../../../components/Table';
import { CONTAINER_STATE_FILTERS, useContainerFilter } from '../../../hooks/dashboard/useContainerFilter';
import type { ContainerSummary, ContainersSection as ContainersSectionData } from '../../../interfaces';
import { CONTAINER_HEALTH_BADGE, containerStateBadge } from '../../../utils/labels';
import { UnavailableNotice } from './UnavailableNotice';

const COLUMNS: TableColumn<ContainerSummary>[] = [
  { field: 'name', headerName: 'Nombre', flex: 1.2, minWidth: 180, mono: true, ellipsis: true },
  { field: 'image', headerName: 'Imagen', flex: 1.2, minWidth: 180, ellipsis: true },
  {
    field: 'state',
    headerName: 'Estado',
    minWidth: 130,
    renderCell: (row) => {
      const badge = containerStateBadge(row.state);
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'health',
    headerName: 'Salud',
    minWidth: 140,
    renderCell: (row) => {
      const badge = CONTAINER_HEALTH_BADGE[row.health];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'status', headerName: 'Detalle', flex: 1, minWidth: 160, ellipsis: true, hideBelow: 'sm' },
  {
    field: 'project',
    headerName: 'Proyecto / servicio',
    flex: 1,
    minWidth: 160,
    ellipsis: true,
    hideBelow: 'sm',
    valueGetter: (row) => [row.project, row.service].filter(Boolean).join(' / ') || '—',
  },
];

const getRowId = (row: ContainerSummary) => row.name;

const ContainersTable = ({ items }: { items: ContainerSummary[] }) => {
  const { query, setQuery, state, setState, filtered } = useContainerFilter(items);
  return (
    <div className="dashboard-page__containers">
      <div className="dashboard-page__containers-filters">
        <FormField label="Buscar contenedor" hideLabel>
          {(control) => (
            <Input
              {...control}
              type="search"
              icon={Search}
              placeholder="Nombre, imagen, proyecto…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
        </FormField>
        <SegmentedControl legend="Filtrar por estado" options={CONTAINER_STATE_FILTERS} value={state} onChange={setState} size="sm" />
      </div>
      <Table
        ariaLabel="Contenedores"
        rows={filtered}
        columns={COLUMNS}
        getRowId={getRowId}
        density="compact"
        height="auto"
        pageSizeOptions={[10, 25, 50]}
        emptyLabel={items.length === 0 ? 'No hay contenedores' : 'Ningún contenedor coincide con el filtro'}
      />
    </div>
  );
};

export const ContainersSection = ({ containers }: { containers: ContainersSectionData }) => (
  <Card
    title="Contenedores"
    subtitle="Vía docker-socket-proxy (solo lectura)"
    headingLevel={2}
    actions={
      containers.available ? (
        <StatusBadge
          size="sm"
          label={`${containers.items.filter((item) => item.state === 'running').length} / ${containers.items.length} en ejecución`}
          variant="accent"
        />
      ) : undefined
    }
  >
    {containers.available ? (
      <ContainersTable items={containers.items} />
    ) : (
      <UnavailableNotice subject="Contenedores" reason={containers.reason} />
    )}
  </Card>
);
