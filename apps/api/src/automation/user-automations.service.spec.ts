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

  it('requires a prompt of at least 5 chars when creating assistant_prompt automations', async () => {
    const prisma = {
      automation: {
        count: vi.fn(async () => 0),
        create: vi.fn(),
      },
    };
    const service = new UserAutomationsService(
      prisma as never,
      { record: vi.fn() } as never,
      { sendBestEffort: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.create(ADMIN, {
        name: 'Noticias',
        scheduleHour: 6,
        actionType: 'assistant_prompt',
        actionConfig: { prompt: 'abc' },
      }),
    ).rejects.toThrow(/prompt/i);
    expect(prisma.automation.create).not.toHaveBeenCalled();
  });

  it('runs assistant_prompt workflow and sends ntfy only when notifyOnComplete !== false and notify.send did not run', async () => {
    const baseAuto = {
      id: 'a-3',
      userId: 'u-1',
      name: 'Noticias diarias',
      description: '',
      enabled: true,
      scheduleHour: 6,
      scheduleMinute: 0,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      actionType: 'assistant_prompt',
      actionConfig: { prompt: 'Buscá noticias de ayer y creá página en Notion', notifyOnComplete: true },
      respectQuietHours: false,
      lastRunAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma = {
      automation: {
        findFirst: vi.fn(async () => baseAuto),
        update: vi.fn(async () => baseAuto),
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
        create: vi.fn(async ({ data }) => ({ id: 'r-3', ...data })),
      },
    };
    const ntfy = { sendBestEffort: vi.fn(async () => true) };
    const workflow = {
      run: vi.fn(async () => ({
        summary: 'Página creada: Noticias 2026-12-28 (https://notion.so/p)',
        toolsExecuted: ['web.search', 'notion.create_page'],
      })),
    };
    const service = new UserAutomationsService(
      prisma as never,
      { record: vi.fn(async () => undefined) } as never,
      ntfy as never,
      {} as never,
      {} as never,
      {} as never,
      workflow as never,
    );

    const run1 = await service.runById(ADMIN, 'a-3', 'schedule', new Date('2026-12-28T09:00:00.000Z'));
    expect(run1.status).toBe('succeeded');
    expect(run1.summary).toContain('Noticias 2026-12-28');
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(1);

    // If notify.send was already called inside the workflow, do not double-notify.
    workflow.run.mockResolvedValueOnce({
      summary: 'Listo y notificado',
      toolsExecuted: ['web.search', 'notify.send'],
    });
    ntfy.sendBestEffort.mockClear();
    await service.runById(ADMIN, 'a-3', 'manual', new Date('2026-12-28T09:05:00.000Z'));
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();

    // If notifyOnComplete is false, skip ntfy entirely (and work even for member without ntfyTopic).
    const silentAuto = {
      ...baseAuto,
      actionConfig: { prompt: 'Buscá noticias de ayer y creá página en Notion', notifyOnComplete: false },
    };
    prisma.automation.findFirst.mockResolvedValueOnce(silentAuto);
    prisma.userProfile.findUnique.mockResolvedValueOnce({
      timezone: 'America/Argentina/Buenos_Aires',
      ntfyTopic: null as never,
      quietHoursStart: 22,
      quietHoursEnd: 8,
    });
    workflow.run.mockResolvedValueOnce({
      summary: 'Página lista para las 8:30',
      toolsExecuted: ['web.search', 'notion.create_page'],
    });
    ntfy.sendBestEffort.mockClear();
    const run3 = await service.runById(
      { ...ADMIN, role: 'member' },
      'a-3',
      'schedule',
      new Date('2026-12-28T09:00:00.000Z'),
    );
    expect(run3.status).toBe('succeeded');
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();
  });
});
