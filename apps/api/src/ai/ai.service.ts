import { Inject, Injectable, Optional } from '@nestjs/common';
import { FixedWindowLimiter } from '../common/fixed-window-limiter.js';
import { AppConfigService } from '../config/app-config.service.js';
import { GAMING_MODE_HOLD_MESSAGE } from '../gaming/gaming-mode.constants.js';
import { GamingModeStateService } from '../gaming/gaming-mode.state.js';
import { SettingsService } from '../settings/settings.service.js';
import { LlmError, toLlmError } from './llm-error.js';
import { LlmRouter, type RouteDecision, type RouteRequest } from './llm-router.js';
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
  topP?: number;
  topK?: number;
  maxOutputTokens?: number;
  think?: boolean;
  signal: AbortSignal;
  /**
   * Follow-up call of an agent loop already admitted for the same user message: skips only the
   * per-user rate limiter (sensitivity, budget and concurrency still apply). Internal use only;
   * never set it from request input.
   */
  continuation?: boolean;
  /**
   * The caller already resolved the route (ChatService, once per user message) and built the
   * context for that provider: never move to another provider. A pinned local provider holds while
   * Gaming Mode is active; anything else is used as given (no Gaming Mode reroute). Prevents a
   * conversation that carries local-only personal context from switching to cloud mid-flight
   * (ADR-0010 security review, H2). Internal use only; never set it from request input.
   */
  pinnedRoute?: boolean;
}

export type AiStreamEvent =
  | { type: 'start'; provider: string; model: string; locality: ProviderLocality }
  | ChatChunk;

/** Pseudo provider/model reported (and stored on the assistant message) for the Gaming Mode hold answer. */
export const GAMING_HOLD_PROVIDER = 'gaming-mode';
export const GAMING_HOLD_MODEL = 'hold';

/**
 * Single entry point for LLM calls. Order of checks (cheap and safe first):
 * per-user rate limit → provider selection and sensitivity policy → Gaming Mode (hold or opt-in
 * cloud reroute, ADR-0017) → cloud monthly budget → provider concurrency slot → guarded stream
 * (timeouts) → usage recording (always).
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
    private readonly gaming: GamingModeStateService,
    @Optional() private readonly settings?: SettingsService,
  ) {
    this.userLimiter = new FixedWindowLimiter(config.ai.userRequestsPerMinute, 60_000);
    this.slots = new Map(providers.map((p) => [p.id, new Semaphore(p.maxConcurrency)]));
  }

  /**
   * Provider for a request, including the Gaming Mode policy. Throws like LlmRouter.select
   * (unknown provider, sensitive data to cloud). A rerouted request over the cloud budget holds
   * instead of failing: the user did not choose the cloud.
   */
  async resolveRoute(request: RouteRequest): Promise<RouteDecision> {
    const selected = this.router.select(request);
    if (selected.locality !== 'local' || !(await this.gaming.isActive())) {
      return { kind: 'provider', provider: selected, rerouted: false };
    }
    const decision = this.router.routeDuringGamingMode(request, this.config.ai.gamingCloudFallback);
    if (decision.kind === 'provider' && decision.rerouted && !(await this.withinBudget(decision.provider))) {
      return { kind: 'hold' };
    }
    return decision;
  }

  /**
   * Route for a pinned request: the given provider or hold, never another provider. The sensitivity
   * policy still applies (LlmRouter.select throws for sensitive data to cloud).
   */
  private async resolvePinnedRoute(request: RouteRequest): Promise<RouteDecision> {
    const selected = this.router.select(request);
    if (selected.locality === 'local' && (await this.gaming.isActive())) return { kind: 'hold' };
    return { kind: 'provider', provider: selected, rerouted: false };
  }

  async *streamChat(input: AiChatInput): AsyncGenerator<AiStreamEvent> {
    if (!input.continuation && !this.userLimiter.tryConsume(input.userId)) {
      throw new LlmError('rate_limited', 'Too many AI requests, slow down', true);
    }
    const routeRequest: RouteRequest = { providerId: input.providerId, sensitivity: input.sensitivity };
    const route = input.pinnedRoute ? await this.resolvePinnedRoute(routeRequest) : await this.resolveRoute(routeRequest);
    if (route.kind === 'hold') {
      // Gaming Mode: never load the local model. Nothing reaches a provider, so no usage row.
      yield { type: 'start', provider: GAMING_HOLD_PROVIDER, model: GAMING_HOLD_MODEL, locality: 'local' };
      yield { type: 'delta', text: GAMING_MODE_HOLD_MESSAGE };
      yield { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' };
      return;
    }
    const provider = route.provider;
    const model =
      input.model && !route.rerouted
        ? input.model
        : ((await this.settings?.getEffectiveDefaultModel(provider)) ?? provider.defaultModel);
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
          topP: input.topP,
          topK: input.topK,
          maxOutputTokens: input.maxOutputTokens,
          think: input.think,
        },
        controller.signal,
      );
      for await (const chunk of stream) {
        if ((chunk.type === 'delta' || chunk.type === 'thinking') && firstTokenMs === undefined) {
          firstTokenMs = performance.now() - started;
        }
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
    const budget = (await this.settings?.getEffectiveCloudBudgetUsd(provider)) ?? provider.monthlyBudgetUsd;
    const spent = await this.usage.monthToDateCostUsd(provider.id);
    if (spent >= budget) {
      throw new LlmError(
        'budget_exceeded',
        `Monthly budget for ${provider.id} reached (${spent.toFixed(2)} / ${budget} USD)`,
      );
    }
  }

  private async withinBudget(provider: LlmProvider): Promise<boolean> {
    if (!(provider instanceof CloudLlmProvider)) return true;
    const budget = (await this.settings?.getEffectiveCloudBudgetUsd(provider)) ?? provider.monthlyBudgetUsd;
    return (await this.usage.monthToDateCostUsd(provider.id)) < budget;
  }
}
