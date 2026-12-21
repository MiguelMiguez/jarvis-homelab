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
});
