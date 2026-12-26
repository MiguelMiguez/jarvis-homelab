import { Cpu } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import { PageHeader } from '../../components/PageHeader';
import { useProviders } from '../../hooks/ai/useAiResources';
import { ProvidersSection } from './parts/ProvidersSection';
import { RuntimeSettingsSection } from './parts/RuntimeSettingsSection';
import { UsageChartsSection } from './parts/UsageChartsSection';
import { UsageSummarySection } from './parts/UsageSummarySection';
import './AiPage.css';

export const AiPage = () => {
  const { hasRole } = useAuth();
  const isAdmin = hasRole(['admin']);
  const providers = useProviders();
  const [selected, setSelected] = useState<string | null>(null);
  const providerList = providers.data ?? [];
  const selectedId = selected ?? providerList.find((item) => item.isDefault)?.id ?? providerList[0]?.id ?? null;

  return (
    <section className="ai-page">
      <PageHeader
        icon={Cpu}
        eyebrow="Modelos"
        title="IA y modelos"
        description="Proveedores habilitados, sus modelos y el consumo. Las claves nunca salen del backend."
      />

      <ProvidersSection
        providers={providerList}
        loading={providers.loading}
        error={providers.error}
        onRetry={providers.reload}
        selectedId={selectedId}
        onSelect={setSelected}
      />

      {isAdmin && (
        <>
          <UsageSummarySection />
          <UsageChartsSection providers={providerList} />
          <RuntimeSettingsSection />
        </>
      )}
    </section>
  );
};
