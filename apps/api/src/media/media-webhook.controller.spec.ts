import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { vi } from 'vitest';
import { MediaWebhookController } from './media-webhook.controller.js';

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
});
