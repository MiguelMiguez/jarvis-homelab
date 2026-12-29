import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { AGENT_SELECTOR_VALUES, type AgentSelector } from '../../agents/agent.types.js';
import { ConversationSensitivity, MessageRole, MessageStatus } from '../../generated/prisma/client.js';
import type { ActiveGenerationStatus } from '../chat-generation.js';
import type { MessageExecutionTrace } from '../chat-trace.types.js';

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

  @ApiPropertyOptional({ maxLength: 100, description: 'Case-insensitive search across title, summary and complete messages' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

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

  @ApiPropertyOptional({ enum: AGENT_SELECTOR_VALUES, default: 'auto', description: 'Logical specialist agent (default: auto-routing)' })
  @IsOptional()
  @IsIn(AGENT_SELECTOR_VALUES)
  agentId?: AgentSelector;

  @ApiPropertyOptional({ description: 'Enable or disable model reasoning/thinking tokens for this message' })
  @IsOptional()
  @IsBoolean()
  think?: boolean;
}

const ACTIVE_GENERATION_STATUSES: ActiveGenerationStatus[] = ['pending', 'streaming'];

export class ActiveGenerationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Assistant message being generated. null while waiting for a provider slot (nothing stored yet)',
  })
  messageId: string | null;

  @ApiProperty({ enum: ACTIVE_GENERATION_STATUSES, description: 'pending = no output yet; streaming = producing output' })
  status: ActiveGenerationStatus;
}

export class ConversationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() title: string;
  @ApiProperty({ enum: ConversationSensitivity }) sensitivity: ConversationSensitivity;
  @ApiPropertyOptional({ type: String, nullable: true }) summary: string | null;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) summaryUpdatedAt: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiPropertyOptional({ format: 'date-time', nullable: true }) archivedAt: string | null;

  @ApiPropertyOptional({
    type: ActiveGenerationDto,
    nullable: true,
    description: 'Reply being generated server-side right now (resume with GET …/generation/stream)',
  })
  activeGeneration: ActiveGenerationDto | null;
}

export class ConversationListItemDto extends ConversationDto {
  @ApiPropertyOptional({
    enum: MessageStatus,
    nullable: true,
    description: 'Status of the latest assistant message (null = none yet). Rows orphaned by a restart read as error',
  })
  lastAssistantStatus: MessageStatus | null;
}

export class MessageDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: MessageRole }) role: MessageRole;
  @ApiProperty({ description: 'For pending/streaming replies: the text generated so far' }) content: string;

  @ApiProperty({
    enum: MessageStatus,
    description: 'User messages are always complete. Assistant: pending → streaming → complete | error | cancelled',
  })
  status: MessageStatus;

  @ApiPropertyOptional({ nullable: true, description: 'error/cancelled: LlmError code, `interrupted` (API restart) or `cancelled`' })
  errorCode: string | null;

  @ApiPropertyOptional({ nullable: true }) errorMessage: string | null;
  @ApiPropertyOptional({ nullable: true }) provider: string | null;
  @ApiPropertyOptional({ nullable: true }) model: string | null;
  @ApiPropertyOptional({ nullable: true }) promptTokens: number | null;
  @ApiPropertyOptional({ nullable: true }) completionTokens: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Structured execution trace (routing, plan, thinking, tools)' })
  trace?: MessageExecutionTrace | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class ConversationDetailDto extends ConversationDto {
  @ApiProperty({ type: [MessageDto], description: 'Last 200 messages, oldest first' })
  messages: MessageDto[];
}

export class ConversationPageDto {
  @ApiProperty({ type: [ConversationListItemDto] }) items: ConversationListItemDto[];
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) nextCursor: string | null;
}

export class GenerationCancelResultDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'null if cancelled while waiting for a provider slot' })
  messageId: string | null;

  @ApiProperty({
    enum: MessageStatus,
    description: 'cancelled; complete/error if it ended first; pending/streaming if still stopping after the wait',
  })
  status: MessageStatus;
}
