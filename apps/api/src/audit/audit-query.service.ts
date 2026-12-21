import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditEventDto, type AuditEventPageDto } from './dto/audit-event.dto.js';
import { AUDIT_PAGE_DEFAULT, type ListAuditEventsQueryDto } from './dto/list-audit-events.query.dto.js';

/**
 * Read side of the audit log. Newest first, keyset pagination on the UUIDv7 id
 * (time-ordered), so pages stay stable while new events are appended.
 */
@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListAuditEventsQueryDto): Promise<AuditEventPageDto> {
    const limit = query.limit ?? AUDIT_PAGE_DEFAULT;
    const where: Prisma.AuditEventWhereInput = {
      action: query.action,
      actorUserId: query.actorUserId,
      outcome: query.outcome,
      occurredAt:
        query.from || query.to
          ? {
              gte: query.from ? new Date(query.from) : undefined,
              lt: query.to ? new Date(query.to) : undefined,
            }
          : undefined,
      id: query.cursor ? { lt: query.cursor } : undefined,
    };

    const rows = await this.prisma.auditEvent.findMany({
      where,
      orderBy: { id: 'desc' },
      take: limit + 1,
    });

    const page = rows.slice(0, limit);
    return {
      items: page.map((event) => AuditEventDto.from(event)),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
