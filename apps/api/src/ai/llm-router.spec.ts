import type { AppConfigService } from '../config/app-config.service.js';
import { LlmRouter } from './llm-router.js';
import type { LlmProvider, ProviderLocality } from './llm.types.js';

const fake = (id: string, locality: ProviderLocality) => ({ id, locality }) as LlmProvider;
const config = (defaultProvider = 'ollama') => ({ ai: { defaultProvider } }) as AppConfigService;

describe('LlmRouter', () => {
  const router = new LlmRouter([fake('ollama', 'local'), fake('openai', 'cloud')], config());

  it('uses the default (local) provider when none is requested', () => {
    expect(router.select({ sensitivity: 'standard' }).id).toBe('ollama');
  });

  it('honours an explicit provider choice for standard data', () => {
    expect(router.select({ providerId: 'openai', sensitivity: 'standard' }).id).toBe('openai');
  });

  it('refuses (does not silently reroute) sensitive data to a cloud provider', () => {
    expect(() => router.select({ providerId: 'openai', sensitivity: 'sensitive' })).toThrow(
      expect.objectContaining({ code: 'sensitive_data_blocked' }),
    );
    expect(router.select({ sensitivity: 'sensitive' }).locality).toBe('local');
  });

  it('rejects unknown or disabled providers', () => {
    expect(() => router.select({ providerId: 'anthropic', sensitivity: 'standard' })).toThrow(
      expect.objectContaining({ code: 'provider_not_available' }),
    );
  });

  it('fails at startup if the default provider is missing or not local', () => {
    expect(() => new LlmRouter([fake('ollama', 'local')], config('openai'))).toThrow(/not a registered provider/);
    expect(() => new LlmRouter([fake('openai', 'cloud')], config('openai'))).toThrow(/must be a local provider/);
  });

  describe('routeDuringGamingMode (ADR-0017)', () => {
    it('holds local requests when the cloud fallback is not enabled', () => {
      expect(router.routeDuringGamingMode({ sensitivity: 'standard' }, false)).toEqual({ kind: 'hold' });
      expect(router.routeDuringGamingMode({ providerId: 'ollama', sensitivity: 'standard' }, false)).toEqual({
        kind: 'hold',
      });
    });

    it('moves standard local requests to the cloud provider when the fallback is enabled', () => {
      const decision = router.routeDuringGamingMode({ sensitivity: 'standard' }, true);
      expect(decision).toMatchObject({ kind: 'provider', rerouted: true });
      expect(decision.kind === 'provider' && decision.provider.id).toBe('openai');
    });

    it('never moves sensitive requests to cloud', () => {
      expect(router.routeDuringGamingMode({ sensitivity: 'sensitive' }, true)).toEqual({ kind: 'hold' });
    });

    it('holds when the fallback is enabled but no cloud provider is registered (CLOUD_ENABLED=false)', () => {
      const localOnly = new LlmRouter([fake('ollama', 'local')], config());
      expect(localOnly.routeDuringGamingMode({ sensitivity: 'standard' }, true)).toEqual({ kind: 'hold' });
    });

    it('keeps an explicit cloud choice and its sensitivity policy', () => {
      expect(router.routeDuringGamingMode({ providerId: 'openai', sensitivity: 'standard' }, false)).toMatchObject({
        kind: 'provider',
        rerouted: false,
      });
      expect(() => router.routeDuringGamingMode({ providerId: 'openai', sensitivity: 'sensitive' }, true)).toThrow(
        expect.objectContaining({ code: 'sensitive_data_blocked' }),
      );
    });
  });
});
