import { Eye, Play, Wrench } from 'lucide-react';
import { useState } from 'react';
import { ReauthDialog } from '../../auth/ReauthDialog';
import { useAuth } from '../../auth/useAuth';
import { Card } from '../../components/Card';
import { ErrorState } from '../../components/ErrorState';
import { PageHeader } from '../../components/PageHeader';
import { SegmentedControl } from '../../components/SegmentedControl';
import { StatusBadge } from '../../components/StatusBadge';
import { Table, type TableColumn } from '../../components/Table';
import { useInvokeTool, useToolInvocations, useTools } from '../../hooks/tools/useTools';
import type { Tool, ToolInvocation } from '../../interfaces';
import { formatDateTime, formatMs } from '../../utils/format';
import { INVOCATION_SOURCE_LABEL, INVOCATION_STATUS_BADGE, RISK_BADGE } from '../../utils/labels';
import { InvocationDetailModal } from './parts/InvocationDetailModal';
import { InvokeToolModal } from './parts/InvokeToolModal';
import { invocationDurationMs } from './parts/invocationDuration';
import './ToolsPage.css';

const TOOL_COLUMNS: TableColumn<Tool>[] = [
  { field: 'id', headerName: 'Herramienta', flex: 1, minWidth: 180, mono: true },
  { field: 'description', headerName: 'Descripción', flex: 2, minWidth: 240, ellipsis: true },
  {
    field: 'category',
    headerName: 'Tipo',
    minWidth: 110,
    searchValue: (row) => (row.category === 'read' ? 'Lectura' : 'Escritura'),
    renderCell: (row) => (
      <StatusBadge size="sm" label={row.category === 'read' ? 'Lectura' : 'Escritura'} variant={row.category === 'read' ? 'neutral' : 'info'} />
    ),
  },
  {
    field: 'riskLevel',
    headerName: 'Riesgo',
    minWidth: 140,
    searchValue: (row) => RISK_BADGE[row.riskLevel].label,
    renderCell: (row) => <StatusBadge size="sm" label={RISK_BADGE[row.riskLevel].label} variant={RISK_BADGE[row.riskLevel].variant} />,
  },
  { field: 'requiredRoles', headerName: 'Roles', minWidth: 130, valueGetter: (row) => row.requiredRoles.join(', ') },
  {
    field: 'parameters',
    headerName: 'Parámetros',
    minWidth: 110,
    align: 'right',
    sortable: false,
    valueGetter: (row) => Object.keys(row.parameters.properties ?? {}).length,
  },
];

const INVOCATION_COLUMNS: TableColumn<ToolInvocation>[] = [
  { field: 'createdAt', headerName: 'Fecha', minWidth: 170, mono: true, sortable: false, valueGetter: (row) => formatDateTime(row.createdAt) },
  { field: 'toolId', headerName: 'Herramienta', flex: 1, minWidth: 180, mono: true, sortable: false },
  {
    field: 'riskLevel',
    headerName: 'Riesgo',
    minWidth: 130,
    sortable: false,
    renderCell: (row) => <StatusBadge size="sm" label={row.riskLevel} variant={RISK_BADGE[row.riskLevel].variant} />,
  },
  { field: 'source', headerName: 'Origen', minWidth: 120, sortable: false, valueGetter: (row) => INVOCATION_SOURCE_LABEL[row.source] },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 190,
    sortable: false,
    searchValue: (row) => INVOCATION_STATUS_BADGE[row.status].label,
    renderCell: (row) => {
      const badge = INVOCATION_STATUS_BADGE[row.status];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'errorCode', headerName: 'Error', minWidth: 130, mono: true, sortable: false, valueGetter: (row) => row.errorCode ?? '—' },
  {
    field: 'duration',
    headerName: 'Duración',
    minWidth: 100,
    align: 'right',
    sortable: false,
    valueGetter: (row) => formatMs(invocationDurationMs(row)),
  },
];

const SCOPE_OPTIONS = [
  { value: 'mine', label: 'Mías' },
  { value: 'all', label: 'Todas' },
] as const;

export const ToolsPage = () => {
  const { hasRole } = useAuth();
  const isAdmin = hasRole(['admin']);
  const tools = useTools();
  const invocations = useToolInvocations();
  const invoker = useInvokeTool(invocations.refetch);
  const [toolToRun, setToolToRun] = useState<Tool | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const closeInvoke = () => {
    setToolToRun(null);
    invoker.reset();
  };

  return (
    <section className="tools-page">
      <PageHeader
        icon={Wrench}
        eyebrow="Asistente"
        title="Herramientas"
        description="Catálogo permitido para tu rol (allowlist estática). L2 nunca se ejecuta sin aprobación humana."
      />

      <Card title="Catálogo" headingLevel={2} padding="sm">
        {tools.error && !tools.data ? (
          <ErrorState size="sm" message={tools.error} onRetry={tools.reload} />
        ) : (
          <Table
            ariaLabel="Catálogo de herramientas"
            rows={tools.data ?? []}
            columns={TOOL_COLUMNS}
            loading={tools.loading}
            search={{ placeholder: 'Buscar herramienta, tipo, riesgo o rol…' }}
            emptyLabel="No hay herramientas disponibles para tu rol"
            rowActions={[{ icon: Play, label: 'Ejecutar', onClick: setToolToRun }]}
          />
        )}
      </Card>

      <Card
        title="Historial de invocaciones"
        subtitle="Más recientes primero"
        headingLevel={2}
        padding="sm"
        actions={
          isAdmin ? (
            <SegmentedControl
              legend="Alcance del historial"
              size="sm"
              options={SCOPE_OPTIONS}
              value={invocations.filters.all ? 'all' : 'mine'}
              onChange={(value) => invocations.setFilters({ all: value === 'all' })}
            />
          ) : undefined
        }
      >
        {invocations.error && invocations.rows.length === 0 ? (
          <ErrorState size="sm" message={invocations.error} onRetry={invocations.refetch} />
        ) : (
          <Table
            ariaLabel="Historial de invocaciones"
            rows={invocations.rows}
            columns={INVOCATION_COLUMNS}
            loading={invocations.loading}
            paginationMode="server"
            paginationModel={invocations.paginationModel}
            onPaginationModelChange={invocations.setPaginationModel}
            hasNextPage={invocations.hasNextPage}
            pageSizeOptions={[25, 50, 100]}
            search={{ placeholder: 'Buscar en esta página…', ariaLabel: 'Buscar en la página actual del historial' }}
            onRowClick={(row) => setDetailId(row.id)}
            rowActions={[{ icon: Eye, label: 'Ver detalle', onClick: (row) => setDetailId(row.id) }]}
            emptyLabel="Todavía no hay invocaciones"
          />
        )}
      </Card>

      <InvokeToolModal
        tool={toolToRun}
        running={invoker.running}
        result={invoker.result}
        error={invoker.error}
        onInvoke={(tool, args) => void invoker.invoke(tool, args)}
        onClose={closeInvoke}
      />
      <InvocationDetailModal invocationId={detailId} onClose={() => setDetailId(null)} />
      <ReauthDialog {...invoker.reauthDialog} />
    </section>
  );
};
