import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const AUTOMATION_ACTION_TYPES = [
  'notify_digest',
  'notify_message',
  'homelab_health_report',
  'endpoints_health_report',
  'productivity_agenda',
  'assistant_prompt',
] as const;
export type AutomationActionTypeValue = (typeof AUTOMATION_ACTION_TYPES)[number];

export const AUTOMATION_RUN_STATUSES = ['succeeded', 'failed', 'skipped_quiet_hours'] as const;
export type AutomationRunStatusValue = (typeof AUTOMATION_RUN_STATUSES)[number];

export class AutomationIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class CreateAutomationDto {
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiProperty({ minimum: 0, maximum: 23 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHour!: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 59, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinute?: number;

  @ApiPropertyOptional({ type: [Number], description: 'Days of week (0=Sun..6=Sat)' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  @IsIn(AUTOMATION_ACTION_TYPES)
  actionType!: AutomationActionTypeValue;

  @ApiPropertyOptional({
    description: 'Safe action parameters: { title?, message?, days?, prompt?, notifyOnComplete? }',
  })
  @IsOptional()
  @IsObject()
  actionConfig?: Record<string, unknown>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  respectQuietHours?: boolean;
}

export class UpdateAutomationDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 23 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHour?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 59 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinute?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiPropertyOptional({ enum: AUTOMATION_ACTION_TYPES })
  @IsOptional()
  @IsIn(AUTOMATION_ACTION_TYPES)
  actionType?: AutomationActionTypeValue;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  actionConfig?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  respectQuietHours?: boolean;
}

export class AutomationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty()
  scheduleHour!: number;

  @ApiProperty()
  scheduleMinute!: number;

  @ApiProperty({ type: [Number] })
  daysOfWeek!: number[];

  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  actionType!: AutomationActionTypeValue;

  @ApiProperty()
  actionConfig!: Record<string, unknown>;

  @ApiProperty()
  respectQuietHours!: boolean;

  @ApiPropertyOptional({ nullable: true })
  lastRunAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class AutomationRunDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  automationId!: string;

  @ApiProperty({ enum: AUTOMATION_RUN_STATUSES })
  status!: AutomationRunStatusValue;

  @ApiProperty()
  trigger!: string;

  @ApiProperty()
  summary!: string;

  @ApiProperty()
  startedAt!: string;

  @ApiProperty()
  finishedAt!: string;
}
