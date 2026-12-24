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

/** Client-side state filter for the containers table (text search lives in the Table header). */
export function useContainerFilter(items: readonly ContainerSummary[]) {
  const [state, setState] = useState<ContainerStateFilter>('all');

  const filtered = useMemo(() => items.filter((container) => matchesState(container, state)), [items, state]);

  return { state, setState, filtered };
}
