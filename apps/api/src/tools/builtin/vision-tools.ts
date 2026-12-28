import { Injectable } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { GamingModeStateService } from '../../gaming/gaming-mode.state.js';
import { VisionClient } from '../../integrations/vision/vision.client.js';
import { ToolError } from '../tool-error.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

export class VisionAnalyzeArgs {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  prompt?: string;
}

/**
 * L0 (admin-only, personal: true => NEVER exposed to cloud LLM providers):
 * Takes a single on-demand snapshot from the local USB webcam and analyzes it with local Ollama.
 */
@Injectable()
export class VisionAnalyzeSnapshotTool implements ToolDefinition<VisionAnalyzeArgs> {
  readonly id = 'vision.analyze_snapshot';
  readonly description =
    'Toma una foto puntual de la webcam USB local y la analiza localmente con Ollama (solo local, nunca sale a la nube).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description: 'Pregunta específica sobre lo que se ve en la cámara (máx. 500 caracteres).',
        maxLength: 500,
      },
    },
    additionalProperties: false,
  };
  readonly argsType = VisionAnalyzeArgs;
  readonly timeoutMs = 120_000;

  constructor(
    private readonly vision: VisionClient,
    private readonly gaming: GamingModeStateService,
  ) {}

  isAvailable(): boolean {
    return this.vision.configured;
  }

  async execute(args: VisionAnalyzeArgs, ctx: ToolContext): Promise<unknown> {
    if (await this.gaming.isActive()) {
      throw new ToolError('execution_failed', 'La visión local está en pausa mientras Gaming Mode está activo.');
    }
    return this.vision.analyzeSnapshot(args.prompt, ctx.signal);
  }
}

export const VISION_TOOLS = [VisionAnalyzeSnapshotTool];
