import {
  IntegrationUnavailableError,
  type ContainerHealth,
  type ContainerLogsOptions,
  type ContainerLogsResult,
  type ContainerSummary,
  type DockerReadClient,
} from './docker-read-client.js';

const REQUEST_TIMEOUT_MS = 3_000;
const LOGS_TIMEOUT_MS = 4_000;
const MAX_CONTAINERS = 200;
const MAX_LOG_BYTES = 65_536;
const CONTAINER_NAME_RE = /^jarvis-[a-z0-9][a-z0-9_.-]{0,120}$/;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]'],
  [/\b(authorization\s*:\s*)[^\r\n,;]+/gi, '$1[REDACTED]'],
  [/\b((?:password|passwd|secret|token|api_?key|cookie|set-cookie)\s*[=:]\s*)["']?[^\s"',;&]+["']?/gi, '$1[REDACTED]'],
];

/**
 * Decodes Docker's multiplexed log stream (8-byte frame header `[stream,0,0,0,sizeBE]`).
 * Falls back to plain UTF-8 text when frames do not match the multiplexed header layout (TTY logs).
 */
export function decodeDockerLogStream(buffer: Buffer): string {
  if (buffer.length === 0) return '';
  let offset = 0;
  const parts: string[] = [];
  let sawValidFrame = false;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset]!;
    const z1 = buffer[offset + 1]!;
    const z2 = buffer[offset + 2]!;
    const z3 = buffer[offset + 3]!;
    const size = buffer.readUInt32BE(offset + 4);
    if ((streamType === 1 || streamType === 2) && z1 === 0 && z2 === 0 && z3 === 0 && offset + 8 + size <= buffer.length) {
      parts.push(buffer.subarray(offset + 8, offset + 8 + size).toString('utf8'));
      offset += 8 + size;
      sawValidFrame = true;
    } else {
      break;
    }
  }

  if (sawValidFrame && offset === buffer.length) {
    return parts.join('');
  }
  return buffer.toString('utf8');
}

/** Masks bearer/basic tokens and common secret key-value pairs before exposing logs. */
export function redactLogLine(line: string): string {
  let out = line;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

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
 * requests to fixed paths and maps minimal/redacted fields: no env vars, mounts, commands or
 * secrets leave this class.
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

  async getContainerLogs(
    name: string,
    options: ContainerLogsOptions,
    signal: AbortSignal,
  ): Promise<ContainerLogsResult> {
    if (!CONTAINER_NAME_RE.test(name)) {
      throw new IntegrationUnavailableError('Only jarvis-* containers can be inspected');
    }
    const tail = Math.min(200, Math.max(1, Math.trunc(options.tail ?? 80)));
    const url = new URL(`/containers/${encodeURIComponent(name)}/logs`, this.baseUrl);
    url.searchParams.set('stdout', '1');
    url.searchParams.set('stderr', '1');
    url.searchParams.set('timestamps', '1');
    url.searchParams.set('tail', String(tail));
    if (options.sinceSeconds !== undefined) {
      const clamped = Math.min(86_400, Math.max(60, Math.trunc(options.sinceSeconds)));
      url.searchParams.set('since', String(Math.floor(Date.now() / 1000) - clamped));
    }

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'GET',
        signal: AbortSignal.any([signal, AbortSignal.timeout(LOGS_TIMEOUT_MS)]),
      });
    } catch {
      throw new IntegrationUnavailableError('docker-socket-proxy is not reachable');
    }
    if (!res.ok) throw new IntegrationUnavailableError(`docker-socket-proxy answered HTTP ${res.status}`);

    const raw = Buffer.from(await res.arrayBuffer());
    const truncated = raw.length > MAX_LOG_BYTES;
    const bounded = truncated ? raw.subarray(raw.length - MAX_LOG_BYTES) : raw;
    const decoded = decodeDockerLogStream(bounded);
    const lines = decoded
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .slice(-tail)
      .map(redactLogLine);

    return { container: name, lines, truncated };
  }
}
