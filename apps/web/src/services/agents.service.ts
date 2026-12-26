import type { AgentInfo } from '../interfaces';
import { api } from './api';

export function listAgents(options: { signal?: AbortSignal } = {}): Promise<AgentInfo[]> {
  return api.get<AgentInfo[]>('/agents', options);
}
