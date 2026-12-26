import { startFakeServer, type FakeServer } from '../../ai/testing/fake-http.test-helper.js';
import { IntegrationUnavailableError } from './docker-read-client.js';
import {
  DockerSocketProxyClient,
  decodeDockerLogStream,
  healthFromStatus,
  redactLogLine,
} from './docker-socket-proxy.client.js';

const CONTAINERS = [
  {
    Id: 'abc',
    Names: ['/jarvis-core-postgres-1'],
    Image: 'postgres:17.12-trixie',
    State: 'running',
    Status: 'Up 2 hours (healthy)',
    Labels: {
      'com.docker.compose.project': 'jarvis-core',
      'com.docker.compose.service': 'postgres',
      'secret.label': 'should-not-leak',
    },
    Mounts: [{ Source: '/srv/appdata/postgres' }],
    Command: 'docker-entrypoint.sh postgres',
  },
  { Names: ['/random'], Image: 'nginx', State: 'exited', Status: 'Exited (0) 3 days ago' },
];

describe('DockerSocketProxyClient', () => {
  let server: FakeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('lists containers with a minimal, whitelisted set of fields using only GET', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(CONTAINERS));
    });

    const items = await new DockerSocketProxyClient(server.url).listContainers(new AbortController().signal);

    expect(items).toEqual([
      {
        name: 'jarvis-core-postgres-1',
        image: 'postgres:17.12-trixie',
        state: 'running',
        health: 'healthy',
        status: 'Up 2 hours (healthy)',
        project: 'jarvis-core',
        service: 'postgres',
      },
      { name: 'random', image: 'nginx', state: 'exited', health: 'none', status: 'Exited (0) 3 days ago', project: null, service: null },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/should-not-leak|\/srv\/appdata|entrypoint/);
    expect(server.requests).toEqual([expect.objectContaining({ method: 'GET', url: '/containers/json?all=1' })]);
  });

  it.each([
    ['a 403 from the proxy', 403],
    ['a 500 from the proxy', 500],
  ])('reports %s as unavailable', async (_label, status) => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(status);
      res.end('Forbidden');
    });

    await expect(new DockerSocketProxyClient(server.url).listContainers(new AbortController().signal)).rejects.toBeInstanceOf(
      IntegrationUnavailableError,
    );
  });

  it('reports an unreachable proxy as unavailable', async () => {
    await expect(
      new DockerSocketProxyClient('http://127.0.0.1:1').listContainers(new AbortController().signal),
    ).rejects.toThrow('not reachable');
  });

  it.each([
    ['Up 5 minutes (healthy)', 'healthy'],
    ['Up 5 minutes (unhealthy)', 'unhealthy'],
    ['Up 3 seconds (health: starting)', 'starting'],
    ['Up 5 minutes', 'none'],
  ])('derives health from "%s"', (status, health) => {
    expect(healthFromStatus(status)).toBe(health);
  });

  it('decodes Docker multiplexed log frames and redacts secrets', async () => {
    const frame = (stream: number, text: string) => {
      const payload = Buffer.from(text, 'utf8');
      const header = Buffer.alloc(8);
      header[0] = stream;
      header.writeUInt32BE(payload.length, 4);
      return Buffer.concat([header, payload]);
    };
    const multiplexed = Buffer.concat([
      frame(1, '2026-12-26T10:00:00Z INFO Bearer my-secret-jwt-123\n'),
      frame(2, '2026-12-26T10:00:01Z WARN password=supersecret api_key=abc123\n'),
    ]);
    expect(decodeDockerLogStream(multiplexed)).toContain('Bearer my-secret-jwt-123');
    expect(redactLogLine('Authorization: Bearer xyz')).toBe('Authorization: [REDACTED]');
    expect(redactLogLine('request failed token=secret1')).toBe('request failed token=[REDACTED]');

    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/vnd.docker.multiplexed-stream' });
      res.end(multiplexed);
    });

    const result = await new DockerSocketProxyClient(server.url).getContainerLogs(
      'jarvis-core-api-1',
      { tail: 999 },
      new AbortController().signal,
    );

    expect(result.container).toBe('jarvis-core-api-1');
    expect(result.truncated).toBe(false);
    expect(result.lines).toEqual([
      '2026-12-26T10:00:00Z INFO Bearer [REDACTED]',
      '2026-12-26T10:00:01Z WARN password=[REDACTED] api_key=[REDACTED]',
    ]);
    expect(server.requests[0]?.url).toContain('tail=200');
  });

  it('rejects logs for containers outside the jarvis-* prefix', async () => {
    const client = new DockerSocketProxyClient('http://127.0.0.1:1');
    await expect(client.getContainerLogs('random-nginx', {}, new AbortController().signal)).rejects.toThrow(
      'Only jarvis-* containers can be inspected',
    );
  });
});
