import type { PlanStageStatus, ToolExecutionTraceItem } from './chat-trace.types.js';

export interface StageVerifiedEntity {
  toolId: string;
  id?: string;
  title?: string;
  url?: string;
  status?: string;
}

export interface StageHandoffEntry {
  stageId: string;
  title: string;
  status: PlanStageStatus;
  verifiedWrites: { toolId: string; id?: string; title?: string; url?: string }[];
  pendingApprovals: string[];
  failed: { toolId: string; errorCode: string }[];
  entities: StageVerifiedEntity[];
}

const MAX_ENTITIES_PER_TOOL = 8;
const MAX_ENTITIES_PER_STAGE = 16;
const MAX_STR_LEN = 120;

const COLLECTION_KEYS = [
  'items',
  'results',
  'pages',
  'files',
  'repos',
  'issues',
  'tasks',
  'projects',
  'notes',
  'reminders',
  'entities',
  'containers',
] as const;

function pickString(rec: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      return trimmed.length > MAX_STR_LEN ? `${trimmed.slice(0, MAX_STR_LEN - 1)}…` : trimmed;
    }
    if (typeof val === 'number' && Number.isFinite(val) && (key === 'number' || key === 'queueId' || key === 'id')) {
      return String(val);
    }
  }
  return undefined;
}

function toEntity(toolId: string, value: unknown): StageVerifiedEntity | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const id = pickString(rec, ['id', 'uuid', 'pageId', 'fileId', 'memoryId', 'entity_id', 'queueId', 'number']);
  const title = pickString(rec, ['title', 'name', 'full_name', 'subject']);
  const url = pickString(rec, ['url', 'html_url', 'webViewLink', 'permalink']);
  const status = pickString(rec, ['status', 'state']);
  if (!id && !title && !url) return null;
  return {
    toolId,
    ...(id && { id }),
    ...(title && { title }),
    ...(url && { url }),
    ...(status && { status }),
  };
}

/**
 * Extracts compact verified entity references (IDs, titles, URLs, statuses) from raw tool results
 * so downstream stages can reference real identifiers without re-querying or hallucinating.
 */
export function extractVerifiedEntities(toolId: string, result: unknown): StageVerifiedEntity[] {
  if (!result || typeof result !== 'object') return [];
  const out: StageVerifiedEntity[] = [];

  if (Array.isArray(result)) {
    for (const item of result) {
      if (out.length >= MAX_ENTITIES_PER_TOOL) break;
      const entity = toEntity(toolId, item);
      if (entity) out.push(entity);
    }
    return out;
  }

  const rec = result as Record<string, unknown>;
  const direct = toEntity(toolId, rec);
  if (direct) out.push(direct);

  for (const key of COLLECTION_KEYS) {
    const arr = rec[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (out.length >= MAX_ENTITIES_PER_TOOL) return out;
      const entity = toEntity(toolId, item);
      if (entity) out.push(entity);
    }
  }

  return out;
}

export function buildStageHandoffEntry(params: {
  stageId: string;
  title: string;
  status: PlanStageStatus;
  succeededWrites: readonly ToolExecutionTraceItem[];
  pendingApprovals: readonly ToolExecutionTraceItem[];
  failedTools: readonly ToolExecutionTraceItem[];
  entities: readonly StageVerifiedEntity[];
}): StageHandoffEntry {
  const dedupEntities: StageVerifiedEntity[] = [];
  const seen = new Set<string>();
  for (const entity of params.entities) {
    if (dedupEntities.length >= MAX_ENTITIES_PER_STAGE) break;
    const key = `${entity.toolId}:${entity.id ?? ''}:${entity.url ?? ''}:${entity.title ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedupEntities.push(entity);
  }

  return {
    stageId: params.stageId,
    title: params.title,
    status: params.status,
    verifiedWrites: params.succeededWrites.map((w) => {
      const matched = dedupEntities.find((e) => e.toolId === w.toolId);
      const argTitle =
        typeof w.arguments.title === 'string'
          ? w.arguments.title
          : typeof w.arguments.name === 'string'
            ? w.arguments.name
            : undefined;
      return {
        toolId: w.toolId,
        ...(matched?.id && { id: matched.id }),
        ...((matched?.title ?? argTitle) && { title: matched?.title ?? argTitle }),
        ...(matched?.url && { url: matched.url }),
      };
    }),
    pendingApprovals: params.pendingApprovals.map((p) => p.toolId),
    failed: params.failedTools.map((f) => ({ toolId: f.toolId, errorCode: f.errorCode ?? 'error' })),
    entities: dedupEntities,
  };
}

/** Formats prior-stage handoffs into a compact JSON string bounded by `maxChars`. */
export function formatStageHandoffJson(entries: readonly StageHandoffEntry[], maxChars = 2_400): string {
  if (entries.length === 0) return '[]';
  const full = JSON.stringify(entries);
  if (full.length <= maxChars) return full;

  // Compact progressively: drop extra entities first, then keep only the latest stages.
  const compacted = entries.map((e) => ({
    ...e,
    entities: e.entities.slice(0, 4),
  }));
  const compactJson = JSON.stringify(compacted);
  if (compactJson.length <= maxChars) return compactJson;

  const trimmed = compacted.slice(-4).map((e) => ({
    stageId: e.stageId,
    status: e.status,
    verifiedWrites: e.verifiedWrites.slice(0, 4),
    entities: e.entities.slice(0, 2),
  }));
  const trimmedJson = JSON.stringify(trimmed);
  return trimmedJson.length <= maxChars ? trimmedJson : `${trimmedJson.slice(0, maxChars - 1)}…`;
}
