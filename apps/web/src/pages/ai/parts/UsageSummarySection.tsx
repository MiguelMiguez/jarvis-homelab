import { Activity, AlertTriangle, Coins, Hash } from 'lucide-react';
import { useState } from 'react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { ErrorState } from '../../../components/ErrorState';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { ProgressBar } from '../../../components/ProgressBar';
import { StatCard } from '../../../components/StatCard';
import { Table, type TableColumn } from '../../../components/Table';
import { useUsageSummary } from '../../../hooks/ai/useAiResources';
import type { UsageRow } from '../../../interfaces';
import { toUtcMonthString } from '../../../utils/dateRange';
import { formatCompact, formatMs, formatNumber, formatUsd } from '../../../utils/format';
import { usageStatus } from '../../../utils/status';

const COLUMNS: TableColumn<UsageRow>[] = [
  { field: 'provider', headerName: 'Proveedor', minWidth: 110, mono: true },
  { field: 'model', headerName: 'Modelo', flex: 1, minWidth: 160, mono: true, ellipsis: true },
  { field: 'requests', headerName: 'Pedidos', minWidth: 90, align: 'right', valueGetter: (row) => formatNumber(row.requests) },
  { field: 'errors', headerName: 'Errores', minWidth: 90, align: 'right', valueGetter: (row) => formatNumber(row.errors) },
  { field: 'promptTokens', headerName: 'Tokens entrada', minWidth: 120, align: 'right', valueGetter: (row) => formatCompact(row.promptTokens) },
  { field: 'completionTokens', headerName: 'Tokens salida', minWidth: 120, align: 'right', valueGetter: (row) => formatCompact(row.completionTokens) },
  { field: 'costUsd', headerName: 'Costo', minWidth: 100, align: 'right', valueGetter: (row) => formatUsd(row.costUsd) },
  { field: 'avgLatencyMs', headerName: 'Latencia media', minWidth: 120, align: 'right', valueGetter: (row) => formatMs(row.avgLatencyMs) },
];

const getRowId = (row: UsageRow) => `${row.provider}:${row.model}`;

/** Admin-only monthly summary (rows per provider/model + cloud budgets). */
export const UsageSummarySection = () => {
  const [month, setMonth] = useState(() => toUtcMonthString(new Date()));
  const { data, loading, error, reload, totals } = useUsageSummary(month, true);

  return (
    <Card
      title="Consumo mensual"
      subtitle="Mes calendario UTC"
      headingLevel={2}
      actions={
        <FormField label="Mes" hideLabel>
          {(control) => (
            <Input
              {...control}
              type="month"
              size="sm"
              value={month}
              max={toUtcMonthString(new Date())}
              pattern="\d{4}-\d{2}"
              onChange={(event) => setMonth(event.target.value)}
            />
          )}
        </FormField>
      }
    >
      {error && !data ? (
        <ErrorState size="sm" message={error} onRetry={reload} />
      ) : (
        <div className="ai-page__summary">
          <div className="ai-page__stats">
            <StatCard label="Pedidos" icon={Hash} value={formatNumber(totals.requests)} loading={loading} />
            <StatCard
              label="Errores"
              icon={AlertTriangle}
              value={formatNumber(totals.errors)}
              status={totals.errors > 0 ? 'warning' : 'success'}
              loading={loading}
            />
            <StatCard label="Tokens" icon={Activity} value={formatCompact(totals.tokens)} loading={loading} />
            <StatCard label="Costo" icon={Coins} value={formatUsd(totals.costUsd)} status="accent" loading={loading} />
          </div>

          {data && data.budgets.length > 0 && (
            <div className="ai-page__budgets" aria-label="Presupuestos en la nube">
              {data.budgets.map((budget) => {
                const percent = budget.budgetUsd > 0 ? (budget.spentUsd / budget.budgetUsd) * 100 : 0;
                return (
                  <ProgressBar
                    key={budget.provider}
                    label={`Presupuesto ${budget.provider}`}
                    value={Math.min(percent, 100)}
                    valueText={`${formatUsd(budget.spentUsd)} / ${formatUsd(budget.budgetUsd)}`}
                    variant={usageStatus(percent)}
                  />
                );
              })}
            </div>
          )}

          {data && data.rows.length === 0 && !loading ? (
            <EmptyState size="sm" icon={Activity} title="Sin consumo en el mes" />
          ) : (
            <Table
              ariaLabel="Consumo por proveedor y modelo"
              rows={data?.rows ?? []}
              columns={COLUMNS}
              getRowId={getRowId}
              loading={loading}
              density="compact"
              search={{ placeholder: 'Buscar proveedor o modelo…' }}
            />
          )}
        </div>
      )}
    </Card>
  );
};
