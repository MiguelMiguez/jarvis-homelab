/** Mirrors apps/api SettingsModule DTOs (non-secret runtime configuration only). */

export interface TaskModelOverrides {
  general?: string | null;
  coding?: string | null;
  research?: string | null;
  homelab?: string | null;
  summary?: string | null;
}

export interface RuntimeSettingsOverrides {
  ollamaDefaultModel: string | null;
  cloudDefaultModel: string | null;
  cloudMonthlyBudgetUsd: number | null;
  morningBriefingHour: number | null;
  taskModels: TaskModelOverrides;
}

export interface EffectiveRuntimeSettings {
  ollamaDefaultModel: string;
  cloudEnabled: boolean;
  cloudDefaultModel: string | null;
  cloudMonthlyBudgetUsd: number | null;
  morningBriefingHour: number;
  taskModels: TaskModelOverrides;
}

export interface RuntimeSettingsResponse {
  overrides: RuntimeSettingsOverrides;
  effective: EffectiveRuntimeSettings;
  updatedAt: string | null;
}

export interface UpdateRuntimeSettingsRequest {
  ollamaDefaultModel?: string | null;
  cloudDefaultModel?: string | null;
  cloudMonthlyBudgetUsd?: number | null;
  morningBriefingHour?: number | null;
  taskModels?: TaskModelOverrides;
}
