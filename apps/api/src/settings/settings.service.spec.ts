import { vi } from 'vitest';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { CloudLlmProvider } from '../ai/providers/cloud-llm.provider.js';
import { SETTING_KEYS, SettingsService } from './settings.service.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'admin',
  displayName: 'Admin',
  role: 'admin',
};

function makeDeps(rows: { key: string; value: unknown; updatedAt: Date }[] = []) {
  const store = new Map(rows.map((r) => [r.key, r]));
  const prisma = {
    setting: {
      findMany: vi.fn(async () => [...store.values()]),
      upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { key: string; value: unknown } }) => {
        const entry = { key: where.key, value: create.value, updatedAt: new Date('2026-12-26T12:00:00Z') };
        store.set(where.key, entry);
        return entry;
      }),
      deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => {
        const existed = store.delete(where.key);
        return { count: existed ? 1 : 0 };
      }),
    },
  };
  const config = {
    ai: {
      ollama: { defaultModel: 'qwen3:8b' },
      cloud: { defaultModel: 'gpt-4o-mini', monthlyBudgetUsd: 5 },
    },
    automation: { morningBriefingHour: 8 },
  };
  const audit = { record: vi.fn(async () => ({})) };
  const service = new SettingsService(prisma as never, config as never, audit as never);
  return { service, prisma, audit, store };
}

describe('SettingsService', () => {
  it('returns .env defaults when no DB overrides exist', async () => {
    const { service } = makeDeps();
    const res = await service.getSettings();
    expect(res.effective).toMatchObject({
      ollamaDefaultModel: 'qwen3:8b',
      cloudEnabled: true,
      cloudDefaultModel: 'gpt-4o-mini',
      cloudMonthlyBudgetUsd: 5,
      morningBriefingHour: 8,
    });
    expect(res.updatedAt).toBeNull();
  });

  it('persists overrides, invalidates cache, audits changes and reverts keys on null', async () => {
    const { service, prisma, audit } = makeDeps();

    const updated = await service.updateSettings(ADMIN, {
      ollamaDefaultModel: 'qwen2.5:7b',
      cloudMonthlyBudgetUsd: 12,
      morningBriefingHour: 9,
      taskModels: { summary: 'qwen2.5:7b' },
    });
    expect(updated.effective.ollamaDefaultModel).toBe('qwen2.5:7b');
    expect(updated.effective.cloudMonthlyBudgetUsd).toBe(12);
    expect(updated.effective.morningBriefingHour).toBe(9);
    expect(updated.effective.taskModels.summary).toBe('qwen2.5:7b');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'settings.update',
        metadata: {
          keys: [
            SETTING_KEYS.ollamaDefaultModel,
            SETTING_KEYS.cloudMonthlyBudgetUsd,
            SETTING_KEYS.morningBriefingHour,
            SETTING_KEYS.taskModels,
          ],
        },
      }),
    );

    const callsAfterFirst = prisma.setting.findMany.mock.calls.length;
    expect(await service.getEffectiveMorningBriefingHour()).toBe(9);
    expect(await service.getTaskModelOverride('summary')).toBe('qwen2.5:7b');
    // Second read hits cache
    expect(prisma.setting.findMany.mock.calls.length).toBe(callsAfterFirst);

    const reverted = await service.updateSettings(ADMIN, {
      ollamaDefaultModel: null,
      taskModels: { summary: null },
    });
    expect(reverted.effective.ollamaDefaultModel).toBe('qwen3:8b');
    expect(reverted.effective.taskModels.summary).toBeNull();
  });

  it('degrades gracefully to .env defaults when database read fails', async () => {
    const { service, prisma } = makeDeps();
    prisma.setting.findMany.mockRejectedValueOnce(new Error('db down'));
    const res = await service.getSettings();
    expect(res.effective.ollamaDefaultModel).toBe('qwen3:8b');
  });

  it('resolves effective model and budget for cloud providers', async () => {
    const { service } = makeDeps([
      { key: SETTING_KEYS.cloudDefaultModel, value: 'gpt-4o', updatedAt: new Date() },
      { key: SETTING_KEYS.cloudMonthlyBudgetUsd, value: 20, updatedAt: new Date() },
    ]);
    const cloud = Object.create(CloudLlmProvider.prototype) as CloudLlmProvider;
    Object.defineProperties(cloud, {
      id: { value: 'openai' },
      defaultModel: { value: 'gpt-4o-mini' },
      monthlyBudgetUsd: { value: 5 },
    });

    expect(await service.getEffectiveDefaultModel(cloud)).toBe('gpt-4o');
    expect(await service.getEffectiveCloudBudgetUsd(cloud)).toBe(20);
  });
});
