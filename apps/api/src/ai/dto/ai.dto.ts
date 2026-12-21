import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

export class ProviderCapabilitiesDto {
  @ApiProperty() streaming: boolean;
  @ApiProperty() tools: boolean;
  @ApiProperty() vision: boolean;
}

export class ProviderInfoDto {
  @ApiProperty({ example: 'ollama' })
  id: string;

  @ApiProperty({ enum: ['local', 'cloud'] })
  locality: 'local' | 'cloud';

  @ApiProperty({ description: 'Used when a request does not name a provider' })
  isDefault: boolean;

  @ApiProperty({ example: 'qwen2.5:7b' })
  defaultModel: string;

  @ApiProperty({ type: ProviderCapabilitiesDto })
  capabilities: ProviderCapabilitiesDto;

  @ApiProperty()
  maxConcurrency: number;

  @ApiPropertyOptional({ nullable: true, description: 'Cloud only' })
  monthlyBudgetUsd: number | null;
}

export class ModelInfoDto {
  @ApiProperty({ example: 'qwen2.5:7b' })
  id: string;

  @ApiPropertyOptional()
  sizeBytes?: number;
}

export class ProviderIdParamDto {
  @Matches(/^[a-z][a-z0-9-]{1,31}$/)
  id: string;
}

export class UsageQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'UTC calendar month; default: current' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month?: string;
}

export class UsageRowDto {
  @ApiProperty() provider: string;
  @ApiProperty() model: string;
  @ApiProperty() requests: number;
  @ApiProperty() errors: number;
  @ApiProperty() promptTokens: number;
  @ApiProperty() completionTokens: number;
  @ApiProperty() costUsd: number;
  @ApiProperty() avgLatencyMs: number;
}

export class ProviderBudgetDto {
  @ApiProperty() provider: string;
  @ApiProperty() spentUsd: number;
  @ApiProperty() budgetUsd: number;
}

export class UsageSummaryDto {
  @ApiProperty({ example: '2026-12' })
  month: string;

  @ApiProperty({ type: [UsageRowDto] })
  rows: UsageRowDto[];

  @ApiProperty({ type: [ProviderBudgetDto], description: 'Cloud providers, current month only' })
  budgets: ProviderBudgetDto[];
}
