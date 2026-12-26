import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import {
  Prisma,
  type KnowledgeChunk,
  type KnowledgeSourceType,
  type MemoryCategory,
  type MemoryKind,
  type MemorySource,
  type MemoryStatus,
  type Reminder,
  type ReminderStatus,
  type UserMemory,
  type UserProfile,
} from '../generated/prisma/client.js';
import type {
  CreateMemoryDto,
  CreateMemoryResponseDto,
  CreateReminderDto,
  DeleteKnowledgeQueryDto,
  KnowledgeDocumentSummaryDto,
  KnowledgeHitDto,
  ListKnowledgeQueryDto,
  ListMemoriesQueryDto,
  ListRemindersQueryDto,
  MemoryConflictDto,
  MemoryDto,
  MemorySearchHitDto,
  ReminderDto,
  SearchKnowledgeQueryDto,
  SearchMemoriesQueryDto,
  UpdateMemoryDto,
  UpdateProfileDto,
  UpdateReminderDto,
  UpsertKnowledgeDocumentDto,
  UserProfileDto,
} from './dto/profile.dto.js';
import { EmbeddingService, toPgVectorLiteral } from './embedding.service.js';
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, isValidLocale, isValidTimeZone } from './locale.js';
import {
  chunkDocument,
  findPotentialConflictIds,
  fuseReciprocalRank,
  lexicalOverlapScore,
  type SearchMatchType,
} from './memory-search.js';

export { DEFAULT_LOCALE, DEFAULT_TIMEZONE } from './locale.js';
export const MAX_MEMORIES_PER_USER = 200;
export const MAX_TOTAL_MEMORIES_PER_USER = 400;
export const MAX_PENDING_REMINDERS_PER_USER = 100;
export const MAX_KNOWLEDGE_DOCS_PER_USER = 100;
export const MAX_KNOWLEDGE_CHUNKS_PER_USER = 1_000;
export const MAX_KNOWLEDGE_CONTENT_CHARS = 32_000;
export const KNOWLEDGE_CHUNK_MAX_CHARS = 800;
export const KNOWLEDGE_CHUNK_OVERLAP_CHARS = 120;

const PROMPT_MAX_MEMORIES = 20;
const PROMPT_RELEVANT_MEMORIES = 12;
const PROMPT_CORE_MEMORIES = 8;
const PROMPT_MAX_KNOWLEDGE_CHUNKS = 4;
const PROMPT_MAX_KNOWLEDGE_CHARS = 3_200;
const PROMPT_MAX_REMINDERS = 10;
const SEARCH_CANDIDATE_MULTIPLIER = 3;
const SEARCH_MAX_CANDIDATES = 40;

/** Who triggered a change: the user directly (UI/API) or the assistant through a tool. Audited as `metadata.via`. */
export type ChangeOrigin = 'user' | 'assistant';

/** Internal list options (not exposed in the HTTP DTOs): `limit` bounds the rows returned. */
export interface ListLimit {
  limit?: number;
}

export interface PromptMemoryItem {
  id: string;
  category: MemoryCategory;
  kind: MemoryKind;
  project: string | null;
  content: string;
  updatedAt: string;
}

export interface PromptKnowledgeChunk {
  title: string;
  sourceType: KnowledgeSourceType;
  project: string | null;
  content: string;
}

export interface PersonalPromptContext {
  displayName: string;
  timezone: string;
  locale: string;
  bio: string;
  routines: string;
  preferences: string;
  memories: PromptMemoryItem[];
  knowledgeChunks?: PromptKnowledgeChunk[];
  pendingReminders: { id: string; title: string; dueAt: string }[];
}

export interface SearchMemoriesOptions {
  category?: MemoryCategory;
  kind?: MemoryKind;
  project?: string;
  includeOutdated?: boolean;
  limit?: number;
}

export interface SearchKnowledgeOptions {
  project?: string;
  limit?: number;
}

interface RawMemoryRow {
  id: string;
  category: MemoryCategory;
  kind: MemoryKind;
  status: MemoryStatus;
  project: string | null;
  source_detail: string | null;
  superseded_by_id: string | null;
  content: string;
  source: MemorySource;
  created_at: Date;
  updated_at: Date;
}

interface RawKnowledgeRow {
  id: string;
  source_type: KnowledgeSourceType;
  source_key: string;
  title: string;
  project: string | null;
  chunk_index: number;
  content: string;
}

function clampLimit(limit: number | undefined, max: number): number {
  return limit === undefined ? max : Math.min(Math.max(1, Math.trunc(limit)), max);
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function defaultKindForCategory(category: MemoryCategory): MemoryKind {
  if (category === 'preference') return 'preference';
  if (category === 'decision') return 'decision';
  return 'fact';
}

function memoryKindWeight(kind: MemoryKind): number {
  return kind === 'hypothesis' ? 0.9 : 1.1;
}

function slugifySourceKey(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 160);
  return slug || 'note';
}

function toProfileDto(profile: UserProfile | null): UserProfileDto {
  return {
    timezone: profile?.timezone ?? DEFAULT_TIMEZONE,
    locale: profile?.locale ?? DEFAULT_LOCALE,
    bio: profile?.bio ?? '',
    routines: profile?.routines ?? '',
    preferences: profile?.preferences ?? '',
    ntfyTopic: profile?.ntfyTopic ?? null,
    quietHoursStart: profile?.quietHoursStart ?? null,
    quietHoursEnd: profile?.quietHoursEnd ?? null,
    updatedAt: profile ? profile.updatedAt.toISOString() : null,
  };
}

function toMemoryDto(m: UserMemory): MemoryDto {
  return {
    id: m.id,
    category: m.category,
    kind: m.kind,
    status: m.status,
    project: m.project,
    sourceDetail: m.sourceDetail,
    supersededById: m.supersededById,
    content: m.content,
    source: m.source,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

function rawMemoryToDto(r: RawMemoryRow): MemoryDto {
  return {
    id: r.id,
    category: r.category,
    kind: r.kind,
    status: r.status,
    project: r.project,
    sourceDetail: r.source_detail,
    supersededById: r.superseded_by_id,
    content: r.content,
    source: r.source,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function rawKnowledgeToHit(
  r: RawKnowledgeRow,
  score: number,
  matchType: SearchMatchType,
): KnowledgeHitDto {
  return {
    id: r.id,
    sourceType: r.source_type,
    sourceKey: r.source_key,
    title: r.title,
    project: r.project,
    chunkIndex: r.chunk_index,
    content: r.content,
    score,
    matchType,
  };
}

function toReminderDto(r: Reminder): ReminderDto {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    dueAt: r.dueAt.toISOString(),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
  };
}

/**
 * Manages personal context (profile, enriched semantic memories, lightweight RAG knowledge base,
 * reminders) per user. All data here is considered sensitive (ADR-0007, ADR-0026): only injected
 * into local LLM prompts.
 */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly embedding: EmbeddingService,
  ) {}

  async getProfile(user: AuthenticatedUser): Promise<UserProfileDto> {
    const profile = await this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    return toProfileDto(profile);
  }

  async updateProfile(user: AuthenticatedUser, dto: UpdateProfileDto): Promise<UserProfileDto> {
    if (dto.timezone !== undefined && !isValidTimeZone(dto.timezone)) {
      throw new BadRequestException('Invalid IANA timezone');
    }
    if (dto.locale !== undefined && !isValidLocale(dto.locale)) {
      throw new BadRequestException('Invalid BCP 47 locale');
    }
    const nextNtfyTopic = dto.ntfyTopic === undefined ? undefined : normalizeOptionalText(dto.ntfyTopic);
    const profile = await this.prisma.userProfile.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        timezone: dto.timezone ?? DEFAULT_TIMEZONE,
        locale: dto.locale ?? DEFAULT_LOCALE,
        bio: dto.bio ?? '',
        routines: dto.routines ?? '',
        preferences: dto.preferences ?? '',
        ntfyTopic: nextNtfyTopic ?? null,
        quietHoursStart: dto.quietHoursStart ?? null,
        quietHoursEnd: dto.quietHoursEnd ?? null,
      },
      update: {
        ...(dto.timezone !== undefined && { timezone: dto.timezone }),
        ...(dto.locale !== undefined && { locale: dto.locale }),
        ...(dto.bio !== undefined && { bio: dto.bio }),
        ...(dto.routines !== undefined && { routines: dto.routines }),
        ...(dto.preferences !== undefined && { preferences: dto.preferences }),
        ...(nextNtfyTopic !== undefined && { ntfyTopic: nextNtfyTopic }),
        ...(dto.quietHoursStart !== undefined && { quietHoursStart: dto.quietHoursStart }),
        ...(dto.quietHoursEnd !== undefined && { quietHoursEnd: dto.quietHoursEnd }),
      },
    });
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'profile.update',
      outcome: 'success',
      target: { type: 'profile', id: profile.id },
    });
    return toProfileDto(profile);
  }

  async listMemories(user: AuthenticatedUser, query: ListMemoriesQueryDto & ListLimit = {}): Promise<MemoryDto[]> {
    const statusFilter = query.status ?? 'active';
    const rows = await this.prisma.userMemory.findMany({
      where: {
        userId: user.id,
        ...(statusFilter !== 'all' && { status: statusFilter }),
        ...(query.category && { category: query.category }),
        ...(query.kind && { kind: query.kind }),
        ...(query.project?.trim() && { project: { equals: query.project.trim(), mode: 'insensitive' } }),
        ...(query.q?.trim() && { content: { contains: query.q.trim(), mode: 'insensitive' } }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: clampLimit(query.limit, MAX_TOTAL_MEMORIES_PER_USER),
    });
    return rows.map(toMemoryDto);
  }

  async createMemory(
    user: AuthenticatedUser,
    dto: CreateMemoryDto,
    source: MemorySource = 'user',
  ): Promise<CreateMemoryResponseDto> {
    const content = dto.content.trim();
    if (!content) throw new BadRequestException('Memory content cannot be empty');

    const category: MemoryCategory = dto.category ?? 'general';
    const kind: MemoryKind = dto.kind ?? defaultKindForCategory(category);
    const project = normalizeOptionalText(dto.project);
    const sourceDetail = normalizeOptionalText(dto.sourceDetail);

    // Count + create under a per-user transaction-scoped advisory lock so concurrent requests
    // cannot exceed the limit (released automatically on commit/rollback).
    const { memory, activeSnapshot } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`user_memory:${user.id}`}::text))`;

      if (dto.supersedesId) {
        const target = await tx.userMemory.findFirst({
          where: { id: dto.supersedesId, userId: user.id },
          select: { id: true },
        });
        if (!target) throw new NotFoundException('Memory to supersede not found');
      }

      const [activeCount, totalCount] = await Promise.all([
        tx.userMemory.count({ where: { userId: user.id, status: 'active' } }),
        tx.userMemory.count({ where: { userId: user.id } }),
      ]);
      // Replacing an active memory frees its active slot.
      if (activeCount >= MAX_MEMORIES_PER_USER && !dto.supersedesId) {
        throw new BadRequestException(`Memory limit reached (${MAX_MEMORIES_PER_USER})`);
      }
      if (totalCount >= MAX_TOTAL_MEMORIES_PER_USER) {
        throw new BadRequestException(`Total memory archive limit reached (${MAX_TOTAL_MEMORIES_PER_USER})`);
      }

      const created = await tx.userMemory.create({
        data: {
          userId: user.id,
          category,
          kind,
          status: 'active',
          project,
          sourceDetail,
          content,
          source,
        },
      });

      if (dto.supersedesId) {
        await tx.userMemory.update({
          where: { id: dto.supersedesId },
          data: { status: 'outdated', supersededById: created.id },
        });
      }

      const existing = await tx.userMemory.findMany({
        where: { userId: user.id, status: 'active', id: { not: created.id } },
        orderBy: [{ updatedAt: 'desc' }],
        take: 100,
        select: { id: true, content: true, category: true, kind: true, project: true },
      });

      return { memory: created, activeSnapshot: existing };
    });

    // Best-effort embedding outside the advisory-lock transaction.
    await this.storeMemoryEmbedding(user.id, memory.id, project ? `${project}: ${content}` : content);

    const conflictIds = findPotentialConflictIds({ content, category, project }, activeSnapshot);
    const conflictMap = new Map(activeSnapshot.map((item) => [item.id, item]));
    const potentialConflicts: MemoryConflictDto[] = conflictIds
      .map((id) => conflictMap.get(id))
      .filter((item): item is (typeof activeSnapshot)[number] => item !== undefined)
      .map((item) => ({
        id: item.id,
        content: item.content,
        category: item.category,
        kind: item.kind,
        project: item.project,
      }));

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'memory.create',
      outcome: 'success',
      target: { type: 'memory', id: memory.id },
      metadata: {
        category: memory.category,
        kind: memory.kind,
        source,
        via: source,
        ...(project && { project }),
        ...(dto.supersedesId && { supersedesId: dto.supersedesId }),
        ...(potentialConflicts.length > 0 && { potentialConflictCount: potentialConflicts.length }),
      },
    });

    const response: CreateMemoryResponseDto = toMemoryDto(memory);
    if (potentialConflicts.length > 0) {
      response.potentialConflicts = potentialConflicts;
    }
    return response;
  }

  async updateMemory(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateMemoryDto,
    origin: ChangeOrigin = 'user',
  ): Promise<MemoryDto> {
    const existing = await this.prisma.userMemory.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Memory not found');

    const nextContent = dto.content !== undefined ? dto.content.trim() : existing.content;
    if (!nextContent) throw new BadRequestException('Memory content cannot be empty');

    const nextProject = dto.project === undefined ? existing.project : normalizeOptionalText(dto.project);
    const contentChanged = dto.content !== undefined && nextContent !== existing.content;
    const projectChanged = dto.project !== undefined && nextProject !== existing.project;

    const updated = await this.prisma.userMemory.update({
      where: { id },
      data: {
        ...(dto.content !== undefined && { content: nextContent }),
        ...(dto.category !== undefined && { category: dto.category }),
        ...(dto.kind !== undefined && { kind: dto.kind }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.project !== undefined && { project: nextProject }),
      },
    });

    if (contentChanged || projectChanged) {
      await this.storeMemoryEmbedding(user.id, updated.id, nextProject ? `${nextProject}: ${nextContent}` : nextContent);
    }

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'memory.update',
      outcome: 'success',
      target: { type: 'memory', id },
      metadata: { via: origin, status: updated.status, kind: updated.kind },
    });
    return toMemoryDto(updated);
  }

  async deleteMemory(user: AuthenticatedUser, id: string, origin: ChangeOrigin = 'user'): Promise<void> {
    const deleted = await this.prisma.userMemory.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count !== 1) throw new NotFoundException('Memory not found');
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'memory.delete',
      outcome: 'success',
      target: { type: 'memory', id },
      metadata: { via: origin },
    });
  }

  async searchMemories(
    user: AuthenticatedUser,
    query: string,
    options: SearchMemoriesOptions = {},
  ): Promise<MemorySearchHitDto[]> {
    const trimmed = query.trim();
    const limit = clampLimit(options.limit, 50);
    if (!trimmed) {
      const list = await this.listMemories(user, {
        category: options.category,
        kind: options.kind,
        project: options.project,
        status: options.includeOutdated ? 'all' : 'active',
        limit,
      });
      return list.map((m) => ({ ...m, score: 0, matchType: 'lexical' }));
    }

    const candidates = Math.min(limit * SEARCH_CANDIDATE_MULTIPLIER, SEARCH_MAX_CANDIDATES);
    const projectFilter = normalizeOptionalText(options.project);
    const filters: Prisma.Sql[] = [Prisma.sql`user_id = ${user.id}::uuid`];
    if (!options.includeOutdated) filters.push(Prisma.sql`status = 'active'::"memory_status"`);
    if (options.category) filters.push(Prisma.sql`category = ${options.category}::"memory_category"`);
    if (options.kind) filters.push(Prisma.sql`kind = ${options.kind}::"memory_kind"`);
    if (projectFilter) filters.push(Prisma.sql`LOWER(project) = LOWER(${projectFilter})`);
    const whereClause = Prisma.join(filters, ' AND ');
    const likePattern = `%${trimmed}%`;

    const lexicalPromise = this.prisma.$queryRaw<RawMemoryRow[]>`
      SELECT id, category, kind, status, project, source_detail, superseded_by_id, content, source, created_at, updated_at
      FROM user_memories
      WHERE ${whereClause}
        AND (
          to_tsvector('spanish', content) @@ plainto_tsquery('spanish', ${trimmed})
          OR to_tsvector('simple', coalesce(project, '') || ' ' || content) @@ plainto_tsquery('simple', ${trimmed})
          OR content ILIKE ${likePattern}
          OR coalesce(project, '') ILIKE ${likePattern}
        )
      ORDER BY (
        ts_rank_cd(to_tsvector('spanish', content), plainto_tsquery('spanish', ${trimmed}))
        + ts_rank_cd(to_tsvector('simple', coalesce(project, '') || ' ' || content), plainto_tsquery('simple', ${trimmed}))
        + CASE WHEN content ILIKE ${likePattern} THEN 0.25 ELSE 0 END
      ) DESC, updated_at DESC
      LIMIT ${candidates}
    `;

    const embeddedQuery = this.embedding.enabled ? await this.embedding.embed(trimmed) : null;
    const semanticPromise = embeddedQuery
      ? this.prisma.$queryRaw<RawMemoryRow[]>`
          SELECT id, category, kind, status, project, source_detail, superseded_by_id, content, source, created_at, updated_at
          FROM user_memories
          WHERE ${whereClause}
            AND embedding IS NOT NULL
            AND embedding_model = ${embeddedQuery.model}
          ORDER BY embedding <=> ${toPgVectorLiteral(embeddedQuery.vector)}::vector ASC
          LIMIT ${candidates}
        `
      : Promise.resolve<RawMemoryRow[]>([]);

    const [lexicalRows, semanticRows] = await Promise.all([lexicalPromise, semanticPromise]);
    const fused = fuseReciprocalRank(
      lexicalRows.map(rawMemoryToDto),
      semanticRows.map(rawMemoryToDto),
      { kindWeight: (item) => memoryKindWeight(item.kind) },
    );

    if (fused.length > 0) {
      return fused.slice(0, limit).map(({ item, score, matchType }) => ({ ...item, score, matchType }));
    }

    // Lightweight lexical token fallback when full-text/ILIKE returns nothing (e.g. partial multi-word queries).
    const recent = await this.listMemories(user, {
      category: options.category,
      kind: options.kind,
      project: projectFilter ?? undefined,
      status: options.includeOutdated ? 'all' : 'active',
      limit: 50,
    });
    return recent
      .map((item) => ({ item, score: lexicalOverlapScore(trimmed, item.content, item.project) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ item, score }) => ({ ...item, score: Number(score.toFixed(4)), matchType: 'lexical' }));
  }

  async searchMemoriesFromQuery(user: AuthenticatedUser, query: SearchMemoriesQueryDto): Promise<MemorySearchHitDto[]> {
    return this.searchMemories(user, query.q, {
      category: query.category,
      kind: query.kind,
      project: query.project,
      includeOutdated: query.includeOutdated === 'true',
      limit: query.limit,
    });
  }

  // ---------------------------------------------------------------------------
  // Lightweight personal knowledge base (RAG, ADR-0026)
  // ---------------------------------------------------------------------------

  async listKnowledgeDocuments(
    user: AuthenticatedUser,
    query: ListKnowledgeQueryDto = {},
  ): Promise<KnowledgeDocumentSummaryDto[]> {
    const project = normalizeOptionalText(query.project);
    const rows = await this.prisma.knowledgeChunk.findMany({
      where: {
        userId: user.id,
        ...(project && { project: { equals: project, mode: 'insensitive' } }),
      },
      select: {
        sourceType: true,
        sourceKey: true,
        title: true,
        project: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: MAX_KNOWLEDGE_CHUNKS_PER_USER,
    });

    const grouped = new Map<string, KnowledgeDocumentSummaryDto>();
    for (const row of rows) {
      const key = `${row.sourceType}::${row.sourceKey}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.chunkCount += 1;
        if (row.updatedAt.toISOString() > existing.updatedAt) {
          existing.updatedAt = row.updatedAt.toISOString();
        }
      } else {
        grouped.set(key, {
          sourceType: row.sourceType,
          sourceKey: row.sourceKey,
          title: row.title,
          project: row.project,
          chunkCount: 1,
          updatedAt: row.updatedAt.toISOString(),
        });
      }
    }
    return [...grouped.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async upsertKnowledgeDocument(
    user: AuthenticatedUser,
    dto: UpsertKnowledgeDocumentDto,
    origin: ChangeOrigin = 'user',
  ): Promise<KnowledgeDocumentSummaryDto> {
    const title = dto.title.trim();
    const content = dto.content.trim();
    if (!title) throw new BadRequestException('Document title cannot be empty');
    if (!content) throw new BadRequestException('Document content cannot be empty');
    if (content.length > MAX_KNOWLEDGE_CONTENT_CHARS) {
      throw new BadRequestException(`Document exceeds maximum size (${MAX_KNOWLEDGE_CONTENT_CHARS} chars)`);
    }

    const sourceType: KnowledgeSourceType = dto.sourceType ?? 'note';
    const sourceKey = normalizeOptionalText(dto.sourceKey) ?? slugifySourceKey(title);
    const project = normalizeOptionalText(dto.project);
    const chunks = chunkDocument(content, KNOWLEDGE_CHUNK_MAX_CHARS, KNOWLEDGE_CHUNK_OVERLAP_CHARS);
    if (chunks.length === 0) throw new BadRequestException('Document content produced no chunks');

    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`knowledge:${user.id}`}::text))`;

      const existingSameDoc = await tx.knowledgeChunk.count({
        where: { userId: user.id, sourceType, sourceKey },
      });
      const existingOtherChunks = await tx.knowledgeChunk.count({
        where: { userId: user.id, NOT: { sourceType, sourceKey } },
      });
      if (existingOtherChunks + chunks.length > MAX_KNOWLEDGE_CHUNKS_PER_USER) {
        throw new BadRequestException(`Knowledge chunk limit reached (${MAX_KNOWLEDGE_CHUNKS_PER_USER})`);
      }

      if (existingSameDoc === 0) {
        const distinctDocs = await tx.knowledgeChunk.groupBy({
          by: ['sourceType', 'sourceKey'],
          where: { userId: user.id },
        });
        if (distinctDocs.length >= MAX_KNOWLEDGE_DOCS_PER_USER) {
          throw new BadRequestException(`Knowledge document limit reached (${MAX_KNOWLEDGE_DOCS_PER_USER})`);
        }
      } else {
        await tx.knowledgeChunk.deleteMany({ where: { userId: user.id, sourceType, sourceKey } });
      }

      const created: KnowledgeChunk[] = [];
      for (let i = 0; i < chunks.length; i++) {
        created.push(
          await tx.knowledgeChunk.create({
            data: {
              userId: user.id,
              sourceType,
              sourceKey,
              title,
              project,
              chunkIndex: i,
              content: chunks[i]!,
            },
          }),
        );
      }
      return created;
    });

    // Best-effort embeddings for each chunk outside the advisory lock.
    if (this.embedding.enabled) {
      for (const chunk of saved) {
        await this.storeKnowledgeEmbedding(
          user.id,
          chunk.id,
          project ? `${title} (${project})\n${chunk.content}` : `${title}\n${chunk.content}`,
        );
      }
    }

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'knowledge.upsert',
      outcome: 'success',
      target: { type: 'knowledge', id: `${sourceType}:${sourceKey}` },
      metadata: { sourceType, chunkCount: saved.length, ...(project && { project }), via: origin },
    });

    return {
      sourceType,
      sourceKey,
      title,
      project,
      chunkCount: saved.length,
      updatedAt: saved.at(-1)?.updatedAt.toISOString() ?? new Date().toISOString(),
    };
  }

  async deleteKnowledgeDocument(
    user: AuthenticatedUser,
    query: DeleteKnowledgeQueryDto,
    origin: ChangeOrigin = 'user',
  ): Promise<void> {
    const deleted = await this.prisma.knowledgeChunk.deleteMany({
      where: {
        userId: user.id,
        sourceType: query.sourceType,
        sourceKey: query.sourceKey,
      },
    });
    if (deleted.count === 0) throw new NotFoundException('Knowledge document not found');
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'knowledge.delete',
      outcome: 'success',
      target: { type: 'knowledge', id: `${query.sourceType}:${query.sourceKey}` },
      metadata: { deletedChunks: deleted.count, via: origin },
    });
  }

  async searchKnowledge(
    user: AuthenticatedUser,
    query: string,
    options: SearchKnowledgeOptions = {},
  ): Promise<KnowledgeHitDto[]> {
    const trimmed = query.trim();
    const limit = clampLimit(options.limit, 20);
    if (!trimmed) return [];

    const candidates = Math.min(limit * SEARCH_CANDIDATE_MULTIPLIER, SEARCH_MAX_CANDIDATES);
    const projectFilter = normalizeOptionalText(options.project);
    const filters: Prisma.Sql[] = [Prisma.sql`user_id = ${user.id}::uuid`];
    if (projectFilter) filters.push(Prisma.sql`LOWER(project) = LOWER(${projectFilter})`);
    const whereClause = Prisma.join(filters, ' AND ');
    const likePattern = `%${trimmed}%`;

    const lexicalPromise = this.prisma.$queryRaw<RawKnowledgeRow[]>`
      SELECT id, source_type, source_key, title, project, chunk_index, content
      FROM knowledge_chunks
      WHERE ${whereClause}
        AND (
          to_tsvector('spanish', title || ' ' || content) @@ plainto_tsquery('spanish', ${trimmed})
          OR to_tsvector('simple', coalesce(project, '') || ' ' || title || ' ' || content) @@ plainto_tsquery('simple', ${trimmed})
          OR title ILIKE ${likePattern}
          OR content ILIKE ${likePattern}
        )
      ORDER BY (
        ts_rank_cd(to_tsvector('spanish', title || ' ' || content), plainto_tsquery('spanish', ${trimmed}))
        + ts_rank_cd(to_tsvector('simple', coalesce(project, '') || ' ' || title || ' ' || content), plainto_tsquery('simple', ${trimmed}))
        + CASE WHEN content ILIKE ${likePattern} OR title ILIKE ${likePattern} THEN 0.25 ELSE 0 END
      ) DESC, updated_at DESC
      LIMIT ${candidates}
    `;

    const embeddedQuery = this.embedding.enabled ? await this.embedding.embed(trimmed) : null;
    const semanticPromise = embeddedQuery
      ? this.prisma.$queryRaw<RawKnowledgeRow[]>`
          SELECT id, source_type, source_key, title, project, chunk_index, content
          FROM knowledge_chunks
          WHERE ${whereClause}
            AND embedding IS NOT NULL
            AND embedding_model = ${embeddedQuery.model}
          ORDER BY embedding <=> ${toPgVectorLiteral(embeddedQuery.vector)}::vector ASC
          LIMIT ${candidates}
        `
      : Promise.resolve<RawKnowledgeRow[]>([]);

    const [lexicalRows, semanticRows] = await Promise.all([lexicalPromise, semanticPromise]);
    const fused = fuseReciprocalRank(lexicalRows, semanticRows);

    return fused
      .slice(0, limit)
      .map(({ item, score, matchType }) => rawKnowledgeToHit(item, score, matchType));
  }

  async searchKnowledgeFromQuery(user: AuthenticatedUser, query: SearchKnowledgeQueryDto): Promise<KnowledgeHitDto[]> {
    return this.searchKnowledge(user, query.q, { project: query.project, limit: query.limit });
  }

  // ---------------------------------------------------------------------------
  // Reminders
  // ---------------------------------------------------------------------------

  async listReminders(user: AuthenticatedUser, query: ListRemindersQueryDto & ListLimit = {}): Promise<ReminderDto[]> {
    const rows = await this.prisma.reminder.findMany({
      where: {
        userId: user.id,
        ...(query.status && { status: query.status }),
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: clampLimit(query.limit, MAX_PENDING_REMINDERS_PER_USER),
    });
    return rows.map(toReminderDto);
  }

  async createReminder(
    user: AuthenticatedUser,
    dto: CreateReminderDto,
    origin: ChangeOrigin = 'user',
  ): Promise<ReminderDto> {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Reminder title cannot be empty');
    const dueAt = new Date(dto.dueAt);
    if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid dueAt date');

    const reminder = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reminder:${user.id}`}::text))`;
      const pendingCount = await tx.reminder.count({ where: { userId: user.id, status: 'pending' } });
      if (pendingCount >= MAX_PENDING_REMINDERS_PER_USER) {
        throw new BadRequestException(`Pending reminder limit reached (${MAX_PENDING_REMINDERS_PER_USER})`);
      }
      return tx.reminder.create({
        data: {
          userId: user.id,
          title,
          notes: dto.notes?.trim() || null,
          dueAt,
        },
      });
    });
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'reminder.create',
      outcome: 'success',
      target: { type: 'reminder', id: reminder.id },
      metadata: { via: origin },
    });
    return toReminderDto(reminder);
  }

  async updateReminder(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateReminderDto,
    origin: ChangeOrigin = 'user',
  ): Promise<ReminderDto> {
    const existing = await this.prisma.reminder.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Reminder not found');

    let dueAt: Date | undefined;
    if (dto.dueAt !== undefined) {
      dueAt = new Date(dto.dueAt);
      if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid dueAt date');
    }

    const nextStatus: ReminderStatus = dto.status ?? existing.status;
    const completedAt =
      nextStatus === 'completed'
        ? (existing.completedAt ?? new Date())
        : nextStatus === 'pending'
          ? null
          : existing.completedAt;
    // A rescheduled or reopened reminder must be notified again when it becomes due.
    const resetNotification =
      (dueAt !== undefined && dueAt.getTime() !== existing.dueAt.getTime()) ||
      (nextStatus === 'pending' && existing.status !== 'pending');

    const updated = await this.prisma.reminder.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: dto.title.trim() }),
        ...(dto.notes !== undefined && { notes: dto.notes.trim() || null }),
        ...(dueAt !== undefined && { dueAt }),
        ...(dto.status !== undefined && { status: dto.status, completedAt }),
        ...(resetNotification && { notifiedAt: null }),
      },
    });
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'reminder.update',
      outcome: 'success',
      target: { type: 'reminder', id },
      metadata: { status: updated.status, via: origin },
    });
    return toReminderDto(updated);
  }

  /**
   * Builds personal context for local LLM prompts only (ADR-0007, ADR-0026).
   * When `queryText` is provided, performs selective hybrid retrieval over active memories and
   * personal knowledge chunks instead of blindly dumping the newest rows.
   */
  async getPromptContext(user: AuthenticatedUser, queryText?: string): Promise<PersonalPromptContext> {
    const trimmedQuery = queryText?.trim() ?? '';
    const profilePromise = this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    const remindersPromise = this.prisma.reminder.findMany({
      where: { userId: user.id, status: 'pending' },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: PROMPT_MAX_REMINDERS,
      select: { id: true, title: true, dueAt: true },
    });

    let selectedMemories: PromptMemoryItem[];
    let knowledgeChunks: PromptKnowledgeChunk[] = [];

    if (trimmedQuery) {
      const [profile, reminders, relevant, coreRecent, hits] = await Promise.all([
        profilePromise,
        remindersPromise,
        this.searchMemories(user, trimmedQuery, { limit: PROMPT_RELEVANT_MEMORIES }).catch((err: unknown) => {
          this.logger.warn(`Selective memory search failed: ${err instanceof Error ? err.name : 'unknown'}`);
          return [] as MemorySearchHitDto[];
        }),
        this.prisma.userMemory.findMany({
          where: {
            userId: user.id,
            status: 'active',
            category: { in: ['preference', 'routine', 'project'] },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: PROMPT_CORE_MEMORIES,
          select: { id: true, category: true, kind: true, project: true, content: true, updatedAt: true },
        }),
        this.searchKnowledge(user, trimmedQuery, { limit: PROMPT_MAX_KNOWLEDGE_CHUNKS }).catch((err: unknown) => {
          this.logger.warn(`Knowledge RAG search failed: ${err instanceof Error ? err.name : 'unknown'}`);
          return [] as KnowledgeHitDto[];
        }),
      ]);

      const merged = new Map<string, PromptMemoryItem>();
      for (const m of relevant) {
        merged.set(m.id, {
          id: m.id,
          category: m.category,
          kind: m.kind,
          project: m.project,
          content: m.content,
          updatedAt: m.updatedAt,
        });
      }
      for (const m of coreRecent) {
        if (merged.size >= PROMPT_MAX_MEMORIES) break;
        if (!merged.has(m.id)) {
          merged.set(m.id, {
            id: m.id,
            category: m.category,
            kind: m.kind,
            project: m.project,
            content: m.content,
            updatedAt: m.updatedAt.toISOString(),
          });
        }
      }
      selectedMemories = [...merged.values()].slice(0, PROMPT_MAX_MEMORIES);

      let ragBudget = PROMPT_MAX_KNOWLEDGE_CHARS;
      knowledgeChunks = [];
      for (const hit of hits) {
        if (hit.content.length > ragBudget && knowledgeChunks.length > 0) break;
        const snippet = hit.content.length > ragBudget ? hit.content.slice(0, ragBudget) : hit.content;
        ragBudget -= snippet.length;
        knowledgeChunks.push({
          title: hit.title,
          sourceType: hit.sourceType,
          project: hit.project,
          content: snippet,
        });
        if (ragBudget <= 0) break;
      }

      return {
        displayName: user.displayName,
        timezone: profile?.timezone ?? DEFAULT_TIMEZONE,
        locale: profile?.locale ?? DEFAULT_LOCALE,
        bio: profile?.bio ?? '',
        routines: profile?.routines ?? '',
        preferences: profile?.preferences ?? '',
        memories: selectedMemories,
        ...(knowledgeChunks.length > 0 && { knowledgeChunks }),
        pendingReminders: reminders.map((r) => ({ id: r.id, title: r.title, dueAt: r.dueAt.toISOString() })),
      };
    }

    const [profile, memories, reminders] = await Promise.all([
      profilePromise,
      this.prisma.userMemory.findMany({
        where: { userId: user.id, status: 'active' },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: PROMPT_MAX_MEMORIES,
        select: { id: true, category: true, kind: true, project: true, content: true, updatedAt: true },
      }),
      remindersPromise,
    ]);

    selectedMemories = memories.map((m) => ({
      id: m.id,
      category: m.category,
      kind: m.kind,
      project: m.project,
      content: m.content,
      updatedAt: m.updatedAt.toISOString(),
    }));

    return {
      displayName: user.displayName,
      timezone: profile?.timezone ?? DEFAULT_TIMEZONE,
      locale: profile?.locale ?? DEFAULT_LOCALE,
      bio: profile?.bio ?? '',
      routines: profile?.routines ?? '',
      preferences: profile?.preferences ?? '',
      memories: selectedMemories,
      pendingReminders: reminders.map((r) => ({ id: r.id, title: r.title, dueAt: r.dueAt.toISOString() })),
    };
  }

  private async storeMemoryEmbedding(userId: string, memoryId: string, text: string): Promise<void> {
    if (!this.embedding.enabled) {
      await this.prisma.$executeRaw`
        UPDATE user_memories
        SET embedding = NULL, embedding_model = NULL
        WHERE id = ${memoryId}::uuid AND user_id = ${userId}::uuid
      `.catch(() => undefined);
      return;
    }
    const result = await this.embedding.embed(text);
    if (!result) {
      await this.prisma.$executeRaw`
        UPDATE user_memories
        SET embedding = NULL, embedding_model = NULL
        WHERE id = ${memoryId}::uuid AND user_id = ${userId}::uuid
      `.catch(() => undefined);
      return;
    }
    const literal = toPgVectorLiteral(result.vector);
    await this.prisma.$executeRaw`
      UPDATE user_memories
      SET embedding = ${literal}::vector, embedding_model = ${result.model}
      WHERE id = ${memoryId}::uuid AND user_id = ${userId}::uuid
    `.catch((err: unknown) => {
      this.logger.warn(`Failed to store memory embedding: ${err instanceof Error ? err.name : 'unknown'}`);
    });
  }

  private async storeKnowledgeEmbedding(userId: string, chunkId: string, text: string): Promise<void> {
    const result = await this.embedding.embed(text);
    if (!result) return;
    const literal = toPgVectorLiteral(result.vector);
    await this.prisma.$executeRaw`
      UPDATE knowledge_chunks
      SET embedding = ${literal}::vector, embedding_model = ${result.model}
      WHERE id = ${chunkId}::uuid AND user_id = ${userId}::uuid
    `.catch((err: unknown) => {
      this.logger.warn(`Failed to store knowledge embedding: ${err instanceof Error ? err.name : 'unknown'}`);
    });
  }
}
