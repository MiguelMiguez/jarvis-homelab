import type { PrismaService } from '../database/prisma.service.js';
import { HealthService, READINESS_TIMEOUT_MS } from './health.service.js';

function serviceWith(queryRaw: () => Promise<unknown>): HealthService {
  return new HealthService({ $queryRaw: queryRaw } as unknown as PrismaService);
}

describe('HealthService.readiness', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok when the database answers', async () => {
    const result = await serviceWith(() => Promise.resolve([{ '?column?': 1 }])).readiness();

    expect(result).toEqual({ status: 'ok', checks: { database: 'up' } });
  });

  it('reports unavailable when the database query fails', async () => {
    const result = await serviceWith(() =>
      Promise.reject(new Error('connect ECONNREFUSED')),
    ).readiness();

    expect(result).toEqual({ status: 'unavailable', checks: { database: 'down' } });
  });

  it('reports unavailable when the database does not answer in time', async () => {
    vi.useFakeTimers();
    const pending = serviceWith(() => new Promise(() => undefined)).readiness();

    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS + 1);

    await expect(pending).resolves.toEqual({ status: 'unavailable', checks: { database: 'down' } });
  });
});
