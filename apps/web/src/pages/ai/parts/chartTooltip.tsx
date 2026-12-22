import type { TooltipContentProps } from 'recharts';
import { ChartTooltip } from '../../../components/ChartTooltip';

/**
 * Adapts Recharts tooltip props to the generic ChartTooltip. `format` renders each value;
 * `withTotal` adds a sum row (stacked series).
 */
export function renderTooltip(format: (value: number) => string, withTotal = false) {
  const TooltipBody = (props: TooltipContentProps) => {
    const entries = props.payload ?? [];
    const items = entries.map((entry, index) => ({
      key: String(entry.dataKey ?? index),
      label: String(entry.name ?? entry.dataKey ?? ''),
      value: typeof entry.value === 'number' ? format(entry.value) : '—',
      color: entry.color,
    }));
    const sum = entries.reduce((acc, entry) => acc + (typeof entry.value === 'number' ? entry.value : 0), 0);
    return (
      <ChartTooltip
        active={props.active}
        title={props.label}
        items={items}
        total={withTotal && items.length > 1 ? { label: 'Total', value: format(sum) } : undefined}
      />
    );
  };
  return TooltipBody;
}
