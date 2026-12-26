import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { EmbeddingConfig } from '../config/app-config.service.js';
import { EmbeddingService, toPgVectorLiteral } from './embedding.service.js';

async function withServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void,
  fn: (url: string) => Promise<void>,
): Promise<void> {
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => handler(req, res, body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeService(embedding: EmbeddingConfig | null): EmbeddingService {
  return new EmbeddingService({ embedding } as never);
}

describe('toPgVectorLiteral', () => {
  it('formats finite vectors and rejects empty or non-finite values', () => {
    expect(toPgVectorLiteral([0.5, -1, 0])).toBe('[0.5,-1,0]');
    expect(() => toPgVectorLiteral([])).toThrow(/empty/);
    expect(() => toPgVectorLiteral([1, Number.NaN])).toThrow(/Invalid/);
    expect(() => toPgVectorLiteral([Number.POSITIVE_INFINITY])).toThrow(/Invalid/);
  });
});

describe('EmbeddingService', () => {
  it('returns null without network calls when disabled', async () => {
    const service = makeService(null);
    expect(service.enabled).toBe(false);
    expect(service.model).toBeNull();
    expect(await service.embed('hola')).toBeNull();
  });

  it('calls Ollama /api/embed and returns vector + model', async () => {
    await withServer(
      (req, res, body) => {
        expect(req.url).toBe('/api/embed');
        expect(JSON.parse(body)).toEqual({ model: 'nomic-embed-text', input: 'texto de prueba' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ embeddings: [[0.1, 0.2, 0.3]] }));
      },
      async (baseUrl) => {
        const service = makeService({
          provider: 'ollama',
          baseUrl,
          model: 'nomic-embed-text',
          timeoutMs: 2_000,
        });
        expect(service.enabled).toBe(true);
        expect(await service.embed('  texto de prueba  ')).toEqual({
          model: 'nomic-embed-text',
          vector: [0.1, 0.2, 0.3],
        });
      },
    );
  });

  it('calls openai-compatible /v1/embeddings', async () => {
    await withServer(
      (req, res, body) => {
        expect(req.url).toBe('/v1/embeddings');
        expect(JSON.parse(body)).toEqual({ model: 'e5-small', input: 'nota técnica' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ embedding: [0.9, -0.4] }] }));
      },
      async (baseUrl) => {
        const service = makeService({
          provider: 'openai-compatible',
          baseUrl: `${baseUrl}/`,
          model: 'e5-small',
          timeoutMs: 2_000,
        });
        expect(await service.embed('nota técnica')).toEqual({
          model: 'e5-small',
          vector: [0.9, -0.4],
        });
      },
    );
  });

  it('degrades safely to null on HTTP errors, invalid shapes and timeouts', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(500);
        res.end('boom');
      },
      async (baseUrl) => {
        const service = makeService({ provider: 'ollama', baseUrl, model: 'm', timeoutMs: 1_000 });
        expect(await service.embed('x')).toBeNull();
      },
    );

    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ embeddings: [['bad', 2]] }));
      },
      async (baseUrl) => {
        const service = makeService({ provider: 'ollama', baseUrl, model: 'm', timeoutMs: 1_000 });
        expect(await service.embed('x')).toBeNull();
      },
    );

    await withServer(
      (_req, res) => {
        const timer = setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ embeddings: [[1, 2]] }));
        }, 500);
        timer.unref();
      },
      async (baseUrl) => {
        const service = makeService({ provider: 'ollama', baseUrl, model: 'm', timeoutMs: 100 });
        expect(await service.embed('slow')).toBeNull();
      },
    );
  });
});
