import type { CloudProviderConfig, StreamTimeouts } from '../../config/app-config.service.js';
import type {
  ChatChunk,
  ChatRequest,
  LlmProvider,
  ModelInfo,
  ProviderCapabilities,
  TokenUsage,
} from '../llm.types.js';

/**
 * Base for cloud providers (ADR-0007): pricing, monthly budget and secret scrubbing.
 * Subclasses implement the wire protocol only. A cloud provider is registered only when
 * CLOUD_ENABLED=true, and AiService enforces the budget and the sensitivity policy before calling it.
 */
export abstract class CloudLlmProvider implements LlmProvider {
  readonly locality = 'cloud' as const;
  abstract readonly capabilities: ProviderCapabilities;

  constructor(
    protected readonly config: CloudProviderConfig,
    protected readonly timeouts: StreamTimeouts,
  ) {}

  get id(): string {
    return this.config.id;
  }

  get defaultModel(): string {
    return this.config.defaultModel;
  }

  get maxConcurrency(): number {
    return this.config.maxConcurrency;
  }

  get monthlyBudgetUsd(): number {
    return this.config.monthlyBudgetUsd;
  }

  cost(usage: TokenUsage): number {
    return (
      (usage.promptTokens * this.config.inputUsdPerMTok +
        usage.completionTokens * this.config.outputUsdPerMTok) /
      1_000_000
    );
  }

  /** Removes the API key and key-looking tokens from upstream text before logging or returning it. */
  protected scrub(text: string): string {
    return text
      .split(this.config.apiKey)
      .join('[REDACTED]')
      .replace(/\b(sk|key|AIza)[-_A-Za-z0-9]{8,}/g, '[REDACTED]');
  }

  abstract chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
  abstract listModels(signal: AbortSignal): Promise<ModelInfo[]>;
}
