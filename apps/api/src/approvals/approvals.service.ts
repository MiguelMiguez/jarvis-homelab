import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Approval, ApprovalStatus, ToolInvocation } from '../generated/prisma/client.js';
import { ToolsService } from '../tools/tools.service.js';
import { ApprovalSigner, type ConfirmationSubject } from './approval-signer.js';
import type { ApprovalDetailDto, ApprovalDto, ApproveDto, ApproveResultDto, RejectDto } from './dto/approvals.dto.js';

const SWEEP_INTERVAL_MS = 60_000;
const LIST_LIMIT = 100;

type ApprovalWithInvocation = Approval & { toolInvocation: ToolInvocation };

function toDto(a: ApprovalWithInvocation): ApprovalDto {
  const i = a.toolInvocation;
  return {
    id: a.id,
    status: a.status,
    expiresAt: a.expiresAt.toISOString(),
    createdAt: a.createdAt.toISOString(),
    decidedById: a.decidedById,
    decidedAt: a.decidedAt?.toISOString() ?? null,
    decisionNote: a.decisionNote,
    invocation: {
      id: i.id,
      toolId: i.toolId,
      riskLevel: i.riskLevel,
      source: i.source,
      status: i.status,
      arguments: i.arguments,
      requestedById: i.requestedById,
      conversationId: i.conversationId,
      createdAt: i.createdAt.toISOString(),
    },
  };
}

function subjectOf(a: ApprovalWithInvocation): ConfirmationSubject {
  return {
    approvalId: a.id,
    invocationId: a.toolInvocationId,
    toolId: a.toolInvocation.toolId,
    arguments: a.toolInvocation.arguments,
    expiresAt: a.expiresAt,
  };
}

const conflict = (message: string) => new ConflictException({ statusCode: 409, code: 'approval_not_pending', message });

/**
 * Human approval of L2 tool invocations (security-model.md). Approving requires: admin role,
 * re-authentication in the last 5 minutes (route guard), CSRF header, and the signed confirmation
 * obtained by reading the approval. State changes are atomic, so an approval executes at most once.
 */
@Injectable()
export class ApprovalsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalsService.name);
  private readonly signer: ApprovalSigner;
  private sweeper: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: ToolsService,
    private readonly audit: AuditService,
    config: AppConfigService,
  ) {
    this.signer = new ApprovalSigner(config.session.secret);
  }

  onModuleInit(): void {
    this.sweeper = setInterval(() => {
      this.expireStale().catch((error: unknown) =>
        this.logger.warn(`Approval sweep failed: ${error instanceof Error ? error.message : 'unknown'}`),
      );
    }, SWEEP_INTERVAL_MS);
    this.sweeper.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.sweeper);
  }

  /** Marks overdue pending approvals (and their invocations) as expired. Returns how many. */
  async expireStale(now = new Date()): Promise<number> {
    const stale = await this.prisma.approval.findMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      select: { id: true, toolInvocationId: true },
    });
    if (stale.length === 0) return 0;

    const [expired] = await this.prisma.$transaction([
      this.prisma.approval.updateMany({
        where: { id: { in: stale.map((s) => s.id) }, status: 'pending' },
        data: { status: 'expired' },
      }),
      this.prisma.toolInvocation.updateMany({
        where: { id: { in: stale.map((s) => s.toolInvocationId) }, status: 'pending_approval' },
        data: { status: 'expired', finishedAt: now },
      }),
    ]);
    for (const s of stale) {
      await this.audit.record({
        actor: { type: 'system' },
        action: 'approval.expire',
        outcome: 'success',
        target: { type: 'approval', id: s.id },
        metadata: { invocationId: s.toolInvocationId },
      });
    }
    return expired.count;
  }

  async list(status: ApprovalStatus = 'pending'): Promise<ApprovalDto[]> {
    await this.expireStale();
    const approvals = await this.prisma.approval.findMany({
      where: { status },
      include: { toolInvocation: true },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
    });
    return approvals.map(toDto);
  }

  async get(id: string): Promise<ApprovalDetailDto> {
    await this.expireStale();
    const approval = await this.load(id);
    return {
      ...toDto(approval),
      confirmation: approval.status === 'pending' ? this.signer.sign(subjectOf(approval)) : null,
    };
  }

  async approve(id: string, dto: ApproveDto, approver: AuthenticatedUser): Promise<ApproveResultDto> {
    const approval = await this.load(id);
    const now = new Date();
    if (approval.status !== 'pending') throw conflict(`Approval is already ${approval.status}`);
    if (approval.expiresAt <= now) {
      await this.expireStale(now);
      throw new GoneException({ statusCode: 410, code: 'approval_expired', message: 'Approval expired' });
    }
    if (!this.signer.verify(subjectOf(approval), dto.confirmation)) {
      await this.audit.record({
        actor: { type: 'user', userId: approver.id },
        action: 'approval.approve',
        outcome: 'denied',
        target: { type: 'approval', id },
        metadata: { reason: 'invalid_confirmation', invocationId: approval.toolInvocationId },
      });
      throw new ForbiddenException({
        statusCode: 403,
        code: 'invalid_confirmation',
        message: 'Confirmation does not match this approval',
      });
    }

    // Atomic transition: concurrent or repeated approvals cannot both win.
    const updated = await this.prisma.approval.updateMany({
      where: { id, status: 'pending', expiresAt: { gt: now } },
      data: { status: 'approved', decidedById: approver.id, decidedAt: now, decisionNote: dto.note ?? null },
    });
    if (updated.count !== 1) throw conflict('Approval was decided concurrently');

    try {
      await this.audit.record({
        actor: { type: 'user', userId: approver.id },
        action: 'approval.approve',
        outcome: 'success',
        target: { type: 'approval', id },
        metadata: {
          invocationId: approval.toolInvocationId,
          toolId: approval.toolInvocation.toolId,
          requestedById: approval.toolInvocation.requestedById,
          source: approval.toolInvocation.source,
        },
      });
    } catch (error) {
      // Fail closed: an approval that could not be audited is never executed.
      await this.prisma.toolInvocation.update({
        where: { id: approval.toolInvocationId },
        data: { status: 'failed', errorCode: 'audit_failed', finishedAt: new Date() },
      });
      throw error;
    }

    const outcome = await this.tools.executeApproved(approval.toolInvocationId, approver);
    return {
      approval: toDto(await this.load(id)),
      result: outcome.status === 'succeeded' ? outcome.result : undefined,
    };
  }

  async reject(id: string, dto: RejectDto, user: AuthenticatedUser): Promise<ApprovalDto> {
    const approval = await this.load(id);
    const now = new Date();
    if (approval.status !== 'pending') throw conflict(`Approval is already ${approval.status}`);
    if (approval.expiresAt <= now) {
      await this.expireStale(now);
      throw new GoneException({ statusCode: 410, code: 'approval_expired', message: 'Approval expired' });
    }

    const [updated] = await this.prisma.$transaction([
      this.prisma.approval.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'rejected', decidedById: user.id, decidedAt: now, decisionNote: dto.note ?? null },
      }),
      this.prisma.toolInvocation.updateMany({
        where: { id: approval.toolInvocationId, status: 'pending_approval' },
        data: { status: 'rejected', finishedAt: now },
      }),
    ]);
    if (updated.count !== 1) throw conflict('Approval was decided concurrently');

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'approval.reject',
      outcome: 'success',
      target: { type: 'approval', id },
      metadata: { invocationId: approval.toolInvocationId, toolId: approval.toolInvocation.toolId },
    });
    return toDto(await this.load(id));
  }

  private async load(id: string): Promise<ApprovalWithInvocation> {
    const approval = await this.prisma.approval.findUnique({ where: { id }, include: { toolInvocation: true } });
    if (!approval) throw new NotFoundException('Approval not found');
    return approval;
  }
}
