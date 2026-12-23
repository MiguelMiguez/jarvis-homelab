import { Body, Controller, HttpCode, HttpStatus, Ip, Post, UseGuards, ValidationPipe } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Public } from '../auth/auth.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NtfyClient } from '../integrations/notify/ntfy.client.js';
import {
  MEDIA_WEBHOOK_AUDIT_ACTION,
  MEDIA_WEBHOOK_SECRET_HEADER,
  MediaWebhookSecretGuard,
} from './media-webhook-secret.guard.js';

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

/**
 * Receives download-completion webhooks from Radarr / Sonarr (ADR-0018) and pushes an ntfy alert.
 * Authenticated by MediaWebhookSecretGuard (X-Media-Webhook-Secret, per-IP rate limit, fails closed
 * if unconfigured) before the body is validated, plus the global x-jarvis-csrf header. Caddy does
 * not expose /api/v1/webhooks/*: only containers on jarvis-media reach it.
 */
@ApiTags('webhooks')
@Controller('webhooks')
export class MediaWebhookController {
  constructor(
    private readonly ntfy: NtfyClient,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('media')
  @UseGuards(MediaWebhookSecretGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Radarr/Sonarr webhook: notifies via ntfy when a download completes' })
  @ApiHeader({ name: MEDIA_WEBHOOK_SECRET_HEADER, required: true })
  @ApiBody({ type: MediaWebhookPayloadDto })
  async handleMediaEvent(
    @Body(MEDIA_WEBHOOK_VALIDATION_PIPE) body: MediaWebhookPayload,
    @Ip() ip?: string,
  ): Promise<{ accepted: boolean; notified: boolean }> {
    const eventType = body.eventType ?? 'Unknown';
    // "Download" is the On Import / On Upgrade event of Radarr and Sonarr (isUpgrade tells them apart).
    if (eventType !== 'Download') {
      await this.recordAccepted(eventType, false, ip);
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
    await this.recordAccepted(eventType, notified, ip);
    return { accepted: true, notified };
  }

  /** Only the validated eventType (max 64 chars) and the outcome are stored: no secret, no titles. */
  private async recordAccepted(eventType: string, notified: boolean, ipAddress: string | undefined): Promise<void> {
    await this.audit.record({
      actor: { type: 'system' },
      action: MEDIA_WEBHOOK_AUDIT_ACTION,
      outcome: 'success',
      metadata: { eventType, notified },
      ipAddress,
    });
  }
}
