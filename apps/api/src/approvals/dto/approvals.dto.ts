import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { ApprovalStatus, RiskLevel, ToolInvocationSource, ToolInvocationStatus } from '../../generated/prisma/client.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ApprovalIdParamDto {
  @IsUUID()
  id: string;
}

export class ListApprovalsQueryDto {
  @ApiPropertyOptional({ enum: ApprovalStatus, default: 'pending' })
  @IsOptional()
  @IsEnum(ApprovalStatus)
  status?: ApprovalStatus;
}

export class ApproveDto {
  @ApiProperty({ description: '`confirmation` from GET /approvals/:id' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  confirmation: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ApprovalInvocationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() toolId: string;
  @ApiProperty({ enum: RiskLevel }) riskLevel: RiskLevel;
  @ApiProperty({ enum: ToolInvocationSource, description: 'llm = proposed by a model' }) source: ToolInvocationSource;
  @ApiProperty({ enum: ToolInvocationStatus }) status: ToolInvocationStatus;
  @ApiProperty({ type: 'object', additionalProperties: true }) arguments: unknown;
  @ApiProperty({ format: 'uuid' }) requestedById: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) conversationId: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class ApprovalDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ApprovalStatus }) status: ApprovalStatus;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) decidedById: string | null;
  @ApiPropertyOptional({ format: 'date-time', nullable: true }) decidedAt: string | null;
  @ApiPropertyOptional({ nullable: true }) decisionNote: string | null;
  @ApiProperty({ type: ApprovalInvocationDto }) invocation: ApprovalInvocationDto;
}

export class ApprovalDetailDto extends ApprovalDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Signed confirmation required to approve; only present while pending',
  })
  confirmation: string | null;
}

export class ApproveResultDto {
  @ApiProperty({ type: ApprovalDto }) approval: ApprovalDto;
  @ApiPropertyOptional({ description: 'Tool result' }) result?: unknown;
}
