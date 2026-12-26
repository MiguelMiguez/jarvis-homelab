import { vi } from 'vitest';
import { EndpointsHealthService } from './endpoints-health.service.js';

describe('EndpointsHealthService', () => {
  it('checks configured HTTP/TCP/DB endpoints and summarizes counts', async () => {
    const config = {
      ai: { ollama: { baseUrl: 'http://ollama:11434' } },
      dockerProxyUrl: 'http://docker-socket-proxy:2375',
      searxngBaseUrl: null,
      homeAssistant: { baseUrl: 'http://host.docker.internal:8123', token: 'ha-token' },
      ntfy: null,
      adguard: null,
      media: { radarr: null, sonarr: null, jellyfin: null },
      voice: {
        stt: { host: 'whisper', port: 10300 },
        tts: { host: 'piper', port: 10200 },
        wakeWord: null,
      },
      vision: null,
    };
    const health = { readiness: vi.fn(async () => ({ status: 'ok', checks: { database: 'up' } })) };
    const fetchFn = vi.fn(async (url: URL | RequestInfo) => {
      if (url.toString().includes('ollama')) return new Response('ok', { status: 200 });
      if (url.toString().includes('docker-socket-proxy')) return new Response('OK', { status: 200 });
      return new Response('unauthorized', { status: 401 });
    });
    const tcpCheck = vi.fn(async (_host: string, port: number) => {
      if (port === 10200) throw new Error('refused');
    });

    const service = new EndpointsHealthService(config as never, health as never, {
      fetchFn: fetchFn as unknown as typeof fetch,
      tcpCheck,
    });
    const report = await service.checkAll(new Date('2026-12-26T12:00:00.000Z'));

    expect(report.totalConfigured).toBe(6);
    expect(report.healthyCount).toBe(4);
    expect(report.degradedCount).toBe(2);
    expect(report.items.find((i) => i.id === 'home_assistant')).toMatchObject({ status: 'down', detail: 'HTTP 401' });
    expect(report.items.find((i) => i.id === 'wyoming_tts')).toMatchObject({ status: 'down', detail: 'tcp unreachable' });
    expect(report.items.find((i) => i.id === 'searxng')).toMatchObject({ configured: false, status: 'unconfigured' });
  });
});
