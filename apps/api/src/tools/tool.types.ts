import type { ClassConstructor } from 'class-transformer';
import type { ProviderLocality } from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import type { RiskLevel, ToolInvocationSource, UserRole } from '../generated/prisma/client.js';

/**
 * Read tools only observe (L0). Write tools change something (L1 benign, L2 operational).
 * L3 (destructive: format, delete, shell, firewall...) is not representable and never implemented.
 */
export type ToolCategory = 'read' | 'write';

/** JSON Schema subset shown to models and clients. The DTO (`argsType`) is the real validator. */
export interface ToolParametersSchema {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties: false;
}

export interface ToolContext {
  user: AuthenticatedUser;
  invocationId: string;
  /** Aborted on timeout: executors must pass it to any I/O they perform. */
  signal: AbortSignal;
  /** Who requested the invocation (UI/API or a model). Undefined is treated as `llm` by personal tools. */
  source?: ToolInvocationSource;
  /** Locality of the LLM provider proposing the call (fail closed for `llm` calls). */
  providerLocality?: ProviderLocality;
}

export interface ToolDefinition<TArgs extends object = object, TResult = unknown> {
  /** Fixed identifier `<domain>.<action>`, e.g. `system.api_health`. */
  readonly id: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly riskLevel: RiskLevel;
  /** Roles allowed to invoke it. L2 tools must be admin-only. */
  readonly requiredRoles: readonly UserRole[];
  readonly parameters: ToolParametersSchema;
  /** class-validator DTO: arguments are validated against it (whitelist, no extra properties). */
  readonly argsType: ClassConstructor<TArgs>;
  /** Default 10 s. */
  readonly timeoutMs?: number;
  /**
   * Reads or writes the user's personal data (profile, memories, reminders, later home state).
   * Personal tools are never offered to cloud LLMs (ADR-0007); ChatService filters on this flag.
   */
  readonly personal?: boolean;
  /** Optional readiness check for opt-in external integrations; false hides the tool from LLM prompts. */
  isAvailable?(): boolean;
  execute(args: TArgs, context: ToolContext): Promise<TResult>;
}

/** Injection token: every tool definition in the allowlist (static, registered in code). */
export const TOOL_DEFINITIONS = Symbol('TOOL_DEFINITIONS');

export const TOOL_ID_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
export const DEFAULT_TOOL_TIMEOUT_MS = 10_000;
export const MAX_TOOL_RESULT_BYTES = 32_768;

/** Arguments-less tools. */
export class NoArguments {}
export const NO_PARAMETERS: ToolParametersSchema = { type: 'object', properties: {}, additionalProperties: false };
