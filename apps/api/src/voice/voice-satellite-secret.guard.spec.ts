import type { ExecutionContext } from '@nestjs/common';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  VOICE_SATELLITE_SECRET_HEADER,
  VoiceSatelliteSecretGuard,
} from './voice-satellite-secret.guard.js';

function makeContext(headers: Record<string, string>, ip = '127.0.0.1'): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers, ip }),
    }),
  } as unknown as ExecutionContext;
}

describe('VoiceSatelliteSecretGuard', () => {
  const SECRET = 'a'.repeat(40);

  it('fails closed with 503 when voice satellite is not configured', async () => {
    const audit = { record: vi.fn(async () => undefined) };
    const guard = new VoiceSatelliteSecretGuard({ voice: { satellite: null } } as never, audit as never);

    await expect(guard.canActivate(makeContext({}))).rejects.toThrow(ServiceUnavailableException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'denied', metadata: { reason: 'not_configured' } }));
  });

  it('rejects missing or invalid secret with 401 without leaking secret', async () => {
    const audit = { record: vi.fn(async () => undefined) };
    const guard = new VoiceSatelliteSecretGuard(
      { voice: { satellite: { secret: SECRET, username: 'miguel' } } } as never,
      audit as never,
    );

    await expect(guard.canActivate(makeContext({}))).rejects.toThrow(UnauthorizedException);
    await expect(
      guard.canActivate(makeContext({ [VOICE_SATELLITE_SECRET_HEADER]: 'wrong' })),
    ).rejects.toThrow(UnauthorizedException);
    expect(audit.record).toHaveBeenCalledTimes(2);
  });

  it('allows valid matching secret', async () => {
    const audit = { record: vi.fn(async () => undefined) };
    const guard = new VoiceSatelliteSecretGuard(
      { voice: { satellite: { secret: SECRET, username: 'miguel' } } } as never,
      audit as never,
    );

    await expect(
      guard.canActivate(makeContext({ [VOICE_SATELLITE_SECRET_HEADER]: SECRET })),
    ).resolves.toBe(true);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
