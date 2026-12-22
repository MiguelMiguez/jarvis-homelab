import { BarChart3 } from 'lucide-react';
import { ResponsiveContainer } from 'recharts';
import { cx } from '../../utils/classNames';
import { Card } from '../Card';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { Loader } from '../Loader';
import type { ChartCardProps } from './types';
import './ChartCard.css';

/** Coalesces resize bursts (sidebar drawer, window resize) into one re-measure. */
const RESIZE_DEBOUNCE_MS = 50;

/**
 * Card frame for Recharts. Colors come from useChartPalette() (CSS tokens) in the consumer;
 * this component only handles layout and loading / error / empty states.
 */
export const ChartCard = ({
  title,
  subtitle,
  actions,
  footer,
  children,
  height = 'md',
  loading = false,
  error,
  onRetry,
  isEmpty = false,
  emptyLabel = 'Sin datos para mostrar',
  summary,
  className,
}: ChartCardProps) => {
  const renderPlot = () => {
    if (loading) return <Loader label="Cargando gráfico…" />;
    if (error) return <ErrorState size="sm" message={error} onRetry={onRetry} />;
    if (isEmpty) return <EmptyState size="sm" icon={BarChart3} title={emptyLabel} />;
    return (
      <>
        <div className="chart-card__chart" aria-hidden={summary ? true : undefined}>
          {/* minHeight floor: Recharts warns when both measured sides are 0 (hidden ancestor while
              measuring); the plot height itself comes from the --chart-height-* token. */}
          <ResponsiveContainer width="100%" height="100%" minHeight={1} debounce={RESIZE_DEBOUNCE_MS}>
            {children}
          </ResponsiveContainer>
        </div>
        {summary && <p className="sr-only">{summary}</p>}
      </>
    );
  };

  return (
    <Card title={title} subtitle={subtitle} actions={actions} footer={footer} className={cx('chart-card', className)}>
      <div className={cx('chart-card__plot', `chart-card__plot--${height}`)} aria-busy={loading || undefined}>
        {renderPlot()}
      </div>
    </Card>
  );
};
