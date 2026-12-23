import {
  type ArgumentMetadata,
  BadRequestException,
  type ExecutionContext,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  MEDIA_WEBHOOK_REQUESTS_PER_MINUTE,
  MediaWebhookSecretGuard,
} from './media-webhook-secret.guard.js';
import {
  MEDIA_TITLE_MAX_LENGTH,
  MEDIA_WEBHOOK_VALIDATION_PIPE,
  MediaWebhookController,
  MediaWebhookPayloadDto,
} from './media-webhook.controller.js';

describe('MediaWebhookSecretGuard', () => {
  const SECRET = 'a'.repeat(16) + 'super-secret-media-webhook-key';

  function makeGuard(secret: string | null = SECRET) {
    const config = { media: { webhookSecret: secret } };
    const audit = { record: vi.fn(async () => ({})) };
    return { guard: new MediaWebhookSecretGuard(config as never, audit as never), audit };
  }

  function contextFor(headers: Record<string, string | string[]> = {}, ip = '172.20.0.5'): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => ({ ip, headers }) }),
    } as unknown as ExecutionContext;
  }

  it('fails closed with 503 when MEDIA_WEBHOOK_SECRET is not configured', async () => {
    const { guard, audit } = makeGuard(null);
    await expect(guard.canActivate(contextFor({ 'x-media-webhook-secret': SECRET }))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'media.webhook', outcome: 'denied', metadata: { reason: 'not_configured' } }),
    );
  });

  it('rejects a missing or wrong secret with 401 and audits the denial without the secret', async () => {
    const { guard, audit } = makeGuard();
    await expect(guard.canActivate(contextFor())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guard.canActivate(contextFor({ 'x-media-webhook-secret': 'wrong-secret' }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    // Same length, different content.
    await expect(
      guard.canActivate(contextFor({ 'x-media-webhook-secret': SECRET.replace(/.$/, '!') })),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(audit.record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ actor: { type: 'system' }, outcome: 'denied', metadata: { reason: 'missing_secret' } }),
    );
    expect(audit.record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ outcome: 'denied', metadata: { reason: 'invalid_secret' }, ipAddress: '172.20.0.5' }),
    );
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('wrong-secret');
  });

  it('lets the request through with the right secret (no audit: the controller records the outcome)', async () => {
    const { guard, audit } = makeGuard();
    await expect(guard.canActivate(contextFor({ 'x-media-webhook-secret': SECRET }))).resolves.toBe(true);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it(`allows ${MEDIA_WEBHOOK_REQUESTS_PER_MINUTE} requests per IP per minute, then answers 429 rate_limited`, async () => {
    const { guard, audit } = makeGuard();
    const ok = contextFor({ 'x-media-webhook-secret': SECRET });
    for (let i = 0; i < MEDIA_WEBHOOK_REQUESTS_PER_MINUTE; i++) {
      await expect(guard.canActivate(ok)).resolves.toBe(true);
    }

    for (let i = 0; i < 3; i++) {
      const error = await guard.canActivate(ok).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).getResponse()).toMatchObject({ code: 'rate_limited' });
    }
    // One audit row per IP and window, not one per rejected request.
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ metadata: { reason: 'rate_limited' } }));

    // Budget is per source IP.
    await expect(guard.canActivate(contextFor({ 'x-media-webhook-secret': SECRET }, '172.20.0.6'))).resolves.toBe(true);
  });
});

describe('MediaWebhookController', () => {
  function makeController() {
    const ntfy = { sendBestEffort: vi.fn(async () => true) };
    const audit = { record: vi.fn(async () => ({})) };
    return { controller: new MediaWebhookController(ntfy as never, audit as never), ntfy, audit };
  }

  it('protects the route with MediaWebhookSecretGuard (auth runs before the body validation pipe)', () => {
    // '__guards__' is GUARDS_METADATA, the key @UseGuards writes.
    const guards = Reflect.getMetadata('__guards__', MediaWebhookController.prototype.handleMediaEvent) as unknown[];
    expect(guards).toContain(MediaWebhookSecretGuard);
  });

  it('sends ntfy push notification when Radarr/Sonarr reports a Download event', async () => {
    const { controller, ntfy, audit } = makeController();
    const res = await controller.handleMediaEvent(
      {
        eventType: 'Download',
        movie: { title: 'Interstellar', year: 2014 },
      },
      '172.20.0.5',
    );

    expect(res).toEqual({ accepted: true, notified: true });
    expect(ntfy.sendBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Listo en Jellyfin: Interstellar (2014)',
      }),
    );
    expect(audit.record).toHaveBeenCalledWith({
      actor: { type: 'system' },
      action: 'media.webhook',
      outcome: 'success',
      metadata: { eventType: 'Download', notified: true },
      ipAddress: '172.20.0.5',
    });
  });

  it('accepts non-download events without sending a notification', async () => {
    const { controller, ntfy, audit } = makeController();
    const res = await controller.handleMediaEvent({ eventType: 'Test' });
    expect(res).toEqual({ accepted: true, notified: false });
    expect(ntfy.sendBestEffort).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'success', metadata: { eventType: 'Test', notified: false } }),
    );
  });

  it('mentions the quality upgrade when a Download event has isUpgrade=true', async () => {
    const { controller, ntfy } = makeController();
    await controller.handleMediaEvent({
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
      await expect(controller.handleMediaEvent(body)).resolves.toEqual({ accepted: true, notified: true });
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
