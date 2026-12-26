import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';

const MAX_EMBED_INPUT_CHARS = 4_000;

export interface EmbeddingResult {
  model: string;
  vector: number[];
}

/**
 * Validates that every element is a finite number and formats it as a pgvector literal `[n1,n2,...]`.
 */
export function toPgVectorLiteral(vector: readonly number[]): string {
  if (vector.length === 0) {
    throw new Error('Embedding vector cannot be empty');
  }
  const parts: string[] = [];
  for (const value of vector) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Invalid embedding element at index ${parts.length}`);
    }
    parts.push(String(value));
  }
  return `[${parts.join(',')}]`;
}

function parseVector(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const result: number[] = [];
  for (const value of raw) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    result.push(value);
  }
  return result;
}

/**
 * Optional local-only HTTP embedding client (ADR-0026).
 *
 * When disabled (`EMBEDDING_PROVIDER=none`) or unreachable/timed out, `embed()` degrades safely
 * by returning `null` so writes succeed and searches fall back to PostgreSQL FTS/lexical matching.
 * Never logs user text or raw response bodies.
 */
@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);

  constructor(private readonly config: AppConfigService) {}

  get enabled(): boolean {
    return this.config.embedding !== null;
  }

  get model(): string | null {
    return this.config.embedding?.model ?? null;
  }

  async embed(text: string, signal?: AbortSignal): Promise<EmbeddingResult | null> {
    const cfg = this.config.embedding;
    if (!cfg) return null;
    const input = text.trim().slice(0, MAX_EMBED_INPUT_CHARS);
    if (!input) return null;

    const base = cfg.baseUrl.replace(/\/+$/, '');
    const url = cfg.provider === 'ollama' ? `${base}/api/embed` : `${base}/v1/embeddings`;
    const timeoutSignal = AbortSignal.timeout(cfg.timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, input }),
        signal: combinedSignal,
      });
      if (!response.ok) {
        this.logger.warn(`Embedding request failed (${cfg.provider}, HTTP ${response.status})`);
        return null;
      }
      const data: unknown = await response.json();
      const vector = this.extractVector(cfg.provider, data);
      if (!vector) {
        this.logger.warn(`Embedding response had an invalid vector shape (${cfg.provider})`);
        return null;
      }
      return { model: cfg.model, vector };
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      this.logger.warn(`Embedding request unavailable (${cfg.provider}: ${reason})`);
      return null;
    }
  }

  private extractVector(provider: 'ollama' | 'openai-compatible', body: unknown): number[] | null {
    if (!body || typeof body !== 'object') return null;
    const record = body as Record<string, unknown>;
    if (provider === 'ollama') {
      if (Array.isArray(record.embeddings)) {
        return parseVector(record.embeddings[0]);
      }
      return parseVector(record.embedding);
    }
    if (Array.isArray(record.data)) {
      const first: unknown = record.data[0];
      if (first && typeof first === 'object') {
        return parseVector((first as Record<string, unknown>).embedding);
      }
    }
    return null;
  }
}
