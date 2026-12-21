import {
  IntegrationUnavailableError,
  type ContainerHealth,
  type ContainerSummary,
  type DockerReadClient,
} from './docker-read-client.js';

const REQUEST_TIMEOUT_MS = 3_000;
const MAX_CONTAINERS = 200;

interface DockerContainerJson {
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
  Labels?: Record<string, string>;
}

export function healthFromStatus(status: string): ContainerHealth {
  if (status.includes('(healthy)')) return 'healthy';
  if (status.includes('(unhealthy)')) return 'unhealthy';
  if (status.includes('(health: starting)')) return 'starting';
  return 'none';
}

/**
 * Client for tecnativa/docker-socket-proxy (CONTAINERS=1, INFO=1, POST=0). Only issues GET
 * requests to a fixed path and maps a minimal set of fields: no environment variables, mounts,
 * commands or arbitrary labels leave this class.
 */
export class DockerSocketProxyClient implements DockerReadClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async listContainers(signal: AbortSignal): Promise<ContainerSummary[]> {
    let res: Response;
    try {
      res = await this.fetchFn(new URL('/containers/json?all=1', this.baseUrl), {
        method: 'GET',
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch {
      throw new IntegrationUnavailableError('docker-socket-proxy is not reachable');
    }
    if (!res.ok) throw new IntegrationUnavailableError(`docker-socket-proxy answered HTTP ${res.status}`);

    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) throw new IntegrationUnavailableError('Unexpected response from docker-socket-proxy');
    return (body as DockerContainerJson[]).slice(0, MAX_CONTAINERS).map((c) => {
      const status = String(c.Status ?? '');
      return {
        name: String(c.Names?.[0] ?? '').replace(/^\//, ''),
        image: String(c.Image ?? ''),
        state: String(c.State ?? 'unknown'),
        health: healthFromStatus(status),
        status,
        project: c.Labels?.['com.docker.compose.project'] ?? null,
        service: c.Labels?.['com.docker.compose.service'] ?? null,
      };
    });
  }
}
