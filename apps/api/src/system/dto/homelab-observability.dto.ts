import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

export class ContainerNameParamDto {
  @ApiProperty({ example: 'jarvis-core-api-1' })
  @Matches(/^jarvis-[a-z0-9][a-z0-9_.-]{0,120}$/)
  name!: string;
}

export class ContainerLogsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 80 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  tail?: number;

  @ApiPropertyOptional({ minimum: 60, maximum: 86400 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(86_400)
  sinceSeconds?: number;
}

export class ContainerLogsResponseDto {
  @ApiProperty()
  container!: string;

  @ApiProperty({ type: [String] })
  lines!: string[];

  @ApiProperty()
  truncated!: boolean;
}

export class MetricsHistoryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 336, default: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(336)
  hours?: number;
}

export class EndpointHealthItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ['core', 'ai', 'home', 'media', 'dns', 'voice', 'vision'] })
  category!: string;

  @ApiProperty()
  configured!: boolean;

  @ApiProperty({ enum: ['up', 'down', 'unconfigured'] })
  status!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  latencyMs!: number | null;

  @ApiPropertyOptional()
  detail?: string;
}

export class EndpointsHealthReportDto {
  @ApiProperty()
  checkedAt!: string;

  @ApiProperty()
  totalConfigured!: number;

  @ApiProperty()
  healthyCount!: number;

  @ApiProperty()
  degradedCount!: number;

  @ApiProperty({ type: [EndpointHealthItemDto] })
  items!: EndpointHealthItemDto[];
}
