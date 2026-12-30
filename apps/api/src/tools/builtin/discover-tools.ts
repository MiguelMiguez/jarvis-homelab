import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { SemanticToolRetriever } from '../semantic-tool-retriever.service.js';
import { ToolRegistry } from '../tool-registry.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

export class DiscoverToolsArgs {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  query: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  domain?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  limit?: number;
}

export interface DiscoveredToolSummary {
  id: string;
  category: 'read' | 'write';
  riskLevel: 'L0' | 'L1' | 'L2';
  description: string;
  requiredParameters: string[];
}

export interface DiscoverToolsResult {
  query: string;
  matches: DiscoveredToolSummary[];
  totalAvailable: number;
}

/**
 * Safe L0 read-only meta-tool (ADR-0030): lets the model discover additional permitted tools
 * mid-turn when a required capability is outside the initial 10–14 tool cap.
 *
 * Strictly enforces RBAC, provider locality (`personal: true` never leaks to cloud LLMs,
 * fail-closed when locality is missing for `llm` calls) and `isAvailable()`.
 */
@Injectable()
export class ToolsDiscoverTool implements ToolDefinition<DiscoverToolsArgs, DiscoverToolsResult> {
  readonly id = 'tools.discover';
  readonly description =
    'Busca y descubre herramientas disponibles adicionales por capacidad o dominio cuando falta una herramienta en el turno actual.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = false;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Capacidad, acción o dominio que necesitás encontrar (ej. "cancelar descarga", "crear issue github").',
      },
      domain: {
        type: 'string',
        maxLength: 40,
        description:
          'Filtro opcional de prefijo de dominio (ej. "productivity", "automation", "memory", "notion", "homelab", "github", "home", "media").',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 8,
        description: 'Cantidad máxima de herramientas a devolver (por defecto 6, máximo 8).',
      },
    },
    required: ['query'],
    additionalProperties: false,
  };
  readonly argsType = DiscoverToolsArgs;

  private readonly retriever: SemanticToolRetriever;
  private registryResolver?: () => ToolRegistry;

  constructor(
    @Optional() retriever?: SemanticToolRetriever,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    this.retriever = retriever ?? new SemanticToolRetriever();
  }

  /** Test hook to supply a ToolRegistry without a NestJS ModuleRef. */
  setRegistryResolver(resolver: () => ToolRegistry): this {
    this.registryResolver = resolver;
    return this;
  }

  async execute(args: DiscoverToolsArgs, context: ToolContext): Promise<DiscoverToolsResult> {
    const registry = this.resolveRegistry();
    // Fail closed for LLM-originated calls: missing providerLocality counts as non-local.
    const isLocal = context.source === 'user' ? true : context.providerLocality === 'local';
    const permitted = registry
      .availableTo(context.user.role)
      .filter((t) => t.id !== this.id && (isLocal || !t.personal) && t.isAvailable?.() !== false);

    const retrieved = await this.retriever.retrieve(args.query, permitted, {
      limit: args.limit ?? 6,
      domain: args.domain,
      minScore: 0.05,
      signal: context.signal,
    });

    return {
      query: args.query,
      matches: retrieved.map(({ tool }) => ({
        id: tool.id,
        category: tool.category,
        riskLevel: tool.riskLevel,
        description: tool.description,
        requiredParameters: tool.parameters.required ?? [],
      })),
      totalAvailable: permitted.length,
    };
  }

  private resolveRegistry(): ToolRegistry {
    if (this.registryResolver) return this.registryResolver();
    if (this.moduleRef) return this.moduleRef.get(ToolRegistry, { strict: false });
    throw new Error('ToolRegistry is not available for tools.discover');
  }
}

export const DISCOVER_TOOLS = [ToolsDiscoverTool];
