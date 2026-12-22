import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard } from '../../../components/ChartCard';
import { FormField } from '../../../components/FormField';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Select } from '../../../components/Select';
import { useChartPalette } from '../../../hooks/useChartPalette';
import { RANGE_PRESETS, isGranularityAllowed, useUsageTimeseries } from '../../../hooks/ai/useUsageTimeseries';
import type { ProviderInfo, UsageGranularity } from '../../../interfaces';
import { formatCompact, formatMs, formatNumber, formatUsd } from '../../../utils/format';
import { renderTooltip } from './chartTooltip';

interface UsageChartsSectionProps {
  providers: ProviderInfo[];
}

/** Admin-only usage charts from /ai/usage/timeseries (UTC buckets, zero-filled client-side). */
export const UsageChartsSection = ({ providers }: UsageChartsSectionProps) => {
  const usage = useUsageTimeseries(true);
  const palette = useChartPalette();
  const colorOf = (index: number) => palette.series[index % palette.series.length] ?? palette.axis;

  const granularityOptions: { value: UsageGranularity; label: string; disabled?: boolean; title?: string }[] = [
    { value: 'day', label: 'Por día' },
    {
      value: 'hour',
      label: 'Por hora',
      disabled: !isGranularityAllowed(usage.preset, 'hour'),
      title: 'Disponible solo para rangos de hasta 7 días',
    },
  ];
  const providerOptions = [{ value: '', label: 'Todos' }, ...providers.map((item) => ({ value: item.id, label: item.id }))];

  const axisProps = { stroke: palette.axis, tick: { fill: palette.axis }, tickLine: false } as const;
  const grid = <CartesianGrid stroke={palette.grid} strokeDasharray="3 3" vertical={false} />;
  const xAxis = <XAxis dataKey="label" {...axisProps} minTickGap={16} />;
  const common = {
    loading: usage.loading,
    error: usage.error,
    onRetry: usage.reload,
    isEmpty: !usage.loading && !usage.error && !usage.hasData,
    emptyLabel: 'Sin pedidos en el período',
  };
  const totalTokens = usage.rows.reduce((acc, row) => acc + Object.values(row.tokens).reduce((a, b) => a + b, 0), 0);
  const totalCost = usage.rows.reduce((acc, row) => acc + row.costUsd, 0);
  const totalRequests = usage.rows.reduce((acc, row) => acc + row.requests, 0);
  const totalErrors = usage.rows.reduce((acc, row) => acc + row.errors, 0);

  return (
    <section className="ai-page__charts" aria-labelledby="ai-usage-charts-title">
      <div className="ai-page__charts-header">
        <h2 id="ai-usage-charts-title" className="ai-page__section-title">
          Evolución del consumo <span className="ai-page__muted">(UTC, {usage.range.from} → {usage.range.to})</span>
        </h2>
        <div className="ai-page__charts-controls">
          <SegmentedControl legend="Rango" size="sm" options={RANGE_PRESETS} value={usage.preset} onChange={usage.setPreset} />
          <SegmentedControl
            legend="Granularidad"
            size="sm"
            options={granularityOptions}
            value={usage.granularity}
            onChange={usage.setGranularity}
          />
          <FormField label="Proveedor" hideLabel>
            {(control) => (
              <Select
                {...control}
                size="sm"
                options={providerOptions}
                value={usage.provider}
                onChange={(event) => usage.setProvider(event.target.value)}
              />
            )}
          </FormField>
        </div>
      </div>

      <div className="ai-page__chart-grid">
        <ChartCard
          title="Tokens por proveedor"
          subtitle="Entrada + salida, apilado"
          summary={`Tokens totales en el período: ${formatNumber(totalTokens)}`}
          {...common}
        >
          <AreaChart data={usage.rows}>
            {grid}
            {xAxis}
            <YAxis {...axisProps} tickFormatter={formatCompact} width={56} />
            <Tooltip content={renderTooltip((value) => formatNumber(value), true)} />
            <Legend />
            {usage.providers.map((provider, index) => (
              <Area
                key={provider}
                type="monotone"
                dataKey={`tokens.${provider}`}
                name={provider}
                stackId="tokens"
                stroke={colorOf(index)}
                fill={colorOf(index)}
                fillOpacity={palette.areaOpacity}
              />
            ))}
          </AreaChart>
        </ChartCard>

        <ChartCard
          title="Costo"
          subtitle="USD por período, por proveedor"
          summary={`Costo total en el período: ${formatUsd(totalCost)}`}
          {...common}
        >
          <BarChart data={usage.rows}>
            {grid}
            {xAxis}
            <YAxis {...axisProps} tickFormatter={(value: number) => formatUsd(value)} width={72} />
            <Tooltip content={renderTooltip(formatUsd, true)} cursor={{ fill: palette.grid }} />
            <Legend />
            {usage.providers.map((provider, index) => (
              <Bar key={provider} dataKey={`cost.${provider}`} name={provider} stackId="cost" fill={colorOf(index)} />
            ))}
          </BarChart>
        </ChartCard>

        <ChartCard
          title="Latencia media"
          subtitle="Ponderada por pedidos; sin línea donde no hubo pedidos"
          summary="Latencia media por período"
          {...common}
        >
          <LineChart data={usage.rows}>
            {grid}
            {xAxis}
            <YAxis {...axisProps} tickFormatter={formatMs} width={64} />
            <Tooltip content={renderTooltip(formatMs)} />
            <Line
              type="monotone"
              dataKey="avgLatencyMs"
              name="Latencia media"
              stroke={colorOf(1)}
              strokeWidth={2}
              dot={false}
              connectNulls={false}
            />
          </LineChart>
        </ChartCard>

        <ChartCard
          title="Pedidos y errores"
          subtitle="Cantidad por período"
          summary={`${formatNumber(totalRequests)} pedidos y ${formatNumber(totalErrors)} errores en el período`}
          {...common}
        >
          <BarChart data={usage.rows}>
            {grid}
            {xAxis}
            <YAxis {...axisProps} allowDecimals={false} tickFormatter={formatCompact} width={48} />
            <Tooltip content={renderTooltip((value) => formatNumber(value))} cursor={{ fill: palette.grid }} />
            <Legend />
            <Bar dataKey="requests" name="Pedidos" fill={colorOf(0)} />
            <Bar dataKey="errors" name="Errores" fill={palette.danger} />
          </BarChart>
        </ChartCard>
      </div>
    </section>
  );
};
