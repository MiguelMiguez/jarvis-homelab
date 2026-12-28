import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap/configure-app.js';

/**
 * JSON body limits (no database needed): parsing happens before the guards, so a request that
 * passes the parser reaches the session guard (401), while an oversized one stops at 413.
 */
describe('JSON body limits (e2e)', () => {
  let app: NestExpressApplication;
  const json = (bytes: number) => JSON.stringify({ audioBase64: 'A'.repeat(bytes) });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const post = (path: string, body: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Content-Type', 'application/json')
      .set('X-Jarvis-CSRF', '1')
      .send(body);

  it('rejects a body over 100 kB on regular routes with 413', async () => {
    await post('/api/v1/auth/login', json(150_000)).expect(413);
    await post('/api/v1/chat/conversations', json(150_000)).expect(413);
  });

  it('still accepts small bodies on regular routes (reaches validation/guards)', async () => {
    await post('/api/v1/auth/login', JSON.stringify({ username: 'miguel' })).expect(400);
  });

  it('accepts a body over 100 kB on POST /api/v1/voice/transcribe (reaches the session guard)', async () => {
    await post('/api/v1/voice/transcribe', json(1_000_000)).expect(401);
    await post('/api/v1/voice/transcribe/', json(1_000_000)).expect(401);
    await post('/API/V1/Voice/Transcribe?x=1', json(1_000_000)).expect(401);
  });

  it('rejects bodies over 4 MB on POST /api/v1/voice/transcribe with 413', async () => {
    await post('/api/v1/voice/transcribe', json(4_300_000)).expect(413);
  });

  it('applies the 100 kB limit to the other voice endpoints', async () => {
    await post('/api/v1/voice/synthesize', json(150_000)).expect(413);
  });

  it('allows up to 4 MB on POST /api/v1/voice/satellite/turn and rejects over 4 MB with 413', async () => {
    await post('/api/v1/voice/satellite/turn', json(1_000_000)).expect(503);
    await post('/api/v1/voice/satellite/turn', json(4_300_000)).expect(413);
  });

  it('allows up to 6 MB on POST /api/v1/vision/analyze-image and rejects over 6 MB with 413', async () => {
    const imgJson = (bytes: number) => JSON.stringify({ imageBase64: 'A'.repeat(bytes), mimeType: 'image/jpeg' });
    await post('/api/v1/vision/analyze-image', imgJson(1_500_000)).expect(401);
    await post('/api/v1/vision/analyze-image', imgJson(6_500_000)).expect(413);
  });
});
