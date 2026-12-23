import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { LlmError } from './llm-error.js';
import { LLM_PROVIDERS, type DataSensitivity, type LlmProvider } from './llm.types.js';

export interface RouteRequest {
  /** Explicit user choice; falls back to AI_DEFAULT_PROVIDER. */
  providerId?: string;
  sensitivity: DataSensitivity;
}

/**
 * Outcome of routing. `hold` = do not call any provider (the local model is paused by Gaming Mode,
 * ADR-0017); the caller answers with GAMING_MODE_HOLD_MESSAGE instead.
 */
export type RouteDecision =
  | { kind: 'provider'; provider: LlmProvider; /** moved off the local provider by Gaming Mode */ rerouted: boolean }
  | { kind: 'hold' };

/**
 * Chooses the provider for a request (ADR-0007): user preference → sensitivity policy.
 * Never falls back to a different provider on its own, so data only ever reaches the provider
 * that was chosen; and `sensitive` context is refused for cloud providers, not silently rerouted.
 * Single exception, opt-in and for `standard` data only: Gaming Mode (routeDuringGamingMode).
 */
@Injectable()
export class LlmRouter {
  private readonly byId: Map<string, LlmProvider>;
  private readonly defaultId: string;

  constructor(@Inject(LLM_PROVIDERS) providers: LlmProvider[], config: AppConfigService) {
    this.byId = new Map(providers.map((p) => [p.id, p]));
    this.defaultId = config.ai.defaultProvider;
    const fallback = this.byId.get(this.defaultId);
    if (!fallback) throw new Error(`AI_DEFAULT_PROVIDER "${this.defaultId}" is not a registered provider`);
    if (fallback.locality !== 'local') {
      throw new Error(`AI_DEFAULT_PROVIDER "${this.defaultId}" must be a local provider (ADR-0007)`);
    }
  }

  get defaultProviderId(): string {
    return this.defaultId;
  }

  list(): LlmProvider[] {
    return [...this.byId.values()];
  }

  get(id: string): LlmProvider {
    const provider = this.byId.get(id);
    if (!provider) throw new LlmError('provider_not_available', `Provider "${id}" is not enabled`);
    return provider;
  }

  select(request: RouteRequest): LlmProvider {
    const provider = this.get(request.providerId ?? this.defaultId);
    if (request.sensitivity === 'sensitive' && provider.locality !== 'local') {
      throw new LlmError(
        'sensitive_data_blocked',
        'This conversation contains sensitive data and can only use a local model',
      );
    }
    return provider;
  }

  /**
   * Routing while Gaming Mode is active (ADR-0017): the local model must not be loaded into VRAM.
   * - A cloud provider (explicit choice) is used as usual.
   * - A local choice moves to the cloud provider only if the owner opted in (GAMING_CLOUD_FALLBACK),
   *   cloud is enabled and the conversation is `standard`; it is the only automatic provider change
   *   and it never applies to sensitive data.
   * - Otherwise: hold (no provider is called).
   */
  routeDuringGamingMode(request: RouteRequest, allowCloudFallback: boolean): RouteDecision {
    const selected = this.select(request);
    if (selected.locality !== 'local') return { kind: 'provider', provider: selected, rerouted: false };
    if (!allowCloudFallback || request.sensitivity !== 'standard') return { kind: 'hold' };
    const cloud = this.list().find((p) => p.locality === 'cloud');
    return cloud ? { kind: 'provider', provider: cloud, rerouted: true } : { kind: 'hold' };
  }
}
