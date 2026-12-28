export type GraphNodeKind =
  | 'hub'
  | 'project'
  | 'task'
  | 'note'
  | 'memory'
  | 'knowledge'
  | 'reminder'
  | 'automation'
  | 'tag';

export interface KnowledgeGraphNode {
  id: string;
  entityId: string;
  kind: GraphNodeKind;
  label: string;
  group: string;
  weight: number;
  status?: string;
  snippet?: string;
  updatedAt?: string;
  tags?: string[];
}

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
  relation: string;
}

export interface KnowledgeGraphStats {
  projects: number;
  tasks: number;
  notes: number;
  memories: number;
  knowledge: number;
  reminders: number;
  automations: number;
  tags: number;
}

export interface KnowledgeGraph {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  stats: KnowledgeGraphStats;
}
