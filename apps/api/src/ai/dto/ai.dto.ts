import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';

export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

export const USAGE_GRANULARITIES = ['day', 'hour'] as const;
export type UsageGranularity = (typeof USAGE_GRANULARITIES)[number];

/**
 * Date (`2026-12-01`, UTC midnight) or date-time with explicit offset (`2026-12-01T10:00:00Z`).
 * A date-time without offset is rejected: JS would read it in the server's local timezone.
 */
const UTC_DATE_OR_DATETIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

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
  @Matches(PROVIDER_ID_PATTERN)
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

export class UsageTimeseriesQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-22',
    description: 'Inclusive lower bound: date (UTC midnight) or date-time with offset. Default: `to` minus 30 days',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(UTC_DATE_OR_DATETIME, { message: 'from must be a date or a date-time with an explicit offset' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-22',
    description: 'Exclusive upper bound: date (UTC midnight) or date-time with offset. Default: start of the next UTC day',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(UTC_DATE_OR_DATETIME, { message: 'to must be a date or a date-time with an explicit offset' })
  to?: string;

  @ApiPropertyOptional({
    enum: USAGE_GRANULARITIES,
    default: 'day',
    description: 'Bucket size (UTC). Max range: 366 days for `day`, 7 days for `hour`',
  })
  @IsOptional()
  @IsIn(USAGE_GRANULARITIES)
  granularity?: UsageGranularity;

  @ApiPropertyOptional({ example: 'ollama', description: 'Only this provider' })
  @IsOptional()
  @Matches(PROVIDER_ID_PATTERN)
  provider?: string;
}

export class UsageTimeseriesPointDto {
  @ApiProperty({ format: 'date-time', example: '2026-12-21T00:00:00.000Z', description: 'Bucket start (UTC)' })
  bucket: string;

  @ApiProperty({ example: 'ollama' }) provider: string;
  @ApiProperty({ example: 'qwen2.5:7b' }) model: string;
  @ApiProperty() requests: number;
  @ApiProperty() promptTokens: number;
  @ApiProperty() completionTokens: number;
  @ApiProperty({ description: 'USD, rounded to 6 decimals' }) costUsd: number;
  @ApiProperty({ description: 'Mean total latency, rounded to ms' }) avgLatencyMs: number;
  @ApiProperty({ description: 'Requests with outcome `error`' }) errorCount: number;
}

export class UsageTimeseriesDto {
  @ApiProperty({ format: 'date-time', description: 'Effective inclusive lower bound' })
  from: string;

  @ApiProperty({ format: 'date-time', description: 'Effective exclusive upper bound' })
  to: string;

  @ApiProperty({ enum: USAGE_GRANULARITIES })
  granularity: UsageGranularity;

  @ApiProperty({
    type: [UsageTimeseriesPointDto],
    description: 'One point per bucket + provider + model, ordered by bucket. Buckets without requests are omitted',
  })
  points: UsageTimeseriesPointDto[];
}
