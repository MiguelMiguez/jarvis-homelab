import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export type NtfyPriority = 1 | 2 | 3 | 4 | 5;

export interface NtfyMessage {
  title?: string;
  message: string;
  priority?: NtfyPriority;
  tags?: string[];
  topic?: string;
}

/**
 * Push notification client for self-hosted ntfy (Phase 7, ADR-0012).
 * Never logs NTFY_TOKEN.
 */
@Injectable()
export class NtfyClient {
  private readonly logger = new Logger(NtfyClient.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.ntfy !== null;
  }

  async send(msg: NtfyMessage, signal?: AbortSignal): Promise<{ sent: true; topic: string }> {
    const ntfy = this.config.ntfy;
    if (!ntfy) {
      throw new ToolError('execution_failed', 'Notificaciones (ntfy) no están configuradas todavía.');
    }

    const topic = msg.topic ?? ntfy.topic;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(topic)) {
      throw new ToolError('invalid_arguments', 'Tópico ntfy inválido.');
    }
    const base = ntfy.baseUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'content-type': 'text/plain; charset=utf-8',
    };
    if (ntfy.token) headers.authorization = `Bearer ${ntfy.token}`;
    if (msg.title) headers['X-Title'] = msg.title.replace(/[\r\n]+/g, ' ').slice(0, 120);
    if (msg.priority) headers['X-Priority'] = String(msg.priority);
    if (msg.tags && msg.tags.length > 0) headers['X-Tags'] = msg.tags.join(',');

    let res: Response;
    try {
      res = await this.fetchFn(`${base}/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers,
        body: msg.message,
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con ntfy.');
    }

    if (!res.ok) {
      throw new ToolError('execution_failed', `ntfy respondió HTTP ${res.status}`);
    }
    return { sent: true, topic };
  }

  /** Best-effort system alert (never throws to callers). */
  async sendBestEffort(msg: NtfyMessage): Promise<boolean> {
    if (!this.configured) return false;
    try {
      await this.send(msg, AbortSignal.timeout(8_000));
      return true;
    } catch (error) {
      this.logger.warn(`ntfy alert failed: ${error instanceof Error ? error.message : 'unknown'}`);
      return false;
    }
  }
}
