import { HttpException, type ExecutionContext } from '@nestjs/common';
import { VOICE_REQUESTS_PER_MINUTE, VoiceRateLimitGuard } from './voice-rate-limit.guard.js';

function contextFor(userId: string | undefined, handlerName: string): ExecutionContext {
  const handler = { [handlerName]: () => undefined }[handlerName]!;
  return {
    switchToHttp: () => ({ getRequest: () => ({ auth: userId ? { user: { id: userId } } : undefined }) }),
    getHandler: () => handler,
  } as unknown as ExecutionContext;
}

describe('VoiceRateLimitGuard', () => {
  it(`allows ${VOICE_REQUESTS_PER_MINUTE} requests per user and endpoint per minute, then answers 429 rate_limited`, () => {
    const guard = new VoiceRateLimitGuard();
    for (let i = 0; i < VOICE_REQUESTS_PER_MINUTE; i++) {
      expect(guard.canActivate(contextFor('u1', 'transcribe'))).toBe(true);
    }
    let error: unknown;
    try {
      guard.canActivate(contextFor('u1', 'transcribe'));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({ code: 'rate_limited' });

    // Separate budgets per endpoint and per user.
    expect(guard.canActivate(contextFor('u1', 'synthesize'))).toBe(true);
    expect(guard.canActivate(contextFor('u2', 'transcribe'))).toBe(true);
  });

  it('denies requests without an authenticated user', () => {
    expect(new VoiceRateLimitGuard().canActivate(contextFor(undefined, 'transcribe'))).toBe(false);
  });
});
