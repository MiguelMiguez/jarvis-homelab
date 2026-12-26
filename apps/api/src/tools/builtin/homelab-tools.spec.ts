import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  HomelabAdguardStatsTool,
  HomelabContainerLogsTool,
  HomelabEndpointsHealthTool,
  HomelabMetricsHistoryTool,
} from './homelab-tools.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('HOMELAB_TOOLS (Stage 4)', () => {
  it('validates all tool invariants and executes each read-only tool cleanly', async () => {
    const docker = {
      listContainers: vi.fn(),
      getContainerLogs: vi.fn(async () => ({ container: 'jarvis-core-api-1', lines: ['ok'], truncated: false })),
    };
    const adguard = {
      getStats: vi.fn(async () => ({ totalQueries: 100, blockedFiltering: 20, blockedPercent: 20 })),
    };
    const endpoints = {
      checkAll: vi.fn(async () => ({ totalConfigured: 3, healthyCount: 3, degradedCount: 0, items: [] })),
    };
    const history = {
      getHistory: vi.fn(async () => ({ hours: 24, samples: [], anomalies: [], summary: { sampleCount: 0 } })),
    };

    const logsTool = new HomelabContainerLogsTool(docker as never);
    const adguardTool = new HomelabAdguardStatsTool(adguard as never);
    const endpointsTool = new HomelabEndpointsHealthTool(endpoints as never);
    const historyTool = new HomelabMetricsHistoryTool(history as never);

    for (const tool of [logsTool, adguardTool, endpointsTool, historyTool]) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.riskLevel).toBe('L0');
      expect(tool.personal).toBe(true);
    }

    const ctx = { user: ADMIN, invocationId: 'inv-1', signal: new AbortController().signal };
    await expect(logsTool.execute({ container: 'jarvis-core-api-1', tail: 50 }, ctx)).resolves.toMatchObject({
      lines: ['ok'],
    });
    await expect(adguardTool.execute({}, ctx)).resolves.toMatchObject({ blockedPercent: 20 });
    await expect(endpointsTool.execute(),).resolves.toMatchObject({ healthyCount: 3 });
    await expect(historyTool.execute({ hours: 12 })).resolves.toMatchObject({ hours: 24 });
    expect(history.getHistory).toHaveBeenCalledWith(12);
  });
});
