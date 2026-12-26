import { vi } from 'vitest';
import { IntegrationUnavailableError } from '../docker/docker-read-client.js';
import { AdguardClient } from './adguard.client.js';

describe('AdguardClient', () => {
  it('fetches status and stats with optional Basic Auth and normalizes metrics', async () => {
    const fetchFn = vi.fn(async (input: URL | RequestInfo, _init?: RequestInit) => {
      const url = input.toString();
      if (url.endsWith('/control/status')) {
        return new Response(
          JSON.stringify({ running: true, protection_enabled: true, dns_addresses: ['100.112.88.56'] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          num_dns_queries: 1000,
          num_blocked_filtering: 255,
          avg_processing_time: 0.01234,
          top_queried_domains: [{ 'example.com': 42 }],
          top_blocked_domains: [{ 'ads.tracker.test': 19 }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const client = new AdguardClient(
      { adguard: { baseUrl: 'http://127.0.0.1:3002', username: 'admin', password: 'secret' } } as never,
      fetchFn as unknown as typeof fetch,
    );

    const stats = await client.getStats();
    expect(stats).toEqual({
      running: true,
      protectionEnabled: true,
      dnsAddresses: ['100.112.88.56'],
      totalQueries: 1000,
      blockedFiltering: 255,
      blockedPercent: 25.5,
      avgProcessingMs: 12.34,
      topQueriedDomains: [{ domain: 'example.com', count: 42 }],
      topBlockedDomains: [{ domain: 'ads.tracker.test', count: 19 }],
    });
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toEqual({
      Authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}`,
    });
  });

  it('throws IntegrationUnavailableError when unconfigured or unreachable', async () => {
    const unconfigured = new AdguardClient({ adguard: null } as never);
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.getStats()).rejects.toBeInstanceOf(IntegrationUnavailableError);

    const failing = new AdguardClient(
      { adguard: { baseUrl: 'http://127.0.0.1:3002', username: null, password: null } } as never,
      vi.fn(async () => new Response('nope', { status: 401 })) as unknown as typeof fetch,
    );
    await expect(failing.getStats()).rejects.toThrow('HTTP 401');
  });
});
