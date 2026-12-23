import {
  type ArgumentMetadata,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  MEDIA_TITLE_MAX_LENGTH,
  MEDIA_WEBHOOK_VALIDATION_PIPE,
  MediaWebhookController,
  MediaWebhookPayloadDto,
} from './media-webhook.controller.js';

describe('MediaWebhookController', () => {
  const SECRET = 'super-secret-media-webhook-key';

  function makeController(secret: string | null = SECRET) {
    const config = { media: { webhookSecret: secret } };
    const ntfy = { sendBestEffort: vi.fn(async () => true) };
    return { controller: new MediaWebhookController(config as never, ntfy as never), ntfy };
  }

  it('fails closed with 503 when MEDIA_WEBHOOK_SECRET is not configured', async () => {
    const { controller } = makeController(null);
    await expect(controller.handleMediaEvent(SECRET, { eventType: 'Download' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('rejects missing or invalid secret with 401', async () => {
    const { controller, ntfy } = makeController();
    await expect(controller.handleMediaEvent('wrong-secret', { eventType: 'Download' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();
  });

  it('sends ntfy push notification when Radarr/Sonarr reports a Download event', async () => {
    const { controller, ntfy } = makeController();
    const res = await controller.handleMediaEvent(SECRET, {
      eventType: 'Download',
      movie: { title: 'Interstellar', year: 2014 },
    });

    expect(res).toEqual({ accepted: true, notified: true });
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Listo en Jellyfin: Interstellar (2014)',
      }),
    );
  });

  it('accepts non-download events without sending a notification', async () => {
    const { controller, ntfy } = makeController();
    const res = await controller.handleMediaEvent(SECRET, { eventType: 'Test' });
    expect(res).toEqual({ accepted: true, notified: false });
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();
  });

  it('mentions the quality upgrade when a Download event has isUpgrade=true', async () => {
    const { controller, ntfy } = makeController();
    await controller.handleMediaEvent(SECRET, {
      eventType: 'Download',
      isUpgrade: true,
      series: { title: 'Dark' },
    });
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Listo en Jellyfin: Dark', message: expect.stringContaining('mejoró la calidad') }),
    );
  });

  describe('body validation (same pipes as the real route)', () => {
    // Trimmed but realistic Radarr v5 "On Import" payload, including fields JARVIS does not declare.
    const radarrPayload = {
      eventType: 'Download',
      instanceName: 'Radarr',
      applicationUrl: '',
      isUpgrade: false,
      downloadClient: 'qBittorrent',
      downloadClientType: 'qBittorrent',
      downloadId: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01',
      movie: {
        id: 12,
        title: 'Interstellar',
        year: 2014,
        releaseDate: '2015-03-31',
        folderPath: '/movies/Interstellar (2014)',
        tmdbId: 157336,
        imdbId: 'tt0816692',
        tags: [],
      },
      remoteMovie: { tmdbId: 157336, imdbId: 'tt0816692', title: 'Interstellar', year: 2014 },
      movieFile: {
        id: 34,
        relativePath: 'Interstellar (2014).mkv',
        path: '/downloads/complete/Interstellar.2014.1080p.mkv',
        quality: 'Bluray-1080p',
        qualityVersion: 1,
        size: 9876543210,
      },
      release: { releaseTitle: 'Interstellar.2014.1080p', indexer: 'Example', size: 9876543210 },
      customFormatInfo: { customFormats: [], customFormatScore: 0 },
    };
    // What the global pipe sees for this route: the param type is an interface → design type Object.
    const globalPipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const bodyMeta: ArgumentMetadata = { type: 'body', metatype: Object, data: undefined };

    async function runRoutePipes(value: unknown) {
      const afterGlobal = await globalPipe.transform(value, bodyMeta);
      return MEDIA_WEBHOOK_VALIDATION_PIPE.transform(afterGlobal, bodyMeta) as Promise<MediaWebhookPayloadDto>;
    }

    it('accepts a real Radarr payload with extra fields and strips the unknown ones', async () => {
      const body = await runRoutePipes(radarrPayload);

      expect(body).toBeInstanceOf(MediaWebhookPayloadDto);
      expect(body).toEqual({
        eventType: 'Download',
        isUpgrade: false,
        movie: { title: 'Interstellar', year: 2014 },
      });

      const { controller, ntfy } = makeController();
      await expect(controller.handleMediaEvent(SECRET, body)).resolves.toEqual({ accepted: true, notified: true });
      expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Listo en Jellyfin: Interstellar (2014)' }),
      );
    });

    it('rejects an oversize movie title with 400', async () => {
      const payload = { ...radarrPayload, movie: { ...radarrPayload.movie, title: 'x'.repeat(MEDIA_TITLE_MAX_LENGTH + 1) } };
      await expect(runRoutePipes(payload)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a non-integer year with 400', async () => {
      const payload = { ...radarrPayload, movie: { title: 'Interstellar', year: '2014abc' } };
      await expect(runRoutePipes(payload)).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
