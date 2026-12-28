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
    return this.analyzeImageBase64(snapshot.base64, snapshot.mimeType, prompt, signal, snapshot.bytes);
  }

  async analyzeImageBase64(
    base64: string,
    mimeType: string,
    prompt?: string,
    signal?: AbortSignal,
    knownBytes?: number,
  ): Promise<VisionAnalysis> {
    const allowedMime = ['image/jpeg', 'image/png', 'image/webp'];
    const cleanMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!allowedMime.includes(cleanMime)) {
      throw new ToolError('invalid_arguments', 'Formato de imagen no soportado (usá JPEG, PNG o WebP).');
    }
    const decodedBytes = knownBytes ?? Buffer.from(base64, 'base64').byteLength;
    if (decodedBytes === 0 || decodedBytes > VISION_MAX_IMAGE_BYTES) {
      throw new ToolError('invalid_arguments', 'La imagen está vacía o supera el tamaño máximo (5 MB).');
    }

    const model = this.config.vision?.model ?? 'qwen2.5vl:7b';
    const timeoutMs = this.config.vision?.timeoutMs ?? 90_000;
    const ollamaUrl = new URL('/api/chat', this.config.ai.ollama.baseUrl);
    const combined = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);

    let res: Response;
    try {
      res = await this.fetchFn(ollamaUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: combined,
        body: JSON.stringify({
          model,
          stream: false,
          keep_alive: 0,
          options: { num_predict: 450 },
          messages: [
            {
              role: 'user',
              content: prompt?.trim() || DEFAULT_VISION_PROMPT,
              images: [base64],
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
      model,
      description,
      capturedAt: new Date().toISOString(),
      imageBytes: decodedBytes,
    };
  }
}
