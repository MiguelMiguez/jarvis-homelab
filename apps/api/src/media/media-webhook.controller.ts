import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../auth/auth.decorators.js';
import { AppConfigService } from '../config/app-config.service.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';

export class MediaWebhookPayloadDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  eventType?: string;

  @IsOptional()
  @IsObject()
  movie?: { title?: string; year?: number };

  @IsOptional()
  @IsObject()
  series?: { title?: string };
}

function secretsMatch(expected: string, provided: string | undefined): boolean {
  if (!provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Receives download-completion webhooks from Radarr / Sonarr (ADR-0018) and pushes an ntfy alert.
 * Authenticated via X-Media-Webhook-Secret (plus global x-jarvis-csrf header). Fails closed if unconfigured.
 */
@ApiTags('webhooks')
@Controller('webhooks')
export class MediaWebhookController {
  constructor(
    private readonly config: AppConfigService,
    private readonly ntfy: NtfyClient,
  ) {}

  @Public()
  @Post('media')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Radarr/Sonarr webhook: notifies via ntfy when a download completes' })
  async handleMediaEvent(
    @Headers('x-media-webhook-secret') providedSecret: string | undefined,
    @Body() body: MediaWebhookPayloadDto,
  ): Promise<{ accepted: boolean; notified: boolean }> {
    const secret = this.config.media.webhookSecret;
    if (!secret) {
      throw new ServiceUnavailableException('Media webhook is not configured');
    }
    if (!secretsMatch(secret, providedSecret)) {
      throw new UnauthorizedException('Invalid webhook secret');
    }

    const eventType = body.eventType ?? 'Unknown';
    if (eventType !== 'Download' && eventType !== 'Upgrade') {
      return { accepted: true, notified: false };
    }

    const title = body.movie?.title
      ? `${body.movie.title}${body.movie.year ? ` (${body.movie.year})` : ''}`
      : (body.series?.title ?? 'Nuevo contenido');

    const notified = await this.ntfy.sendBestEffort({
      title: `Listo en Jellyfin: ${title}`,
      message: `Radarr/Sonarr completó la descarga (${eventType}). Ya podés verlo en el TV o en Jellyfin.`,
      priority: 3,
      tags: ['clapper', 'tv'],
    });
    return { accepted: true, notified };
  }
}
