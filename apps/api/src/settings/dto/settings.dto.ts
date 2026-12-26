import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export const MODEL_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export const TASK_MODEL_KEYS = ['general', 'coding', 'research', 'homelab', 'summary'] as const;
export type TaskModelKey = (typeof TASK_MODEL_KEYS)[number];

export class TaskModelOverridesDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  general?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  coding?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  research?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  homelab?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  summary?: string | null;
}

export class RuntimeSettingsOverridesDto {
  @ApiProperty({ type: String, nullable: true })
  ollamaDefaultModel!: string | null;

  @ApiProperty({ type: String, nullable: true })
  cloudDefaultModel!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  cloudMonthlyBudgetUsd!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  morningBriefingHour!: number | null;

  @ApiProperty({ type: TaskModelOverridesDto })
  taskModels!: TaskModelOverridesDto;
}

export class EffectiveRuntimeSettingsDto {
  @ApiProperty()
  ollamaDefaultModel!: string;

  @ApiProperty()
  cloudEnabled!: boolean;

  @ApiProperty({ type: String, nullable: true })
  cloudDefaultModel!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  cloudMonthlyBudgetUsd!: number | null;

  @ApiProperty()
  morningBriefingHour!: number;

  @ApiProperty({ type: TaskModelOverridesDto })
  taskModels!: TaskModelOverridesDto;
}

export class SettingsResponseDto {
  @ApiProperty({ type: RuntimeSettingsOverridesDto })
  overrides!: RuntimeSettingsOverridesDto;

  @ApiProperty({ type: EffectiveRuntimeSettingsDto })
  effective!: EffectiveRuntimeSettingsDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt!: string | null;
}

export class UpdateSettingsDto {
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Override default Ollama model (null = revert to .env)' })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  ollamaDefaultModel?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Override default cloud model (null = revert to .env)' })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(MODEL_NAME_REGEX)
  cloudDefaultModel?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 1000 })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1_000)
  cloudMonthlyBudgetUsd?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 23 })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(23)
  morningBriefingHour?: number | null;

  @ApiPropertyOptional({ type: TaskModelOverridesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TaskModelOverridesDto)
  taskModels?: TaskModelOverridesDto;
}
