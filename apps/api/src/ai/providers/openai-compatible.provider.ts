import type { CloudProviderConfig, StreamTimeouts } from '../../config/app-config.service.js';
import { LlmError, excerpt } from '../llm-error.js';
import type { ChatChunk, ChatRequest, FinishReason, ModelInfo, TokenUsage } from '../llm.types.js';
import { guardedStream, readLines } from '../stream-utils.js';
import { ThinkingTagParser } from '../thinking-parser.js';
import { CloudLlmProvider } from './cloud-llm.provider.js';

const LIST_MODELS_TIMEOUT_MS = 10_000;

interface DeltaToolCall {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface CompletionChunk {
  choices?: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: DeltaToolCall[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

/**
 * Tool IDs are `<domain>.<action>` (TOOL_ID_PATTERN: lowercase `[a-z0-9_]` plus exactly one dot),
 * but OpenAI/Gemini function names must match ^[a-zA-Z0-9_-]{1,64}$. The dot is encoded as `-`,
 * which never appears in a tool ID, so the mapping is a bijection: replacing `.` with `__` would
 * NOT be (`a__b.c` and `a.b__c` would both become `a__b__c`). Names that do not look encoded are
 * returned unchanged; the tool registry rejects unknown IDs anyway.
 */
const ENCODED_TOOL_NAME = /^[a-z][a-z0-9_]*-[a-z][a-z0-9_]*$/;

export function encodeToolName(toolId: string): string {
  return toolId.replace('.', '-');
}

export function decodeToolName(name: string): string {
  return ENCODED_TOOL_NAME.test(name) ? name.replace('-', '.') : name;
}

function toOpenAiMessages(messages: ChatRequest['messages']): Record<string, unknown>[] {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: encodeToolName(c.name), arguments: JSON.stringify(c.arguments) },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

/**
 * Any OpenAI-compatible Chat Completions API (OpenAI, Gemini's OpenAI endpoint, OpenRouter, ...),
 * streamed with SSE. Base URL example: https://api.openai.com/v1
 */
export class OpenAiCompatibleProvider extends CloudLlmProvider {
  readonly capabilities = { streaming: true, tools: true, vision: false };

  constructor(
    config: CloudProviderConfig,
    timeouts: StreamTimeouts,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    super(config, timeouts);
  }

  chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk> {
    return guardedStream((s) => this.stream(request, s), this.timeouts, signal);
  }

  async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS)]);
    const res = await this.request('models', { method: 'GET' }, combined);
    const body = (await res.json()) as { data?: { id: string }[] };
    return (body.data ?? []).map((m) => ({ id: m.id }));
  }

  private async *stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatChunk> {
    const tools =
      request.tools && request.tools.length > 0
        ? request.tools.map((t) => ({
            type: 'function',
            function: { name: encodeToolName(t.name), description: t.description, parameters: t.parameters },
          }))
        : undefined;

    const res = await this.request(
      'chat/completions',
      {
        method: 'POST',
        body: JSON.stringify({
          model: request.model,
          messages: toOpenAiMessages(request.messages),
          stream: true,
          stream_options: { include_usage: true },
          ...(tools && { tools }),
          ...(request.temperature !== undefined && { temperature: request.temperature }),
          ...(request.maxOutputTokens !== undefined && { max_tokens: request.maxOutputTokens }),
        }),
      },
      signal,
    );

    const thinkParser = new ThinkingTagParser();
    let usage: TokenUsage = { promptTokens: 0, completionTokens: 0 };
    let finishReason: FinishReason = 'other';
    // Entries in arrival order. Deltas are matched by `index`; some OpenAI-compatible servers omit
    // it, in which case a new `id` starts a new call and id-less fragments continue the last one.
    const pendingCalls: { id: string; name: string; rawArgs: string }[] = [];
    const callsByIndex = new Map<number, { id: string; name: string; rawArgs: string }>();
    const callsById = new Map<string, { id: string; name: string; rawArgs: string }>();
    const newCall = () => {
      const entry = { id: '', name: '', rawArgs: '' };
      pendingCalls.push(entry);
      return entry;
    };

    for await (const line of readLines(res.body as unknown as AsyncIterable<Uint8Array>)) {
      if (!line.startsWith('data:')) continue; // comments, event names, blank separators
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        for (const piece of thinkParser.flush()) yield piece;
        if (pendingCalls.length > 0) {
          const calls = pendingCalls
            .map((c, position) => {
              let args: Record<string, unknown> = {};
              if (c.rawArgs.trim()) {
                try {
                  const parsed: unknown = JSON.parse(c.rawArgs);
                  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    args = parsed as Record<string, unknown>;
                  }
                } catch {
                  args = {};
                }
              }
              return { id: c.id || `call_${position}`, name: decodeToolName(c.name), arguments: args };
            })
            .filter((c) => c.name.length > 0);
          if (calls.length > 0) {
            yield { type: 'tool_calls', calls };
            if (finishReason === 'other' || finishReason === 'stop') finishReason = 'tool_calls';
          }
        }
        yield { type: 'done', usage, finishReason };
        return;
      }
      let data: CompletionChunk;
      try {
        data = JSON.parse(payload) as CompletionChunk;
      } catch {
        throw new LlmError('provider_error', `${this.id}: malformed stream`, true);
      }
      const choice = data.choices?.[0];
      const reasoning = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;
      if (reasoning) yield { type: 'thinking', text: reasoning };
      if (choice?.delta?.content) {
        for (const piece of thinkParser.push(choice.delta.content)) yield piece;
      }
      if (choice?.delta?.tool_calls) {
        for (const tc of choice.delta.tool_calls) {
          let acc: { id: string; name: string; rawArgs: string };
          if (typeof tc.index === 'number') {
            const byIndex = callsByIndex.get(tc.index);
            // A different id under a reused index is a new call (seen with some compat servers).
            const sameCall = byIndex && (!tc.id || !byIndex.id || byIndex.id === tc.id) ? byIndex : undefined;
            acc = sameCall ?? (tc.id ? callsById.get(tc.id) : undefined) ?? newCall();
            callsByIndex.set(tc.index, acc);
          } else if (tc.id) {
            acc = callsById.get(tc.id) ?? newCall();
          } else {
            acc = pendingCalls.at(-1) ?? newCall();
          }
          if (tc.id) {
            acc.id = tc.id;
            callsById.set(tc.id, acc);
          }
          if (tc.function?.name) acc.name += tc.function.name;
          if (tc.function?.arguments) acc.rawArgs += tc.function.arguments;
        }
      }
      if (choice?.finish_reason) {
        finishReason =
          choice.finish_reason === 'stop'
            ? 'stop'
            : choice.finish_reason === 'length'
              ? 'length'
              : choice.finish_reason === 'tool_calls'
                ? 'tool_calls'
                : 'other';
      }
      if (data.usage) {
        usage = {
          promptTokens: data.usage.prompt_tokens ?? 0,
          completionTokens: data.usage.completion_tokens ?? 0,
        };
      }
    }
    throw new LlmError('provider_error', `${this.id}: stream ended before completion`, true);
  }

  private async request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.config.baseUrl.replace(/\/+$/, '')}/${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          'content-type': 'application/json',
        },
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? error;
      throw new LlmError('unavailable', `${this.id} is not reachable`, true);
    }
    if (res.ok && res.body) return res;

    // Upstream bodies may echo (parts of) the key: never return them for auth errors.
    if (res.status === 401 || res.status === 403) {
      throw new LlmError('auth', `${this.id} rejected the configured credentials`);
    }
    const detail = this.scrub(excerpt(await res.text().catch(() => '')));
    if (res.status === 404) throw new LlmError('model_not_found', `${this.id}: ${detail || 'not found'}`);
    if (res.status === 429) throw new LlmError('rate_limited', `${this.id} quota or rate limit reached`, true);
    if (res.status >= 400 && res.status < 500) throw new LlmError('bad_request', `${this.id}: ${detail}`);
    throw new LlmError('provider_error', `${this.id} answered HTTP ${res.status}`, true);
  }
}
