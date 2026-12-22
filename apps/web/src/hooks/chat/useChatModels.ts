import { useMemo, useState } from 'react';
import type { ConversationSensitivity, ModelInfo, ProviderInfo } from '../../interfaces';
import { listModels, listProviders } from '../../services/ai.service';
import { useAsyncResource } from '../useAsyncResource';

export interface ModelOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/**
 * Provider/model selection for a message. '' means "server default" so nothing is sent and the
 * API's routing applies. Cloud providers are disabled for sensitive conversations (the API
 * rejects them anyway with sensitive_data_blocked; this only avoids a useless round-trip).
 */
export function useChatModels(sensitivity: ConversationSensitivity) {
  const providers = useAsyncResource<ProviderInfo[]>((signal) => listProviders({ signal }), 'providers');
  const [provider, setProviderState] = useState('');
  const [model, setModel] = useState('');

  const providerList = useMemo(() => providers.data ?? [], [providers.data]);
  const defaultProvider = providerList.find((item) => item.isDefault);
  const selected = provider ? providerList.find((item) => item.id === provider) : defaultProvider;
  const selectedIsBlocked = sensitivity === 'sensitive' && selected?.locality === 'cloud';
  const effectiveProvider = selectedIsBlocked ? '' : provider;

  const models = useAsyncResource<ModelInfo[]>(
    (signal) => listModels(selected?.id ?? '', { signal }),
    selected && !selectedIsBlocked ? selected.id : null,
    'No se pudieron listar los modelos',
  );

  const providerOptions: ModelOption[] = useMemo(
    () => [
      { value: '', label: defaultProvider ? `Predeterminado (${defaultProvider.id})` : 'Predeterminado' },
      ...providerList.map((item) => ({
        value: item.id,
        label: `${item.id} · ${item.locality === 'local' ? 'local' : 'nube'}`,
        disabled: sensitivity === 'sensitive' && item.locality === 'cloud',
      })),
    ],
    [providerList, defaultProvider, sensitivity],
  );

  const modelOptions: ModelOption[] = useMemo(
    () => [
      { value: '', label: selected ? `Predeterminado (${selected.defaultModel})` : 'Predeterminado' },
      ...(models.data ?? []).map((item) => ({ value: item.id, label: item.id })),
    ],
    [models.data, selected],
  );

  const setProvider = (next: string) => {
    setProviderState(next);
    setModel('');
  };

  return {
    provider: effectiveProvider,
    setProvider,
    model: selectedIsBlocked ? '' : model,
    setModel,
    providerOptions,
    modelOptions,
    loading: providers.loading,
    modelsLoading: models.loading,
    error: providers.error ?? models.error,
  };
}
