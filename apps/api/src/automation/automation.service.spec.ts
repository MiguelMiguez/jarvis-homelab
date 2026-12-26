import { vi } from 'vitest';
import { AutomationService } from './automation.service.js';

interface FakeReminder {
  id: string;
  title: string;
  notes: string | null;
  dueAt: Date;
  status?: 'pending' | 'completed';
  notifiedAt?: Date | null;
  role?: 'admin' | 'member';
  ntfyTopic?: string | null;
  quietHoursStart?: number | null;
  quietHoursEnd?: number | null;
  timezone?: string;
}

interface ReminderWhere {
  status?: string;
  notifiedAt?: null;
  dueAt?: { lte: Date } | Date;
  id?: string;
  user?: {
    role?: string;
    disabledAt?: null;
    OR?: { role?: string; profile?: { is?: { ntfyTopic?: { not: null } } } }[];
  };
}

/** Minimal in-memory emulation of the reminder queries the service issues. */
function matches(r: FakeReminder, where: ReminderWhere): boolean {
  if (where.id !== undefined && r.id !== where.id) return false;
  if (where.status !== undefined && (r.status ?? 'pending') !== where.status) return false;
  if (where.notifiedAt === null && (r.notifiedAt ?? null) !== null) return false;
  if (where.dueAt instanceof Date && r.dueAt.getTime() !== where.dueAt.getTime()) return false;
  if (where.dueAt && !(where.dueAt instanceof Date) && r.dueAt > where.dueAt.lte) return false;
  const role = r.role ?? 'admin';
  if (where.user?.role !== undefined && role !== where.user.role) return false;
  if (where.user?.OR) {
    const allowed = role === 'admin' || Boolean(r.ntfyTopic);
    if (!allowed) return false;
  }
  return true;
}

describe('AutomationService', () => {
  function createService(overrides?: {
    reminders?: FakeReminder[];
    warnings?: string[];
    adminTimezone?: string | null;
    gamingActive?: boolean;
    ha?: {
      configured: boolean;
      listEntities?: ReturnType<typeof vi.fn>;
      getCalendarEvents?: ReturnType<typeof vi.fn>;
      getAllCalendarEvents?: ReturnType<typeof vi.fn>;
    };
    metricsAnomalies?: { message: string }[];
  }) {
    const rows: FakeReminder[] = overrides?.reminders ?? [];
    const config = {
      nodeEnv: 'test',
      automation: { enabled: true, morningBriefingHour: 8 },
    };
    const prisma = {
      reminder: {
        findMany: vi.fn(async ({ where, take }: { where: ReminderWhere; take?: number }) =>
          rows
            .filter((r) => matches(r, where))
            .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
            .slice(0, take ?? rows.length)
            .map((r) => ({
              ...r,
              user: {
                role: r.role ?? 'admin',
                profile: {
                  timezone: r.timezone ?? 'America/Argentina/Buenos_Aires',
                  ntfyTopic: r.ntfyTopic ?? null,
                  quietHoursStart: r.quietHoursStart ?? null,
                  quietHoursEnd: r.quietHoursEnd ?? null,
                },
              },
            })),
        ),
        updateMany: vi.fn(async ({ where, data }: { where: ReminderWhere; data: { notifiedAt: Date } }) => {
          const hit = rows.filter((r) => matches(r, where));
          for (const r of hit) r.notifiedAt = data.notifiedAt;
          return { count: hit.length };
        }),
      },
      user: {
        findFirst: vi.fn(async () =>
          overrides?.adminTimezone === undefined
            ? null
            : { profile: overrides.adminTimezone === null ? null : { timezone: overrides.adminTimezone } },
        ),
      },
    };
    const systemStatus = {
      statusFor: vi.fn(async () => ({ warnings: overrides?.warnings ?? [] })),
    };
    const ntfy = {
      configured: true,
      sendBestEffort: vi.fn(async (_msg: { title: string; message: string }) => true),
    };
    const ha = {
      configured: overrides?.ha?.configured ?? false,
      listEntities: overrides?.ha?.listEntities ?? vi.fn(async () => []),
      getCalendarEvents: overrides?.ha?.getCalendarEvents ?? vi.fn(async () => []),
      getAllCalendarEvents:
        overrides?.ha?.getAllCalendarEvents ?? vi.fn(async () => ({ calendars: [], events: [] })),
    };

    const gaming = { isActive: vi.fn(async () => overrides?.gamingActive ?? false) };

    const metricsHistory = overrides?.metricsAnomalies
      ? { getHistory: vi.fn(async () => ({ anomalies: overrides.metricsAnomalies })) }
      : undefined;

    const service = new AutomationService(
      config as never,
      prisma as never,
      systemStatus as never,
      ntfy as never,
      ha as never,
      gaming as never,
      undefined,
      metricsHistory as never,
    );
    return { service, ntfy, systemStatus, prisma, rows, gaming, ha };
  }

  it('notifies due reminders once, persisting notifiedAt (survives a new service instance)', async () => {
    const reminders: FakeReminder[] = [
      { id: 'r1', title: 'Correr memtest', notes: null, dueAt: new Date('2026-12-22T12:00:00Z') },
    ];
    const { service, ntfy, prisma } = createService({ reminders });

    expect(await service.checkDueReminders()).toBe(1);
    expect(await service.checkDueReminders()).toBe(0);
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(1);
    expect(prisma.reminder.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', notifiedAt: null, dueAt: reminders[0]!.dueAt },
      data: { notifiedAt: expect.any(Date) },
    });

    // "Restart": a fresh instance over the same rows does not notify again.
    const restarted = createService({ reminders });
    expect(await restarted.service.checkDueReminders()).toBe(0);
    expect(restarted.ntfy.sendBestEffort).not.toHaveBeenCalled();
  });

  it('does not starve newer reminders behind 20+ already-notified overdue ones', async () => {
    const old = Array.from({ length: 25 }, (_, i) => ({
      id: `old${i}`,
      title: `Viejo ${i}`,
      notes: null,
      dueAt: new Date(Date.UTC(2026, 11, 1, 0, i)),
      notifiedAt: new Date('2026-12-01T01:00:00Z'),
    }));
    const fresh = { id: 'new', title: 'Nuevo', notes: null, dueAt: new Date('2026-12-22T12:00:00Z') };
    const { service, ntfy } = createService({ reminders: [...old, fresh] });

    expect(await service.checkDueReminders(new Date('2026-12-22T13:00:00Z'))).toBe(1);
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(expect.objectContaining({ title: 'Recordatorio: Nuevo' }));
  });

  it('retries a reminder whose send failed and only notifies admin users', async () => {
    const { service, ntfy, prisma } = createService({
      reminders: [
        { id: 'a', title: 'Del admin', notes: null, dueAt: new Date('2026-12-22T12:00:00Z') },
        { id: 'm', title: 'Del miembro', notes: null, dueAt: new Date('2026-12-22T12:00:00Z'), role: 'member' },
      ],
    });
    ntfy.sendBestEffort.mockResolvedValueOnce(false);

    expect(await service.checkDueReminders()).toBe(0);
    expect(prisma.reminder.updateMany).not.toHaveBeenCalled();
    expect(await service.checkDueReminders()).toBe(1);
    expect(ntfy.sendBestEffort.mock.calls.map(([m]) => m.title)).toEqual(['Recordatorio: Del admin', 'Recordatorio: Del admin']);
    expect(prisma.reminder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          user: {
            disabledAt: null,
            OR: [{ role: 'admin' }, { profile: { is: { ntfyTopic: { not: null } } } }],
          },
        }),
      }),
    );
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

  it('does not alert about containers that Gaming Mode stopped on purpose while it is active', async () => {
    const warnings = [
      'Container jarvis-ai-ollama-1 is exited',
      'Container jarvis-media-jellyfin-1 is exited',
      'Container jarvis-core-api-1 is exited',
      'Container jarvis-ai-ollama-1 is unhealthy',
    ];
    const active = createService({ warnings, gamingActive: true });
    expect(await active.service.checkHomelabHealth()).toEqual([
      'Container jarvis-core-api-1 is exited',
      'Container jarvis-ai-ollama-1 is unhealthy',
    ]);

    // Outside Gaming Mode a stopped ollama is a real problem.
    const inactive = createService({ warnings, gamingActive: false });
    expect(await inactive.service.checkHomelabHealth()).toEqual(warnings);
  });

  it('does not ask for the Gaming Mode state when no warning could be caused by it', async () => {
    const { service, gaming } = createService({ warnings: ['/srv/fast al 90%'], gamingActive: true });
    expect(await service.checkHomelabHealth()).toEqual(['/srv/fast al 90%']);
    expect(gaming.isActive).not.toHaveBeenCalled();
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

  it("uses the admin profile timezone and only the admin's reminders in the briefing", async () => {
    const { service, ntfy } = createService({
      adminTimezone: 'Europe/Madrid',
      reminders: [
        { id: 'a', title: 'Del admin', notes: null, dueAt: new Date('2026-12-23T12:00:00Z') },
        { id: 'm', title: 'Del miembro', notes: null, dueAt: new Date('2026-12-23T12:00:00Z'), role: 'member' },
      ],
    });
    // 08:15 Buenos Aires is 12:15 Madrid: not the briefing hour for a Madrid admin.
    expect(await service.checkMorningBriefing(new Date('2026-12-22T11:15:00Z'))).toBe(false);
    // 07:15 UTC === 08:15 Europe/Madrid (UTC+1 in December).
    expect(await service.checkMorningBriefing(new Date('2026-12-22T07:15:00Z'))).toBe(true);
    const message = ntfy.sendBestEffort.mock.calls[0]![0].message;
    expect(message).toContain('Del admin');
    expect(message).not.toContain('Del miembro');
  });

  it('falls back to the default timezone when the admin has no profile', async () => {
    const { service } = createService({ adminTimezone: null });
    expect(await service.checkMorningBriefing(new Date('2026-12-22T11:15:00Z'))).toBe(true);
  });

  it('includes events from multiple Home Assistant calendars labeled with their calendar names', async () => {
    const getAllCalendarEvents = vi.fn(async () => ({
      calendars: [
        { entityId: 'calendar.festivos_en_argentina', name: 'Festivos en argentina' },
        { entityId: 'calendar.miguelmiguezangel_gmail_com', name: 'Miguelmiguezangel@gmail.com' },
      ],
      events: [
        {
          summary: 'Navidad',
          start: '2026-12-25',
          end: '2026-12-26',
          calendarId: 'calendar.festivos_en_argentina',
          calendarName: 'Festivos en argentina',
        },
        {
          summary: 'Cena familiar',
          start: '2026-12-25T21:00:00-03:00',
          end: '2026-12-25T23:30:00-03:00',
          calendarId: 'calendar.miguelmiguezangel_gmail_com',
          calendarName: 'Miguelmiguezangel@gmail.com',
        },
      ],
    }));

    const { service, ntfy, ha } = createService({
      ha: { configured: true, getAllCalendarEvents },
    });

    expect(await service.checkMorningBriefing(new Date('2026-12-25T11:15:00Z'))).toBe(true);
    expect(ha.getAllCalendarEvents).toHaveBeenCalledTimes(1);
    const message = ntfy.sendBestEffort.mock.calls[0]![0].message;
    expect(message).toContain('Navidad (Festivos en argentina)');
    expect(message).toContain('Cena familiar (Miguelmiguezangel@gmail.com)');
  });

  it('includes metric anomalies in deduplicated homelab health alerts', async () => {
    const { service, ntfy } = createService({
      warnings: [],
      metricsAnomalies: [{ message: 'RAM sostenida alta (91% en las últimas 3 muestras)' }],
    });

    expect(await service.checkHomelabHealth()).toEqual([
      '[Anomalía] RAM sostenida alta (91% en las últimas 3 muestras)',
    ]);
    expect(await service.checkHomelabHealth()).toEqual([]);
    expect(ntfy.sendBestEffort).toHaveBeenCalledTimes(1);
  });

  it('includes priority or due tasks in the morning briefing when available', async () => {
    const { service, ntfy, prisma } = createService();
    (prisma as unknown as { task: { findMany: ReturnType<typeof vi.fn> } }).task = {
      findMany: vi.fn(async () => [{ title: 'Revisar UPS', priority: 'high' }]),
    };

    expect(await service.checkMorningBriefing(new Date('2026-12-26T11:15:00Z'))).toBe(true);
    const message = ntfy.sendBestEffort.mock.calls[0]![0].message;
    expect(message).toContain('Tareas prioritarias / próximas (1):');
    expect(message).toContain('[high] Revisar UPS');
  });

  it('notifies members with a personal ntfyTopic and defers reminders during quiet hours', async () => {
    const dueAt = new Date('2026-12-26T05:00:00.000Z');
    const { service, ntfy, rows } = createService({
      reminders: [
        { id: 'r-member', title: 'Agua', notes: null, dueAt, role: 'member', ntfyTopic: 'jarvis-ana' },
        {
          id: 'r-quiet',
          title: 'No molestar',
          notes: null,
          dueAt,
          role: 'admin',
          quietHoursStart: 22,
          quietHoursEnd: 8,
          timezone: 'America/Argentina/Buenos_Aires',
        },
      ],
    });

    // 2026-12-26T06:00:00Z === 03:00 Buenos Aires (inside 22..8 quiet hours)
    const sent = await service.checkDueReminders(new Date('2026-12-26T06:00:00.000Z'));
    expect(sent).toBe(1);
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Recordatorio: Agua', topic: 'jarvis-ana' }),
    );
    expect(rows.find((r) => r.id === 'r-member')?.notifiedAt).toBeInstanceOf(Date);
    expect(rows.find((r) => r.id === 'r-quiet')?.notifiedAt).toBeUndefined();
  });
});
