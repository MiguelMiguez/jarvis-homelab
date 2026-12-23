import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Public } from '../auth/auth.decorators.js';
import { AppConfigService } from '../config/app-config.service.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';

export const MEDIA_TITLE_MAX_LENGTH = 200;

export class MediaWebhookMovieDto {
  @IsOptional()
  @IsString()
  @MaxLength(MEDIA_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @IsInt()
  year?: number;
}

export class MediaWebhookSeriesDto {
  @IsOptional()
  @IsString()
  @MaxLength(MEDIA_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @IsInt()
  year?: number;
}

/**
 * Subset of the Radarr/Sonarr webhook payload that JARVIS uses. Real payloads carry many more
 * fields (instanceName, applicationUrl, movieFile, episodes, release, downloadClient, ...):
 * they are stripped by MEDIA_WEBHOOK_VALIDATION_PIPE instead of rejected.
 */
export class MediaWebhookPayloadDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  eventType?: string;

  /** Radarr/Sonarr send eventType "Download" with isUpgrade=true when replacing an existing file. */
  @IsOptional()
  @IsBoolean()
  isUpgrade?: boolean;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => MediaWebhookMovieDto)
  movie?: MediaWebhookMovieDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => MediaWebhookSeriesDto)
  series?: MediaWebhookSeriesDto;
}

/**
 * Structural type of the handler parameter. Being an interface, its emitted design type is
 * `Object`, so the global ValidationPipe (forbidNonWhitelisted) skips it and only the
 * route-scoped pipe below validates the body. Other routes keep the strict global behavior.
 */
export interface MediaWebhookPayload {
  eventType?: string;
  isUpgrade?: boolean;
  movie?: MediaWebhookMovieDto;
  series?: MediaWebhookSeriesDto;
}

/** Route-scoped pipe: validates known fields and strips unknown *arr fields instead of failing. */
export const MEDIA_WEBHOOK_VALIDATION_PIPE = new ValidationPipe({
  expectedType: MediaWebhookPayloadDto,
  whitelist: true,
  forbidNonWhitelisted: false,
  transform: true,
});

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
  @ApiBody({ type: MediaWebhookPayloadDto })
  async handleMediaEvent(
    @Headers('x-media-webhook-secret') providedSecret: string | undefined,
    @Body(MEDIA_WEBHOOK_VALIDATION_PIPE) body: MediaWebhookPayload,
  ): Promise<{ accepted: boolean; notified: boolean }> {
    const secret = this.config.media.webhookSecret;
    if (!secret) {
      throw new ServiceUnavailableException('Media webhook is not configured');
    }
    if (!secretsMatch(secret, providedSecret)) {
      throw new UnauthorizedException('Invalid webhook secret');
    }

    const eventType = body.eventType ?? 'Unknown';
    // "Download" is the On Import / On Upgrade event of Radarr and Sonarr (isUpgrade tells them apart).
    if (eventType !== 'Download') {
      return { accepted: true, notified: false };
    }

    const title = body.movie?.title
      ? `${body.movie.title}${body.movie.year ? ` (${body.movie.year})` : ''}`
      : (body.series?.title ?? 'Nuevo contenido');
    const action = body.isUpgrade ? 'mejoró la calidad de' : 'completó la descarga de';

    const notified = await this.ntfy.sendBestEffort({
      title: `Listo en Jellyfin: ${title}`,
      message: `Radarr/Sonarr ${action} "${title}". Ya podés verlo en el TV o en Jellyfin.`,
      priority: 3,
      tags: ['clapper', 'tv'],
    });
    return { accepted: true, notified };
  }
}
