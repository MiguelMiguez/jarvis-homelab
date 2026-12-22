import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { MemoryCategory, MemorySource, ReminderStatus } from '../../generated/prisma/client.js';

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = ['general', 'preference', 'routine', 'fact', 'project'];
export const REMINDER_STATUSES: readonly ReminderStatus[] = ['pending', 'completed', 'cancelled'];

export class UserProfileDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty()
  locale!: string;

  @ApiProperty()
  bio!: string;

  @ApiProperty()
  routines!: string;

  @ApiProperty()
  preferences!: string;

  @ApiProperty({ nullable: true })
  updatedAt!: string | null;
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ maxLength: 64, example: 'America/Argentina/Buenos_Aires' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ maxLength: 16, example: 'es-AR' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(16)
  locale?: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4_000)
  bio?: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4_000)
  routines?: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4_000)
  preferences?: string;
}

export class MemoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: MEMORY_CATEGORIES })
  category!: MemoryCategory;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: ['user', 'assistant'] })
  source!: MemorySource;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class CreateMemoryDto {
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES, default: 'general' })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content!: string;
}

export class ListMemoriesQueryDto {
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class MemoryIdParamDto {
  @ApiProperty()
  @IsUUID()
  id!: string;
}

export class ReminderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ nullable: true })
  notes!: string | null;

  @ApiProperty()
  dueAt!: string;

  @ApiProperty({ enum: REMINDER_STATUSES })
  status!: ReminderStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ nullable: true })
  completedAt!: string | null;
}

export class CreateReminderDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  notes?: string;

  @ApiProperty({ description: 'ISO-8601 timestamp with timezone offset' })
  @IsISO8601()
  dueAt!: string;
}

export class UpdateReminderDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @ApiPropertyOptional({ enum: REMINDER_STATUSES })
  @IsOptional()
  @IsIn(REMINDER_STATUSES)
  status?: ReminderStatus;
}

export class ListRemindersQueryDto {
  @ApiPropertyOptional({ enum: REMINDER_STATUSES })
  @IsOptional()
  @IsIn(REMINDER_STATUSES)
  status?: ReminderStatus;
}

export class ReminderIdParamDto {
  @ApiProperty()
  @IsUUID()
  id!: string;
}
