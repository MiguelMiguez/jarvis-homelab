import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { instanceToPlain, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ProviderLocality } from '../ai/llm.types.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { FixedWindowLimiter } from '../common/fixed-window-limiter.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma, ToolInvocation, ToolInvocationSource } from '../generated/prisma/client.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';
import { ToolError } from './tool-error.js';
import { ToolRegistry } from './tool-registry.js';
import {
  DEFAULT_TOOL_TIMEOUT_MS,
  MAX_TOOL_RESULT_BYTES,
  type ToolDefinition,
} from './tool.types.js';

export const TOOL_CALLS_PER_MINUTE = 60;
const FORBIDDEN_ARGUMENT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Paths of prototype-related keys anywhere in a JSON value (arguments are small; depth is bounded). */
export function forbiddenKeyPaths(value: unknown, prefix = '', depth = 0): string[] {
  if (depth > 8 || value === null || typeof value !== 'object') return [];
  const out: string[] = [];
  for (const key of Object.keys(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_ARGUMENT_KEYS.has(key)) out.push(path);
    else out.push(...forbiddenKeyPaths((value as Record<string, unknown>)[key], path, depth + 1));
  }
  return out;
}

export interface InvokeRequest {
  toolId: string;
  rawArguments: unknown;
  user: AuthenticatedUser;
  source: ToolInvocationSource;
  conversationId?: string;
  /**
   * Locality of the LLM provider that proposed the call (source `llm` only). Personal tools run
   * only for local providers; a missing value counts as not local (fail closed).
   */
  providerLocality?: ProviderLocality;
}

export type InvokeResult =
  | { invocationId: string; toolId: string; status: 'succeeded'; result: unknown }
  | { invocationId: string; toolId: string; status: 'pending_approval'; approvalId: string; expiresAt: string };

/** How long an L2 request waits for a decision before expiring. */
export const APPROVAL_TTL_MS = 10 * 60_000;

export interface InvocationListQuery {
  limit?: number;
  cursor?: string;
  /** Admin only: every user's invocations. */
  all?: boolean;
}

/**
 * The only way to run a tool. Order: rate limit → allowlist → role → argument validation →
 * risk policy (L2 is never executed here: it waits for approval) → execution with timeout →
 * persisted result + audit. Write tools are audited before acting and the call is aborted if
 * the audit cannot be stored (fail closed).
 */
@Injectable()
export class ToolsService {
  private readonly logger = new Logger(ToolsService.name);
  private readonly limiter = new FixedWindowLimiter(TOOL_CALLS_PER_MINUTE, 60_000);

  constructor(
    private readonly registry: ToolRegistry,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly ntfy?: NtfyClient,
  ) {}

  async invoke(request: InvokeRequest): Promise<InvokeResult> {
    const { user } = request;
    if (!this.limiter.tryConsume(user.id)) {
      throw new ToolError('rate_limited', 'Too many tool calls, slow down');
    }

    const tool = this.registry.find(request.toolId);
    if (!tool) {
      await this.auditDenied(request, 'unknown_tool');
      throw new ToolError('tool_not_found', 'Unknown tool');
    }
    if (!tool.requiredRoles.includes(user.role)) {
      await this.auditDenied(request, 'role_not_allowed', tool);
      throw new ToolError('forbidden', 'Your role cannot use this tool');
    }
    // Defense in depth (ADR-0007, ADR-0010 review H2): ChatService never offers personal tools to
    // cloud providers, but a model could still name one. Calls from users (UI/API) are not affected.
    if (request.source === 'llm' && tool.personal === true && request.providerLocality !== 'local') {
      await this.auditDenied(request, 'personal_tool_non_local_provider', tool);
      throw new ToolError('forbidden', 'Herramienta personal no disponible para proveedores cloud.');
    }

    let args: Record<string, unknown>;
    try {
      args = await this.validateArguments(tool, request.rawArguments);
    } catch (error) {
      await this.auditDenied(request, 'invalid_arguments', tool);
      throw error;
    }

    const base = {
      toolId: tool.id,
      riskLevel: tool.riskLevel,
      source: request.source,
      arguments: args as Prisma.InputJsonObject,
      requestedById: user.id,
      conversationId: request.conversationId ?? null,
    };

    if (tool.riskLevel === 'L2') {
      // Invocation and its approval are created together: an L2 request never exists without one.
      const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
      const invocation = await this.prisma.toolInvocation.create({
        data: { ...base, status: 'pending_approval', approval: { create: { expiresAt } } },
        include: { approval: true },
      });
      await this.recordAudit(request, tool, invocation.id, 'success', {
        status: 'pending_approval',
        approvalId: invocation.approval!.id,
      });
      void this.notifyAdminsApprovalPending(tool.id, user.username, request.source, expiresAt);
      return {
        invocationId: invocation.id,
        toolId: tool.id,
        status: 'pending_approval',
        approvalId: invocation.approval!.id,
        expiresAt: expiresAt.toISOString(),
      };
    }

    const invocation = await this.prisma.toolInvocation.create({
      data: { ...base, status: 'running', startedAt: new Date() },
    });
    if (tool.category === 'write') await this.auditStarted(user, tool, invocation.id, request.source);
    return this.run(tool, invocation, args, request);
  }

  /**
   * Runs an L2 invocation whose approval was already granted (called only by ApprovalsService).
   * Claims the invocation atomically (pending_approval → running) so it can run at most once,
   * re-validates the stored arguments against the current tool definition and audits before acting.
   */
  async executeApproved(invocationId: string, approver: AuthenticatedUser): Promise<InvokeResult> {
    const claimed = await this.prisma.toolInvocation.updateMany({
      where: { id: invocationId, status: 'pending_approval', approval: { is: { status: 'approved' } } },
      data: { status: 'running', startedAt: new Date() },
    });
    if (claimed.count !== 1) throw new ToolError('execution_failed', 'Invocation is not awaiting execution');
    const invocation = await this.prisma.toolInvocation.findUniqueOrThrow({ where: { id: invocationId } });
    const request: InvokeRequest = {
      toolId: invocation.toolId,
      rawArguments: invocation.arguments,
      user: approver,
      source: invocation.source,
      conversationId: invocation.conversationId ?? undefined,
    };

    const fail = async (code: 'tool_not_found' | 'invalid_arguments', message: string) => {
      await this.prisma.toolInvocation.update({
        where: { id: invocationId },
        data: { status: 'failed', errorCode: code, finishedAt: new Date() },
      });
      throw new ToolError(code, message, undefined, invocationId);
    };
    // The tool may have been removed or changed since the request: never run something stale.
    const tool = this.registry.find(invocation.toolId);
    if (!tool || tool.riskLevel !== invocation.riskLevel) return fail('tool_not_found', 'Tool is no longer available');
    let args: Record<string, unknown>;
    try {
      args = await this.validateArguments(tool, invocation.arguments);
    } catch {
      return fail('invalid_arguments', 'Stored arguments are no longer valid for this tool');
    }

    await this.auditStarted(approver, tool, invocationId, invocation.source);
    return this.run(tool, invocation, args, request);
  }

  private auditStarted(user: AuthenticatedUser, tool: ToolDefinition, invocationId: string, source: ToolInvocationSource) {
    // Fail closed: if this audit row cannot be written, the action does not happen.
    return this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'tool.invoke_started',
      outcome: 'success',
      target: { type: 'tool', id: tool.id },
      metadata: { invocationId, riskLevel: tool.riskLevel, source },
    });
  }

  async listInvocations(user: AuthenticatedUser, query: InvocationListQuery): Promise<{ items: ToolInvocation[]; nextCursor: string | null }> {
    const limit = query.limit ?? 50;
    const rows = await this.prisma.toolInvocation.findMany({
      where: {
        ...(!(query.all && user.role === 'admin') && { requestedById: user.id }),
        ...(query.cursor && { id: { lt: query.cursor } }),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return { items: page, nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null };
  }

  async getInvocation(user: AuthenticatedUser, id: string): Promise<ToolInvocation> {
    const invocation = await this.prisma.toolInvocation.findUnique({ where: { id } });
    if (!invocation || (invocation.requestedById !== user.id && user.role !== 'admin')) {
      throw new NotFoundException('Invocation not found');
    }
    return invocation;
  }

  private async run(
    tool: ToolDefinition,
    invocation: ToolInvocation,
    args: Record<string, unknown>,
    request: InvokeRequest,
  ): Promise<InvokeResult> {
    const started = performance.now();
    const controller = new AbortController();
    const timeoutMs = tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ToolError('timeout', `Tool did not finish within ${timeoutMs} ms`));
      }, timeoutMs);
    });

    try {
      const instance = plainToInstance(tool.argsType, args);
      const result = await Promise.race([
        tool.execute(instance, {
          user: request.user,
          invocationId: invocation.id,
          signal: controller.signal,
          source: request.source,
          providerLocality: request.providerLocality,
        }),
        timeout,
      ]);
      const serialized = JSON.stringify(result ?? null);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_TOOL_RESULT_BYTES) {
        throw new ToolError('result_too_large', 'Tool result exceeds the size limit');
      }

      await this.prisma.toolInvocation.update({
        where: { id: invocation.id },
        data: { status: 'succeeded', result: JSON.parse(serialized) as Prisma.InputJsonValue, finishedAt: new Date() },
      });
      await this.recordAudit(request, tool, invocation.id, 'success', { durationMs: Math.round(performance.now() - started) });
      return { invocationId: invocation.id, toolId: tool.id, status: 'succeeded', result: JSON.parse(serialized) as unknown };
    } catch (error) {
      const toolError =
        error instanceof ToolError
          ? error
          : error instanceof BadRequestException || error instanceof NotFoundException
            ? new ToolError('invalid_arguments', error.message)
            : new ToolError('execution_failed', 'The tool failed to execute');
      if (
        !(error instanceof ToolError) &&
        !(error instanceof BadRequestException) &&
        !(error instanceof NotFoundException)
      ) {
        // Details stay in the server log; the client only gets a stable code.
        this.logger.error(`Tool ${tool.id} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      await this.prisma.toolInvocation.update({
        where: { id: invocation.id },
        data: { status: 'failed', errorCode: toolError.code, finishedAt: new Date() },
      });
      await this.recordAudit(request, tool, invocation.id, 'failure', { errorCode: toolError.code });
      throw new ToolError(toolError.code, toolError.message, toolError.details, invocation.id);
    } finally {
      clearTimeout(timer);
    }
  }

  private async validateArguments(tool: ToolDefinition, raw: unknown): Promise<Record<string, unknown>> {
    const value = raw ?? {};
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new ToolError('invalid_arguments', 'Arguments must be a JSON object');
    }
    // class-transformer silently skips (or crashes on) these keys, also when nested: reject them explicitly.
    const forbidden = forbiddenKeyPaths(value);
    if (forbidden.length > 0) {
      throw new ToolError('invalid_arguments', 'Invalid tool arguments', forbidden.map((k) => `${k}: property not allowed`));
    }
    // No implicit type conversion: a model must send correctly typed values.
    const instance = plainToInstance(tool.argsType, value);
    // forbidUnknownValues off: the instance always comes from the registered class (argument-less
    // tools have no validation metadata, which that option would reject).
    const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: false });
    if (errors.length > 0) {
      throw new ToolError(
        'invalid_arguments',
        'Invalid tool arguments',
        errors.map((e) => `${e.property}: ${Object.values(e.constraints ?? { invalid: 'invalid value' }).join('; ')}`),
      );
    }
    return instanceToPlain(instance);
  }

  private async notifyAdminsApprovalPending(
    toolId: string,
    username: string,
    source: string,
    expiresAt: Date,
  ): Promise<void> {
    if (!this.ntfy) return;
    const payload = {
      title: `JARVIS: aprobación L2 pendiente (${toolId})`,
      message: `Solicitada por ${username} (origen: ${source}). Revisá Aprobaciones antes de ${expiresAt.toISOString()}.`,
      priority: 4 as const,
      tags: ['warning', 'shield'],
    };

    const topics = new Set<string>();
    if (typeof this.prisma.user?.findMany === 'function') {
      const admins = await this.prisma.user
        .findMany({
          where: { role: 'admin', disabledAt: null },
          select: { profile: { select: { ntfyTopic: true } } },
        })
        .catch(() => []);
      for (const admin of admins) {
        if (admin.profile?.ntfyTopic) topics.add(admin.profile.ntfyTopic);
      }
    }

    await this.ntfy.sendBestEffort(payload);
    for (const topic of topics) {
      await this.ntfy.sendBestEffort({ ...payload, topic });
    }
  }

  private auditDenied(request: InvokeRequest, reason: string, tool?: ToolDefinition) {
    return this.audit.record({
      actor: { type: 'user', userId: request.user.id },
      action: 'tool.invoke',
      outcome: 'denied',
      target: { type: 'tool', id: request.toolId.slice(0, 128) },
      metadata: { reason, source: request.source, riskLevel: tool?.riskLevel },
    });
  }

  private recordAudit(
    request: InvokeRequest,
    tool: ToolDefinition,
    invocationId: string,
    outcome: 'success' | 'failure',
    extra: Record<string, unknown>,
  ) {
    return this.audit.record({
      actor: { type: 'user', userId: request.user.id },
      action: 'tool.invoke',
      outcome,
      target: { type: 'tool', id: tool.id },
      metadata: { invocationId, riskLevel: tool.riskLevel, source: request.source, ...extra },
    });
  }
}
