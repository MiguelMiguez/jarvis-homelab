import { NodeEnv, validateEnv } from './env.validation.js';

const REQUIRED = {
  DB_PASSWORD: 'test-password',
  SESSION_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('applies safe defaults when optional variables are missing', () => {
    const env = validateEnv(REQUIRED);

    expect(env.NODE_ENV).toBe(NodeEnv.Development);
    expect(env.PORT).toBe(3000);
    expect(env.HOST).toBe('127.0.0.1');
    expect(env.SWAGGER_ENABLED).toBeUndefined();
    expect(env.DB_HOST).toBe('127.0.0.1');
    expect(env.DB_PORT).toBe(5432);
    expect(env.DB_POOL_MAX).toBe(10);
    expect(env.SESSION_COOKIE_SECURE).toBe(true);
    expect(env.SESSION_TTL_HOURS).toBe(168);
    expect(env.TRUST_PROXY).toBe('loopback');
    expect(env.CHAT_MAX_ACTIVE_GENERATIONS_PER_USER).toBe(3);
  });

  it('allows disabling the Secure cookie flag explicitly (plain-HTTP local dev)', () => {
    expect(validateEnv({ ...REQUIRED, SESSION_COOKIE_SECURE: 'false' }).SESSION_COOKIE_SECURE).toBe(false);
  });

  it('treats empty variables as not set (compose "${VAR:-}"), so optional ones use their default', () => {
    const env = validateEnv({
      ...REQUIRED,
      CLOUD_BASE_URL: '',
      CLOUD_API_KEY: '',
      DOCKER_PROXY_URL: '',
      SWAGGER_ENABLED: '',
      SESSION_COOKIE_SECURE: '',
      PORT: '',
    });

    expect(env.CLOUD_BASE_URL).toBeUndefined();
    expect(env.DOCKER_PROXY_URL).toBeUndefined();
    expect(env.SESSION_COOKIE_SECURE).toBe(true);
    expect(env.PORT).toBe(3000);
    expect(() => validateEnv({ ...REQUIRED, SESSION_SECRET: '' })).toThrow('SESSION_SECRET');
  });

  it('converts numeric strings from the environment', () => {
    const env = validateEnv({ ...REQUIRED, PORT: '8080', DB_PORT: '55432' });

    expect(env.PORT).toBe(8080);
    expect(env.DB_PORT).toBe(55432);
  });

  it.each([
    ['false', false],
    ['0', false],
    ['true', true],
    ['1', true],
  ])('parses SWAGGER_ENABLED=%s as %s', (raw, expected) => {
    expect(validateEnv({ ...REQUIRED, SWAGGER_ENABLED: raw }).SWAGGER_ENABLED).toBe(expected);
  });

  it.each([
    [{ SESSION_SECRET: 'x'.repeat(32) }, 'DB_PASSWORD'],
    [{ ...REQUIRED, DB_PASSWORD: '' }, 'DB_PASSWORD'],
    [{ DB_PASSWORD: 'p' }, 'SESSION_SECRET'],
    [{ ...REQUIRED, SESSION_SECRET: 'too-short' }, 'SESSION_SECRET'],
    [{ ...REQUIRED, SESSION_COOKIE_SECURE: 'nope' }, 'SESSION_COOKIE_SECURE'],
    [{ ...REQUIRED, PORT: '70000' }, 'PORT'],
    [{ ...REQUIRED, PORT: 'abc' }, 'PORT'],
    [{ ...REQUIRED, NODE_ENV: 'staging' }, 'NODE_ENV'],
    [{ ...REQUIRED, SWAGGER_ENABLED: 'yes' }, 'SWAGGER_ENABLED'],
    [{ ...REQUIRED, DB_POOL_MAX: '500' }, 'DB_POOL_MAX'],
    [{ ...REQUIRED, CHAT_MAX_ACTIVE_GENERATIONS_PER_USER: '0' }, 'CHAT_MAX_ACTIVE_GENERATIONS_PER_USER'],
    [{ ...REQUIRED, CHAT_MAX_ACTIVE_GENERATIONS_PER_USER: '11' }, 'CHAT_MAX_ACTIVE_GENERATIONS_PER_USER'],
    [{ ...REQUIRED, BACKUP_STATUS_PATH: 'backup-status.json' }, 'BACKUP_STATUS_PATH'],
    [{ ...REQUIRED, BACKUP_STATUS_PATH: '/var/lib/jarvis/../../etc/shadow' }, 'BACKUP_STATUS_PATH'],
    [{ ...REQUIRED, BACKUP_STATUS_PATH: '/var/lib/jarvis/' }, 'BACKUP_STATUS_PATH'],
  ])('rejects invalid configuration %o', (raw, property) => {
    expect(() => validateEnv(raw)).toThrow(property);
  });

  it('defaults BACKUP_STATUS_PATH to the file written by the Ansible backup role', () => {
    expect(validateEnv(REQUIRED).BACKUP_STATUS_PATH).toBe('/var/lib/jarvis/backup-status.json');
    expect(validateEnv({ ...REQUIRED, BACKUP_STATUS_PATH: '/run/jarvis/.status.json' }).BACKUP_STATUS_PATH).toBe(
      '/run/jarvis/.status.json',
    );
  });

  it('does not echo the offending value in the error', () => {
    expect(() => validateEnv({ ...REQUIRED, PORT: 's3cr3t-value' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('s3cr3t-value') }),
    );
  });

  describe('cloud provider', () => {
    const CLOUD = {
      ...REQUIRED,
      CLOUD_ENABLED: 'true',
      CLOUD_BASE_URL: 'https://api.openai.com/v1',
      CLOUD_API_KEY: 'sk-test-key',
      CLOUD_DEFAULT_MODEL: 'gpt-test',
    };

    it('is disabled by default', () => {
      expect(validateEnv(REQUIRED).CLOUD_ENABLED).toBe(false);
    });

    it('accepts a complete https configuration', () => {
      const env = validateEnv({ ...CLOUD, CLOUD_INPUT_USD_PER_MTOK: '2.5' });
      expect(env.CLOUD_ENABLED).toBe(true);
      expect(env.CLOUD_INPUT_USD_PER_MTOK).toBe(2.5);
    });

    it.each(['CLOUD_BASE_URL', 'CLOUD_API_KEY', 'CLOUD_DEFAULT_MODEL'])('requires %s when enabled', (key) => {
      expect(() => validateEnv({ ...CLOUD, [key]: undefined })).toThrow(key);
    });

    it('rejects plain http for remote hosts (API key in transit) but allows loopback', () => {
      expect(() => validateEnv({ ...CLOUD, CLOUD_BASE_URL: 'http://api.example.com/v1' })).toThrow(/https/);
      expect(validateEnv({ ...CLOUD, CLOUD_BASE_URL: 'http://127.0.0.1:8080/v1' }).CLOUD_BASE_URL).toBeDefined();
    });

    it('does not allow a cloud provider as the default provider', () => {
      expect(() => validateEnv({ ...CLOUD, AI_DEFAULT_PROVIDER: 'openai' })).toThrow(/must be local/);
    });

    it('never echoes the API key in errors', () => {
      expect(() => validateEnv({ ...CLOUD, CLOUD_DEFAULT_MODEL: undefined })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining('sk-test-key') }),
      );
    });
  });

  describe('Gaming Mode (ADR-0017)', () => {
    it('keeps the cloud fallback off and the TV restore unset by default', () => {
      const env = validateEnv(REQUIRED);
      expect(env.GAMING_CLOUD_FALLBACK).toBe(false);
      expect(env.GAMING_TV_RESTORE_SOURCE).toBeUndefined();
      expect(validateEnv({ ...REQUIRED, GAMING_TV_RESTORE_SOURCE: '' }).GAMING_TV_RESTORE_SOURCE).toBeUndefined();
    });

    it('parses the opt-in flags', () => {
      const env = validateEnv({ ...REQUIRED, GAMING_CLOUD_FALLBACK: 'true', GAMING_TV_RESTORE_SOURCE: 'TV' });
      expect(env.GAMING_CLOUD_FALLBACK).toBe(true);
      expect(env.GAMING_TV_RESTORE_SOURCE).toBe('TV');
      expect(() => validateEnv({ ...REQUIRED, GAMING_CLOUD_FALLBACK: 'maybe' })).toThrow(/GAMING_CLOUD_FALLBACK/);
    });
  });
});
