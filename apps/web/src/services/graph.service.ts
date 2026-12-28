import type { KnowledgeGraph } from '../interfaces';
import { api } from './api';

export function fetchKnowledgeGraph(): Promise<KnowledgeGraph> {
  return api.get<KnowledgeGraph>('/v1/profile/graph');
}
