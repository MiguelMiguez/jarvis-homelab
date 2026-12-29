import { describe, expect, it } from 'vitest';
import {
  buildAllRecords,
  buildGraphFocusUrlFromRecord,
  buildKanbanCards,
  buildKanbanColumns,
  buildKanbanLinkFromGraphNode,
  cardIdForKnowledge,
} from './kanbanMappers';

const now = '2026-12-29T12:00:00.000Z';

describe('kanbanMappers', () => {
  const sample = buildAllRecords({
    projects: [
      { id: 'p1', name: 'Homelab', slug: 'homelab', description: 'Infra', status: 'active', openTaskCount: 1, noteCount: 1, createdAt: now, updatedAt: now },
    ],
    tasks: [
      { id: 't1', projectId: 'p1', projectName: 'Homelab', title: 'Actualizar API', notes: 'Revisar', status: 'in_progress', priority: 'high', dueAt: null, completedAt: null, createdAt: now, updatedAt: now },
    ],
    notes: [
      { id: 'n1', projectId: 'p1', projectName: 'Homelab', title: 'Notas Docker', content: 'Compose tips', tags: ['docker'], pinned: true, createdAt: now, updatedAt: now },
    ],
    memories: [
      { id: 'm1', category: 'preference', kind: 'preference', status: 'active', project: 'Homelab', sourceDetail: null, supersededById: null, content: 'Usar voz masculina', source: 'user', createdAt: now, updatedAt: now },
    ],
    knowledge: [
      { sourceType: 'note', sourceKey: 'note:n1', title: 'Duplicado de nota', project: 'Homelab', chunkCount: 1, updatedAt: now },
      { sourceType: 'project_doc', sourceKey: 'gdrive:doc1', title: 'Arquitectura', project: 'Homelab', chunkCount: 3, updatedAt: now },
    ],
    reminders: [
      { id: 'r1', title: 'Backup', notes: null, dueAt: now, status: 'pending', createdAt: now, completedAt: null },
    ],
    automations: [
      { id: 'a1', name: 'Resumen', description: 'Diario', enabled: true, scheduleHour: 8, scheduleMinute: 30, daysOfWeek: [1, 2, 3, 4, 5], actionType: 'notify_digest', actionConfig: {}, respectQuietHours: true, lastRunAt: null, createdAt: now, updatedAt: now },
    ],
  });

  it('deduplicates notes already indexed in RAG and maps all 7 entity columns', () => {
    expect(sample.filter((r) => r.kind === 'knowledge')).toHaveLength(1);
    const cols = buildKanbanColumns('all', () => undefined);
    expect(cols.map((c) => c.id)).toEqual(['project', 'task', 'note', 'memory', 'knowledge', 'reminder', 'automation']);
  });

  it('maps status columns, applies filters, and flags highlighted card', () => {
    const taskCols = buildKanbanColumns('task', () => undefined);
    expect(taskCols.map((c) => c.id)).toEqual(['todo', 'in_progress', 'done', 'cancelled']);

    const cards = buildKanbanCards(
      sample,
      'task',
      { query: 'api', project: 'Homelab', tag: '' },
      'task:t1',
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]?.columnId).toBe('in_progress');
    expect(cards[0]?.highlighted).toBe(true);
    expect(cards[0]?.draggable).toBe(true);

    const tagFiltered = buildKanbanCards(sample, 'all', { query: '', project: '', tag: 'docker' }, null);
    expect(tagFiltered.map((c) => c.id)).toEqual(['note:n1']);
  });

  it('builds roundtrip links between graph nodes and kanban', () => {
    expect(
      buildKanbanLinkFromGraphNode({ id: 'task:t1', entityId: 't1', kind: 'task', label: 'T', group: 'task', weight: 1 }),
    ).toEqual({ label: 'Abrir en tablero', to: '/kanban?kind=task&id=t1' });

    expect(
      buildKanbanLinkFromGraphNode({
        id: cardIdForKnowledge('project_doc', 'gdrive:doc1'),
        entityId: 'gdrive:doc1',
        kind: 'knowledge',
        status: 'project_doc',
        label: 'Doc',
        group: 'knowledge',
        weight: 1,
      }),
    ).toEqual({
      label: 'Abrir en tablero',
      to: '/kanban?kind=knowledge&id=gdrive%3Adoc1&sourceType=project_doc',
    });

    expect(
      buildKanbanLinkFromGraphNode({ id: 'hub:memories', entityId: 'hub:memories', kind: 'hub', label: 'Recuerdos', group: 'memory', weight: 3 }),
    ).toEqual({ label: 'Ver sección en tablero', to: '/kanban?kind=memory' });

    expect(
      buildKanbanLinkFromGraphNode({ id: 'tag:docker', entityId: 'docker', kind: 'tag', label: '#docker', group: 'tag', weight: 1 }),
    ).toEqual({ label: 'Filtrar etiqueta en tablero', to: '/kanban?tag=docker' });

    expect(buildGraphFocusUrlFromRecord(sample[0]!)).toBe('/graph?focus=project%3Ap1');
  });
});
