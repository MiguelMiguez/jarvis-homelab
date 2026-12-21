import type { StreamTimeouts } from '../../config/app-config.service.js';
import { LlmError, excerpt } from '../llm-error.js';
import type {
  ChatChunk,
  ChatRequest,
  FinishReason,
  LlmProvider,
  ModelInfo,
  TokenUsage,
} from '../llm.types.js';
import { guardedStream, readLines } from '../stream-utils.js';

export interface OllamaConfig {
  baseUrl: string;
  defaultModel: string;
  maxConcurrency: number;
}

export interface RunningModel {
  id: string;
  sizeBytes: number;
  vramBytes: number;
  expiresAt: string | null;
}

const LIST_MODELS_TIMEOUT_MS = 10_000;

interface OllamaChatLine {
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

/** Local Ollama (GPU) via its native streaming API (NDJSON on POST /api/chat). */
export class OllamaProvider implements LlmProvider {
  readonly id = 'ollama';
  readonly locality = 'local' as const;
  readonly capabilities = { streaming: true, tools: true, vision: false };

  constructor(
    private readonly config: OllamaConfig,
    private readonly timeouts: StreamTimeouts,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get defaultModel(): string {
    return this.config.defaultModel;
  }

  get maxConcurrency(): number {
    return this.config.maxConcurrency;
  }

  cost(_usage: TokenUsage): number {
    return 0;
  }

  chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk> {
    return guardedStream((s) => this.stream(request, s), this.timeouts, signal);
  }

  async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS)]);
    const res = await this.request('/api/tags', { method: 'GET' }, combined);
    const body = (await res.json()) as { models?: { name: string; size?: number }[] };
    return (body.models ?? []).map((m) => ({ id: m.name, sizeBytes: m.size }));
  }

  /** Models currently loaded in memory (GET /api/ps), with the VRAM they use. */
  async listRunning(signal: AbortSignal): Promise<RunningModel[]> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS)]);
    const res = await this.request('/api/ps', { method: 'GET' }, combined);
    const body = (await res.json()) as {
      models?: { name: string; size?: number; size_vram?: number; expires_at?: string }[];
    };
    return (body.models ?? []).map((m) => ({
      id: m.name,
      sizeBytes: m.size ?? 0,
      vramBytes: m.size_vram ?? 0,
      expiresAt: m.expires_at ?? null,
    }));
  }

  private async *stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatChunk> {
    const res = await this.request(
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          model: request.model,
          messages: request.messages,
          stream: true,
          options: {
            ...(request.temperature !== undefined && { temperature: request.temperature }),
            ...(request.maxOutputTokens !== undefined && { num_predict: request.maxOutputTokens }),
          },
        }),
      },
      signal,
    );

    for await (const line of readLines(res.body as unknown as AsyncIterable<Uint8Array>)) {
      if (line.trim() === '') continue;
      let data: OllamaChatLine;
      try {
        data = JSON.parse(line) as OllamaChatLine;
      } catch {
        throw new LlmError('provider_error', 'Malformed response from Ollama', true);
      }
      if (data.error) throw new LlmError('provider_error', `Ollama: ${excerpt(data.error)}`, true);
      if (data.message?.content) yield { type: 'delta', text: data.message.content };
      if (data.done) {
        yield {
          type: 'done',
          usage: { promptTokens: data.prompt_eval_count ?? 0, completionTokens: data.eval_count ?? 0 },
          finishReason: toFinishReason(data.done_reason),
        };
        return;
      }
    }
    throw new LlmError('provider_error', 'Ollama stream ended before completion', true);
  }

  private async request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchFn(new URL(path, this.config.baseUrl), {
        ...init,
        headers: { 'content-type': 'application/json' },
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? error;
      throw new LlmError('unavailable', 'Ollama is not reachable', true);
    }
    if (res.ok && res.body) return res;

    const detail = excerpt(await res.text().catch(() => ''));
    if (res.status === 404) throw new LlmError('model_not_found', `Ollama: ${detail || 'model not found'}`);
    if (res.status >= 400 && res.status < 500) throw new LlmError('bad_request', `Ollama: ${detail}`);
    throw new LlmError('provider_error', `Ollama answered HTTP ${res.status}`, true);
  }
}

function toFinishReason(reason: string | undefined): FinishReason {
  if (reason === 'stop') return 'stop';
  if (reason === 'length') return 'length';
  return 'other';
}
