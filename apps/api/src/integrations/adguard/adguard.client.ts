import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { IntegrationUnavailableError } from '../docker/docker-read-client.js';

const REQUEST_TIMEOUT_MS = 4_000;
const TOP_LIMIT = 8;

export interface AdguardDomainCount {
  domain: string;
  count: number;
}

export interface AdguardStats {
  running: boolean;
  protectionEnabled: boolean;
  dnsAddresses: string[];
  totalQueries: number;
  blockedFiltering: number;
  blockedPercent: number;
  avgProcessingMs: number;
  topQueriedDomains: AdguardDomainCount[];
  topBlockedDomains: AdguardDomainCount[];
}

function parseTopDomains(raw: unknown): AdguardDomainCount[] {
  if (!Array.isArray(raw)) return [];
  const out: AdguardDomainCount[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    for (const [domain, count] of Object.entries(entry as Record<string, unknown>)) {
      if (typeof count === 'number' && Number.isFinite(count)) {
        out.push({ domain, count });
      }
    }
    if (out.length >= TOP_LIMIT) break;
  }
  return out.slice(0, TOP_LIMIT);
}

/**
 * Read-only client for AdGuard Home (ADR-0021, Stage 4).
 * Uses GET /control/status and GET /control/stats with optional Basic Auth. Never logs credentials.
 */
@Injectable()
export class AdguardClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.adguard !== null;
  }

  async getStats(signal?: AbortSignal): Promise<AdguardStats> {
    const cfg = this.config.adguard;
    if (!cfg) {
      throw new IntegrationUnavailableError('ADGUARD_BASE_URL not configured');
    }

    const headers: Record<string, string> = {};
    if (cfg.username && cfg.password) {
      const encoded = Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    }
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
      : AbortSignal.timeout(REQUEST_TIMEOUT_MS);

    let statusRes: Response;
    let statsRes: Response;
    try {
      [statusRes, statsRes] = await Promise.all([
        this.fetchFn(new URL('/control/status', cfg.baseUrl), { method: 'GET', headers, signal: reqSignal }),
        this.fetchFn(new URL('/control/stats', cfg.baseUrl), { method: 'GET', headers, signal: reqSignal }),
      ]);
    } catch {
      throw new IntegrationUnavailableError('AdGuard Home is not reachable');
    }

    if (!statusRes.ok || !statsRes.ok) {
      throw new IntegrationUnavailableError(`AdGuard Home answered HTTP ${statusRes.ok ? statsRes.status : statusRes.status}`);
    }

    const status = (await statusRes.json()) as {
      running?: boolean;
      protection_enabled?: boolean;
      dns_addresses?: unknown;
    };
    const stats = (await statsRes.json()) as {
      num_dns_queries?: number;
      num_blocked_filtering?: number;
      avg_processing_time?: number;
      top_queried_domains?: unknown;
      top_blocked_domains?: unknown;
    };

    const totalQueries = typeof stats.num_dns_queries === 'number' ? stats.num_dns_queries : 0;
    const blockedFiltering = typeof stats.num_blocked_filtering === 'number' ? stats.num_blocked_filtering : 0;
    const blockedPercent = totalQueries > 0 ? Math.round((blockedFiltering / totalQueries) * 1000) / 10 : 0;
    const avgProcessingMs =
      typeof stats.avg_processing_time === 'number' ? Math.round(stats.avg_processing_time * 1000 * 100) / 100 : 0;

    return {
      running: Boolean(status.running),
      protectionEnabled: Boolean(status.protection_enabled),
      dnsAddresses: Array.isArray(status.dns_addresses)
        ? status.dns_addresses.filter((a): a is string => typeof a === 'string')
        : [],
      totalQueries,
      blockedFiltering,
      blockedPercent,
      avgProcessingMs,
      topQueriedDomains: parseTopDomains(stats.top_queried_domains),
      topBlockedDomains: parseTopDomains(stats.top_blocked_domains),
    };
  }
}
