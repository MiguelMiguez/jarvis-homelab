import type { TaskModelKey } from '../settings/dto/settings.dto.js';

export const AGENT_IDS = [
  'orchestrator',
  'homelab',
  'research',
  'developer',
  'memory',
  'workspace',
  'productivity',
  'media',
  'home',
] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export const AGENT_SELECTOR_VALUES = ['auto', ...AGENT_IDS] as const;
export type AgentSelector = (typeof AGENT_SELECTOR_VALUES)[number];

export interface AgentProfile {
  readonly id: AgentId;
  readonly name: string;
  readonly description: string;
  readonly systemInstructions: string;
  /** '*' allows every tool already granted by role & locality; otherwise exact id or prefix ending in '.' or '_'. */
  readonly allowedToolPrefixes: readonly string[];
  /** Preserves per-specialist primary prefixes when multiple specialists are composed. */
  readonly composedDomainPrefixes?: readonly (readonly string[])[];
  /** Bounded sequential LLM ↔ tool round-trips (1–10). */
  readonly maxSteps: number;
  /** Optional SettingsModule override key (local models only). */
  readonly taskModelKey?: TaskModelKey;
}
