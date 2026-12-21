import { Injectable, Logger } from '@nestjs/common';
import { isIP } from 'node:net';
import { currentRequestContext } from '../common/request-context.js';
import { PrismaService } from '../database/prisma.service.js';
import type { AuditEvent } from '../generated/prisma/client.js';
import { AUDIT_ACTION_MAX_LENGTH, AUDIT_ACTION_PATTERN, type AuditEntry } from './audit.types.js';
import { sanitizeMetadata } from './sanitize-metadata.js';

/**
 * Writes audit events. Append-only: there is intentionally no update or delete method,
 * and the database rejects both (migration 20261221010000_audit_append_only).
 *
 * `record` throws if the event cannot be stored. Callers performing privileged actions must
 * record before acting and abort on failure (fail closed).
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<AuditEvent> {
    if (entry.action.length > AUDIT_ACTION_MAX_LENGTH || !AUDIT_ACTION_PATTERN.test(entry.action)) {
      throw new Error(`Invalid audit action name: ${JSON.stringify(entry.action.slice(0, 64))}`);
    }

    try {
      return await this.prisma.auditEvent.create({
        data: {
          actorType: entry.actor.type,
          actorUserId: entry.actor.type === 'user' ? entry.actor.userId : null,
          action: entry.action,
          outcome: entry.outcome,
          targetType: entry.target?.type.slice(0, 64) ?? null,
          targetId: entry.target?.id.slice(0, 128) ?? null,
          metadata: sanitizeMetadata(entry.metadata),
          ipAddress: entry.ipAddress && isIP(entry.ipAddress) ? entry.ipAddress : null,
          requestId: currentRequestContext()?.requestId ?? null,
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to record audit event ${entry.action}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw error;
    }
  }
}
