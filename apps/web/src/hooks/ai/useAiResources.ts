import { useMemo } from 'react';
import type { ModelInfo, ProviderInfo, UsageSummary } from '../../interfaces';
import { getUsageSummary, listModels, listProviders } from '../../services/ai.service';
import { useAsyncResource } from '../useAsyncResource';

export function useProviders() {
  return useAsyncResource<ProviderInfo[]>((signal) => listProviders({ signal }), 'providers', 'No se pudieron cargar los proveedores');
}

/** Models of one provider; idle while `providerId` is null. */
export function useProviderModels(providerId: string | null) {
  return useAsyncResource<ModelInfo[]>(
    (signal) => listModels(providerId ?? '', { signal }),
    providerId,
    'No se pudieron listar los modelos del proveedor',
  );
}

/** Monthly usage (admin). Idle when `enabled` is false so members never call the endpoint. */
export function useUsageSummary(month: string, enabled: boolean) {
  const resource = useAsyncResource<UsageSummary>(
    (signal) => getUsageSummary(month || undefined, { signal }),
    enabled ? `usage:${month}` : null,
    'No se pudo cargar el consumo del mes',
  );

  const totals = useMemo(() => {
    const rows = resource.data?.rows ?? [];
    return rows.reduce(
      (acc, row) => ({
        requests: acc.requests + row.requests,
        errors: acc.errors + row.errors,
        tokens: acc.tokens + row.promptTokens + row.completionTokens,
        costUsd: acc.costUsd + row.costUsd,
      }),
      { requests: 0, errors: 0, tokens: 0, costUsd: 0 },
    );
  }, [resource.data]);

  return { ...resource, totals };
}
