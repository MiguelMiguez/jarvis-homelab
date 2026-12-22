/** Mirrors apps/api/src/tools DTOs and Prisma enums. */

import type { CursorPage } from './pagination.interface';
import type { UserRole } from './auth.interface';

/** L3 does not exist (not representable server-side). */
export type RiskLevel = 'L0' | 'L1' | 'L2';
export type ToolCategory = 'read' | 'write';
export type ToolInvocationStatus = 'pending_approval' | 'rejected' | 'expired' | 'running' | 'succeeded' | 'failed';
export type ToolInvocationSource = 'user' | 'llm';

export interface ToolParametersSchema {
  type?: string;
  properties?: Record<string, Record<string, unknown>>;
  required?: string[];
  [key: string]: unknown;
}

export interface Tool {
  id: string;
  description: string;
  category: ToolCategory;
  riskLevel: RiskLevel;
  requiredRoles: UserRole[];
  /** JSON Schema of the arguments. */
  parameters: ToolParametersSchema;
}

export interface InvokeToolRequest {
  arguments?: Record<string, unknown>;
}

export interface InvokeResult {
  invocationId: string;
  toolId: string;
  status: 'succeeded' | 'pending_approval';
  result?: unknown;
  approvalId?: string;
  expiresAt?: string;
}

export interface ToolInvocation {
  id: string;
  toolId: string;
  riskLevel: RiskLevel;
  source: ToolInvocationSource;
  status: ToolInvocationStatus;
  arguments: unknown;
  result: unknown;
  errorCode: string | null;
  requestedById: string;
  conversationId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type ToolInvocationPage = CursorPage<ToolInvocation>;

export interface ListInvocationsQuery {
  /** 1..200, default 50. */
  limit?: number;
  cursor?: string;
  /** Admin only: every user's invocations. */
  all?: boolean;
}
