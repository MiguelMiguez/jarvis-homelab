export type AutomationActionType =
  | 'notify_digest'
  | 'notify_message'
  | 'homelab_health_report'
  | 'endpoints_health_report'
  | 'productivity_agenda'
  | 'assistant_prompt';

export type AutomationRunStatus = 'succeeded' | 'failed' | 'skipped_quiet_hours';

export interface AutomationItem {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  scheduleHour: number;
  scheduleMinute: number;
  daysOfWeek: number[];
  actionType: AutomationActionType;
  actionConfig: Record<string, unknown>;
  respectQuietHours: boolean;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAutomationRequest {
  name: string;
  description?: string;
  enabled?: boolean;
  scheduleHour: number;
  scheduleMinute?: number;
  daysOfWeek?: number[];
  actionType: AutomationActionType;
  actionConfig?: Record<string, unknown>;
  respectQuietHours?: boolean;
}

export interface UpdateAutomationRequest {
  name?: string;
  description?: string;
  enabled?: boolean;
  scheduleHour?: number;
  scheduleMinute?: number;
  actionType?: AutomationActionType;
  actionConfig?: Record<string, unknown>;
  respectQuietHours?: boolean;
}

export interface AutomationRunItem {
  id: string;
  automationId: string;
  status: AutomationRunStatus;
  trigger: string;
  summary: string;
  startedAt: string;
  finishedAt: string;
}
