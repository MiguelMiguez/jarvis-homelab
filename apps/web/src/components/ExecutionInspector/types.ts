import type { GenerationLiveStatus, MessageExecutionTrace } from '../../interfaces';

export interface ExecutionInspectorProps {
  trace?: MessageExecutionTrace | null;
  liveStatus?: GenerationLiveStatus;
  inFlight?: boolean;
  /** Default expanded state override (used by tests or staged live runs). */
  defaultExpanded?: boolean;
}
