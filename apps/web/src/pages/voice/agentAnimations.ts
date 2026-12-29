import type { PendingReply, VoiceStatus } from '../../interfaces';
import type { StatusVariant } from '../../types';

/** Visual states supported by the background agent on `/voice`. */
export type AgentAnimationState =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'searching'
  | 'working'
  | 'speaking'
  | 'error';

/**
 * Local animation asset served from `apps/web/public/agent-animations/`.
 * Keep files local (CSP `default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:`).
 */
export type AgentAnimationAsset =
  | { kind: 'video'; src: string; poster?: string; loop?: boolean }
  | { kind: 'image'; src: string; alt: string };

export interface AgentAnimationConfig {
  state: AgentAnimationState;
  label: string;
  hint: string;
  badgeVariant: StatusVariant;
  /**
   * Drop your animation file into `apps/web/public/agent-animations/` and uncomment/set
   * `asset` below. While `null`, the ambient CSS orb animation renders as fallback.
   */
  asset: AgentAnimationAsset | null;
}

/**
 * Central manifest mapping each JARVIS agent state to its label, tone, and background animation.
 *
 * Example once your animations are ready:
 *   asset: { kind: 'video', src: '/agent-animations/thinking.webm', loop: true }
 *   asset: { kind: 'image', src: '/agent-animations/idle.webp', alt: 'JARVIS en espera' }
 */
export const AGENT_ANIMATIONS: Record<AgentAnimationState, AgentAnimationConfig> = {
  idle: {
    state: 'idle',
    label: 'En espera',
    hint: 'Tocá el micrófono para hablar con JARVIS.',
    badgeVariant: 'neutral',
    asset: null,
  },
  listening: {
    state: 'listening',
    label: 'Escuchando',
    hint: 'Te estoy escuchando. Muteate para enviarlo.',
    badgeVariant: 'accent',
    asset: null,
  },
  transcribing: {
    state: 'transcribing',
    label: 'Transcribiendo',
    hint: 'Procesando tu voz localmente…',
    badgeVariant: 'info',
    asset: null,
  },
  thinking: {
    state: 'thinking',
    label: 'Pensando',
    hint: 'Analizando tu consulta…',
    badgeVariant: 'accent',
    asset: null,
  },
  searching: {
    state: 'searching',
    label: 'Buscando',
    hint: 'Consultando información y herramientas…',
    badgeVariant: 'info',
    asset: null,
  },
  working: {
    state: 'working',
    label: 'Ejecutando',
    hint: 'Completando acciones en tu homelab…',
    badgeVariant: 'warning',
    asset: null,
  },
  speaking: {
    state: 'speaking',
    label: 'Respondiendo',
    hint: 'JARVIS está hablando.',
    badgeVariant: 'success',
    asset: null,
  },
  error: {
    state: 'error',
    label: 'Error',
    hint: 'Hubo un problema. Podés volver a intentar.',
    badgeVariant: 'danger',
    asset: null,
  },
};

export interface DeriveAgentStateInput {
  voiceStatus: VoiceStatus;
  isStreaming: boolean;
  pending?: PendingReply | null;
  error?: string | null;
}

export interface DerivedAgentState {
  state: AgentAnimationState;
  detail?: string;
}

function isSearchTool(toolId: string): boolean {
  const id = toolId.toLowerCase();
  return (
    id === 'web.search' ||
    id === 'web.fetch_page' ||
    id.startsWith('knowledge.') ||
    id === 'home.calendar_events' ||
    id.startsWith('homelab.') ||
    id === 'git.status' ||
    id === 'git.log' ||
    id === 'git.diff' ||
    id.includes('.search') ||
    id.includes('.list') ||
    id.includes('.get')
  );
}

/**
 * Pure priority reducer that determines which background animation state should be active.
 * Priority: listening > transcribing > streaming(searching/working/thinking) > speaking > error > idle.
 */
export function deriveAgentAnimationState(input: DeriveAgentStateInput): DerivedAgentState {
  const { voiceStatus, isStreaming, pending, error } = input;

  if (voiceStatus === 'recording') {
    return { state: 'listening' };
  }
  if (voiceStatus === 'transcribing') {
    return { state: 'transcribing' };
  }

  const activelyGenerating = isStreaming || pending?.status === 'connecting' || pending?.status === 'streaming';
  if (activelyGenerating) {
    const runningTool = [...(pending?.toolActivity ?? [])].reverse().find((item) => item.status === 'running');
    if (runningTool) {
      return {
        state: isSearchTool(runningTool.toolId) ? 'searching' : 'working',
        detail: runningTool.toolId,
      };
    }
    if (pending?.liveStatus?.phase === 'tool_execution') {
      return { state: 'working', detail: pending.liveStatus.label };
    }
    return { state: 'thinking', detail: pending?.liveStatus?.label };
  }

  if (voiceStatus === 'speaking') {
    return { state: 'speaking' };
  }

  if (voiceStatus === 'error' || pending?.status === 'error' || Boolean(error)) {
    return { state: 'error', detail: pending?.error ?? error ?? undefined };
  }

  return { state: 'idle' };
}

/** Formats recording elapsed time as mm:ss. */
export function formatElapsedTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
