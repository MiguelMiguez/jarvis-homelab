/** Mirrors apps/api/src/approvals/dto/approvals.dto.ts. */

import type { RiskLevel, ToolInvocationSource, ToolInvocationStatus } from './tools.interface';

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Max length of approve/reject notes. */
export const APPROVAL_NOTE_MAX_LENGTH = 500;

export interface ApprovalInvocation {
  id: string;
  toolId: string;
  riskLevel: RiskLevel;
  /** llm = proposed by a model. */
  source: ToolInvocationSource;
  status: ToolInvocationStatus;
  arguments: unknown;
  requestedById: string;
  conversationId: string | null;
  createdAt: string;
}

export interface Approval {
  id: string;
  status: ApprovalStatus;
  expiresAt: string;
  createdAt: string;
  decidedById: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  invocation: ApprovalInvocation;
}

export interface ApprovalDetail extends Approval {
  /** Signed confirmation required to approve; only while pending. */
  confirmation: string | null;
}

export interface ApproveRequest {
  confirmation: string;
  note?: string;
}

export interface RejectRequest {
  note?: string;
}

export interface ApproveResult {
  approval: Approval;
  result?: unknown;
}
