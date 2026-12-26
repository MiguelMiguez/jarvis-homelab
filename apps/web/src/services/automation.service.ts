import type {
  AutomationItem,
  AutomationRunItem,
  CreateAutomationRequest,
  UpdateAutomationRequest,
} from '../interfaces';
import { api } from './api';

export function listAutomations(options: { signal?: AbortSignal } = {}): Promise<AutomationItem[]> {
  return api.get<AutomationItem[]>('/automations', options);
}

export function createAutomation(body: CreateAutomationRequest): Promise<AutomationItem> {
  return api.post<AutomationItem>('/automations', body);
}

export function updateAutomation(id: string, body: UpdateAutomationRequest): Promise<AutomationItem> {
  return api.patch<AutomationItem>(`/automations/${encodeURIComponent(id)}`, body);
}

export function deleteAutomation(id: string): Promise<void> {
  return api.delete<void>(`/automations/${encodeURIComponent(id)}`);
}

export function runAutomationNow(id: string): Promise<AutomationRunItem> {
  return api.post<AutomationRunItem>(`/automations/${encodeURIComponent(id)}/run`, {});
}

export function listAutomationRuns(id: string, options: { signal?: AbortSignal } = {}): Promise<AutomationRunItem[]> {
  return api.get<AutomationRunItem[]>(`/automations/${encodeURIComponent(id)}/runs`, options);
}
