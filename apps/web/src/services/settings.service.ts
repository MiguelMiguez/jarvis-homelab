import type { RuntimeSettingsResponse, UpdateRuntimeSettingsRequest } from '../interfaces';
import { api } from './api';

export function getRuntimeSettings(options: { signal?: AbortSignal } = {}): Promise<RuntimeSettingsResponse> {
  return api.get<RuntimeSettingsResponse>('/settings', options);
}

export function updateRuntimeSettings(body: UpdateRuntimeSettingsRequest): Promise<RuntimeSettingsResponse> {
  return api.patch<RuntimeSettingsResponse>('/settings', body);
}
