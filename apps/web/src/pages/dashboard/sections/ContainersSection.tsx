import { FileText, RefreshCw } from 'lucide-react';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { CodeBlock } from '../../../components/CodeBlock';
import { ErrorState } from '../../../components/ErrorState';
import { Loader } from '../../../components/Loader';
import { Modal } from '../../../components/Modal';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Stack } from '../../../components/Stack';
import { StatusBadge } from '../../../components/StatusBadge';
import { Table, type TableColumn, type TableRowAction } from '../../../components/Table';
import { CONTAINER_STATE_FILTERS, useContainerFilter } from '../../../hooks/dashboard/useContainerFilter';
import { CONTAINER_LOG_TAIL_OPTIONS, useContainerLogs } from '../../../hooks/dashboard/useContainerLogs';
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
    searchValue: (row) => containerStateBadge(row.state).label,
    renderCell: (row) => {
      const badge = containerStateBadge(row.state);
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  {
    field: 'health',
    headerName: 'Salud',
    minWidth: 140,
    searchValue: (row) => CONTAINER_HEALTH_BADGE[row.health].label,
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

const ContainersTable = ({ items, canViewLogs }: { items: ContainerSummary[]; canViewLogs: boolean }) => {
  const { state, setState, filtered } = useContainerFilter(items);
  const logs = useContainerLogs();
  const rowActions: TableRowAction<ContainerSummary>[] | undefined = canViewLogs
    ? [
        {
          icon: FileText,
          label: 'Ver logs',
          disabled: (row) => !row.name.startsWith('jarvis-'),
          onClick: (row) => logs.open(row.name),
        },
      ]
    : undefined;

  return (
    <>
      <Table
        ariaLabel="Contenedores"
        rows={filtered}
        columns={COLUMNS}
        getRowId={getRowId}
        density="compact"
        pageSizeOptions={[10, 25, 50]}
        rowActions={rowActions}
        search={{ placeholder: 'Nombre, imagen, proyecto…', ariaLabel: 'Buscar contenedor' }}
        headerActions={
          <SegmentedControl legend="Filtrar por estado" options={CONTAINER_STATE_FILTERS} value={state} onChange={setState} size="sm" />
        }
        emptyLabel={items.length === 0 ? 'No hay contenedores' : 'Ningún contenedor coincide con el filtro'}
      />

      <Modal
        open={logs.container !== null}
        onClose={logs.close}
        size="lg"
        title={logs.container ? `Logs · ${logs.container}` : 'Logs del contenedor'}
        description="Salida reciente solo lectura con secretos redactados."
        footer={
          <>
            <SegmentedControl
              legend="Líneas"
              size="sm"
              options={CONTAINER_LOG_TAIL_OPTIONS}
              value={logs.tail}
              onChange={logs.setTail}
            />
            <Button variant="secondary" size="sm" icon={RefreshCw} loading={logs.loading} onClick={logs.refresh}>
              Actualizar
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          {logs.loading && !logs.data ? (
            <Loader label="Leyendo logs…" />
          ) : logs.error ? (
            <ErrorState size="sm" message={logs.error} onRetry={logs.refresh} />
          ) : logs.data ? (
            <CodeBlock
              language="log"
              code={
                logs.data.lines.length > 0
                  ? logs.data.lines.join('\n')
                  : '(Sin líneas de log en el rango solicitado.)'
              }
            />
          ) : null}
        </Stack>
      </Modal>
    </>
  );
};

export const ContainersSection = ({
  containers,
  canViewLogs = false,
}: {
  containers: ContainersSectionData;
  canViewLogs?: boolean;
}) => (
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
      <ContainersTable items={containers.items} canViewLogs={canViewLogs} />
    ) : (
      <UnavailableNotice subject="Contenedores" reason={containers.reason} />
    )}
  </Card>
);
