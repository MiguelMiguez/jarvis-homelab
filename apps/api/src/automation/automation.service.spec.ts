import { vi } from 'vitest';
import { AutomationService } from './automation.service.js';

describe('AutomationService', () => {
  function createService(overrides?: {
    reminders?: { id: string; title: string; notes: string | null; dueAt: Date }[];
    warnings?: string[];
  }) {
    const config = {
      nodeEnv: 'test',
      automation: { enabled: true, morningBriefingHour: 8 },
    };
    const prisma = {
      reminder: {
        findMany: vi.fn(async () => overrides?.reminders ?? []),
      },
    };
    const systemStatus = {
      statusFor: vi.fn(async () => ({ warnings: overrides?.warnings ?? [] })),
    };
    const ntfy = {
      configured: true,
      sendBestEffort: vi.fn(async () => true),
    };
    const ha = {
      configured: false,
      listEntities: vi.fn(async () => []),
      getCalendarEvents: vi.fn(async () => []),
    };

    const service = new AutomationService(
      config as never,
      prisma as never,
      systemStatus as never,
      ntfy as never,
      ha as never,
    );
    return { service, ntfy, systemStatus };
  }

  it('notifies due reminders once and deduplicates subsequent polls', async () => {
    const { service, ntfy } = createService({
      reminders: [{ id: 'r1', title: 'Correr memtest', notes: null, dueAt: new Date('2026-12-22T12:00:00Z') }],
    });

    expect(await service.checkDueReminders()).toBe(1);
    expect(await service.checkDueReminders()).toBe(0);
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(1);
  });

  it('deduplicates homelab health warnings and alerts again if a warning clears and returns', async () => {
    const { service, ntfy, systemStatus } = createService({
      warnings: ['/srv/fast al 90%'],
    });

    expect(await service.checkHomelabHealth()).toHaveLength(1);
    expect(await service.checkHomelabHealth()).toHaveLength(0);

    // Warning clears
    systemStatus.statusFor.mockResolvedValueOnce({ warnings: [] });
    expect(await service.checkHomelabHealth()).toHaveLength(0);

    // Warning returns -> notifies again
    systemStatus.statusFor.mockResolvedValueOnce({
      warnings: ['/srv/fast al 90%'],
    });
    expect(await service.checkHomelabHealth()).toHaveLength(1);
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(2);
  });

  it('sends morning briefing once per day at the configured Argentina local hour', async () => {
    const { service, ntfy } = createService();
    // 2026-12-22T11:15:00Z === 08:15 America/Argentina/Buenos_Aires (UTC-3)
    const morning = new Date('2026-12-22T11:15:00Z');
    const afternoon = new Date('2026-12-22T18:00:00Z');

    expect(await service.checkMorningBriefing(afternoon)).toBe(false);
    expect(await service.checkMorningBriefing(morning)).toBe(true);
    expect(await service.checkMorningBriefing(morning)).toBe(false);
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(1);
  });
});
