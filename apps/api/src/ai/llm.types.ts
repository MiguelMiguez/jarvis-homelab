/**
 * Provider-neutral chat contract (ADR-0007). Adapters translate to/from each provider API;
 * nothing outside src/ai/providers knows a provider's wire format.
 */

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export type FinishReason = 'stop' | 'length' | 'other';

export type ChatChunk =
  | { type: 'delta'; text: string }
  | { type: 'done'; usage: TokenUsage; finishReason: FinishReason };

export type ProviderLocality = 'local' | 'cloud';

export interface ProviderCapabilities {
  streaming: boolean;
  /** Native tool calling. Tools are validated server-side regardless (ToolsModule). */
  tools: boolean;
  vision: boolean;
}

export interface ModelInfo {
  id: string;
  sizeBytes?: number;
}

export interface LlmProvider {
  readonly id: string;
  readonly locality: ProviderLocality;
  readonly capabilities: ProviderCapabilities;
  readonly defaultModel: string;
  /** Max simultaneous generations (one GPU for local providers). */
  readonly maxConcurrency: number;

  /** Streams the answer. Throws LlmError; honours `signal` (cancellation and timeouts). */
  chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  /** USD cost of a request; 0 for local providers. */
  cost(usage: TokenUsage): number;
}

/**
 * How private the conversation context is. `sensitive` (home automation state, cameras, personal
 * documents, audit data) is never sent to a cloud provider (ADR-0007, security-model.md).
 */
export type DataSensitivity = 'standard' | 'sensitive';

/** Injection token: array of registered (enabled) providers. */
export const LLM_PROVIDERS = Symbol('LLM_PROVIDERS');
