import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type {
  KnowledgeSourceType,
  MemoryCategory,
  MemoryKind,
  MemorySource,
  MemoryStatus,
  ReminderStatus,
} from '../../generated/prisma/client.js';
import type { SearchMatchType } from '../memory-search.js';

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'general',
  'preference',
  'routine',
  'fact',
  'project',
  'decision',
];
export const MEMORY_KINDS: readonly MemoryKind[] = ['fact', 'preference', 'decision', 'hypothesis'];
export const MEMORY_STATUSES: readonly MemoryStatus[] = ['active', 'outdated'];
export const MEMORY_STATUS_FILTERS = ['active', 'outdated', 'all'] as const;
export type MemoryStatusFilter = (typeof MEMORY_STATUS_FILTERS)[number];
export const KNOWLEDGE_SOURCE_TYPES: readonly KnowledgeSourceType[] = ['note', 'project_doc', 'conversation_summary'];
export const REMINDER_STATUSES: readonly ReminderStatus[] = ['pending', 'completed', 'cancelled'];
export const SEARCH_MATCH_TYPES: readonly SearchMatchType[] = ['hybrid', 'semantic', 'lexical'];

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

  @ApiPropertyOptional({ nullable: true })
  ntfyTopic!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  quietHoursStart!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  quietHoursEnd!: number | null;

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

  @ApiPropertyOptional({ nullable: true, maxLength: 64, description: 'Personal ntfy topic (a-z, A-Z, 0-9, _, -)' })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== '')
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/)
  ntfyTopic?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 23 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(23)
  quietHoursStart?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 23 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(23)
  quietHoursEnd?: number | null;
}

export class MemoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: MEMORY_CATEGORIES })
  category!: MemoryCategory;

  @ApiProperty({ enum: MEMORY_KINDS })
  kind!: MemoryKind;

  @ApiProperty({ enum: MEMORY_STATUSES })
  status!: MemoryStatus;

  @ApiProperty({ nullable: true })
  project!: string | null;

  @ApiProperty({ nullable: true })
  sourceDetail!: string | null;

  @ApiProperty({ nullable: true })
  supersededById!: string | null;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: ['user', 'assistant'] })
  source!: MemorySource;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class MemoryConflictDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: MEMORY_CATEGORIES })
  category!: MemoryCategory;

  @ApiProperty({ enum: MEMORY_KINDS })
  kind!: MemoryKind;

  @ApiProperty({ nullable: true })
  project!: string | null;
}

export class CreateMemoryResponseDto extends MemoryDto {
  @ApiPropertyOptional({ type: [MemoryConflictDto] })
  potentialConflicts?: MemoryConflictDto[];
}

export class MemorySearchHitDto extends MemoryDto {
  @ApiProperty()
  score!: number;

  @ApiProperty({ enum: SEARCH_MATCH_TYPES })
  matchType!: SearchMatchType;
}

export class CreateMemoryDto {
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES, default: 'general' })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiPropertyOptional({ enum: MEMORY_KINDS })
  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceDetail?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Marks an existing memory as outdated and superseded by this one.' })
  @IsOptional()
  @IsUUID()
  supersedesId?: string;

  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content!: string;
}

export class UpdateMemoryDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content?: string;

  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiPropertyOptional({ enum: MEMORY_KINDS })
  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @ApiPropertyOptional({ enum: MEMORY_STATUSES })
  @IsOptional()
  @IsIn(MEMORY_STATUSES)
  status?: MemoryStatus;

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @IsString()
  @MaxLength(64)
  project?: string | null;
}

export class ListMemoriesQueryDto {
  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiPropertyOptional({ enum: MEMORY_KINDS })
  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @ApiPropertyOptional({ enum: MEMORY_STATUS_FILTERS, default: 'active' })
  @IsOptional()
  @IsIn(MEMORY_STATUS_FILTERS)
  status?: MemoryStatusFilter;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SearchMemoriesQueryDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q!: string;

  @ApiPropertyOptional({ enum: MEMORY_CATEGORIES })
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @ApiPropertyOptional({ enum: MEMORY_KINDS })
  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  includeOutdated?: 'true' | 'false';

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class MemoryIdParamDto {
  @ApiProperty()
  @IsUUID()
  id!: string;
}

// ---------------------------------------------------------------------------
// Knowledge base (lightweight local RAG, ADR-0026)
// ---------------------------------------------------------------------------

export class KnowledgeDocumentSummaryDto {
  @ApiProperty({ enum: KNOWLEDGE_SOURCE_TYPES })
  sourceType!: KnowledgeSourceType;

  @ApiProperty()
  sourceKey!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ nullable: true })
  project!: string | null;

  @ApiProperty()
  chunkCount!: number;

  @ApiProperty()
  updatedAt!: string;
}

export class KnowledgeDocumentDetailDto extends KnowledgeDocumentSummaryDto {
  @ApiProperty()
  content!: string;
}

export class GetKnowledgeDocumentQueryDto {
  @ApiProperty({ enum: KNOWLEDGE_SOURCE_TYPES })
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType!: KnowledgeSourceType;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceKey!: string;
}

export class UpsertKnowledgeDocumentDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ minLength: 1, maxLength: 32_000 })
  @IsString()
  @MinLength(1)
  @MaxLength(32_000)
  content!: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @ApiPropertyOptional({ enum: KNOWLEDGE_SOURCE_TYPES, default: 'note' })
  @IsOptional()
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType?: KnowledgeSourceType;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceKey?: string;
}

export class ListKnowledgeQueryDto {
  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;
}

export class SearchKnowledgeQueryDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q!: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 20, default: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

export class DeleteKnowledgeQueryDto {
  @ApiProperty({ enum: KNOWLEDGE_SOURCE_TYPES })
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType!: KnowledgeSourceType;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceKey!: string;
}

export class KnowledgeHitDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: KNOWLEDGE_SOURCE_TYPES })
  sourceType!: KnowledgeSourceType;

  @ApiProperty()
  sourceKey!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ nullable: true })
  project!: string | null;

  @ApiProperty()
  chunkIndex!: number;

  @ApiProperty()
  content!: string;

  @ApiProperty()
  score!: number;

  @ApiProperty({ enum: SEARCH_MATCH_TYPES })
  matchType!: SearchMatchType;
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Cross-entity navigation & knowledge graph (ADR-0028)
// ---------------------------------------------------------------------------

export const NAVIGATE_ENTITY_TYPES = [
  'memory',
  'knowledge',
  'note',
  'project',
  'task',
  'reminder',
  'automation',
  'conversation',
] as const;
export type NavigateEntityType = (typeof NAVIGATE_ENTITY_TYPES)[number];

export class NavigateEntityHitDto {
  @ApiProperty({ enum: NAVIGATE_ENTITY_TYPES })
  entityType!: NavigateEntityType;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  snippet!: string;

  @ApiProperty({ nullable: true })
  project!: string | null;

  @ApiProperty({ nullable: true })
  status!: string | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty()
  updatedAt!: string;
}

export class NavigateEntitiesResponseDto {
  @ApiProperty()
  query!: string;

  @ApiProperty()
  total!: number;

  @ApiProperty({ type: [NavigateEntityHitDto] })
  items!: NavigateEntityHitDto[];
}

export const GRAPH_NODE_KINDS = [
  'hub',
  'project',
  'task',
  'note',
  'memory',
  'knowledge',
  'reminder',
  'automation',
  'tag',
] as const;
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number];

export class KnowledgeGraphNodeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  entityId!: string;

  @ApiProperty({ enum: GRAPH_NODE_KINDS })
  kind!: GraphNodeKind;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  group!: string;

  @ApiProperty()
  weight!: number;

  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  snippet?: string;

  @ApiPropertyOptional()
  updatedAt?: string;

  @ApiPropertyOptional({ type: [String] })
  tags?: string[];
}

export class KnowledgeGraphEdgeDto {
  @ApiProperty()
  source!: string;

  @ApiProperty()
  target!: string;

  @ApiProperty()
  relation!: string;
}

export class KnowledgeGraphStatsDto {
  @ApiProperty()
  projects!: number;

  @ApiProperty()
  tasks!: number;

  @ApiProperty()
  notes!: number;

  @ApiProperty()
  memories!: number;

  @ApiProperty()
  knowledge!: number;

  @ApiProperty()
  reminders!: number;

  @ApiProperty()
  automations!: number;

  @ApiProperty()
  tags!: number;
}

export class KnowledgeGraphDto {
  @ApiProperty({ type: [KnowledgeGraphNodeDto] })
  nodes!: KnowledgeGraphNodeDto[];

  @ApiProperty({ type: [KnowledgeGraphEdgeDto] })
  edges!: KnowledgeGraphEdgeDto[];

  @ApiProperty({ type: KnowledgeGraphStatsDto })
  stats!: KnowledgeGraphStatsDto;
}
