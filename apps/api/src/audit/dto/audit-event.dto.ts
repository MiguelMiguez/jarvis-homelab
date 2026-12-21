import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuditActorType, AuditOutcome, type AuditEvent } from '../../generated/prisma/client.js';

export class AuditEventDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'date-time' })
  occurredAt: string;

  @ApiProperty({ enum: AuditActorType })
  actorType: AuditActorType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  actorUserId: string | null;

  @ApiProperty({ example: 'auth.login' })
  action: string;

  @ApiPropertyOptional({ nullable: true })
  targetType: string | null;

  @ApiPropertyOptional({ nullable: true })
  targetId: string | null;

  @ApiProperty({ enum: AuditOutcome })
  outcome: AuditOutcome;

  @ApiProperty({ type: 'object', additionalProperties: true })
  metadata: unknown;

  @ApiPropertyOptional({ nullable: true })
  ipAddress: string | null;

  @ApiPropertyOptional({ nullable: true })
  requestId: string | null;

  static from(event: AuditEvent): AuditEventDto {
    return { ...event, occurredAt: event.occurredAt.toISOString() };
  }
}

export class AuditEventPageDto {
  @ApiProperty({ type: [AuditEventDto] })
  items: AuditEventDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Pass as `cursor` to get the next (older) page' })
  nextCursor: string | null;
}
