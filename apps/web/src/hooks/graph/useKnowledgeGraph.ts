import { useCallback, useEffect, useState } from 'react';
import type { KnowledgeGraph } from '../../interfaces';
import { fetchKnowledgeGraph } from '../../services/graph.service';

export function useKnowledgeGraph() {
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    return fetchKnowledgeGraph()
      .then((data) => {
        setGraph(data);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el mapa mental.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    return load();
  }, [load]);

  return { graph, loading, error, reload };
}
