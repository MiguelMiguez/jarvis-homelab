import {
  Bell,
  BookOpen,
  Brain,
  CheckSquare,
  FileText,
  FolderKanban,
  KanbanSquare,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { KanbanBoard } from '../../components/KanbanBoard';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { Select } from '../../components/Select';
import { StatusBadge } from '../../components/StatusBadge';
import { Tabs, type TabItem } from '../../components/Tabs';
import { useKanbanBoard } from '../../hooks/kanban/useKanbanBoard';
import type { KnowledgeSourceType } from '../../interfaces';
import {
  buildKanbanCards,
  buildKanbanColumns,
  cardIdForKnowledge,
  isKanbanEntityKind,
  type KanbanEntityKind,
  type KanbanRecord,
  type KanbanViewMode,
} from './kanbanMappers';
import { EntityEditorModal } from './parts/EntityEditorModal';
import './KanbanPage.css';

interface EditorState {
  open: boolean;
  kind: KanbanEntityKind;
  record: KanbanRecord | null;
  initialColumnId?: string;
}

/** `/kanban` — Unified entity & state Kanban board synced with `/graph`. */
export const KanbanPage = () => {
  const board = useKanbanBoard();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const paramKind = searchParams.get('kind');
  const paramId = searchParams.get('id');
  const paramSourceType = searchParams.get('sourceType') as KnowledgeSourceType | null;
  const paramTag = searchParams.get('tag') ?? '';

  const viewMode: KanbanViewMode = isKanbanEntityKind(paramKind) ? paramKind : 'all';

  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [dismissedLinkKey, setDismissedLinkKey] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>({
    open: false,
    kind: 'task',
    record: null,
  });

  const deepLinkKey = paramId && isKanbanEntityKind(paramKind) ? `${paramKind}:${paramSourceType ?? ''}:${paramId}` : null;
  const deepLinkRecord = useMemo(() => {
    if (!deepLinkKey || !paramId || !isKanbanEntityKind(paramKind) || dismissedLinkKey === deepLinkKey) {
      return null;
    }
    const targetCardId =
      paramKind === 'knowledge'
        ? cardIdForKnowledge(paramSourceType ?? 'note', paramId)
        : `${paramKind}:${paramId}`;
    return (
      board.records.find(
        (record) =>
          record.cardId === targetCardId ||
          (record.kind === paramKind &&
            (record.kind === 'knowledge'
              ? record.data.sourceKey === paramId
              : record.data.id === paramId)),
      ) ?? null
    );
  }, [board.records, deepLinkKey, dismissedLinkKey, paramId, paramKind, paramSourceType]);

  const activeEditor: EditorState = editor.open
    ? editor
    : deepLinkRecord
      ? { open: true, kind: deepLinkRecord.kind, record: deepLinkRecord }
      : editor;
  const highlightedCardId = selectedCardId ?? deepLinkRecord?.cardId ?? null;

  const tabs: TabItem[] = useMemo(
    () => [
      { id: 'all', label: 'Por entidad', icon: LayoutGrid },
      { id: 'project', label: 'Proyectos', icon: FolderKanban },
      { id: 'task', label: 'Tareas', icon: CheckSquare },
      { id: 'note', label: 'Notas', icon: FileText },
      { id: 'memory', label: 'Recuerdos', icon: Brain },
      { id: 'knowledge', label: 'RAG', icon: BookOpen },
      { id: 'reminder', label: 'Recordatorios', icon: Bell },
      { id: 'automation', label: 'Automatizaciones', icon: Zap },
    ],
    [],
  );

  const handleOpenCreate = useCallback(
    (kind: KanbanEntityKind, initialColumnId?: string) => {
      setEditor({ open: true, kind, record: null, initialColumnId });
    },
    [setEditor],
  );

  const handleSelectCard = useCallback(
    (cardId: string) => {
      const record = board.records.find((item) => item.cardId === cardId);
      if (!record) return;
      setSelectedCardId(record.cardId);
      setEditor({ open: true, kind: record.kind, record });
    },
    [board.records, setEditor, setSelectedCardId],
  );

  const handleCloseEditor = useCallback(() => {
    setEditor((prev) => ({ ...prev, open: false }));
    if (deepLinkKey) setDismissedLinkKey(deepLinkKey);
    if (searchParams.has('id') || searchParams.has('sourceType')) {
      const next = new URLSearchParams(searchParams);
      next.delete('id');
      next.delete('sourceType');
      setSearchParams(next, { replace: true });
    }
  }, [deepLinkKey, searchParams, setDismissedLinkKey, setEditor, setSearchParams]);

  const clearTagFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('tag');
    setSearchParams(next, { replace: true });
  };

  const handleTabChange = (nextId: string) => {
    const nextMode = nextId as KanbanViewMode;
    setSelectedCardId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    next.delete('sourceType');
    if (nextMode === 'all') next.delete('kind');
    else next.set('kind', nextMode);
    setSearchParams(next, { replace: true });
  };

  const columns = useMemo(
    () => buildKanbanColumns(viewMode, handleOpenCreate),
    [viewMode, handleOpenCreate],
  );

  const cards = useMemo(
    () =>
      buildKanbanCards(
        board.records,
        viewMode,
        { query: search, project: projectFilter, tag: paramTag },
        highlightedCardId,
        (automationId) => void board.runAutomation(automationId),
      ),
    [board, highlightedCardId, paramTag, projectFilter, search, viewMode],
  );

  const projectOptions = useMemo(
    () => [
      { value: '', label: 'Todos los proyectos' },
      ...board.projects.map((p) => ({ value: p.name, label: p.name })),
    ],
    [board.projects],
  );

  const primaryCreateKind: KanbanEntityKind = viewMode === 'all' ? 'task' : viewMode;
  const editorKey = activeEditor.open
    ? `${activeEditor.kind}:${activeEditor.record?.cardId ?? 'new'}:${activeEditor.initialColumnId ?? ''}`
    : 'closed';

  return (
    <section className="kanban-page">
      <PageHeader
        icon={KanbanSquare}
        eyebrow="Personal"
        title="Tablero Kanban"
        description="Editá y organizá manualmente proyectos, tareas, notas, recuerdos, RAG, recordatorios y automatizaciones."
        actionItems={[
          {
            id: 'new',
            label: 'Nuevo',
            icon: Plus,
            variant: 'primary',
            onClick: () => handleOpenCreate(primaryCreateKind),
          },
          {
            id: 'refresh',
            label: 'Actualizar',
            icon: RefreshCw,
            disabled: board.loading,
            onClick: () => void board.reload(),
          },
        ]}
      />

      {board.loading && board.records.length === 0 ? (
        <Loader label="Cargando tablero…" />
      ) : board.error && board.records.length === 0 ? (
        <ErrorState message={board.error} onRetry={() => void board.reload()} />
      ) : (
        <>
          <Tabs
            items={tabs}
            activeId={viewMode}
            onChange={handleTabChange}
            ariaLabel="Modos del tablero Kanban"
            idPrefix="kanban"
          />

          <div className="kanban-page__toolbar">
            <div className="kanban-page__search">
              <Input
                icon={Search}
                type="search"
                size="sm"
                placeholder="Buscar en el tablero…"
                aria-label="Buscar en el tablero"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="kanban-page__project">
              <Select
                size="sm"
                aria-label="Filtrar por proyecto"
                value={projectFilter}
                options={projectOptions}
                onChange={(event) => setProjectFilter(event.target.value)}
              />
            </div>
            {paramTag && (
              <div className="kanban-page__tag-filter">
                <StatusBadge label={`#${paramTag}`} variant="accent" size="md" />
                <Button variant="ghost" size="sm" icon={X} onClick={clearTagFilter}>
                  Quitar filtro
                </Button>
              </div>
            )}
          </div>

          <KanbanBoard
            ariaLabel="Tablero Kanban de entidades personales"
            columns={columns}
            cards={cards}
            onSelectCard={handleSelectCard}
            onMoveCard={
              viewMode !== 'all' && viewMode !== 'knowledge'
                ? (cardId, targetColumnId) => void board.moveCard(cardId, targetColumnId)
                : undefined
            }
          />
        </>
      )}

      <EntityEditorModal
        key={editorKey}
        open={activeEditor.open}
        kind={activeEditor.kind}
        record={activeEditor.record}
        initialColumnId={activeEditor.initialColumnId}
        projects={board.projects}
        saving={board.saving}
        onClose={handleCloseEditor}
        onSave={board.saveEntity}
        onDelete={board.deleteEntity}
        onLoadKnowledgeContent={board.loadKnowledgeContent}
        onNavigateToGraph={(url) => navigate(url)}
      />
    </section>
  );
};
