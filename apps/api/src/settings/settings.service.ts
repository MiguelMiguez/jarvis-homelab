import { Injectable, Logger } from '@nestjs/common';
import type { LlmProvider } from '../ai/llm.types.js';
import { CloudLlmProvider } from '../ai/providers/cloud-llm.provider.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  MODEL_NAME_REGEX,
  TASK_MODEL_KEYS,
  type RuntimeSettingsOverridesDto,
  type SettingsResponseDto,
  type TaskModelKey,
  type TaskModelOverridesDto,
  type UpdateSettingsDto,
} from './dto/settings.dto.js';

export const SETTING_KEYS = {
  ollamaDefaultModel: 'ai.ollama_default_model',
  cloudDefaultModel: 'ai.cloud_default_model',
  cloudMonthlyBudgetUsd: 'ai.cloud_monthly_budget_usd',
  taskModels: 'ai.task_models',
  morningBriefingHour: 'automation.morning_briefing_hour',
} as const;

const CACHE_TTL_MS = 30_000;

interface CachedSnapshot {
  loadedAt: number;
  overrides: RuntimeSettingsOverridesDto;
  updatedAt: string | null;
}

function emptyTaskModels(): TaskModelOverridesDto {
  return { general: null, coding: null, research: null, homelab: null, summary: null };
}

function parseModelString(raw: unknown): string | null {
  return typeof raw === 'string' && MODEL_NAME_REGEX.test(raw) ? raw : null;
}

function parseTaskModels(raw: unknown): TaskModelOverridesDto {
  const result = emptyTaskModels();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const record = raw as Record<string, unknown>;
  for (const key of TASK_MODEL_KEYS) {
    result[key] = parseModelString(record[key]);
  }
  return result;
}

function parseBudget(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1_000 ? raw : null;
}

function parseHour(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 23 ? raw : null;
}

function emptyOverrides(): RuntimeSettingsOverridesDto {
  return {
    ollamaDefaultModel: null,
    cloudDefaultModel: null,
    cloudMonthlyBudgetUsd: null,
    morningBriefingHour: null,
    taskModels: emptyTaskModels(),
  };
}

/**
 * Runtime non-secret configuration persisted in PostgreSQL (`settings` table).
 * Falls back cleanly to `.env` defaults (`AppConfigService`) if a key is unset or the DB is unavailable.
 * API keys and credentials are NEVER stored here.
 */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private cache: CachedSnapshot | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  invalidateCache(): void {
    this.cache = null;
  }

  async getSettings(): Promise<SettingsResponseDto> {
    const snapshot = await this.loadSnapshot();
    const { overrides } = snapshot;
    const cloud = this.config.ai.cloud;
    return {
      overrides,
      effective: {
        ollamaDefaultModel: overrides.ollamaDefaultModel ?? this.config.ai.ollama.defaultModel,
        cloudEnabled: cloud !== null,
        cloudDefaultModel: cloud ? (overrides.cloudDefaultModel ?? cloud.defaultModel) : null,
        cloudMonthlyBudgetUsd: cloud ? (overrides.cloudMonthlyBudgetUsd ?? cloud.monthlyBudgetUsd) : null,
        morningBriefingHour: overrides.morningBriefingHour ?? this.config.automation.morningBriefingHour,
        taskModels: { ...overrides.taskModels },
      },
      updatedAt: snapshot.updatedAt,
    };
  }

  async updateSettings(user: AuthenticatedUser, dto: UpdateSettingsDto): Promise<SettingsResponseDto> {
    const changedKeys: string[] = [];
    const current = await this.loadSnapshot();

    const applyScalar = async (key: string, value: Prisma.InputJsonValue | null | undefined) => {
      if (value === undefined) return;
      changedKeys.push(key);
      if (value === null) {
        await this.prisma.setting.deleteMany({ where: { key } });
      } else {
        await this.prisma.setting.upsert({
          where: { key },
          create: { key, value, updatedById: user.id },
          update: { value, updatedById: user.id },
        });
      }
    };

    await applyScalar(SETTING_KEYS.ollamaDefaultModel, dto.ollamaDefaultModel);
    await applyScalar(SETTING_KEYS.cloudDefaultModel, dto.cloudDefaultModel);
    await applyScalar(SETTING_KEYS.cloudMonthlyBudgetUsd, dto.cloudMonthlyBudgetUsd);
    await applyScalar(SETTING_KEYS.morningBriefingHour, dto.morningBriefingHour);

    if (dto.taskModels !== undefined) {
      const merged: TaskModelOverridesDto = { ...current.overrides.taskModels };
      let anyTaskField = false;
      for (const task of TASK_MODEL_KEYS) {
        const value = dto.taskModels[task];
        if (value !== undefined) {
          merged[task] = value;
          anyTaskField = true;
        }
      }
      if (anyTaskField) {
        changedKeys.push(SETTING_KEYS.taskModels);
        const hasAny = TASK_MODEL_KEYS.some((task) => merged[task] !== null);
        if (!hasAny) {
          await this.prisma.setting.deleteMany({ where: { key: SETTING_KEYS.taskModels } });
        } else {
          await this.prisma.setting.upsert({
            where: { key: SETTING_KEYS.taskModels },
            create: { key: SETTING_KEYS.taskModels, value: merged as unknown as Prisma.InputJsonValue, updatedById: user.id },
            update: { value: merged as unknown as Prisma.InputJsonValue, updatedById: user.id },
          });
        }
      }
    }

    this.invalidateCache();

    if (changedKeys.length > 0) {
      await this.audit.record({
        actor: { type: 'user', userId: user.id },
        action: 'settings.update',
        outcome: 'success',
        target: { type: 'settings', id: 'runtime' },
        metadata: { keys: changedKeys },
      });
    }

    return this.getSettings();
  }

  async getEffectiveDefaultModel(provider: LlmProvider): Promise<string> {
    const { overrides } = await this.loadSnapshot();
    if (provider.id === 'ollama') return overrides.ollamaDefaultModel ?? provider.defaultModel;
    if (provider instanceof CloudLlmProvider) return overrides.cloudDefaultModel ?? provider.defaultModel;
    return provider.defaultModel;
  }

  async getEffectiveCloudBudgetUsd(provider: CloudLlmProvider): Promise<number> {
    const { overrides } = await this.loadSnapshot();
    return overrides.cloudMonthlyBudgetUsd ?? provider.monthlyBudgetUsd;
  }

  async getEffectiveMorningBriefingHour(): Promise<number> {
    const { overrides } = await this.loadSnapshot();
    return overrides.morningBriefingHour ?? this.config.automation.morningBriefingHour;
  }

  async getTaskModelOverride(task: TaskModelKey): Promise<string | null> {
    const { overrides } = await this.loadSnapshot();
    return overrides.taskModels[task] ?? null;
  }

  private async loadSnapshot(): Promise<CachedSnapshot> {
    if (this.cache && Date.now() - this.cache.loadedAt < CACHE_TTL_MS) {
      return this.cache;
    }
    try {
      const keys = Object.values(SETTING_KEYS);
      const rows = await this.prisma.setting.findMany({
        where: { key: { in: keys } },
      });
      const overrides = emptyOverrides();
      let latestUpdatedAt: Date | null = null;
      for (const row of rows) {
        if (!latestUpdatedAt || row.updatedAt > latestUpdatedAt) latestUpdatedAt = row.updatedAt;
        switch (row.key) {
          case SETTING_KEYS.ollamaDefaultModel:
            overrides.ollamaDefaultModel = parseModelString(row.value);
            break;
          case SETTING_KEYS.cloudDefaultModel:
            overrides.cloudDefaultModel = parseModelString(row.value);
            break;
          case SETTING_KEYS.cloudMonthlyBudgetUsd:
            overrides.cloudMonthlyBudgetUsd = parseBudget(row.value);
            break;
          case SETTING_KEYS.morningBriefingHour:
            overrides.morningBriefingHour = parseHour(row.value);
            break;
          case SETTING_KEYS.taskModels:
            overrides.taskModels = parseTaskModels(row.value);
            break;
          default:
            break;
        }
      }
      const snapshot: CachedSnapshot = {
        loadedAt: Date.now(),
        overrides,
        updatedAt: latestUpdatedAt ? latestUpdatedAt.toISOString() : null,
      };
      this.cache = snapshot;
      return snapshot;
    } catch (error) {
      this.logger.warn(`Failed to load runtime settings; using env defaults (${error instanceof Error ? error.name : 'unknown'})`);
      return { loadedAt: Date.now(), overrides: emptyOverrides(), updatedAt: null };
    }
  }
}
