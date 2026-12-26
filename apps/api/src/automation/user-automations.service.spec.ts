import { vi } from 'vitest';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { UserAutomationsService } from './user-automations.service.js';

const ADMIN: AuthenticatedUser = {
  id: 'u-1',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('UserAutomationsService', () => {
  it('skips scheduled runs inside quiet hours and records skipped_quiet_hours', async () => {
    const automation = {
      id: 'a-1',
      userId: 'u-1',
      name: 'Noche',
      description: '',
      enabled: true,
      scheduleHour: 23,
      scheduleMinute: 30,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      actionType: 'notify_message',
      actionConfig: { message: 'Hola' },
      respectQuietHours: true,
      lastRunAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma = {
      automation: {
        findFirst: vi.fn(async () => automation),
        update: vi.fn(async () => automation),
      },
      userProfile: {
        findUnique: vi.fn(async () => ({
          timezone: 'America/Argentina/Buenos_Aires',
          ntfyTopic: 'jarvis-miguel',
          quietHoursStart: 22,
          quietHoursEnd: 8,
        })),
      },
      automationRun: {
        create: vi.fn(async ({ data }) => ({ id: 'r-1', ...data })),
      },
    };
    const ntfy = { sendBestEffort: vi.fn() };
    const service = new UserAutomationsService(
      prisma as never,
      { record: vi.fn() } as never,
      ntfy as never,
      {} as never,
      {} as never,
      {} as never,
    );

    // 2026-12-27T02:30:00Z === 23:30 Buenos Aires (inside 22..8 quiet hours)
    const run = await service.runById(ADMIN, 'a-1', 'schedule', new Date('2026-12-27T02:30:00.000Z'));

    expect(run.status).toBe('skipped_quiet_hours');
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();
  });

  it('executes manual notify_message to user custom ntfy topic even during quiet hours', async () => {
    const automation = {
      id: 'a-2',
      userId: 'u-1',
      name: 'Aviso',
      description: '',
      enabled: true,
      scheduleHour: 9,
      scheduleMinute: 0,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      actionType: 'notify_message',
      actionConfig: { title: 'Test', message: 'Mensaje manual' },
      respectQuietHours: true,
      lastRunAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma = {
      automation: {
        findFirst: vi.fn(async () => automation),
        update: vi.fn(async () => automation),
      },
      userProfile: {
        findUnique: vi.fn(async () => ({
          timezone: 'America/Argentina/Buenos_Aires',
          ntfyTopic: 'jarvis-custom',
          quietHoursStart: 22,
          quietHoursEnd: 8,
        })),
      },
      automationRun: {
        create: vi.fn(async ({ data }) => ({ id: 'r-2', ...data })),
      },
    };
    const ntfy = { sendBestEffort: vi.fn(async () => true) };
    const audit = { record: vi.fn(async () => undefined) };
    const service = new UserAutomationsService(
      prisma as never,
      audit as never,
      ntfy as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const run = await service.runById(ADMIN, 'a-2', 'manual', new Date('2026-12-27T02:30:00.000Z'));

    expect(run.status).toBe('succeeded');
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({ topic: 'jarvis-custom', title: 'Test', message: 'Mensaje manual' }),
    );
  });
});
