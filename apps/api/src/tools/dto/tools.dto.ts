import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsObject, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { RiskLevel, ToolInvocationSource, ToolInvocationStatus, UserRole, type ToolInvocation } from '../../generated/prisma/client.js';

export class ToolIdParamDto {
  // Loose format check only; unknown ids are answered (and audited) as tool_not_found.
  @Matches(/^[a-z0-9_.]{1,128}$/)
  id: string;
}

export class InvocationIdParamDto {
  @IsUUID()
  id: string;
}

export class InvokeToolDto {
  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: "Validated against the tool's parameters" })
  @IsOptional()
  @IsObject()
  arguments?: Record<string, unknown>;
}

export class ToolDto {
  @ApiProperty({ example: 'system.api_health' }) id: string;
  @ApiProperty() description: string;
  @ApiProperty({ enum: ['read', 'write'] }) category: 'read' | 'write';
  @ApiProperty({ enum: RiskLevel }) riskLevel: RiskLevel;
  @ApiProperty({ enum: UserRole, isArray: true }) requiredRoles: UserRole[];
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'JSON Schema of the arguments' })
  parameters: Record<string, unknown>;
}

export class InvokeResultDto {
  @ApiProperty({ format: 'uuid' }) invocationId: string;
  @ApiProperty() toolId: string;
  @ApiProperty({ enum: ['succeeded', 'pending_approval'] }) status: 'succeeded' | 'pending_approval';
  @ApiPropertyOptional({ description: 'Present when status = succeeded' }) result?: unknown;
  @ApiPropertyOptional({ format: 'uuid', description: 'L2: approval to decide on' }) approvalId?: string;
  @ApiPropertyOptional({ format: 'date-time', description: 'L2: approval deadline' }) expiresAt?: string;
}

export class ListInvocationsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ description: 'Admin only: include every user' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  all?: boolean;
}

export class ToolInvocationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() toolId: string;
  @ApiProperty({ enum: RiskLevel }) riskLevel: RiskLevel;
  @ApiProperty({ enum: ToolInvocationSource }) source: ToolInvocationSource;
  @ApiProperty({ enum: ToolInvocationStatus }) status: ToolInvocationStatus;
  @ApiProperty({ type: 'object', additionalProperties: true }) arguments: unknown;
  @ApiPropertyOptional({ nullable: true }) result: unknown;
  @ApiPropertyOptional({ nullable: true }) errorCode: string | null;
  @ApiProperty({ format: 'uuid' }) requestedById: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) conversationId: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiPropertyOptional({ format: 'date-time', nullable: true }) startedAt: string | null;
  @ApiPropertyOptional({ format: 'date-time', nullable: true }) finishedAt: string | null;

  static from(i: ToolInvocation): ToolInvocationDto {
    return {
      id: i.id,
      toolId: i.toolId,
      riskLevel: i.riskLevel,
      source: i.source,
      status: i.status,
      arguments: i.arguments,
      result: i.result,
      errorCode: i.errorCode,
      requestedById: i.requestedById,
      conversationId: i.conversationId,
      createdAt: i.createdAt.toISOString(),
      startedAt: i.startedAt?.toISOString() ?? null,
      finishedAt: i.finishedAt?.toISOString() ?? null,
    };
  }
}

export class ToolInvocationPageDto {
  @ApiProperty({ type: [ToolInvocationDto] }) items: ToolInvocationDto[];
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) nextCursor: string | null;
}
