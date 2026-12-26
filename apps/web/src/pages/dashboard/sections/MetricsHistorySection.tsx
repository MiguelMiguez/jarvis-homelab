import { AlertTriangle } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { Banner } from '../../../components/Banner';
import { ChartCard } from '../../../components/ChartCard';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Stack } from '../../../components/Stack';
import { METRICS_RANGE_OPTIONS, useMetricsHistory } from '../../../hooks/dashboard/useMetricsHistory';
import { useChartPalette } from '../../../hooks/useChartPalette';
import { formatTime } from '../../../utils/format';

/** Lightweight PostgreSQL metrics history chart + deterministic anomaly banners (ADR-0014). */
export const MetricsHistorySection = () => {
  const history = useMetricsHistory();
  const palette = useChartPalette();
  const rows = (history.data?.samples ?? []).map((sample) => ({
    ...sample,
    label: formatTime(new Date(sample.capturedAt)),
  }));
  const anomalies = history.data?.anomalies ?? [];
  const hasCritical = anomalies.some((a) => a.severity === 'critical');
  const axisProps = { stroke: palette.axis, tick: { fill: palette.axis }, tickLine: false } as const;

  return (
    <Stack gap="md">
      {anomalies.length > 0 && (
        <Banner
          variant={hasCritical ? 'danger' : 'warning'}
          icon={AlertTriangle}
          title={`${anomalies.length} ${anomalies.length === 1 ? 'anomalía detectada' : 'anomalías detectadas'}`}
        >
          <ul>
            {anomalies.map((anomaly) => (
              <li key={`${anomaly.metric}:${anomaly.message}`}>{anomaly.message}</li>
            ))}
          </ul>
        </Banner>
      )}
      <ChartCard
        title="Histórico de métricas"
        subtitle="Muestras cada 5 min en PostgreSQL (retención 14 días)"
        height="md"
        loading={history.loading}
        error={history.error}
        onRetry={history.reload}
        isEmpty={!history.loading && !history.error && rows.length === 0}
        emptyLabel="Todavía no hay muestras históricas registradas"
        summary={
          history.data
            ? `Muestras: ${history.data.summary.sampleCount}. RAM promedio: ${history.data.summary.avgMemoryUsedPct ?? '—'} %.`
            : undefined
        }
        actions={
          <SegmentedControl
            legend="Ventana histórica"
            size="sm"
            options={METRICS_RANGE_OPTIONS}
            value={history.range}
            onChange={history.setRange}
          />
        }
      >
        <LineChart data={rows}>
          <CartesianGrid stroke={palette.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" {...axisProps} minTickGap={24} />
          <YAxis {...axisProps} width={44} />
          <Tooltip />
          <Legend />
          <Line
            type="monotone"
            dataKey="memoryUsedPct"
            name="RAM %"
            stroke={palette.series[0] ?? palette.axis}
            dot={false}
            strokeWidth={2}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="cpuUsagePct"
            name="CPU %"
            stroke={palette.series[1] ?? palette.axis}
            dot={false}
            strokeWidth={2}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="gpuTempC"
            name="GPU °C"
            stroke={palette.series[2] ?? palette.axis}
            dot={false}
            strokeWidth={2}
            connectNulls
          />
        </LineChart>
      </ChartCard>
    </Stack>
  );
};
