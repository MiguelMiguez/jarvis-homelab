import { Injectable } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SearxngClient } from '../../integrations/search/searxng.client.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

export class WebSearchArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  query!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}

/** L0: private local web search via SearXNG (ADR-0024). Results are untrusted external data. */
@Injectable()
export class WebSearchTool implements ToolDefinition<WebSearchArgs> {
  readonly id = 'web.search';
  readonly description =
    'Busca información actualizada en Internet usando el buscador local privado (SearXNG). Devuelve títulos, URLs y resúmenes breves.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 300, description: 'Consulta de búsqueda.' },
      limit: { type: 'integer', minimum: 1, maximum: 5, description: 'Máximo de resultados (1–5, por defecto 5).' },
      language: { type: 'string', maxLength: 10, description: 'Idioma opcional (ej. es, en).' },
    },
    required: ['query'],
    additionalProperties: false,
  };
  readonly argsType = WebSearchArgs;
  readonly timeoutMs = 15_000;

  constructor(private readonly searxng: SearxngClient) {}

  async execute(args: WebSearchArgs, context: ToolContext) {
    const results = await this.searxng.search(args.query, {
      limit: args.limit,
      language: args.language,
      signal: context.signal,
    });
    return { query: args.query, count: results.length, results };
  }
}
