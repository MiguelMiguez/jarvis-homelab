import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export const VISION_SNAPSHOT_SECRET_HEADER = 'X-Vision-Snapshot-Secret';
export const VISION_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DEFAULT_VISION_PROMPT =
  'Describí brevemente y con precisión lo que se ve en esta imagen en español. No inventes detalles que no sean visibles.';

export interface VisionSnapshot {
  base64: string;
  mimeType: string;
  bytes: number;
}

export interface VisionAnalysis {
  model: string;
  description: string;
  capturedAt: string;
  imageBytes: number;
}

/**
 * Strictly local on-demand USB webcam vision client (ADR-0027).
 * Captures a single JPEG frame from the host helper and sends it ONLY to local Ollama.
 * Images never leave the homelab or reach any cloud provider.
 */
@Injectable()
export class VisionClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.vision !== null;
  }

  async captureSnapshot(signal?: AbortSignal): Promise<VisionSnapshot> {
    const cfg = this.config.vision;
    if (!cfg) {
      throw new ToolError('execution_failed', 'La visión local no está configurada (VISION_SNAPSHOT_URL).');
    }

    const combined = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      : AbortSignal.timeout(15_000);

    let res: Response;
    try {
      const headers: Record<string, string> = {};
      if (cfg.snapshotSecret) headers[VISION_SNAPSHOT_SECRET_HEADER] = cfg.snapshotSecret;
      res = await this.fetchFn(cfg.snapshotUrl, { method: 'GET', headers, signal: combined });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ToolError('timeout', 'Timeout esperando la captura de la webcam local.');
      }
      throw new ToolError('execution_failed', 'No se pudo conectar con el servicio local de webcam.');
    }

    if (!res.ok) {
      throw new ToolError('execution_failed', `El servicio local de webcam devolvió HTTP ${res.status}.`);
    }

    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!contentType.startsWith('image/')) {
      throw new ToolError('execution_failed', 'El servicio local de webcam no devolvió una imagen válida.');
    }

    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > VISION_MAX_IMAGE_BYTES) {
      throw new ToolError('execution_failed', 'La imagen capturada está vacía o supera el tamaño máximo permitido.');
    }

    return {
      base64: Buffer.from(arrayBuffer).toString('base64'),
      mimeType: contentType,
      bytes: arrayBuffer.byteLength,
    };
  }

  async analyzeSnapshot(prompt?: string, signal?: AbortSignal): Promise<VisionAnalysis> {
    const cfg = this.config.vision;
    if (!cfg) {
      throw new ToolError('execution_failed', 'La visión local no está configurada (VISION_SNAPSHOT_URL).');
    }

    const snapshot = await this.captureSnapshot(signal);
    const ollamaUrl = new URL('/api/chat', this.config.ai.ollama.baseUrl);
    const combined = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(cfg.timeoutMs)])
      : AbortSignal.timeout(cfg.timeoutMs);

    let res: Response;
    try {
      res = await this.fetchFn(ollamaUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: combined,
        body: JSON.stringify({
          model: cfg.model,
          stream: false,
          keep_alive: 0,
          options: { num_predict: 220 },
          messages: [
            {
              role: 'user',
              content: prompt?.trim() || DEFAULT_VISION_PROMPT,
              images: [snapshot.base64],
            },
          ],
        }),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ToolError('timeout', 'Timeout analizando la imagen con Ollama local.');
      }
      throw new ToolError('execution_failed', 'No se pudo conectar con Ollama local para analizar la imagen.');
    }

    if (!res.ok) {
      throw new ToolError('execution_failed', `Ollama local devolvió HTTP ${res.status} al analizar la imagen.`);
    }

    const body = (await res.json()) as { message?: { content?: string } };
    const description = body.message?.content?.trim();
    if (!description) {
      throw new ToolError('execution_failed', 'El modelo de visión local devolvió una respuesta vacía.');
    }

    return {
      model: cfg.model,
      description,
      capturedAt: new Date().toISOString(),
      imageBytes: snapshot.bytes,
    };
  }
}
