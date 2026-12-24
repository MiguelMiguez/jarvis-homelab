import { Eye, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { ReauthDialog } from '../../auth/ReauthDialog';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ErrorState } from '../../components/ErrorState';
import { PageHeader } from '../../components/PageHeader';
import { SegmentedControl } from '../../components/SegmentedControl';
import { StatusBadge } from '../../components/StatusBadge';
import { Table, type TableColumn } from '../../components/Table';
import { useApprovalActions, useApprovals } from '../../hooks/approvals/useApprovals';
import type { Approval, ApprovalStatus } from '../../interfaces';
import { formatDateTime, formatRelative } from '../../utils/format';
import { APPROVAL_STATUS_BADGE, INVOCATION_SOURCE_LABEL, RISK_BADGE } from '../../utils/labels';
import { ApprovalDetailModal } from './parts/ApprovalDetailModal';
import './ApprovalsPage.css';

const STATUS_OPTIONS: ReadonlyArray<{ value: ApprovalStatus; label: string }> = [
  { value: 'pending', label: 'Pendientes' },
  { value: 'approved', label: 'Aprobadas' },
  { value: 'rejected', label: 'Rechazadas' },
  { value: 'expired', label: 'Vencidas' },
];

const COLUMNS: TableColumn<Approval>[] = [
  { field: 'createdAt', headerName: 'Solicitada', minWidth: 170, mono: true, valueGetter: (row) => formatDateTime(row.createdAt) },
  { field: 'toolId', headerName: 'Herramienta', flex: 1, minWidth: 180, mono: true, valueGetter: (row) => row.invocation.toolId },
  {
    field: 'risk',
    headerName: 'Riesgo',
    minWidth: 140,
    searchValue: (row) => RISK_BADGE[row.invocation.riskLevel].label,
    renderCell: (row) => {
      const badge = RISK_BADGE[row.invocation.riskLevel];
      return <StatusBadge size="sm" label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'source', headerName: 'Origen', minWidth: 120, valueGetter: (row) => INVOCATION_SOURCE_LABEL[row.invocation.source] },
  {
    field: 'expiresAt',
    headerName: 'Vence',
    minWidth: 130,
    searchable: false,
    renderCell: (row) => (
      <time dateTime={row.expiresAt} title={formatDateTime(row.expiresAt)}>
        {formatRelative(row.expiresAt)}
      </time>
    ),
  },
  {
    field: 'status',
    headerName: 'Estado',
    minWidth: 130,
    searchValue: (row) => APPROVAL_STATUS_BADGE[row.status].label,
    renderCell: (row) => {
      const badge = APPROVAL_STATUS_BADGE[row.status];
      return <StatusBadge size="sm" dot label={badge.label} variant={badge.variant} />;
    },
  },
  { field: 'decidedAt', headerName: 'Decidida', minWidth: 170, mono: true, valueGetter: (row) => formatDateTime(row.decidedAt) },
];

export const ApprovalsPage = () => {
  const [status, setStatus] = useState<ApprovalStatus>('pending');
  const approvals = useApprovals(status);
  const actions = useApprovalActions();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const closeDetail = () => {
    setSelectedId(null);
    actions.clearError();
  };

  return (
    <section className="approvals-page">
      <PageHeader
        icon={ShieldCheck}
        eyebrow="Administración"
        title="Aprobaciones"
        description="Acciones L2 solicitadas. Aprobar ejecuta la acción y requiere re-autenticación (≤ 5 min); vencen a los 10 minutos."
        actions={
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={approvals.reload} loading={approvals.loading}>
            Actualizar
          </Button>
        }
      />

      <Card
        title="Solicitudes"
        headingLevel={2}
        padding="sm"
        actions={<SegmentedControl legend="Filtrar por estado" size="sm" options={STATUS_OPTIONS} value={status} onChange={setStatus} />}
      >
        {approvals.error && !approvals.data ? (
          <ErrorState size="sm" message={approvals.error} onRetry={approvals.reload} />
        ) : (
          <Table
            ariaLabel="Aprobaciones"
            rows={approvals.data ?? []}
            columns={COLUMNS}
            loading={approvals.loading}
            onRowClick={(row) => setSelectedId(row.id)}
            search={{ placeholder: 'Buscar herramienta, riesgo, origen o estado…' }}
            rowActions={[{ icon: Eye, label: 'Ver detalle', onClick: (row) => setSelectedId(row.id) }]}
            emptyLabel={status === 'pending' ? 'No hay acciones pendientes de aprobación' : 'Sin resultados'}
          />
        )}
      </Card>

      <ApprovalDetailModal
        approvalId={selectedId}
        onClose={closeDetail}
        busy={actions.busy}
        error={actions.error}
        onApprove={actions.approve}
        onReject={actions.reject}
      />
      <ReauthDialog {...actions.reauthDialog} />
    </section>
  );
};
