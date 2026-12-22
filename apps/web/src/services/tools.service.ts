import type { InvokeResult, ListInvocationsQuery, Tool, ToolInvocation, ToolInvocationPage } from '../interfaces';
import { api } from './api';

/** apps/api ToolsController (`/tools/*`). The catalog is already filtered by the caller's role. */

interface SignalOption {
  signal?: AbortSignal;
}

export function listTools(options: SignalOption = {}): Promise<Tool[]> {
  return api.get<Tool[]>('/tools', options);
}

export function listInvocations(query: ListInvocationsQuery = {}, options: SignalOption = {}): Promise<ToolInvocationPage> {
  return api.get<ToolInvocationPage>('/tools/invocations', {
    ...options,
    query: { limit: query.limit, cursor: query.cursor, all: query.all || undefined },
  });
}

export function getInvocation(id: string, options: SignalOption = {}): Promise<ToolInvocation> {
  return api.get<ToolInvocation>(`/tools/invocations/${encodeURIComponent(id)}`, options);
}

/** L0/L1 run immediately; L2 are stored as pending_approval (HTTP 202) and never run here. */
export function invokeTool(toolId: string, args: Record<string, unknown>): Promise<InvokeResult> {
  return api.post<InvokeResult>(`/tools/${encodeURIComponent(toolId)}/invoke`, { arguments: args });
}
