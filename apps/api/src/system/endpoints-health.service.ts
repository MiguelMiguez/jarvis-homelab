import { Injectable } from '@nestjs/common';
import net from 'node:net';
import { AppConfigService } from '../config/app-config.service.js';
import { HealthService } from './health.service.js';

export type EndpointCategory = 'core' | 'ai' | 'home' | 'media' | 'dns' | 'voice' | 'vision';
export type EndpointStatus = 'up' | 'down' | 'unconfigured';

export interface EndpointHealthItem {
  id: string;
  name: string;
  category: EndpointCategory;
  configured: boolean;
  status: EndpointStatus;
  latencyMs: number | null;
  detail?: string;
}

export interface EndpointsHealthReport {
  checkedAt: string;
  totalConfigured: number;
  healthyCount: number;
  degradedCount: number;
  items: EndpointHealthItem[];
}

export interface EndpointProbes {
  fetchFn: typeof fetch;
  tcpCheck: (host: string, port: number, timeoutMs: number) => Promise<void>;
}

const HTTP_TIMEOUT_MS = 3_000;
const TCP_TIMEOUT_MS = 2_000;

function defaultTcpCheck(host: string, port: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs);
    socket.on('connect', () => finish());
    socket.on('error', (err) => finish(err));
  });
}

function unconfigured(id: string, name: string, category: EndpointCategory): EndpointHealthItem {
  return { id, name, category, configured: false, status: 'unconfigured', latencyMs: null };
}

/**
 * Checks reachability and latency of all configured internal homelab endpoints (L0, zero free URLs).
 */
@Injectable()
export class EndpointsHealthService {
  private readonly probes: EndpointProbes;

  constructor(
    private readonly config: AppConfigService,
    private readonly health: HealthService,
    probes?: EndpointProbes,
  ) {
    this.probes = probes ?? { fetchFn: fetch, tcpCheck: defaultTcpCheck };
  }

  async checkAll(now = new Date()): Promise<EndpointsHealthReport> {
    const checks: Promise<EndpointHealthItem>[] = [];

    checks.push(this.checkDatabase());
    checks.push(this.checkHttp('ollama', 'Ollama (LLM local)', 'ai', new URL('/api/version', this.config.ai.ollama.baseUrl).toString()));

    checks.push(
      this.config.dockerProxyUrl
        ? this.checkHttp('docker_proxy', 'Docker Socket Proxy', 'core', new URL('/_ping', this.config.dockerProxyUrl).toString())
        : Promise.resolve(unconfigured('docker_proxy', 'Docker Socket Proxy', 'core')),
    );

    checks.push(
      this.config.searxngBaseUrl
        ? this.checkHttp('searxng', 'SearXNG', 'ai', new URL('/healthz', this.config.searxngBaseUrl).toString())
        : Promise.resolve(unconfigured('searxng', 'SearXNG', 'ai')),
    );

    checks.push(
      this.config.homeAssistant
        ? this.checkHttp(
            'home_assistant',
            'Home Assistant',
            'home',
            new URL('/api/', this.config.homeAssistant.baseUrl).toString(),
            { Authorization: `Bearer ${this.config.homeAssistant.token}` },
          )
        : Promise.resolve(unconfigured('home_assistant', 'Home Assistant', 'home')),
    );

    checks.push(
      this.config.ntfy
        ? this.checkHttp('ntfy', 'ntfy (notificaciones)', 'core', new URL('/v1/health', this.config.ntfy.baseUrl).toString())
        : Promise.resolve(unconfigured('ntfy', 'ntfy (notificaciones)', 'core')),
    );

    if (this.config.adguard) {
      const headers: Record<string, string> = {};
      if (this.config.adguard.username && this.config.adguard.password) {
        const b64 = Buffer.from(`${this.config.adguard.username}:${this.config.adguard.password}`, 'utf8').toString('base64');
        headers.Authorization = `Basic ${b64}`;
      }
      checks.push(
        this.checkHttp(
          'adguard',
          'AdGuard Home',
          'dns',
          new URL('/control/status', this.config.adguard.baseUrl).toString(),
          headers,
        ),
      );
    } else {
      checks.push(Promise.resolve(unconfigured('adguard', 'AdGuard Home', 'dns')));
    }

    checks.push(
      this.config.media.radarr
        ? this.checkHttp('radarr', 'Radarr', 'media', new URL('/ping', this.config.media.radarr.baseUrl).toString())
        : Promise.resolve(unconfigured('radarr', 'Radarr', 'media')),
    );
    checks.push(
      this.config.media.sonarr
        ? this.checkHttp('sonarr', 'Sonarr', 'media', new URL('/ping', this.config.media.sonarr.baseUrl).toString())
        : Promise.resolve(unconfigured('sonarr', 'Sonarr', 'media')),
    );
    checks.push(
      this.config.media.jellyfin
        ? this.checkHttp('jellyfin', 'Jellyfin', 'media', new URL('/health', this.config.media.jellyfin.baseUrl).toString())
        : Promise.resolve(unconfigured('jellyfin', 'Jellyfin', 'media')),
    );

    checks.push(
      this.config.voice.stt
        ? this.checkTcp('wyoming_stt', 'Whisper (STT)', 'voice', this.config.voice.stt.host, this.config.voice.stt.port)
        : Promise.resolve(unconfigured('wyoming_stt', 'Whisper (STT)', 'voice')),
    );
    checks.push(
      this.config.voice.tts
        ? this.checkTcp('wyoming_tts', 'Piper (TTS)', 'voice', this.config.voice.tts.host, this.config.voice.tts.port)
        : Promise.resolve(unconfigured('wyoming_tts', 'Piper (TTS)', 'voice')),
    );
    checks.push(
      this.config.voice.wakeWord
        ? this.checkTcp(
            'wyoming_wakeword',
            'openWakeWord',
            'voice',
            this.config.voice.wakeWord.host,
            this.config.voice.wakeWord.port,
          )
        : Promise.resolve(unconfigured('wyoming_wakeword', 'openWakeWord', 'voice')),
    );

    checks.push(
      this.config.vision
        ? this.checkHttp(
            'vision_snapshot',
            'Webcam Snapshot Helper',
            'vision',
            new URL('/health', this.config.vision.snapshotUrl).toString(),
          )
        : Promise.resolve(unconfigured('vision_snapshot', 'Webcam Snapshot Helper', 'vision')),
    );

    const items = await Promise.all(checks);
    const configured = items.filter((item) => item.configured);
    const healthyCount = configured.filter((item) => item.status === 'up').length;
    return {
      checkedAt: now.toISOString(),
      totalConfigured: configured.length,
      healthyCount,
      degradedCount: configured.length - healthyCount,
      items,
    };
  }

  private async checkDatabase(): Promise<EndpointHealthItem> {
    const start = performance.now();
    try {
      const readiness = await this.health.readiness();
      const latencyMs = Math.round(performance.now() - start);
      const up = readiness.checks.database === 'up';
      return {
        id: 'database',
        name: 'PostgreSQL',
        category: 'core',
        configured: true,
        status: up ? 'up' : 'down',
        latencyMs,
        ...(up ? {} : { detail: 'readiness check down' }),
      };
    } catch {
      return {
        id: 'database',
        name: 'PostgreSQL',
        category: 'core',
        configured: true,
        status: 'down',
        latencyMs: Math.round(performance.now() - start),
        detail: 'unreachable',
      };
    }
  }

  private async checkHttp(
    id: string,
    name: string,
    category: EndpointCategory,
    url: string,
    headers?: Record<string, string>,
  ): Promise<EndpointHealthItem> {
    const start = performance.now();
    try {
      const res = await this.probes.fetchFn(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      const latencyMs = Math.round(performance.now() - start);
      const up = res.status >= 200 && res.status < 400;
      return {
        id,
        name,
        category,
        configured: true,
        status: up ? 'up' : 'down',
        latencyMs,
        ...(up ? {} : { detail: `HTTP ${res.status}` }),
      };
    } catch {
      return {
        id,
        name,
        category,
        configured: true,
        status: 'down',
        latencyMs: Math.round(performance.now() - start),
        detail: 'unreachable',
      };
    }
  }

  private async checkTcp(
    id: string,
    name: string,
    category: EndpointCategory,
    host: string,
    port: number,
  ): Promise<EndpointHealthItem> {
    const start = performance.now();
    try {
      await this.probes.tcpCheck(host, port, TCP_TIMEOUT_MS);
      return {
        id,
        name,
        category,
        configured: true,
        status: 'up',
        latencyMs: Math.round(performance.now() - start),
      };
    } catch {
      return {
        id,
        name,
        category,
        configured: true,
        status: 'down',
        latencyMs: Math.round(performance.now() - start),
        detail: 'tcp unreachable',
      };
    }
  }
}
