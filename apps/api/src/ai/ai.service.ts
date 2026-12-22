import { Inject, Injectable } from '@nestjs/common';
import { FixedWindowLimiter } from '../common/fixed-window-limiter.js';
import { AppConfigService } from '../config/app-config.service.js';
import { LlmError, toLlmError } from './llm-error.js';
import { LlmRouter } from './llm-router.js';
import {
  LLM_PROVIDERS,
  type ChatChunk,
  type ChatMessage,
  type DataSensitivity,
  type LlmProvider,
  type LlmToolSpec,
  type ProviderLocality,
  type TokenUsage,
} from './llm.types.js';
import { CloudLlmProvider } from './providers/cloud-llm.provider.js';
import { Semaphore } from './semaphore.js';
import { UsageService } from './usage.service.js';

export interface AiChatInput {
  userId: string;
  conversationId?: string;
  providerId?: string;
  model?: string;
  messages: ChatMessage[];
  tools?: LlmToolSpec[];
  sensitivity: DataSensitivity;
  temperature?: number;
  maxOutputTokens?: number;
  signal: AbortSignal;
  /**
   * Follow-up call of an agent loop already admitted for the same user message: skips only the
   * per-user rate limiter (sensitivity, budget and concurrency still apply). Internal use only;
   * never set it from request input.
   */
  continuation?: boolean;
}

export type AiStreamEvent =
  | { type: 'start'; provider: string; model: string; locality: ProviderLocality }
  | ChatChunk;

/**
 * Single entry point for LLM calls. Order of checks (cheap and safe first):
 * per-user rate limit → provider selection and sensitivity policy → cloud monthly budget →
 * provider concurrency slot → guarded stream (timeouts) → usage recording (always).
 */
@Injectable()
export class AiService {
  private readonly userLimiter: FixedWindowLimiter;
  private readonly slots: Map<string, Semaphore>;

  constructor(
    @Inject(LLM_PROVIDERS) providers: LlmProvider[],
    private readonly router: LlmRouter,
    private readonly usage: UsageService,
    private readonly config: AppConfigService,
  ) {
    this.userLimiter = new FixedWindowLimiter(config.ai.userRequestsPerMinute, 60_000);
    this.slots = new Map(providers.map((p) => [p.id, new Semaphore(p.maxConcurrency)]));
  }

  async *streamChat(input: AiChatInput): AsyncGenerator<AiStreamEvent> {
    if (!input.continuation && !this.userLimiter.tryConsume(input.userId)) {
      throw new LlmError('rate_limited', 'Too many AI requests, slow down', true);
    }
    const provider = this.router.select({ providerId: input.providerId, sensitivity: input.sensitivity });
    const model = input.model ?? provider.defaultModel;
    await this.assertWithinBudget(provider);

    // Linked to the caller's signal, and aborted when the consumer stops iterating early.
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    input.signal.addEventListener('abort', onAbort, { once: true });
    if (input.signal.aborted) controller.abort();

    const started = performance.now();
    let firstTokenMs: number | undefined;
    let tokenUsage: TokenUsage | undefined;
    let outcome: 'success' | 'error' | 'cancelled' = 'cancelled';
    let errorCode: string | undefined;
    let release: (() => void) | undefined;

    try {
      release = await this.slots
        .get(provider.id)!
        .acquire(this.config.ai.queueTimeoutMs, controller.signal);

      yield { type: 'start', provider: provider.id, model, locality: provider.locality };

      const stream = provider.chat(
        {
          model,
          messages: input.messages,
          tools: input.tools,
          temperature: input.temperature,
          maxOutputTokens: input.maxOutputTokens,
        },
        controller.signal,
      );
      for await (const chunk of stream) {
        if (chunk.type === 'delta' && firstTokenMs === undefined) firstTokenMs = performance.now() - started;
        if (chunk.type === 'done') tokenUsage = chunk.usage;
        yield chunk;
      }
      outcome = 'success';
    } catch (error) {
      const llmError = toLlmError(error);
      outcome = llmError.code === 'cancelled' ? 'cancelled' : 'error';
      errorCode = llmError.code;
      throw llmError;
    } finally {
      release?.();
      input.signal.removeEventListener('abort', onAbort);
      controller.abort();
      // Skip metrics for requests that never reached the provider (cancelled while queued).
      if (release) {
        await this.usage.record({
          userId: input.userId,
          conversationId: input.conversationId,
          provider: provider.id,
          locality: provider.locality,
          model,
          usage: tokenUsage,
          costUsd: tokenUsage ? provider.cost(tokenUsage) : 0,
          latencyMs: performance.now() - started,
          firstTokenMs,
          outcome,
          errorCode,
        });
      }
    }
  }

  private async assertWithinBudget(provider: LlmProvider): Promise<void> {
    if (!(provider instanceof CloudLlmProvider)) return;
    const spent = await this.usage.monthToDateCostUsd(provider.id);
    if (spent >= provider.monthlyBudgetUsd) {
      throw new LlmError(
        'budget_exceeded',
        `Monthly budget for ${provider.id} reached (${spent.toFixed(2)} / ${provider.monthlyBudgetUsd} USD)`,
      );
    }
  }
}
