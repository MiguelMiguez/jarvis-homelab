import { ArrowRight, ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { ErrorState } from '../../../components/ErrorState';
import { Loader } from '../../../components/Loader';
import { StatusBadge } from '../../../components/StatusBadge';
import { ROUTES } from '../../../config/routes';
import { useRecentActivity } from '../../../hooks/dashboard/useRecentActivity';
import { formatDateTime, formatRelative, shortId } from '../../../utils/format';
import { AUDIT_OUTCOME_BADGE } from '../../../utils/labels';

/** Last audit events (admin only: the parent renders it only for admins). */
export const RecentActivity = () => {
  const { data, loading, error, refresh } = useRecentActivity(true);

  const renderBody = () => {
    if (loading && !data) return <Loader size="sm" label="Cargando actividad…" />;
    if (error && !data) return <ErrorState size="sm" message={error} onRetry={refresh} />;
    if (!data || data.length === 0) return <EmptyState size="sm" icon={ScrollText} title="Sin actividad registrada" />;
    return (
      <ol className="dashboard-page__activity">
        {data.map((event) => {
          const badge = AUDIT_OUTCOME_BADGE[event.outcome];
          return (
            <li key={event.id} className="dashboard-page__activity-item">
              <time dateTime={event.occurredAt} title={formatDateTime(event.occurredAt)} className="dashboard-page__activity-time">
                {formatRelative(event.occurredAt)}
              </time>
              <code className="dashboard-page__activity-action">{event.action}</code>
              <span className="dashboard-page__activity-actor">
                {event.actorType === 'system' ? 'sistema' : `usuario ${shortId(event.actorUserId)}`}
              </span>
              <StatusBadge size="sm" label={badge.label} variant={badge.variant} />
            </li>
          );
        })}
      </ol>
    );
  };

  return (
    <Card
      title="Actividad reciente"
      subtitle="Últimos eventos de auditoría"
      headingLevel={2}
      actions={
        <Link to={ROUTES.audit} className="dashboard-page__link">
          Ver todo <ArrowRight aria-hidden="true" />
        </Link>
      }
    >
      {renderBody()}
    </Card>
  );
};
