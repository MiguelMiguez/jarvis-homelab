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

  describe('media quality profiles', () => {
    it('leaves quality profile overrides unset by default and treats empty strings as unset', () => {
      const env = validateEnv({
        ...REQUIRED,
        RADARR_QUALITY_PROFILE: '',
        RADARR_ANIMATION_QUALITY_PROFILE: '',
        SONARR_QUALITY_PROFILE: '',
        SONARR_ANIMATION_QUALITY_PROFILE: '',
      });
      expect(env.RADARR_QUALITY_PROFILE).toBeUndefined();
      expect(env.RADARR_ANIMATION_QUALITY_PROFILE).toBeUndefined();
      expect(env.SONARR_QUALITY_PROFILE).toBeUndefined();
      expect(env.SONARR_ANIMATION_QUALITY_PROFILE).toBeUndefined();
    });

    it('accepts configured Radarr and Sonarr quality profile names', () => {
      const env = validateEnv({
        ...REQUIRED,
        RADARR_QUALITY_PROFILE: 'Peliculas - Dual (Latino + Ingles)',
        RADARR_ANIMATION_QUALITY_PROFILE: 'Peliculas Animadas - Espanol Latino',
        SONARR_QUALITY_PROFILE: 'Series - Dual (Latino + Ingles)',
        SONARR_ANIMATION_QUALITY_PROFILE: 'Dibujos Animados - Espanol Latino',
      });
      expect(env.RADARR_QUALITY_PROFILE).toBe('Peliculas - Dual (Latino + Ingles)');
      expect(env.RADARR_ANIMATION_QUALITY_PROFILE).toBe('Peliculas Animadas - Espanol Latino');
      expect(env.SONARR_QUALITY_PROFILE).toBe('Series - Dual (Latino + Ingles)');
      expect(env.SONARR_ANIMATION_QUALITY_PROFILE).toBe('Dibujos Animados - Espanol Latino');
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

  describe('embeddings (ADR-0026)', () => {
    it('is disabled by default', () => {
      const env = validateEnv(REQUIRED);
      expect(env.EMBEDDING_PROVIDER).toBe('none');
      expect(env.EMBEDDING_TIMEOUT_MS).toBe(5_000);
    });

    it('accepts local, docker service and private/tailnet URLs', () => {
      for (const url of [
        'http://127.0.0.1:11434',
        'http://localhost:8080',
        'http://ollama:11434',
        'http://192.168.1.50:8000',
        'http://100.112.88.56:8000',
        'http://172.18.0.5:8000',
        'http://10.0.0.4:8000',
      ]) {
        const env = validateEnv({
          ...REQUIRED,
          EMBEDDING_PROVIDER: 'ollama',
          EMBEDDING_BASE_URL: url,
          EMBEDDING_MODEL: 'nomic-embed-text',
        });
        expect(env.EMBEDDING_BASE_URL).toBe(url);
      }
    });

    it('requires URL and model when enabled', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, EMBEDDING_PROVIDER: 'ollama', EMBEDDING_MODEL: 'nomic-embed-text' }),
      ).toThrow(/EMBEDDING_BASE_URL/);
      expect(() =>
        validateEnv({ ...REQUIRED, EMBEDDING_PROVIDER: 'ollama', EMBEDDING_BASE_URL: 'http://ollama:11434' }),
      ).toThrow(/EMBEDDING_MODEL/);
    });

    it('rejects external/public hosts for personal embeddings', () => {
      for (const url of ['https://api.openai.com', 'https://embeddings.example.com', 'http://8.8.8.8:8080']) {
        expect(() =>
          validateEnv({
            ...REQUIRED,
            EMBEDDING_PROVIDER: 'openai-compatible',
            EMBEDDING_BASE_URL: url,
            EMBEDDING_MODEL: 'text-embedding-3-small',
          }),
        ).toThrow(/EMBEDDING_BASE_URL/);
      }
    });
  });

  describe('voice satellite and local USB vision (ADR-0027)', () => {
    it('requires VOICE_SATELLITE_SECRET and VOICE_SATELLITE_USER together', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, VOICE_SATELLITE_SECRET: 's'.repeat(32) }),
      ).toThrow(/VOICE_SATELLITE_SECRET/);
      expect(() =>
        validateEnv({ ...REQUIRED, VOICE_SATELLITE_USER: 'miguel' }),
      ).toThrow(/VOICE_SATELLITE_USER/);
      expect(() =>
        validateEnv({ ...REQUIRED, VOICE_SATELLITE_SECRET: 's'.repeat(32), VOICE_SATELLITE_USER: 'miguel' }),
      ).not.toThrow();
    });

    it('rejects external/public hosts for VISION_SNAPSHOT_URL', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, VISION_SNAPSHOT_URL: 'https://example.com/snap.jpg' }),
      ).toThrow(/VISION_SNAPSHOT_URL/);
      expect(() =>
        validateEnv({ ...REQUIRED, VISION_SNAPSHOT_URL: 'http://127.0.0.1:8099/snapshot' }),
      ).not.toThrow();
      expect(() =>
        validateEnv({ ...REQUIRED, VISION_SNAPSHOT_URL: 'http://host.docker.internal:8099/snapshot' }),
      ).not.toThrow();
    });
  });

  describe('AdGuard Home stats (ADR-0021, Stage 4)', () => {
    it('rejects external/public hosts for ADGUARD_BASE_URL', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, ADGUARD_BASE_URL: 'https://adguard.example.com' }),
      ).toThrow(/ADGUARD_BASE_URL/);
      expect(() =>
        validateEnv({ ...REQUIRED, ADGUARD_BASE_URL: 'http://host.docker.internal:3002' }),
      ).not.toThrow();
    });
  });

  describe('external personal integrations (ADR-0029)', () => {
    it('validates NOTION_DEFAULT_PARENT_PAGE_ID and GITHUB_DEFAULT_OWNER', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, NOTION_DEFAULT_PARENT_PAGE_ID: 'not-a-uuid' }),
      ).toThrow(/NOTION_DEFAULT_PARENT_PAGE_ID/);
      expect(() =>
        validateEnv({ ...REQUIRED, NOTION_DEFAULT_PARENT_PAGE_ID: '11111111-2222-3333-4444-555555555555' }),
      ).not.toThrow();
      expect(() =>
        validateEnv({ ...REQUIRED, GITHUB_DEFAULT_OWNER: 'bad owner/slug' }),
      ).toThrow(/GITHUB_DEFAULT_OWNER/);
      expect(() =>
        validateEnv({ ...REQUIRED, GITHUB_DEFAULT_OWNER: 'MiguelMiguez' }),
      ).not.toThrow();
    });

    it('requires all three Spotify OAuth2 variables together without echoing secrets', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, SPOTIFY_CLIENT_ID: 'sp-id', SPOTIFY_CLIENT_SECRET: 'sp-s3cr3t' }),
      ).toThrow(
        expect.objectContaining({
          message: expect.stringMatching(/SPOTIFY_CLIENT_ID/),
        }),
      );
      expect(() =>
        validateEnv({ ...REQUIRED, SPOTIFY_CLIENT_SECRET: 'sp-s3cr3t' }),
      ).toThrow(
        expect.objectContaining({
          message: expect.not.stringContaining('sp-s3cr3t'),
        }),
      );
      expect(() =>
        validateEnv({
          ...REQUIRED,
          SPOTIFY_CLIENT_ID: 'sp-id',
          SPOTIFY_CLIENT_SECRET: 'sp-s3cr3t',
          SPOTIFY_REFRESH_TOKEN: 'sp-refresh',
        }),
      ).not.toThrow();
    });

    it('requires all three Google Drive OAuth2 variables together without echoing secrets', () => {
      expect(() =>
        validateEnv({ ...REQUIRED, GDRIVE_CLIENT_ID: 'gd-id', GDRIVE_REFRESH_TOKEN: 'gd-refresh' }),
      ).toThrow(
        expect.objectContaining({
          message: expect.stringMatching(/GDRIVE_CLIENT_ID/),
        }),
      );
      expect(() =>
        validateEnv({ ...REQUIRED, GDRIVE_CLIENT_SECRET: 'gd-s3cr3t' }),
      ).toThrow(
        expect.objectContaining({
          message: expect.not.stringContaining('gd-s3cr3t'),
        }),
      );
      expect(() =>
        validateEnv({
          ...REQUIRED,
          GDRIVE_CLIENT_ID: 'gd-id',
          GDRIVE_CLIENT_SECRET: 'gd-s3cr3t',
          GDRIVE_REFRESH_TOKEN: 'gd-refresh',
        }),
      ).not.toThrow();
    });
  });
});
