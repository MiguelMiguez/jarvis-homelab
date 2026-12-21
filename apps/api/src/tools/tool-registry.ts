import { Inject, Injectable } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import type { UserRole } from '../generated/prisma/client.js';
import { TOOL_DEFINITIONS, TOOL_ID_PATTERN, type ToolDefinition } from './tool.types.js';

/** Properties that the DTO validates (what the validator will accept). */
function validatedProperties(argsType: ToolDefinition['argsType']): Set<string> {
  return new Set(
    getMetadataStorage()
      .getTargetValidationMetadatas(argsType, '', true, false)
      .map((m) => m.propertyName),
  );
}

/**
 * Throws if a tool definition breaks the security invariants. Called for every tool at startup,
 * so a misconfigured tool prevents the API from booting instead of being exposed.
 */
export function assertValidTool(tool: ToolDefinition): void {
  const fail = (reason: string) => {
    throw new Error(`Invalid tool "${tool.id}": ${reason}`);
  };
  if (!TOOL_ID_PATTERN.test(tool.id)) fail('id must be <domain>.<action> in lowercase');
  if (!tool.description.trim()) fail('description is required');
  if (!['L0', 'L1', 'L2'].includes(tool.riskLevel)) fail('risk level must be L0, L1 or L2');
  if (tool.category === 'read' && tool.riskLevel !== 'L0') fail('read tools must be L0');
  if (tool.category === 'write' && tool.riskLevel === 'L0') fail('write tools must be L1 or L2');
  if (tool.requiredRoles.length === 0) fail('at least one role is required');
  if (tool.riskLevel === 'L2' && tool.requiredRoles.some((r) => r !== 'admin')) fail('L2 tools are admin-only');

  const schema = tool.parameters;
  if (schema.type !== 'object' || schema.additionalProperties !== false) {
    fail('parameters must be an object schema with additionalProperties: false');
  }
  const declared = new Set(Object.keys(schema.properties));
  const validated = validatedProperties(tool.argsType);
  const mismatch = [...declared].filter((p) => !validated.has(p)).concat([...validated].filter((p) => !declared.has(p)));
  if (mismatch.length > 0) fail(`parameters schema and argsType validators differ on: ${mismatch.join(', ')}`);
  for (const required of schema.required ?? []) {
    if (!declared.has(required)) fail(`required parameter "${required}" is not declared`);
  }
}

/** Static allowlist of tools. Nothing outside it can ever be invoked. */
@Injectable()
export class ToolRegistry {
  private readonly tools: ReadonlyMap<string, ToolDefinition>;

  constructor(@Inject(TOOL_DEFINITIONS) definitions: ToolDefinition[]) {
    const map = new Map<string, ToolDefinition>();
    for (const tool of definitions) {
      assertValidTool(tool);
      if (map.has(tool.id)) throw new Error(`Duplicate tool id "${tool.id}"`);
      map.set(tool.id, tool);
    }
    this.tools = map;
  }

  find(id: string): ToolDefinition | undefined {
    return this.tools.get(id);
  }

  /** Tools a role may invoke (what the UI and, later, the model are shown). */
  availableTo(role: UserRole): ToolDefinition[] {
    return [...this.tools.values()].filter((t) => t.requiredRoles.includes(role));
  }
}
