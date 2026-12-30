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
import { ThinkingTagParser } from '../thinking-parser.js';

export interface OllamaConfig {
  baseUrl: string;
  defaultModel: string;
  maxConcurrency: number;
  numCtx?: number;
  think?: boolean;
}

export interface RunningModel {
  id: string;
  sizeBytes: number;
  vramBytes: number;
  expiresAt: string | null;
}

const LIST_MODELS_TIMEOUT_MS = 10_000;

interface OllamaToolCall {
  id?: string;
  function?: { name?: string; arguments?: Record<string, unknown> | string };
}

interface OllamaChatLine {
  message?: { content?: string; thinking?: string; tool_calls?: OllamaToolCall[] };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

function toOllamaMessages(messages: ChatRequest['messages']): Record<string, unknown>[] {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_name: m.name, content: m.content };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content,
        tool_calls: m.toolCalls.map((c) => ({
          function: { name: c.name, arguments: c.arguments },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

export function parseOllamaToolCalls(
  raw: OllamaToolCall[],
  offset: number,
): { id: string; name: string; arguments: Record<string, unknown>; parseError?: string; rawArguments?: string }[] {
  const calls: { id: string; name: string; arguments: Record<string, unknown>; parseError?: string; rawArguments?: string }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const fn = raw[i]?.function;
    if (!fn?.name) continue;
    let args: Record<string, unknown> = {};
    let parseError: string | undefined;
    let rawArguments: string | undefined;
    if (typeof fn.arguments === 'string') {
      const trimmed = fn.arguments.trim();
      if (trimmed.length > 0) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          } else {
            parseError = 'Tool arguments must be a JSON object';
            rawArguments = trimmed.slice(0, 500);
          }
        } catch (err) {
          parseError = `Malformed JSON arguments: ${err instanceof Error ? err.message : 'parse error'}`;
          rawArguments = trimmed.slice(0, 500);
        }
      }
    } else if (fn.arguments !== undefined && fn.arguments !== null) {
      if (typeof fn.arguments === 'object' && !Array.isArray(fn.arguments)) {
        args = fn.arguments;
      } else {
        parseError = 'Tool arguments must be a JSON object';
        try {
          rawArguments = JSON.stringify(fn.arguments).slice(0, 500);
        } catch {
          rawArguments = '[unserializable]';
        }
      }
    }
    calls.push({
      id: raw[i]?.id ?? `ollama_call_${offset + i}`,
      name: fn.name,
      arguments: args,
      ...(parseError !== undefined && { parseError }),
      ...(rawArguments !== undefined && { rawArguments }),
    });
  }
  return calls;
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
    const tools =
      request.tools && request.tools.length > 0
        ? request.tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.parameters },
          }))
        : undefined;

    const think = request.think ?? this.config.think;
    const res = await this.request(
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          model: request.model,
          messages: toOllamaMessages(request.messages),
          stream: true,
          ...(think !== undefined && { think }),
          ...(tools && { tools }),
          options: {
            ...(this.config.numCtx !== undefined && { num_ctx: this.config.numCtx }),
            ...(request.temperature !== undefined && { temperature: request.temperature }),
            ...(request.topP !== undefined && { top_p: request.topP }),
            ...(request.topK !== undefined && { top_k: request.topK }),
            ...(request.maxOutputTokens !== undefined && { num_predict: request.maxOutputTokens }),
          },
        }),
      },
      signal,
    );

    const thinkParser = new ThinkingTagParser();
    let callCounter = 0;
    let sawToolCalls = false;
    for await (const line of readLines(res.body as unknown as AsyncIterable<Uint8Array>)) {
      if (line.trim() === '') continue;
      let data: OllamaChatLine;
      try {
        data = JSON.parse(line) as OllamaChatLine;
      } catch {
        throw new LlmError('provider_error', 'Malformed response from Ollama', true);
      }
      if (data.error) throw new LlmError('provider_error', `Ollama: ${excerpt(data.error)}`, true);
      if (data.message?.thinking) yield { type: 'thinking', text: data.message.thinking };
      if (data.message?.content) {
        for (const piece of thinkParser.push(data.message.content)) yield piece;
      }
      if (data.message?.tool_calls && data.message.tool_calls.length > 0) {
        const calls = parseOllamaToolCalls(data.message.tool_calls, callCounter);
        callCounter += calls.length;
        if (calls.length > 0) {
          sawToolCalls = true;
          yield { type: 'tool_calls', calls };
        }
      }
      if (data.done) {
        for (const piece of thinkParser.flush()) yield piece;
        yield {
          type: 'done',
          usage: { promptTokens: data.prompt_eval_count ?? 0, completionTokens: data.eval_count ?? 0 },
          finishReason: sawToolCalls ? 'tool_calls' : toFinishReason(data.done_reason),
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
