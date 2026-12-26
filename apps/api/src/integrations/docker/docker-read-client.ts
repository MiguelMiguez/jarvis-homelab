export interface ContainerLogsOptions {
  tail?: number;
  sinceSeconds?: number;
}

export interface ContainerLogsResult {
  container: string;
  lines: string[];
  truncated: boolean;
}

/**
 * Read-only view of the Docker engine (IntegrationModule). Implementations must never expose
 * write operations: the backend has no Docker socket and the proxy runs with POST=0 (ADR-0010).
 */
export interface DockerReadClient {
  listContainers(signal: AbortSignal): Promise<ContainerSummary[]>;
  getContainerLogs(name: string, options: ContainerLogsOptions, signal: AbortSignal): Promise<ContainerLogsResult>;
}

export type ContainerHealth = 'healthy' | 'unhealthy' | 'starting' | 'none';

export interface ContainerSummary {
  name: string;
  image: string;
  /** Docker state: running, exited, restarting, paused, created, dead. */
  state: string;
  health: ContainerHealth;
  /** Human status from Docker, e.g. "Up 3 hours (healthy)". */
  status: string;
  /** Compose project/service labels, when present. */
  project: string | null;
  service: string | null;
}

/** Injection token. Resolves to null when DOCKER_PROXY_URL is not configured. */
export const DOCKER_READ_CLIENT = Symbol('DOCKER_READ_CLIENT');

export class IntegrationUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IntegrationUnavailableError';
  }
}
