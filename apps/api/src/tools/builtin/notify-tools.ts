import { Injectable } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { NtfyClient, type NtfyPriority } from '../../integrations/notify/ntfy.client.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

const PRIORITIES: readonly NtfyPriority[] = [1, 2, 3, 4, 5];

export class NotifySendArgs {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  message!: string;

  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: NtfyPriority;
}

/** L1: send a push notification to the user's phone via local ntfy (ADR-0012). */
@Injectable()
export class NotifySendTool implements ToolDefinition<NotifySendArgs> {
  readonly id = 'notify.send';
  readonly description = 'Envía una notificación push al celular del usuario a través de ntfy.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  /** Admin-only: the ntfy topic is shared and belongs to the admin (no per-user topics yet). */
  readonly requiredRoles = ['admin'] as const;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 120, description: 'Título breve de la notificación.' },
      message: { type: 'string', minLength: 1, maxLength: 1000, description: 'Cuerpo del mensaje push.' },
      priority: {
        type: 'integer',
        enum: [...PRIORITIES],
        description: 'Prioridad 1 (mínima) a 5 (urgente). Por defecto 3.',
      },
    },
    required: ['message'],
    additionalProperties: false,
  };
  readonly argsType = NotifySendArgs;

  constructor(private readonly ntfy: NtfyClient) {}

  execute(args: NotifySendArgs, context: ToolContext) {
    return this.ntfy.send(
      {
        title: args.title,
        message: args.message,
        priority: args.priority,
      },
      context.signal,
    );
  }
}
