import { vi } from 'vitest';
import { VISION_SNAPSHOT_SECRET_HEADER, VisionClient } from './vision.client.js';

describe('VisionClient', () => {
  const baseConfig = {
    vision: {
      snapshotUrl: 'http://127.0.0.1:8099/snapshot',
      snapshotSecret: 's'.repeat(32),
      model: 'qwen2.5vl:7b',
      timeoutMs: 10_000,
    },
    ai: {
      ollama: { baseUrl: 'http://127.0.0.1:11434' },
    },
  };

  it('captures a JPEG frame and sends it strictly to local Ollama', async () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const fetchFn = vi.fn(async (input: URL | RequestInfo, _init?: RequestInit) => {
      const url = input.toString();
      if (url.includes(':8099/snapshot')) {
        return new Response(fakeJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      return new Response(JSON.stringify({ message: { content: 'Se ve una habitación iluminada.' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = new VisionClient(baseConfig as never, fetchFn as unknown as typeof fetch);
    const result = await client.analyzeSnapshot('¿Hay luz?');

    expect(result.model).toBe('qwen2.5vl:7b');
    expect(result.description).toBe('Se ve una habitación iluminada.');
    expect(result.imageBytes).toBe(4);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toEqual({
      [VISION_SNAPSHOT_SECRET_HEADER]: 's'.repeat(32),
    });
    expect(fetchFn.mock.calls[1]?.[0].toString()).toBe('http://127.0.0.1:11434/api/chat');
  });

  it('rejects non-image responses from the snapshot helper', async () => {
    const fetchFn = vi.fn(async () => new Response('nope', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const client = new VisionClient(baseConfig as never, fetchFn as unknown as typeof fetch);

    await expect(client.captureSnapshot()).rejects.toThrow('no devolvió una imagen válida');
  });

  it('reports unavailable when VISION_SNAPSHOT_URL is unset', async () => {
    const client = new VisionClient({ vision: null, ai: baseConfig.ai } as never);
    expect(client.configured).toBe(false);
    await expect(client.analyzeSnapshot()).rejects.toThrow('no está configurada');
  });

  it('analyzes base64 screenshots strictly on local Ollama and validates mime types', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: { content: 'Se ve un editor de código con un error TS2322.' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const client = new VisionClient({ vision: null, ai: baseConfig.ai } as never, fetchFn as unknown as typeof fetch);

    await expect(client.analyzeImageBase64('AAAA', 'image/svg+xml')).rejects.toThrow('no soportado');
    const res = await client.analyzeImageBase64(Buffer.from('jpegdata').toString('base64'), 'image/jpeg', '¿Qué error ves?');
    expect(res.description).toContain('TS2322');
    expect(res.model).toBe('qwen2.5vl:7b');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const firstCall = fetchFn.mock.calls[0] as unknown as [URL | RequestInfo, RequestInit?];
    expect(firstCall[0].toString()).toBe('http://127.0.0.1:11434/api/chat');
  });
});
