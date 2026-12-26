import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Note, Project, Task } from '../generated/prisma/client.js';
import { HomeAssistantClient } from '../integrations/home-assistant/ha.client.js';
import { ProfileService, type ChangeOrigin } from '../profile/profile.service.js';
import type {
  AgendaDto,
  CreateNoteDto,
  CreateProjectDto,
  CreateTaskDto,
  ListNotesQueryDto,
  ListProjectsQueryDto,
  ListTasksQueryDto,
  NoteDto,
  ProjectDto,
  TaskDto,
  TaskPriorityValue,
  UpdateNoteDto,
  UpdateProjectDto,
  UpdateTaskDto,
} from './dto/productivity.dto.js';

export const MAX_PROJECTS_PER_USER = 100;
export const MAX_OPEN_TASKS_PER_USER = 500;
export const MAX_NOTES_PER_USER = 500;

const PRIORITY_WEIGHT: Record<TaskPriorityValue, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return slug || 'proyecto';
}

export function normalizeTags(tags?: readonly string[]): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim().toLowerCase().slice(0, 32);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

function toProjectDto(p: Project, openTaskCount: number, noteCount: number): ProjectDto {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    status: p.status,
    openTaskCount,
    noteCount,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

function toTaskDto(t: Task & { project?: { name: string } | null }): TaskDto {
  return {
    id: t.id,
    projectId: t.projectId,
    projectName: t.project?.name ?? null,
    title: t.title,
    notes: t.notes,
    status: t.status,
    priority: t.priority,
    dueAt: t.dueAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function toNoteDto(n: Note & { project?: { name: string } | null }): NoteDto {
  return {
    id: n.id,
    projectId: n.projectId,
    projectName: n.project?.name ?? null,
    title: n.title,
    content: n.content,
    tags: n.tags,
    pinned: n.pinned,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

/**
 * Per-user personal productivity service (Stage 5): projects, tasks, notes (auto-indexed in local
 * pgvector RAG via ProfileService) and unified agenda merging tasks + reminders + HA calendars.
 */
@Injectable()
export class ProductivityService {
  private readonly logger = new Logger(ProductivityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profile: ProfileService,
    private readonly ha: HomeAssistantClient,
  ) {}

  // ---------------------------------------------------------------------------
  // Projects
  // ---------------------------------------------------------------------------

  async listProjects(user: AuthenticatedUser, query: ListProjectsQueryDto = {}): Promise<ProjectDto[]> {
    const rows = await this.prisma.project.findMany({
      where: {
        userId: user.id,
        ...(query.status && { status: query.status }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: {
        _count: {
          select: {
            tasks: { where: { status: { in: ['todo', 'in_progress'] } } },
            notes: true,
          },
        },
      },
    });
    return rows.map((p) => toProjectDto(p, p._count.tasks, p._count.notes));
  }

  async createProject(
    user: AuthenticatedUser,
    dto: CreateProjectDto,
    origin: ChangeOrigin = 'user',
  ): Promise<ProjectDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Project name cannot be empty');

    const count = await this.prisma.project.count({ where: { userId: user.id } });
    if (count >= MAX_PROJECTS_PER_USER) {
      throw new BadRequestException(`Project limit reached (${MAX_PROJECTS_PER_USER})`);
    }

    const baseSlug = slugifyProjectName(name);
    const existingSlugs = new Set(
      (
        await this.prisma.project.findMany({
          where: { userId: user.id, slug: { startsWith: baseSlug } },
          select: { slug: true },
        })
      ).map((r) => r.slug),
    );
    let slug = baseSlug;
    let suffix = 2;
    while (existingSlugs.has(slug)) {
      slug = `${baseSlug.slice(0, 56)}-${suffix++}`;
    }

    const created = await this.prisma.project.create({
      data: {
        userId: user.id,
        name,
        slug,
        description: dto.description?.trim() ?? '',
        status: dto.status ?? 'active',
      },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.project_create',
      outcome: 'success',
      target: { type: 'project', id: created.id },
      metadata: { slug: created.slug, via: origin },
    });
    return toProjectDto(created, 0, 0);
  }

  async updateProject(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateProjectDto,
    origin: ChangeOrigin = 'user',
  ): Promise<ProjectDto> {
    const existing = await this.prisma.project.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Project not found');

    const name = dto.name !== undefined ? dto.name.trim() : existing.name;
    if (!name) throw new BadRequestException('Project name cannot be empty');

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name }),
        ...(dto.description !== undefined && { description: dto.description.trim() }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
      include: {
        _count: {
          select: {
            tasks: { where: { status: { in: ['todo', 'in_progress'] } } },
            notes: true,
          },
        },
      },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.project_update',
      outcome: 'success',
      target: { type: 'project', id },
      metadata: { status: updated.status, via: origin },
    });
    return toProjectDto(updated, updated._count.tasks, updated._count.notes);
  }

  async deleteProject(user: AuthenticatedUser, id: string, origin: ChangeOrigin = 'user'): Promise<void> {
    const deleted = await this.prisma.project.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count !== 1) throw new NotFoundException('Project not found');
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.project_delete',
      outcome: 'success',
      target: { type: 'project', id },
      metadata: { via: origin },
    });
  }

  // ---------------------------------------------------------------------------
  // Tasks
  // ---------------------------------------------------------------------------

  async listTasks(user: AuthenticatedUser, query: ListTasksQueryDto = {}): Promise<TaskDto[]> {
    const search = query.q?.trim();
    const rows = await this.prisma.task.findMany({
      where: {
        userId: user.id,
        ...(query.status && { status: query.status }),
        ...(query.priority && { priority: query.priority }),
        ...(query.projectId && { projectId: query.projectId }),
        ...(search && {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { notes: { contains: search, mode: 'insensitive' } },
          ],
        }),
      },
      include: { project: { select: { name: true } } },
      orderBy: [{ dueAt: 'asc' }, { updatedAt: 'desc' }],
      take: MAX_OPEN_TASKS_PER_USER,
    });

    return rows
      .map(toTaskDto)
      .sort((a, b) => {
        const pw = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
        if (pw !== 0) return pw;
        if (a.dueAt && b.dueAt) return a.dueAt.localeCompare(b.dueAt);
        if (a.dueAt) return -1;
        if (b.dueAt) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }

  async createTask(
    user: AuthenticatedUser,
    dto: CreateTaskDto,
    origin: ChangeOrigin = 'user',
  ): Promise<TaskDto> {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Task title cannot be empty');

    const openCount = await this.prisma.task.count({
      where: { userId: user.id, status: { in: ['todo', 'in_progress'] } },
    });
    if (openCount >= MAX_OPEN_TASKS_PER_USER) {
      throw new BadRequestException(`Open task limit reached (${MAX_OPEN_TASKS_PER_USER})`);
    }

    const projectId = dto.projectId ?? null;
    if (projectId) await this.assertOwnedProject(user.id, projectId);

    const created = await this.prisma.task.create({
      data: {
        userId: user.id,
        projectId,
        title,
        notes: dto.notes?.trim() || null,
        priority: dto.priority ?? 'medium',
        dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
      },
      include: { project: { select: { name: true } } },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.task_create',
      outcome: 'success',
      target: { type: 'task', id: created.id },
      metadata: { priority: created.priority, via: origin },
    });
    return toTaskDto(created);
  }

  async updateTask(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateTaskDto,
    origin: ChangeOrigin = 'user',
  ): Promise<TaskDto> {
    const existing = await this.prisma.task.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Task not found');

    if (dto.projectId) await this.assertOwnedProject(user.id, dto.projectId);

    const title = dto.title !== undefined ? dto.title.trim() : existing.title;
    if (!title) throw new BadRequestException('Task title cannot be empty');

    let completedAt: Date | null | undefined;
    if (dto.status === 'done' && existing.status !== 'done') {
      completedAt = new Date();
    } else if ((dto.status === 'todo' || dto.status === 'in_progress') && existing.completedAt) {
      completedAt = null;
    }

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title }),
        ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
        ...(dto.projectId !== undefined && { projectId: dto.projectId }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.priority !== undefined && { priority: dto.priority }),
        ...(dto.dueAt !== undefined && { dueAt: dto.dueAt ? new Date(dto.dueAt) : null }),
        ...(completedAt !== undefined && { completedAt }),
      },
      include: { project: { select: { name: true } } },
    });

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.task_update',
      outcome: 'success',
      target: { type: 'task', id },
      metadata: { status: updated.status, via: origin },
    });
    return toTaskDto(updated);
  }

  async deleteTask(user: AuthenticatedUser, id: string, origin: ChangeOrigin = 'user'): Promise<void> {
    const deleted = await this.prisma.task.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count !== 1) throw new NotFoundException('Task not found');
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.task_delete',
      outcome: 'success',
      target: { type: 'task', id },
      metadata: { via: origin },
    });
  }

  // ---------------------------------------------------------------------------
  // Notes (auto-indexed into local pgvector RAG via ProfileService)
  // ---------------------------------------------------------------------------

  async listNotes(user: AuthenticatedUser, query: ListNotesQueryDto = {}): Promise<NoteDto[]> {
    const search = query.q?.trim();
    const tag = query.tag?.trim().toLowerCase();
    const rows = await this.prisma.note.findMany({
      where: {
        userId: user.id,
        ...(query.projectId && { projectId: query.projectId }),
        ...(tag && { tags: { has: tag } }),
        ...(search && {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { content: { contains: search, mode: 'insensitive' } },
          ],
        }),
      },
      include: { project: { select: { name: true } } },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      take: MAX_NOTES_PER_USER,
    });
    return rows.map(toNoteDto);
  }

  async createNote(
    user: AuthenticatedUser,
    dto: CreateNoteDto,
    origin: ChangeOrigin = 'user',
  ): Promise<NoteDto> {
    const title = dto.title.trim();
    const content = dto.content.trim();
    if (!title) throw new BadRequestException('Note title cannot be empty');
    if (!content) throw new BadRequestException('Note content cannot be empty');

    const count = await this.prisma.note.count({ where: { userId: user.id } });
    if (count >= MAX_NOTES_PER_USER) {
      throw new BadRequestException(`Note limit reached (${MAX_NOTES_PER_USER})`);
    }

    const projectId = dto.projectId ?? null;
    if (projectId) await this.assertOwnedProject(user.id, projectId);

    const created = await this.prisma.note.create({
      data: {
        userId: user.id,
        projectId,
        title,
        content,
        tags: normalizeTags(dto.tags),
        pinned: Boolean(dto.pinned),
      },
      include: { project: { select: { name: true } } },
    });

    await this.syncNoteToRag(user, created, origin);
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.note_create',
      outcome: 'success',
      target: { type: 'note', id: created.id },
      metadata: { pinned: created.pinned, tagCount: created.tags.length, via: origin },
    });
    return toNoteDto(created);
  }

  async updateNote(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateNoteDto,
    origin: ChangeOrigin = 'user',
  ): Promise<NoteDto> {
    const existing = await this.prisma.note.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('Note not found');

    if (dto.projectId) await this.assertOwnedProject(user.id, dto.projectId);

    const title = dto.title !== undefined ? dto.title.trim() : existing.title;
    const content = dto.content !== undefined ? dto.content.trim() : existing.content;
    if (!title) throw new BadRequestException('Note title cannot be empty');
    if (!content) throw new BadRequestException('Note content cannot be empty');

    const updated = await this.prisma.note.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title }),
        ...(dto.content !== undefined && { content }),
        ...(dto.projectId !== undefined && { projectId: dto.projectId }),
        ...(dto.tags !== undefined && { tags: normalizeTags(dto.tags) }),
        ...(dto.pinned !== undefined && { pinned: dto.pinned }),
      },
      include: { project: { select: { name: true } } },
    });

    await this.syncNoteToRag(user, updated, origin);
    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.note_update',
      outcome: 'success',
      target: { type: 'note', id },
      metadata: { pinned: updated.pinned, via: origin },
    });
    return toNoteDto(updated);
  }

  async deleteNote(user: AuthenticatedUser, id: string, origin: ChangeOrigin = 'user'): Promise<void> {
    const deleted = await this.prisma.note.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count !== 1) throw new NotFoundException('Note not found');

    if (typeof this.profile.deleteKnowledgeDocument === 'function') {
      await this.profile
        .deleteKnowledgeDocument(user, { sourceType: 'note', sourceKey: `note:${id}` }, origin)
        .catch(() => undefined);
    }

    await this.audit.record({
      actor: { type: 'user', userId: user.id },
      action: 'productivity.note_delete',
      outcome: 'success',
      target: { type: 'note', id },
      metadata: { via: origin },
    });
  }

  // ---------------------------------------------------------------------------
  // Unified Agenda
  // ---------------------------------------------------------------------------

  async getAgenda(user: AuthenticatedUser, days = 7, now = new Date()): Promise<AgendaDto> {
    const clampedDays = Math.min(30, Math.max(1, Math.trunc(days)));
    const end = new Date(now.getTime() + clampedDays * 86_400_000);

    const [openTasks, pendingReminders, calendarResult] = await Promise.all([
      this.prisma.task.findMany({
        where: { userId: user.id, status: { in: ['todo', 'in_progress'] } },
        include: { project: { select: { name: true } } },
        orderBy: [{ dueAt: 'asc' }, { updatedAt: 'desc' }],
        take: 100,
      }),
      this.prisma.reminder.findMany({
        where: { userId: user.id, status: 'pending', dueAt: { lte: end } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: 30,
      }),
      this.ha.configured
        ? this.ha
            .getAllCalendarEvents(now.toISOString(), end.toISOString(), AbortSignal.timeout(5_000))
            .then((res) => ({ available: true, events: res.events }))
            .catch(() => ({ available: false, events: [] }))
        : Promise.resolve({ available: false, events: [] }),
    ]);

    const overdueTasks: TaskDto[] = [];
    const upcomingTasks: TaskDto[] = [];

    for (const task of openTasks) {
      const dto = toTaskDto(task);
      if (task.dueAt && task.dueAt < now) {
        overdueTasks.push(dto);
      } else if (
        (task.dueAt && task.dueAt <= end) ||
        (!task.dueAt && (task.priority === 'urgent' || task.priority === 'high'))
      ) {
        upcomingTasks.push(dto);
      }
    }

    return {
      generatedAt: now.toISOString(),
      days: clampedDays,
      overdueTasks,
      upcomingTasks: upcomingTasks.slice(0, 30),
      pendingReminders: pendingReminders.map((r) => ({
        id: r.id,
        title: r.title,
        notes: r.notes,
        dueAt: r.dueAt.toISOString(),
      })),
      calendarEvents: calendarResult.events.slice(0, 30),
      calendarAvailable: calendarResult.available,
    };
  }

  private async assertOwnedProject(userId: string, projectId: string): Promise<void> {
    const owned = await this.prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
    if (!owned) throw new NotFoundException('Project not found');
  }

  private async syncNoteToRag(
    user: AuthenticatedUser,
    note: Note & { project?: { name: string } | null },
    origin: ChangeOrigin,
  ): Promise<void> {
    if (typeof this.profile.upsertKnowledgeDocument !== 'function') return;
    await this.profile
      .upsertKnowledgeDocument(
        user,
        {
          sourceType: 'note',
          sourceKey: `note:${note.id}`,
          title: note.title,
          content: note.content,
          project: note.project?.name ?? undefined,
        },
        origin,
      )
      .catch((err: unknown) => {
        this.logger.warn(`Failed to index note ${note.id} into local RAG: ${err instanceof Error ? err.name : 'unknown'}`);
      });
  }
}
