import { plainToInstance, Transform, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

// Implicit conversion turns any non-empty string (even "false") into true; parse explicitly.
function toOptionalBoolean({ obj, key }: TransformFnParams): unknown {
  const raw: unknown = (obj as Record<string, unknown>)[key];
  if (raw === undefined || raw === '') return undefined;
  if (raw === true || raw === 'true' || raw === '1') return true;
  if (raw === false || raw === 'false' || raw === '0') return false;
  return raw;
}

export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  // Explicit annotations: per-file transformers (vitest/oxc) cannot infer design:type metadata.
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  // Loopback by default; containers set HOST=0.0.0.0 and publish on 127.0.0.1 (compose).
  @IsString()
  HOST: string = '127.0.0.1';

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  SWAGGER_ENABLED?: boolean;

  // Database: same variable names as infra/compose/core (DB_HOST is "postgres" there).
  @IsString()
  @IsNotEmpty()
  DB_HOST: string = '127.0.0.1';

  @IsInt()
  @Min(1)
  @Max(65535)
  DB_PORT: number = 5432;

  @IsString()
  @IsNotEmpty()
  DB_NAME: string = 'jarvis';

  @IsString()
  @IsNotEmpty()
  DB_USER: string = 'jarvis';

  @IsString()
  @IsNotEmpty()
  DB_PASSWORD: string;

  @IsInt()
  @Min(1)
  @Max(50)
  DB_POOL_MAX: number = 10;

  // --- Sessions (ADR-0013) ---
  /** HMAC key for session token hashes and server-signed objects. openssl rand -base64 48 */
  @IsString()
  @MinLength(32)
  SESSION_SECRET: string;

  /** Absolute session lifetime. */
  @IsInt()
  @Min(1)
  @Max(720)
  SESSION_TTL_HOURS: number = 168;

  /** Inactivity timeout. */
  @IsInt()
  @Min(5)
  @Max(10_080)
  SESSION_IDLE_TIMEOUT_MINUTES: number = 720;

  /** Secure cookie flag. Only disable for plain-HTTP local development. */
  @Transform(toOptionalBoolean)
  @IsBoolean()
  SESSION_COOKIE_SECURE: boolean = true;

  /** Express "trust proxy" (proxy-addr syntax). Compose: "loopback, uniquelocal" (Caddy via docker bridge). */
  @IsString()
  @IsNotEmpty()
  TRUST_PROXY: string = 'loopback';

  // --- AI providers (ADR-0007) ---
  /** Provider used when the request does not name one. */
  @IsString()
  @IsNotEmpty()
  AI_DEFAULT_PROVIDER: string = 'ollama';

  @IsInt()
  @Min(1)
  @Max(600)
  AI_USER_REQUESTS_PER_MINUTE: number = 20;

  /** Model load on CPU/GPU can take a while: generous by default. */
  @IsInt()
  @Min(1_000)
  @Max(600_000)
  AI_FIRST_TOKEN_TIMEOUT_MS: number = 120_000;

  @IsInt()
  @Min(1_000)
  @Max(600_000)
  AI_IDLE_TIMEOUT_MS: number = 30_000;

  @IsInt()
  @Min(1_000)
  @Max(3_600_000)
  AI_TOTAL_TIMEOUT_MS: number = 300_000;

  /** Max time a request waits for a free provider slot before failing with "busy". */
  @IsInt()
  @Min(0)
  @Max(600_000)
  AI_QUEUE_TIMEOUT_MS: number = 60_000;

  /** Chat replies generating at the same time per user (server-side jobs, ADR-0025). */
  @IsInt()
  @Min(1)
  @Max(10)
  CHAT_MAX_ACTIVE_GENERATIONS_PER_USER: number = 3;

  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  OLLAMA_BASE_URL: string = 'http://127.0.0.1:11434';

  /** Assumption until the Phase 3 benchmark picks the real models. */
  @IsString()
  @IsNotEmpty()
  OLLAMA_DEFAULT_MODEL: string = 'qwen2.5:7b';

  /** One GPU: concurrent generations compete for VRAM. */
  @IsInt()
  @Min(1)
  @Max(8)
  OLLAMA_MAX_CONCURRENCY: number = 1;

  /** Context window sent to Ollama (tokens). 16k fits 7-9B models in 12 GB VRAM with tools. */
  @IsInt()
  @Min(2_048)
  @Max(65_536)
  OLLAMA_NUM_CTX: number = 16_384;

  /** Disable Qwen3 thinking tokens by default for faster, crisper tool calls and replies. */
  @Transform(toOptionalBoolean)
  @IsBoolean()
  OLLAMA_THINK: boolean = false;

  // OpenAI-compatible cloud provider (OpenAI, Gemini OpenAI endpoint, ...). Disabled by default.
  @Transform(toOptionalBoolean)
  @IsBoolean()
  CLOUD_ENABLED: boolean = false;

  /** Provider id shown to users, e.g. "openai" or "gemini". */
  @Matches(/^[a-z][a-z0-9-]{1,31}$/)
  CLOUD_PROVIDER_ID: string = 'openai';

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  CLOUD_BASE_URL?: string;

  @IsOptional()
  @IsString()
  CLOUD_API_KEY?: string;

  @IsOptional()
  @IsString()
  CLOUD_DEFAULT_MODEL?: string;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  CLOUD_INPUT_USD_PER_MTOK: number = 0;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  CLOUD_OUTPUT_USD_PER_MTOK: number = 0;

  /** Monthly spending cap (UTC calendar month). Requests are refused once reached. */
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  CLOUD_MONTHLY_BUDGET_USD: number = 5;

  @IsInt()
  @Min(1)
  @Max(32)
  CLOUD_MAX_CONCURRENCY: number = 2;

  // --- System status (read-only) ---
  /** docker-socket-proxy (read-only Docker API). Unset: container status reported as not configured. */
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  DOCKER_PROXY_URL?: string;

  /** Comma-separated absolute paths measured with statfs. "/" = filesystem backing the container (Docker root). */
  @Matches(/^\/[^,]*(,\/[^,]*)*$/)
  SYSTEM_DISK_PATHS: string = '/';

  /**
   * JSON written by the host after each successful restic run (Ansible role "backup").
   * Absolute file path without "." / ".." segments; read-only, never taken from a request.
   */
  @Matches(/^(\/(?!\.\.?(\/|$))[^/]+)+$/, { message: 'BACKUP_STATUS_PATH must be an absolute file path without . or .. segments' })
  BACKUP_STATUS_PATH: string = '/var/lib/jarvis/backup-status.json';

  /** JSON written periodically by the host telemetry collector (Ansible role "monitoring"). */
  @Matches(/^(\/(?!\.\.?(\/|$))[^/]+)+$/, { message: 'HARDWARE_STATUS_PATH must be an absolute file path without . or .. segments' })
  HARDWARE_STATUS_PATH: string = '/var/lib/jarvis/hardware-status.json';

  /** JSON written periodically by the host SMART collector (Ansible role "monitoring"). */
  @Matches(/^(\/(?!\.\.?(\/|$))[^/]+)+$/, { message: 'SMART_STATUS_PATH must be an absolute file path without . or .. segments' })
  SMART_STATUS_PATH: string = '/var/lib/jarvis/smart-status.json';

  // --- Local embeddings for semantic memory / RAG (ADR-0026) ---
  @IsIn(['none', 'ollama', 'openai-compatible'])
  EMBEDDING_PROVIDER: 'none' | 'ollama' | 'openai-compatible' = 'none';

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  EMBEDDING_BASE_URL?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  EMBEDDING_MODEL?: string;

  @IsInt()
  @Min(500)
  @Max(30_000)
  EMBEDDING_TIMEOUT_MS: number = 5_000;

  // --- Local private web search (SearXNG, ADR-0024) ---
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  SEARXNG_BASE_URL?: string;

  // --- Read-only local Git repositories root (Stage 2) ---
  @IsOptional()
  @Matches(/^(\/(?!\.\.?(\/|$))[^/]+)+$/, {
    message: 'GIT_REPOS_ROOT must be an absolute path without . or .. segments',
  })
  GIT_REPOS_ROOT?: string;

  // --- Home Assistant (Phase 6, ADR-0009, ADR-0018) ---
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  HA_BASE_URL?: string;

  @IsOptional()
  @IsString()
  HA_TOKEN?: string;

  // --- Notifications (ntfy, Phase 7, ADR-0012) ---
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  NTFY_BASE_URL?: string;

  @Matches(/^[a-zA-Z0-9_-]{1,64}$/)
  NTFY_TOPIC: string = 'jarvis';

  @IsOptional()
  @IsString()
  NTFY_TOKEN?: string;

  // --- Voice pipeline (Wyoming TCP, Phase 6, ADR-0008, ADR-0027) ---
  @IsOptional()
  @IsString()
  WYOMING_STT_HOST?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  WYOMING_STT_PORT: number = 10300;

  @IsOptional()
  @IsString()
  WYOMING_TTS_HOST?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  WYOMING_TTS_PORT: number = 10200;

  @IsOptional()
  @IsString()
  WYOMING_WAKEWORD_HOST?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  WYOMING_WAKEWORD_PORT: number = 10400;

  @IsOptional()
  @IsString()
  @Matches(/^\S{32,}$/)
  VOICE_SATELLITE_SECRET?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9._-]{2,32}$/)
  VOICE_SATELLITE_USER?: string;

  // --- On-demand local USB vision (ADR-0027) ---
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  VISION_SNAPSHOT_URL?: string;

  @IsOptional()
  @IsString()
  VISION_SNAPSHOT_SECRET?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  VISION_OLLAMA_MODEL: string = 'qwen2.5vl:7b';

  @IsInt()
  @Min(2_000)
  @Max(180_000)
  VISION_TIMEOUT_MS: number = 90_000;

  // --- Proactive automation jobs (Phase 7) ---
  @Transform(toOptionalBoolean)
  @IsBoolean()
  AUTOMATION_ENABLED: boolean = true;

  @IsInt()
  @Min(0)
  @Max(23)
  MORNING_BRIEFING_HOUR: number = 8;

  // --- Media automation (Phase 9, ADR-0018) ---
  @IsOptional()
  // disallow_auth: credentials in the URL would end up in logs/errors; API keys go in headers.
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  RADARR_BASE_URL?: string;

  @IsOptional()
  @IsString()
  RADARR_API_KEY?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  RADARR_QUALITY_PROFILE?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  RADARR_ANIMATION_QUALITY_PROFILE?: string;

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  SONARR_BASE_URL?: string;

  @IsOptional()
  @IsString()
  SONARR_API_KEY?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  SONARR_QUALITY_PROFILE?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  SONARR_ANIMATION_QUALITY_PROFILE?: string;

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  JELLYFIN_BASE_URL?: string;

  @IsOptional()
  @IsString()
  JELLYFIN_API_KEY?: string;

  @Matches(/^media_player\.[a-z0-9_]+$/)
  SAMSUNG_TV_ENTITY_ID: string = 'media_player.samsung_tv';

  // At least 32 non-whitespace characters (e.g. openssl rand -hex 32).
  @IsOptional()
  @IsString()
  @Matches(/^\S{32,}$/)
  MEDIA_WEBHOOK_SECRET?: string;

  // --- AdGuard Home read-only stats (ADR-0021, Stage 4) ---
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  ADGUARD_BASE_URL?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  ADGUARD_USERNAME?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  ADGUARD_PASSWORD?: string;

  // --- External personal integrations (ADR-0029, Fase B) ---
  @IsOptional()
  @IsString()
  @MaxLength(256)
  NOTION_TOKEN?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-fA-F-]{32,36}$/)
  NOTION_DEFAULT_PARENT_PAGE_ID?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  GITHUB_TOKEN?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/)
  GITHUB_DEFAULT_OWNER?: string;

  // --- External OAuth2 integrations (ADR-0029, Fase C) ---
  @IsOptional()
  @IsString()
  @MaxLength(512)
  SPOTIFY_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  SPOTIFY_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  SPOTIFY_REFRESH_TOKEN?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  GDRIVE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  GDRIVE_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  GDRIVE_REFRESH_TOKEN?: string;

  // --- Host agent & Gaming Mode (Phase 8 & 9, ADR-0010, ADR-0017) ---
  @IsOptional()
  @Matches(/^(\/(?!\.\.?(\/|$))[^/]+)+$/, {
    message: 'HOST_AGENT_SOCKET_PATH must be an absolute path without . or .. segments',
  })
  HOST_AGENT_SOCKET_PATH?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  GAMING_TV_HDMI_SOURCE: string = 'HDMI1';

  /** Optional TV input selected again by gaming.stop (e.g. "TV"). Unset = the TV is left as is. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  GAMING_TV_RESTORE_SOURCE?: string;

  /**
   * While Gaming Mode is active the local model is paused (ADR-0017). true = standard (non-sensitive)
   * requests that would use the local provider go to the cloud provider instead, when CLOUD_ENABLED.
   * false (default) = JARVIS answers a short holding message; nothing is sent to the cloud.
   */
  @Transform(toOptionalBoolean)
  @IsBoolean()
  GAMING_CLOUD_FALLBACK: boolean = false;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOCAL_SPECIAL_HOSTS = new Set([...LOOPBACK_HOSTS, 'host.docker.internal']);

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOCAL_SPECIAL_HOSTS.has(host)) return true;
  // Docker internal service names have no dot (e.g. "ollama", "embeddings").
  if (!host.includes('.') && !host.includes(':')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  const c = Number(ipv4[3]);
  const d = Number(ipv4[4]);
  if ([a, b, c, d].some((octet) => octet < 0 || octet > 255)) return false;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  // Tailscale CGNAT range (100.64.0.0/10).
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** Rules that involve several variables (class-validator only sees one property at a time). */
function crossFieldErrors(env: EnvironmentVariables): string[] {
  const errors: string[] = [];
  if (env.CLOUD_ENABLED) {
    for (const key of ['CLOUD_BASE_URL', 'CLOUD_API_KEY', 'CLOUD_DEFAULT_MODEL'] as const) {
      if (!env[key]) errors.push(`  - ${key}: required when CLOUD_ENABLED=true`);
    }
    if (env.CLOUD_BASE_URL) {
      const url = new URL(env.CLOUD_BASE_URL);
      if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) {
        errors.push('  - CLOUD_BASE_URL: must use https (API key in transit)');
      }
    }
    if (env.CLOUD_PROVIDER_ID === env.AI_DEFAULT_PROVIDER) {
      errors.push('  - AI_DEFAULT_PROVIDER: the default provider must be local (ADR-0007)');
    }
    if (env.CLOUD_PROVIDER_ID === 'ollama') {
      errors.push('  - CLOUD_PROVIDER_ID: "ollama" is reserved for the local provider');
    }
  }
  if (env.EMBEDDING_PROVIDER !== 'none') {
    for (const key of ['EMBEDDING_BASE_URL', 'EMBEDDING_MODEL'] as const) {
      if (!env[key]) errors.push(`  - ${key}: required when EMBEDDING_PROVIDER is enabled`);
    }
    if (env.EMBEDDING_BASE_URL) {
      const url = new URL(env.EMBEDDING_BASE_URL);
      if (!isPrivateOrLocalHostname(url.hostname)) {
        errors.push('  - EMBEDDING_BASE_URL: must target a local or private host (ADR-0007, ADR-0026)');
      }
    }
  }
  if (Boolean(env.VOICE_SATELLITE_SECRET) !== Boolean(env.VOICE_SATELLITE_USER)) {
    errors.push('  - VOICE_SATELLITE_SECRET / VOICE_SATELLITE_USER: both must be set together (ADR-0027)');
  }
  if (env.VISION_SNAPSHOT_URL) {
    const url = new URL(env.VISION_SNAPSHOT_URL);
    if (!isPrivateOrLocalHostname(url.hostname)) {
      errors.push('  - VISION_SNAPSHOT_URL: must target a local or private host (ADR-0027)');
    }
  }
  if (env.ADGUARD_BASE_URL) {
    const url = new URL(env.ADGUARD_BASE_URL);
    if (!isPrivateOrLocalHostname(url.hostname)) {
      errors.push('  - ADGUARD_BASE_URL: must target a local or private host (ADR-0021)');
    }
  }
  const spotifyVars = [env.SPOTIFY_CLIENT_ID, env.SPOTIFY_CLIENT_SECRET, env.SPOTIFY_REFRESH_TOKEN];
  if (spotifyVars.some(Boolean) && !spotifyVars.every(Boolean)) {
    errors.push(
      '  - SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET / SPOTIFY_REFRESH_TOKEN: all three must be set together (ADR-0029)',
    );
  }
  const gdriveVars = [env.GDRIVE_CLIENT_ID, env.GDRIVE_CLIENT_SECRET, env.GDRIVE_REFRESH_TOKEN];
  if (gdriveVars.some(Boolean) && !gdriveVars.every(Boolean)) {
    errors.push(
      '  - GDRIVE_CLIENT_ID / GDRIVE_CLIENT_SECRET / GDRIVE_REFRESH_TOKEN: all three must be set together (ADR-0029)',
    );
  }
  return errors;
}

export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
  // An empty variable (e.g. "CLOUD_BASE_URL=" or compose "${VAR:-}") means "not set":
  // optional ones fall back to their default, required ones still fail.
  const present = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== ''));
  const env = plainToInstance(EnvironmentVariables, present, {
    enableImplicitConversion: true,
    exposeDefaultValues: true,
  });
  const errors = validateSync(env, { skipMissingProperties: false });
  // Only property names and rule messages: never echo values (they may be secrets).
  const details = [
    ...errors.map((e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`),
    ...(errors.length === 0 ? crossFieldErrors(env) : []),
  ];
  if (details.length > 0) {
    throw new Error(`Invalid environment configuration:\n${details.join('\n')}`);
  }
  return env;
}
