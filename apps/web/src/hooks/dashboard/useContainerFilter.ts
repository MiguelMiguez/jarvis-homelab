import { useMemo, useState } from 'react';
import type { ContainerSummary } from '../../interfaces';

export type ContainerStateFilter = 'all' | 'running' | 'stopped' | 'unhealthy';

export const CONTAINER_STATE_FILTERS: ReadonlyArray<{ value: ContainerStateFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'running', label: 'En ejecución' },
  { value: 'stopped', label: 'Detenidos' },
  { value: 'unhealthy', label: 'No saludables' },
];

function matchesState(container: ContainerSummary, filter: ContainerStateFilter): boolean {
  switch (filter) {
    case 'running':
      return container.state === 'running';
    case 'stopped':
      return container.state !== 'running';
    case 'unhealthy':
      return container.health === 'unhealthy';
    default:
      return true;
  }
}

/** Client-side text + state filter for the containers table. */
export function useContainerFilter(items: readonly ContainerSummary[]) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<ContainerStateFilter>('all');

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items.filter((container) => {
      if (!matchesState(container, state)) return false;
      if (!term) return true;
      return [container.name, container.image, container.project ?? '', container.service ?? '']
        .some((field) => field.toLowerCase().includes(term));
    });
  }, [items, query, state]);

  return { query, setQuery, state, setState, filtered };
}
