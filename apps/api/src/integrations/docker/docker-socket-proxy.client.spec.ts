import { startFakeServer, type FakeServer } from '../../ai/testing/fake-http.test-helper.js';
import { IntegrationUnavailableError } from './docker-read-client.js';
import { DockerSocketProxyClient, healthFromStatus } from './docker-socket-proxy.client.js';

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
});
