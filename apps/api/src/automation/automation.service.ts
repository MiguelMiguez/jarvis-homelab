import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { isGamingModePausedWarning } from '../gaming/gaming-mode.constants.js';
import { GamingModeStateService } from '../gaming/gaming-mode.state.js';
import { HomeAssistantClient } from '../integrations/home-assistant/ha.client.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';
import { DEFAULT_TIMEZONE } from '../profile/profile.service.js';
import { isValidTimeZone } from '../profile/locale.js';
import { SystemStatusService } from '../system/system-status.service.js';

const REMINDER_POLL_MS = 60_000;
const HEALTH_POLL_MS = 15 * 60_000;
/** First health/briefing/reminder pass shortly after boot instead of waiting a full interval. */
export const INITIAL_CHECK_DELAY_MS = 30_000;
const REMINDER_BATCH = 20;

/**
 * ntfy uses a single topic owned by the admin (no per-user topics yet), so proactive pushes only
 * carry admin users' data: members' reminders are never sent to a phone that is not theirs.
 */
const NOTIFIABLE_USER = { role: 'admin', disabledAt: null } as const;

/**
 * Proactive background jobs (Phase 7):
 * - Due reminder notifications via ntfy (admin users only; persisted `notifiedAt`, at most once)
 * - Homelab health watch (disks, backups, unhealthy containers) with deduplication
 * - Daily morning briefing (admin reminders + HA calendar + homelab status), admin's timezone
 *
 * Read-only + push notifications only (L0/L1). Never executes L2/L3 actions autonomously.
 */
@Injectable()
export class AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationService.name);
  private reminderTimer: NodeJS.Timeout | undefined;
  private healthTimer: NodeJS.Timeout | undefined;
  private initialTimer: NodeJS.Timeout | undefined;
  private reminderCheckRunning = false;

  /** In-memory deduplication (reset on restart). Reminders are deduplicated in the database. */
  private readonly activeWarningKeys = new Set<string>();
  private lastBriefingDate: string | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly systemStatus: SystemStatusService,
    private readonly ntfy: NtfyClient,
    private readonly ha: HomeAssistantClient,
    private readonly gaming: GamingModeStateService,
  ) {}

  onModuleInit(): void {
    if (!this.config.automation.enabled || this.config.nodeEnv === 'test') return;

    this.initialTimer = setTimeout(() => {
      this.runReminderCheck();
      this.runHealthAndBriefing();
    }, INITIAL_CHECK_DELAY_MS);
    this.initialTimer.unref();

    this.reminderTimer = setInterval(() => this.runReminderCheck(), REMINDER_POLL_MS);
    this.reminderTimer.unref();

    this.healthTimer = setInterval(() => this.runHealthAndBriefing(), HEALTH_POLL_MS);
    this.healthTimer.unref();
  }

  onModuleDestroy(): void {
    clearTimeout(this.initialTimer);
    clearInterval(this.reminderTimer);
    clearInterval(this.healthTimer);
  }

  private runReminderCheck(): void {
    // Never overlap two passes (slow ntfy): the same reminder could be sent twice.
    if (this.reminderCheckRunning) return;
    this.reminderCheckRunning = true;
    this.checkDueReminders()
      .catch((err: unknown) =>
        this.logger.warn(`Reminder check failed: ${err instanceof Error ? err.message : 'unknown'}`),
      )
      .finally(() => {
        this.reminderCheckRunning = false;
      });
  }

  private runHealthAndBriefing(): void {
    this.checkHomelabHealth().catch((err: unknown) =>
      this.logger.warn(`Health watch failed: ${err instanceof Error ? err.message : 'unknown'}`),
    );
    this.checkMorningBriefing().catch((err: unknown) =>
      this.logger.warn(`Morning briefing failed: ${err instanceof Error ? err.message : 'unknown'}`),
    );
  }

  /**
   * Sends ntfy notifications for due, not yet notified pending reminders of admin users and
   * persists `notifiedAt` after each successful send. Returns count sent.
   */
  async checkDueReminders(now = new Date()): Promise<number> {
    if (!this.ntfy.configured) return 0;

    // Already-notified rows are excluded by the query, so old overdue reminders cannot starve new ones.
    const due = await this.prisma.reminder.findMany({
      where: { status: 'pending', notifiedAt: null, dueAt: { lte: now }, user: NOTIFIABLE_USER },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: REMINDER_BATCH,
    });

    let sent = 0;
    for (const r of due) {
      const ok = await this.ntfy.sendBestEffort({
        title: `Recordatorio: ${r.title}`,
        message: r.notes ? `${r.notes}\nProgramado para: ${r.dueAt.toISOString()}` : `Programado para: ${r.dueAt.toISOString()}`,
        priority: 4,
        tags: ['bell'],
      });
      if (!ok) continue;
      // Guarded on notifiedAt null and the same dueAt: a reminder rescheduled meanwhile stays eligible.
      await this.prisma.reminder.updateMany({
        where: { id: r.id, notifiedAt: null, dueAt: r.dueAt },
        data: { notifiedAt: new Date() },
      });
      sent++;
    }
    return sent;
  }

  /** Checks homelab status warnings and sends deduplicated ntfy alerts for new warnings. */
  async checkHomelabHealth(): Promise<string[]> {
    if (!this.ntfy.configured) return [];

    const warnings = await this.currentWarnings();
    const currentKeys = new Set(warnings);

    // Clear resolved warnings so future recurrences notify again.
    for (const key of this.activeWarningKeys) {
      if (!currentKeys.has(key)) this.activeWarningKeys.delete(key);
    }

    const newlyFired: string[] = [];
    for (const warning of warnings) {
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

  /**
   * Sends a once-per-day morning summary when the local hour (first admin's profile timezone,
   * fallback DEFAULT_TIMEZONE) matches MORNING_BRIEFING_HOUR. Only admin users' reminders are
   * included because the ntfy topic is shared and owned by the admin.
   */
  async checkMorningBriefing(now = new Date()): Promise<boolean> {
    if (!this.ntfy.configured) return false;

    // With several admins the first one created defines the briefing timezone (single ntfy topic).
    const admin = await this.prisma.user.findFirst({
      where: NOTIFIABLE_USER,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { profile: { select: { timezone: true } } },
    });
    const tz = admin?.profile?.timezone && isValidTimeZone(admin.profile.timezone) ? admin.profile.timezone : DEFAULT_TIMEZONE;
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
    // Some ICU versions render midnight as "24" with hour12: false.
    const hour = Number(getPart('hour')) % 24;

    if (hour !== this.config.automation.morningBriefingHour || this.lastBriefingDate === dateKey) {
      return false;
    }

    const [reminders, warnings] = await Promise.all([
      this.prisma.reminder.findMany({
        where: { status: 'pending', user: NOTIFIABLE_USER },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: 10,
      }),
      this.currentWarnings(),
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
            sections.push(`Próximas 24 h:\n${events.map((e) => `• ${e.summary}`).join('\n')}`);
          }
        }
      } catch {
        // Non-fatal: continue morning briefing without calendar events.
      }
    }

    if (warnings.length > 0) {
      sections.push(`Alertas del servidor (${warnings.length}):\n${warnings.map((w) => `• ${w}`).join('\n')}`);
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

  /**
   * Homelab warnings, minus the "exited" containers that Gaming Mode stops on purpose while it is
   * active (ADR-0017): they are restarted when the session ends, so alerting about them is noise.
   */
  private async currentWarnings(): Promise<string[]> {
    const status = await this.systemStatus.statusFor('admin');
    if (!status.warnings.some(isGamingModePausedWarning)) return status.warnings;
    if (!(await this.gaming.isActive())) return status.warnings;
    return status.warnings.filter((w) => !isGamingModePausedWarning(w));
  }
}
