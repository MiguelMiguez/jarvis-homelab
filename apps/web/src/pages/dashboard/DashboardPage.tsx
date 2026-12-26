import { LayoutDashboard, RefreshCw } from 'lucide-react';
import { useAuth } from '../../auth/useAuth';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { FormField } from '../../components/FormField';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { Select } from '../../components/Select';
import { usePollingInterval, type PollingIntervalValue } from '../../hooks/dashboard/usePollingInterval';
import { useSystemStatus } from '../../hooks/dashboard/useSystemStatus';
import { formatTime } from '../../utils/format';
import { AdguardSection } from './sections/AdguardSection';
import { ContainersSection } from './sections/ContainersSection';
import { DisksSection } from './sections/DisksSection';
import { EndpointsHealthSection } from './sections/EndpointsHealthSection';
import { GpuSection } from './sections/GpuSection';
import { HostSection } from './sections/HostSection';
import { MetricsHistorySection } from './sections/MetricsHistorySection';
import { OllamaSection } from './sections/OllamaSection';
import { RecentActivity } from './sections/RecentActivity';
import { ServicesSection } from './sections/ServicesSection';
import { SmartSection } from './sections/SmartSection';
import { SummarySection } from './sections/SummarySection';
import { TemperaturesSection } from './sections/TemperaturesSection';
import './DashboardPage.css';

export const DashboardPage = () => {
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole(['admin']);
  const polling = usePollingInterval();
  const { data, error, loading, fetching, updatedAt, paused, refresh } = useSystemStatus(polling.intervalMs);

  const actions = (
    <div className="dashboard-page__toolbar">
      <FormField label="Actualización automática" className="dashboard-page__interval">
        {(control) => (
          <Select
            {...control}
            size="sm"
            options={polling.options}
            value={polling.value}
            onChange={(event) => polling.setValue(event.target.value as PollingIntervalValue)}
          />
        )}
      </FormField>
      <Button variant="secondary" size="sm" icon={RefreshCw} loading={fetching} onClick={refresh}>
        Actualizar
      </Button>
    </div>
  );

  const renderContent = () => {
    if (loading && !data) return <Loader label="Consultando el estado del servidor…" />;
    if (!data) return <ErrorState title="Sin datos del servidor" message={error ?? 'Sin respuesta.'} onRetry={refresh} />;

    return (
      <>
        <div className="dashboard-page__banners">
          {error && (
            <Banner variant="danger" title="No se pudo actualizar">
              {error}. Se muestran los datos de las {formatTime(updatedAt)}.
            </Banner>
          )}
          {paused && polling.intervalMs > 0 && (
            <Banner variant="info">Actualización en pausa mientras la pestaña está oculta.</Banner>
          )}
          {data.status === 'ok' ? (
            <Banner variant="success" title="Todos los sistemas operativos" />
          ) : (
            <Banner
              variant="warning"
              title={data.warnings.length > 0 ? `Estado degradado · ${data.warnings.length} ${data.warnings.length === 1 ? 'aviso' : 'avisos'}` : 'Estado degradado'}
            >
              {data.warnings.length > 0 ? (
                <ul>
                  {data.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : (
                'Una o más secciones no están disponibles.'
              )}
            </Banner>
          )}
        </div>

        <SummarySection status={data} />

        <HostSection host={data.host} />

        <div className="dashboard-page__grid">
          <DisksSection disks={data.disks} />
          <ServicesSection database={data.database} backups={data.backups} />
        </div>

        <div className="dashboard-page__grid dashboard-page__grid--wide">
          <GpuSection gpu={data.gpu} />
          <TemperaturesSection temperatures={data.temperatures} />
        </div>

        <SmartSection smart={data.smart} />

        <MetricsHistorySection />

        <EndpointsHealthSection />

        <ContainersSection containers={data.containers} canViewLogs={isAdmin} />

        <div className="dashboard-page__grid dashboard-page__grid--wide">
          <OllamaSection ollama={data.ollama} />
          {isAdmin && <AdguardSection />}
        </div>

        {isAdmin && <RecentActivity />}
      </>
    );
  };

  return (
    <section className="dashboard-page" aria-busy={fetching || undefined}>
      <PageHeader
        icon={LayoutDashboard}
        eyebrow="Homelab"
        title="Dashboard"
        description={
          <>
            {user ? `Hola, ${user.displayName}. ` : ''}
            {updatedAt ? (
              <>
                Última lectura: <time dateTime={updatedAt.toISOString()}>{formatTime(updatedAt)}</time>
              </>
            ) : (
              'Estado general del servidor.'
            )}
          </>
        }
        actions={actions}
      />
      {renderContent()}
    </section>
  );
};
