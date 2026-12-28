import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Automation, AutomationRun, Prisma } from '../generated/prisma/client.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';
import { ProductivityService } from '../productivity/productivity.service.js';
import type { ChangeOrigin } from '../profile/profile.service.js';
import { EndpointsHealthService } from '../system/endpoints-health.service.js';
import { SystemStatusService } from '../system/system-status.service.js';
import { AutomationWorkflowService } from './automation-workflow.service.js';
import type {
  AutomationActionTypeValue,
  AutomationDto,
  AutomationRunDto,
  AutomationRunStatusValue,
  CreateAutomationDto,
  UpdateAutomationDto,
} from './dto/automation.dto.js';
import { getLocalClock, isWithinQuietHours } from './quiet-hours.js';

export const MAX_AUTOMATIONS_PER_USER = 30;
export const MAX_RUNS_RETURNED = 50;

type SanitizedActionConfig = Record<string, string | number | boolean>;

function sanitizeActionConfig(raw?: Record<string, unknown>): SanitizedActionConfig {
  if (!raw || typeof raw !== 'object') return {};
  const clean: SanitizedActionConfig = {};
  if (typeof raw.title === 'string' && raw.title.trim()) {
    clean.title = raw.title.trim().slice(0, 120);
  }
  if (typeof raw.message === 'string' && raw.message.trim()) {
    clean.message = raw.message.trim().slice(0, 1000);
  }
  if (typeof raw.prompt === 'string' && raw.prompt.trim()) {
    clean.prompt = raw.prompt.trim().slice(0, 1500);
  }
  if (typeof raw.notifyOnComplete === 'boolean') {
    clean.notifyOnComplete = raw.notifyOnComplete;
  }
  if (typeof raw.days === 'number' && Number.isFinite(raw.days)) {
    clean.days = Math.min(30, Math.max(1, Math.trunc(raw.days)));
  }
  return clean;
}

function assertValidActionConfig(actionType: AutomationActionTypeValue, config: SanitizedActionConfig): void {
  if (actionType === 'assistant_prompt') {
    if (typeof config.prompt !== 'string' || config.prompt.length < 5) {
      throw new BadRequestException('assistant_prompt requires actionConfig.prompt (at least 5 characters)');
    }
  }
}

function normalizeDays(days?: readonly number[]): number[] {
  if (!days || days.length === 0) return [0, 1, 2, 3, 4, 5, 6];
  return [...new Set(days.map((d) => Math.trunc(d)).filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b);
}

function toAutomationDto(a: Automation): AutomationDto {
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    enabled: a.enabled,
    scheduleHour: a.scheduleHour,
    scheduleMinute: a.scheduleMinute,
    daysOfWeek: a.daysOfWeek,
    actionType: a.actionType,
    actionConfig: (a.actionConfig && typeof a.actionConfig === 'object' ? a.actionConfig : {}) as Record<string, unknown>,
    respectQuietHours: a.respectQuietHours,
    lastRunAt: a.lastRunAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

function toRunDto(r: AutomationRun): AutomationRunDto {
  return {
    id: r.id,
    automationId: r.automationId,
    status: r.status,
    trigger: r.trigger,
    summary: r.summary,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt.toISOString(),
  };
}

/**
 * User-configurable scheduled automations (Stage 6).
 * Security invariant: strictly executes safe L0/L1 catalog actions (notifications, reports, agenda).
 * Never executes L2/L3 host actions, shell commands, or arbitrary service calls.
 */
@Injectable()
export class UserAutomationsService {
  private readonly logger = new Logger(UserAutomationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ntfy: NtfyClient,
    private readonly systemStatus: SystemStatusService,
    private readonly endpointsHealth: EndpointsHealthService,
    private readonly productivity: ProductivityService,
    @Optional() private readonly workflow?: AutomationWorkflowService,
  ) {}

  async list(user: AuthenticatedUser): Promise<AutomationDto[]> {
    const rows = await this.prisma.automation.findMany({
      where: { userId: user.id },
      orderBy: [{ scheduleHour: 'asc' }, { scheduleMinute: 'asc' }, { createdAt: 'desc' }],
    });
    return rows.map(toAutomationDto);
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateAutomationDto,
    origin: ChangeOrigin = 'user',
  ): Promise<AutomationDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Automation name cannot be empty');

    const count = await this.prisma.automation.count({ where: { userId: user.id } });
    if (count >= MAX_AUTOMATIONS_PER_USER) {
      throw new BadRequestException(`Automation limit reached (${MAX_AUTOMATIONS_PER_USER})`);
    }

    const daysOfWeek = normalizeDays(dto.daysOfWeek);
    if (daysOfWeek.length === 0) throw new BadRequestException('At least one day of week is required');

    const actionConfig = sanitizeActionConfig(dto.actionConfig);
    assertValidActionConfig(dto.actionType, actionConfig);

    const created = await this.prisma.automation.create({
      data: {
        userId: user.id,
        name,
        description: dto.description?.trim() ?? '',
        enabled: dto.enabled ?? true,
        scheduleHour: dto.scheduleHour,
        scheduleMinute: dto.scheduleMinute ?? 0,
        daysOfWeek,
        actionType: dto.actionType,
        actionConfig: actionConfig as Prisma.InputJsonObject,
        respectQuietHours: dto.respectQuietHours ?? true,
      },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'automation.create',
      outcome: 'success',
      target: { type: 'automation', id: created.id },
      metadata: { actionType: created.actionType, via: origin },
    });
    return toAutomationDto(created);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateAutomationDto,
    origin: ChangeOrigin = 'user',
  ): Promise<AutomationDto> {
    const existing = await this.prisma.automation.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Automation not found');

    const name = dto.name !== undefined ? dto.name.trim() : existing.name;
    if (!name) throw new BadRequestException('Automation name cannot be empty');
    const daysOfWeek = dto.daysOfWeek !== undefined ? normalizeDays(dto.daysOfWeek) : undefined;
    if (daysOfWeek && daysOfWeek.length === 0) {
      throw new BadRequestException('At least one day of week is required');
    }

    const effectiveActionType = dto.actionType ?? existing.actionType;
    const effectiveConfig =
      dto.actionConfig !== undefined
        ? sanitizeActionConfig(dto.actionConfig)
        : sanitizeActionConfig(
            (existing.actionConfig && typeof existing.actionConfig === 'object'
              ? existing.actionConfig
              : {}) as Record<string, unknown>,
          );
    assertValidActionConfig(effectiveActionType, effectiveConfig);

    const updated = await this.prisma.automation.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name }),
        ...(dto.description !== undefined && { description: dto.description.trim() }),
        ...(dto.enabled !== undefined && { enabled: dto.enabled }),
        ...(dto.scheduleHour !== undefined && { scheduleHour: dto.scheduleHour }),
        ...(dto.scheduleMinute !== undefined && { scheduleMinute: dto.scheduleMinute }),
        ...(daysOfWeek !== undefined && { daysOfWeek }),
        ...(dto.actionType !== undefined && { actionType: dto.actionType }),
        ...(dto.actionConfig !== undefined && {
          actionConfig: effectiveConfig as Prisma.InputJsonObject,
        }),
        ...(dto.respectQuietHours !== undefined && { respectQuietHours: dto.respectQuietHours }),
      },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'automation.update',
      outcome: 'success',
      target: { type: 'automation', id },
      metadata: { enabled: updated.enabled, via: origin },
    });
    return toAutomationDto(updated);
  }

  async remove(user: AuthenticatedUser, id: string, origin: ChangeOrigin = 'user'): Promise<void> {
    const deleted = await this.prisma.automation.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count !== 1) throw new NotFoundException('Automation not found');
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'automation.delete',
      outcome: 'success',
      target: { type: 'automation', id },
      metadata: { via: origin },
    });
  }

  async listRuns(user: AuthenticatedUser, id: string): Promise<AutomationRunDto[]> {
    const existing = await this.prisma.automation.findFirst({ where: { id, userId: user.id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Automation not found');

    const rows = await this.prisma.automationRun.findMany({
      where: { automationId: id, userId: user.id },
      orderBy: [{ startedAt: 'desc' }],
      take: MAX_RUNS_RETURNED,
    });
    return rows.map(toRunDto);
  }

  async runById(
    user: AuthenticatedUser,
    id: string,
    trigger: 'manual' | 'schedule' = 'manual',
    now = new Date(),
  ): Promise<AutomationRunDto> {
    const automation = await this.prisma.automation.findFirst({ where: { id, userId: user.id } });
    if (!automation) throw new NotFoundException('Automation not found');

    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: user.id },
      select: { timezone: true, ntfyTopic: true, quietHoursStart: true, quietHoursEnd: true },
    });

    const clock = getLocalClock(now, profile?.timezone);
    if (
      trigger === 'schedule' &&
      automation.respectQuietHours &&
      isWithinQuietHours(clock.hour, profile?.quietHoursStart, profile?.quietHoursEnd)
    ) {
      return this.recordRun(automation, user.id, 'skipped_quiet_hours', trigger, 'Omitida por horario silencioso.', now);
    }

    const config = sanitizeActionConfig(
      (automation.actionConfig && typeof automation.actionConfig === 'object'
        ? automation.actionConfig
        : {}) as Record<string, unknown>,
    );

    const needsNtfyTopic = automation.actionType !== 'assistant_prompt' || config.notifyOnComplete !== false;
    const targetTopic = profile?.ntfyTopic ?? (user.role === 'admin' ? undefined : null);
    if (needsNtfyTopic && targetTopic === null) {
      return this.recordRun(
        automation,
        user.id,
        'failed',
        trigger,
        'Configurá un tópico ntfy personal en Mi perfil para recibir notificaciones.',
        now,
      );
    }

    try {
      const summary = await this.executeAction(user, automation, config, targetTopic, now);
      await this.audit.record({
        actor: { type: 'user', userId: user.id },
        action: 'automation.run',
        outcome: 'success',
        target: { type: 'automation', id: automation.id },
        metadata: { actionType: automation.actionType, trigger },
      });
      return this.recordRun(automation, user.id, 'succeeded', trigger, summary, now);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error ejecutando automatización';
      return this.recordRun(automation, user.id, 'failed', trigger, msg.slice(0, 950), now);
    }
  }

  async tickScheduledAutomations(now = new Date()): Promise<number> {
    const candidates = await this.prisma.automation.findMany({
      where: { enabled: true, user: { disabledAt: null } },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            role: true,
            profile: { select: { timezone: true } },
          },
        },
      },
    });

    let executed = 0;
    for (const automation of candidates) {
      const tz = automation.user.profile?.timezone;
      const clock = getLocalClock(now, tz);
      if (!automation.daysOfWeek.includes(clock.dayOfWeek)) continue;
      if (automation.scheduleHour !== clock.hour || automation.scheduleMinute !== clock.minute) continue;
      if (automation.lastRunAt && getLocalClock(automation.lastRunAt, tz).minuteKey === clock.minuteKey) continue;

      const user: AuthenticatedUser = {
        id: automation.user.id,
        username: automation.user.username,
        displayName: automation.user.displayName,
        role: automation.user.role,
      };
      try {
        await this.runById(user, automation.id, 'schedule', now);
        executed += 1;
      } catch (err) {
        this.logger.warn(`Scheduled automation ${automation.id} failed: ${err instanceof Error ? err.name : 'unknown'}`);
      }
    }
    return executed;
  }

  private async executeAction(
    user: AuthenticatedUser,
    automation: Automation,
    config: SanitizedActionConfig,
    topic: string | null | undefined,
    now: Date,
  ): Promise<string> {
    const title = typeof config.title === 'string' ? config.title : automation.name;
    const ntfyTopic = topic ?? undefined;

    switch (automation.actionType) {
      case 'notify_message': {
        const message = typeof config.message === 'string' ? config.message : automation.description || automation.name;
        const sent = await this.ntfy.sendBestEffort({ title, message, topic: ntfyTopic, priority: 3, tags: ['zap'] });
        if (!sent) throw new Error('ntfy no disponible o no configurado');
        return `Notificación enviada: ${message.slice(0, 120)}`;
      }
      case 'homelab_health_report': {
        const status = await this.systemStatus.statusFor(user.role, now.getTime());
        const message =
          status.warnings.length > 0
            ? `Estado: degradado (${status.warnings.length} avisos)\n${status.warnings.slice(0, 8).map((w) => `• ${w}`).join('\n')}`
            : 'Estado del homelab: todos los sistemas operativos.';
        await this.ntfy.sendBestEffort({
          title,
          message,
          topic: ntfyTopic,
          priority: status.warnings.length > 0 ? 4 : 3,
          tags: ['server'],
        });
        return `Reporte enviado (${status.warnings.length} avisos)`;
      }
      case 'endpoints_health_report': {
        const report = await this.endpointsHealth.checkAll(now);
        const down = report.items.filter((i) => i.configured && i.status === 'down').map((i) => i.name);
        const message =
          down.length > 0
            ? `${report.healthyCount}/${report.totalConfigured} operativos. Caídos: ${down.join(', ')}`
            : `Todos los servicios configurados operativos (${report.healthyCount}/${report.totalConfigured}).`;
        await this.ntfy.sendBestEffort({
          title,
          message,
          topic: ntfyTopic,
          priority: down.length > 0 ? 4 : 3,
          tags: ['pulse'],
        });
        return message;
      }
      case 'productivity_agenda':
      case 'notify_digest': {
        const days = typeof config.days === 'number' ? config.days : 1;
        const agenda = await this.productivity.getAgenda(user, days, now);
        const lines = [
          `Tareas vencidas: ${agenda.overdueTasks.length}`,
          `Próximas/prioritarias: ${agenda.upcomingTasks.length}`,
          `Recordatorios: ${agenda.pendingReminders.length}`,
        ];
        if (agenda.calendarAvailable) lines.push(`Eventos calendario: ${agenda.calendarEvents.length}`);
        if (automation.actionType === 'notify_digest' && user.role === 'admin') {
          const status = await this.systemStatus.statusFor('admin', now.getTime());
          lines.push(`Servidor: ${status.warnings.length === 0 ? 'saludable' : `${status.warnings.length} aviso(s)`}`);
        }
        const message = lines.join('\n');
        await this.ntfy.sendBestEffort({ title, message, topic: ntfyTopic, priority: 3, tags: ['clipboard'] });
        return lines.join(' · ');
      }
      case 'assistant_prompt': {
        if (!this.workflow) {
          throw new Error('Ejecutor de flujos IA no disponible en esta instancia.');
        }
        if (typeof config.prompt !== 'string' || config.prompt.length < 5) {
          throw new Error('Falta actionConfig.prompt para el flujo IA.');
        }
        const result = await this.workflow.run(user, config.prompt, now);
        if (config.notifyOnComplete !== false && topic !== null && !result.toolsExecuted.includes('notify.send')) {
          await this.ntfy.sendBestEffort({
            title,
            message: result.summary.slice(0, 900),
            topic: ntfyTopic,
            priority: 3,
            tags: ['robot'],
          });
        }
        return result.summary.slice(0, 950);
      }
    }
  }

  private async recordRun(
    automation: Automation,
    userId: string,
    status: AutomationRunStatusValue,
    trigger: string,
    summary: string,
    startedAt: Date,
  ): Promise<AutomationRunDto> {
    const finishedAt = new Date();
    const [run] = await Promise.all([
      this.prisma.automationRun.create({
        data: {
          automationId: automation.id,
          userId,
          status,
          trigger,
          summary: summary.slice(0, 1000),
          startedAt,
          finishedAt,
        },
      }),
      this.prisma.automation.update({
        where: { id: automation.id },
        data: { lastRunAt: startedAt },
      }),
    ]);
    return toRunDto(run);
  }
}
