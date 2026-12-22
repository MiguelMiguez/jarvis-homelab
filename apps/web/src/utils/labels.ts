import type {
  ApprovalStatus,
  AuditOutcome,
  ContainerHealth,
  ConversationSensitivity,
  MemoryCategory,
  MemorySource,
  RiskLevel,
  ToolInvocationSource,
  ToolInvocationStatus,
} from '../interfaces';
import type { StatusVariant } from '../types';

/** Domain value -> label + badge variant. Pages use these; components stay agnostic. */
export interface BadgeSpec {
  label: string;
  variant: StatusVariant;
}

export const CONTAINER_HEALTH_BADGE: Record<ContainerHealth, BadgeSpec> = {
  healthy: { label: 'Saludable', variant: 'success' },
  unhealthy: { label: 'No saludable', variant: 'danger' },
  starting: { label: 'Iniciando', variant: 'info' },
  none: { label: 'Sin healthcheck', variant: 'neutral' },
};

export function containerStateBadge(state: string): BadgeSpec {
  switch (state) {
    case 'running':
      return { label: 'En ejecución', variant: 'success' };
    case 'restarting':
      return { label: 'Reiniciando', variant: 'warning' };
    case 'paused':
      return { label: 'Pausado', variant: 'warning' };
    case 'exited':
    case 'dead':
      return { label: state === 'dead' ? 'Muerto' : 'Detenido', variant: 'danger' };
    case 'created':
      return { label: 'Creado', variant: 'neutral' };
    default:
      return { label: state, variant: 'neutral' };
  }
}

export const RISK_BADGE: Record<RiskLevel, BadgeSpec> = {
  L0: { label: 'L0 · Lectura', variant: 'success' },
  L1: { label: 'L1 · Benigna', variant: 'info' },
  L2: { label: 'L2 · Operativa', variant: 'warning' },
};

export const INVOCATION_STATUS_BADGE: Record<ToolInvocationStatus, BadgeSpec> = {
  pending_approval: { label: 'Pendiente de aprobación', variant: 'warning' },
  rejected: { label: 'Rechazada', variant: 'neutral' },
  expired: { label: 'Vencida', variant: 'neutral' },
  running: { label: 'En ejecución', variant: 'info' },
  succeeded: { label: 'Exitosa', variant: 'success' },
  failed: { label: 'Fallida', variant: 'danger' },
};

export const INVOCATION_SOURCE_LABEL: Record<ToolInvocationSource, string> = {
  user: 'Usuario',
  llm: 'Modelo (LLM)',
};

export const APPROVAL_STATUS_BADGE: Record<ApprovalStatus, BadgeSpec> = {
  pending: { label: 'Pendiente', variant: 'warning' },
  approved: { label: 'Aprobada', variant: 'success' },
  rejected: { label: 'Rechazada', variant: 'neutral' },
  expired: { label: 'Vencida', variant: 'neutral' },
};

export const AUDIT_OUTCOME_BADGE: Record<AuditOutcome, BadgeSpec> = {
  success: { label: 'Éxito', variant: 'success' },
  failure: { label: 'Fallo', variant: 'danger' },
  denied: { label: 'Denegado', variant: 'warning' },
};

export const MEMORY_CATEGORY_BADGE: Record<MemoryCategory, BadgeSpec> = {
  general: { label: 'General', variant: 'info' },
  preference: { label: 'Preferencia', variant: 'info' },
  routine: { label: 'Rutina', variant: 'info' },
  fact: { label: 'Dato', variant: 'info' },
  project: { label: 'Proyecto', variant: 'info' },
};

export const MEMORY_SOURCE_LABEL: Record<MemorySource, string> = {
  user: 'Cargado por vos',
  assistant: 'Guardado por JARVIS',
};

export const SENSITIVITY_BADGE: Record<ConversationSensitivity, BadgeSpec> = {
  standard: { label: 'Estándar', variant: 'neutral' },
  sensitive: { label: 'Sensible · solo local', variant: 'warning' },
};
