import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ConversationSensitivity, MessageRole } from '../../generated/prisma/client.js';

export const MESSAGE_MAX_CHARS = 8_000;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateConversationDto {
  @ApiPropertyOptional({ maxLength: 200, description: 'Default: derived from the first message' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ enum: ConversationSensitivity, default: 'standard' })
  @IsOptional()
  @IsEnum(ConversationSensitivity)
  sensitivity?: ConversationSensitivity;
}

export class UpdateConversationDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ enum: ConversationSensitivity, description: 'Only standard → sensitive is allowed' })
  @IsOptional()
  @IsEnum(ConversationSensitivity)
  sensitivity?: ConversationSensitivity;

  @ApiPropertyOptional({ description: 'Archive (true) or restore (false). Conversations are never deleted' })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class ListConversationsQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  archived?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class ConversationIdParamDto {
  @IsUUID()
  id: string;
}

export class SendMessageDto {
  @ApiProperty({ minLength: 1, maxLength: MESSAGE_MAX_CHARS })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_MAX_CHARS)
  content: string;

  @ApiPropertyOptional({ example: 'ollama', description: 'Default: AI_DEFAULT_PROVIDER' })
  @IsOptional()
  @Matches(/^[a-z][a-z0-9-]{1,31}$/)
  provider?: string;

  @ApiPropertyOptional({ example: 'qwen2.5:7b', description: "Default: the provider's default model" })
  @IsOptional()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/)
  model?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 2 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2)
  temperature?: number;
}

export class ConversationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() title: string;
  @ApiProperty({ enum: ConversationSensitivity }) sensitivity: ConversationSensitivity;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiPropertyOptional({ format: 'date-time', nullable: true }) archivedAt: string | null;
}

export class MessageDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: MessageRole }) role: MessageRole;
  @ApiProperty() content: string;
  @ApiPropertyOptional({ nullable: true }) provider: string | null;
  @ApiPropertyOptional({ nullable: true }) model: string | null;
  @ApiPropertyOptional({ nullable: true }) promptTokens: number | null;
  @ApiPropertyOptional({ nullable: true }) completionTokens: number | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class ConversationDetailDto extends ConversationDto {
  @ApiProperty({ type: [MessageDto], description: 'Last 200 messages, oldest first' })
  messages: MessageDto[];
}

export class ConversationPageDto {
  @ApiProperty({ type: [ConversationDto] }) items: ConversationDto[];
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) nextCursor: string | null;
}
