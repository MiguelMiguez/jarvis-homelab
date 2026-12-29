import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KanbanBoard } from './KanbanBoard';

describe('KanbanBoard', () => {
  it('renders columns, card counts, badges, highlighted state and empty labels via props', () => {
    const html = renderToStaticMarkup(
      createElement(KanbanBoard, {
        ariaLabel: 'Tablero de prueba',
        columns: [
          { id: 'todo', title: 'Por hacer', badgeVariant: 'neutral', emptyLabel: 'Nada pendiente' },
          { id: 'done', title: 'Hechas', badgeVariant: 'success', emptyLabel: 'Todavía nada' },
        ],
        cards: [
          {
            id: 'task:1',
            columnId: 'todo',
            title: 'Revisar backups',
            description: 'Verificar restic semanal',
            badges: [{ label: 'alta', variant: 'warning' }],
            highlighted: true,
            draggable: true,
          },
        ],
        onSelectCard: () => undefined,
        onMoveCard: () => undefined,
      }),
    );

    expect(html).toContain('aria-label="Tablero de prueba"');
    expect(html).toContain('Por hacer');
    expect(html).toContain('Hechas');
    expect(html).toContain('Revisar backups');
    expect(html).toContain('Verificar restic semanal');
    expect(html).toContain('alta');
    expect(html).toContain('kanban-board__card--highlighted');
    expect(html).toContain('draggable="true"');
    expect(html).toContain('Todavía nada');
  });
});
