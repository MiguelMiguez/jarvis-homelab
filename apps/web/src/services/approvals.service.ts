import type { Approval, ApprovalDetail, ApprovalStatus, ApproveRequest, ApproveResult, RejectRequest } from '../interfaces';
import { api } from './api';

/** apps/api ApprovalsController (`/approvals/*`, admin only). */

interface SignalOption {
  signal?: AbortSignal;
}

const approvalPath = (id: string) => `/approvals/${encodeURIComponent(id)}`;

/** Newest first; the API filters by one status (default pending) and does not paginate. */
export function listApprovals(status: ApprovalStatus = 'pending', options: SignalOption = {}): Promise<Approval[]> {
  return api.get<Approval[]>('/approvals', { ...options, query: { status } });
}

/** Includes the signed `confirmation` while pending. */
export function getApproval(id: string, options: SignalOption = {}): Promise<ApprovalDetail> {
  return api.get<ApprovalDetail>(approvalPath(id), options);
}

/**
 * Executes the L2 action. Requires step-up (403 reauthentication_required -> ReauthRequiredError,
 * handled by useReauthFlow), 409 approval_not_pending, 410 approval_expired.
 */
export function approveApproval(id: string, body: ApproveRequest): Promise<ApproveResult> {
  return api.post<ApproveResult>(`${approvalPath(id)}/approve`, body);
}

export function rejectApproval(id: string, body: RejectRequest = {}): Promise<Approval> {
  return api.post<Approval>(`${approvalPath(id)}/reject`, body);
}
