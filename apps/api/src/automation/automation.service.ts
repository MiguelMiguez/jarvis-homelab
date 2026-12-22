import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { HomeAssistantClient } from '../integrations/home-assistant/ha.client.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';
import { DEFAULT_TIMEZONE } from '../profile/profile.service.js';
import { SystemStatusService } from '../system/system-status.service.js';

const REMINDER_POLL_MS = 60_000;
const HEALTH_POLL_MS = 15 * 60_000;

/**
 * Proactive background jobs (Phase 7):
 * - Due reminder notifications via ntfy
 * - Homelab health watch (disks, backups, unhealthy containers) with deduplication
 * - Daily morning briefing (pending reminders + HA calendar + homelab status)
 *
 * Read-only + push notifications only (L0/L1). Never executes L2/L3 actions autonomously.
 */
@Injectable()
export class AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationService.name);
  private reminderTimer: NodeJS.Timeout | undefined;
  private healthTimer: NodeJS.Timeout | undefined;

  /** In-memory deduplication sets (reset on restart). */
  private readonly notifiedReminderIds = new Set<string>();
  private readonly activeWarningKeys = new Set<string>();
  private lastBriefingDate: string | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly systemStatus: SystemStatusService,
    private readonly ntfy: NtfyClient,
    private readonly ha: HomeAssistantClient,
  ) {}

  onModuleInit(): void {
    if (!this.config.automation.enabled || this.config.nodeEnv === 'test') return;

    this.reminderTimer = setInterval(() => {
      this.checkDueReminders().catch((err: unknown) =>
        this.logger.warn(`Reminder check failed: ${err instanceof Error ? err.message : 'unknown'}`),
      );
    }, REMINDER_POLL_MS);
    this.reminderTimer.unref();

    this.healthTimer = setInterval(() => {
      this.checkHomelabHealth().catch((err: unknown) =>
        this.logger.warn(`Health watch failed: ${err instanceof Error ? err.message : 'unknown'}`),
      );
      this.checkMorningBriefing().catch((err: unknown) =>
        this.logger.warn(`Morning briefing failed: ${err instanceof Error ? err.message : 'unknown'}`),
      );
    }, HEALTH_POLL_MS);
    this.healthTimer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.reminderTimer);
    clearInterval(this.healthTimer);
  }

  /** Sends ntfy notifications for pending reminders that are now due. Returns count sent. */
  async checkDueReminders(now = new Date()): Promise<number> {
    if (!this.ntfy.configured) return 0;

    const due = await this.prisma.reminder.findMany({
      where: { status: 'pending', dueAt: { lte: now } },
      orderBy: { dueAt: 'asc' },
      take: 20,
    });

    let sent = 0;
    for (const r of due) {
      if (this.notifiedReminderIds.has(r.id)) continue;
      const ok = await this.ntfy.sendBestEffort({
        title: `Recordatorio: ${r.title}`,
        message: r.notes ? `${r.notes}\nProgramado para: ${r.dueAt.toISOString()}` : `Programado para: ${r.dueAt.toISOString()}`,
        priority: 4,
        tags: ['bell'],
      });
      if (ok) {
        this.notifiedReminderIds.add(r.id);
        sent++;
      }
    }
    return sent;
  }

  /** Checks homelab status warnings and sends deduplicated ntfy alerts for new warnings. */
  async checkHomelabHealth(): Promise<string[]> {
    if (!this.ntfy.configured) return [];

    const status = await this.systemStatus.statusFor('admin');
    const currentKeys = new Set(status.warnings);

    // Clear resolved warnings so future recurrences notify again.
    for (const key of this.activeWarningKeys) {
      if (!currentKeys.has(key)) this.activeWarningKeys.delete(key);
    }

    const newlyFired: string[] = [];
    for (const warning of status.warnings) {
      if (this.activeWarningKeys.has(warning)) continue;
      this.activeWarningKeys.add(warning);
      newlyFired.push(warning);
    }

    if (newlyFired.length > 0) {
      await this.ntfy.sendBestEffort({
        title: `JARVIS: ${newlyFired.length} alerta(s) en el homelab`,
        message: newlyFired.map((w) => `- ${w}`).join('\n'),
        priority: 4,
        tags: ['warning'],
      });
    }
    return newlyFired;
  }

  /** Sends a once-per-day morning summary when the local hour matches MORNING_BRIEFING_HOUR. */
  async checkMorningBriefing(now = new Date()): Promise<boolean> {
    if (!this.ntfy.configured) return false;

    const tz = DEFAULT_TIMEZONE;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const dateKey = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const hour = Number(getPart('hour'));

    if (hour !== this.config.automation.morningBriefingHour || this.lastBriefingDate === dateKey) {
      return false;
    }

    const [reminders, status] = await Promise.all([
      this.prisma.reminder.findMany({
        where: { status: 'pending' },
        orderBy: { dueAt: 'asc' },
        take: 10,
      }),
      this.systemStatus.statusFor('admin'),
    ]);

    const sections: string[] = [];
    if (reminders.length > 0) {
      sections.push(`Recordatorios pendientes (${reminders.length}):\n${reminders.map((r) => `• ${r.title}`).join('\n')}`);
    } else {
      sections.push('Sin recordatorios pendientes.');
    }

    if (this.ha.configured) {
      try {
        const calendars = await this.ha.listEntities('calendar', AbortSignal.timeout(5_000));
        if (calendars[0]) {
          const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
          const events = await this.ha.getCalendarEvents(
            calendars[0].entityId,
            now.toISOString(),
            end.toISOString(),
            AbortSignal.timeout(5_000),
          );
          if (events.length > 0) {
            sections.push(`Agenda de hoy:\n${events.map((e) => `• ${e.summary}`).join('\n')}`);
          }
        }
      } catch {
        // Non-fatal: continue morning briefing without calendar events.
      }
    }

    if (status.warnings.length > 0) {
      sections.push(`Alertas del servidor (${status.warnings.length}):\n${status.warnings.map((w) => `• ${w}`).join('\n')}`);
    } else {
      sections.push('Servidor: todo saludable.');
    }

    const ok = await this.ntfy.sendBestEffort({
      title: `Buenos días — Resumen JARVIS (${dateKey})`,
      message: sections.join('\n\n'),
      priority: 3,
      tags: ['sunrise'],
    });
    if (ok) this.lastBriefingDate = dateKey;
    return ok;
  }
}
