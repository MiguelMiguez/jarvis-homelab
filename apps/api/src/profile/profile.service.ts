import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import type {
  MemoryCategory,
  MemorySource,
  Reminder,
  ReminderStatus,
  UserMemory,
  UserProfile,
} from '../generated/prisma/client.js';
import type {
  CreateMemoryDto,
  CreateReminderDto,
  ListMemoriesQueryDto,
  ListRemindersQueryDto,
  MemoryDto,
  ReminderDto,
  UpdateProfileDto,
  UpdateReminderDto,
  UserProfileDto,
} from './dto/profile.dto.js';
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, isValidLocale, isValidTimeZone } from './locale.js';

export { DEFAULT_LOCALE, DEFAULT_TIMEZONE } from './locale.js';
export const MAX_MEMORIES_PER_USER = 200;
export const MAX_PENDING_REMINDERS_PER_USER = 100;
const PROMPT_MAX_MEMORIES = 30;
const PROMPT_MAX_REMINDERS = 10;

/** Who triggered a change: the user directly (UI/API) or the assistant through a tool. Audited as `metadata.via`. */
export type ChangeOrigin = 'user' | 'assistant';

/** Internal list options (not exposed in the HTTP DTOs): `limit` bounds the rows returned. */
export interface ListLimit {
  limit?: number;
}

export interface PersonalPromptContext {
  displayName: string;
  timezone: string;
  locale: string;
  bio: string;
  routines: string;
  preferences: string;
  memories: { id: string; category: MemoryCategory; content: string }[];
  pendingReminders: { id: string; title: string; dueAt: string }[];
}

function clampLimit(limit: number | undefined, max: number): number {
  return limit === undefined ? max : Math.min(Math.max(1, Math.trunc(limit)), max);
}

function toProfileDto(profile: UserProfile | null): UserProfileDto {
  return {
    timezone: profile?.timezone ?? DEFAULT_TIMEZONE,
    locale: profile?.locale ?? DEFAULT_LOCALE,
    bio: profile?.bio ?? '',
    routines: profile?.routines ?? '',
    preferences: profile?.preferences ?? '',
    updatedAt: profile ? profile.updatedAt.toISOString() : null,
  };
}

function toMemoryDto(m: UserMemory): MemoryDto {
  return {
    id: m.id,
    category: m.category,
    content: m.content,
    source: m.source,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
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
 * Manages personal context (profile, memories, reminders) per user.
 * All data here is considered sensitive (ADR-0007): only injected into local LLM prompts.
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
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
    const profile = await this.prisma.userProfile.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        timezone: dto.timezone ?? DEFAULT_TIMEZONE,
        locale: dto.locale ?? DEFAULT_LOCALE,
        bio: dto.bio ?? '',
        routines: dto.routines ?? '',
        preferences: dto.preferences ?? '',
      },
      update: {
        ...(dto.timezone !== undefined && { timezone: dto.timezone }),
        ...(dto.locale !== undefined && { locale: dto.locale }),
        ...(dto.bio !== undefined && { bio: dto.bio }),
        ...(dto.routines !== undefined && { routines: dto.routines }),
        ...(dto.preferences !== undefined && { preferences: dto.preferences }),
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
    const rows = await this.prisma.userMemory.findMany({
      where: {
        userId: user.id,
        ...(query.category && { category: query.category }),
        ...(query.q?.trim() && { content: { contains: query.q.trim(), mode: 'insensitive' } }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: clampLimit(query.limit, MAX_MEMORIES_PER_USER),
    });
    return rows.map(toMemoryDto);
  }

  async createMemory(
    user: AuthenticatedUser,
    dto: CreateMemoryDto,
    source: MemorySource = 'user',
  ): Promise<MemoryDto> {
    const content = dto.content.trim();
    if (!content) throw new BadRequestException('Memory content cannot be empty');

    // Count + create under a per-user transaction-scoped advisory lock so concurrent requests
    // cannot exceed the limit (released automatically on commit/rollback).
    const memory = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`user_memory:${user.id}`}::text))`;
      const count = await tx.userMemory.count({ where: { userId: user.id } });
      if (count >= MAX_MEMORIES_PER_USER) {
        throw new BadRequestException(`Memory limit reached (${MAX_MEMORIES_PER_USER})`);
      }
      return tx.userMemory.create({
        data: {
          userId: user.id,
          category: dto.category ?? 'general',
          content,
          source,
        },
      });
    });
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'memory.create',
      outcome: 'success',
      target: { type: 'memory', id: memory.id },
      metadata: { category: memory.category, source, via: source },
    });
    return toMemoryDto(memory);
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

  /** Builds personal context for local LLM prompts only. */
  async getPromptContext(user: AuthenticatedUser): Promise<PersonalPromptContext> {
    const [profile, memories, reminders] = await Promise.all([
      this.prisma.userProfile.findUnique({ where: { userId: user.id } }),
      this.prisma.userMemory.findMany({
        where: { userId: user.id },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: PROMPT_MAX_MEMORIES,
        select: { id: true, category: true, content: true },
      }),
      this.prisma.reminder.findMany({
        where: { userId: user.id, status: 'pending' },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: PROMPT_MAX_REMINDERS,
        select: { id: true, title: true, dueAt: true },
      }),
    ]);

    return {
      displayName: user.displayName,
      timezone: profile?.timezone ?? DEFAULT_TIMEZONE,
      locale: profile?.locale ?? DEFAULT_LOCALE,
      bio: profile?.bio ?? '',
      routines: profile?.routines ?? '',
      preferences: profile?.preferences ?? '',
      memories,
      pendingReminders: reminders.map((r) => ({ id: r.id, title: r.title, dueAt: r.dueAt.toISOString() })),
    };
  }
}
