import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodeEnv, type EnvironmentVariables } from './env.validation.js';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  get nodeEnv(): NodeEnv {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get isProduction(): boolean {
    return this.nodeEnv === NodeEnv.Production;
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get host(): string {
    return this.config.get('HOST', { infer: true });
  }

  /** OpenAPI UI/JSON: on by default outside production, opt-in in production. */
  get swaggerEnabled(): boolean {
    return this.config.get('SWAGGER_ENABLED', { infer: true }) ?? !this.isProduction;
  }

  get database(): DatabaseConfig {
    return {
      host: this.config.get('DB_HOST', { infer: true }),
      port: this.config.get('DB_PORT', { infer: true }),
      name: this.config.get('DB_NAME', { infer: true }),
      user: this.config.get('DB_USER', { infer: true }),
      password: this.config.get('DB_PASSWORD', { infer: true }),
      poolMax: this.config.get('DB_POOL_MAX', { infer: true }),
    };
  }

  get session(): SessionConfig {
    return {
      secret: this.config.get('SESSION_SECRET', { infer: true }),
      ttlMs: this.config.get('SESSION_TTL_HOURS', { infer: true }) * 3_600_000,
      idleTimeoutMs: this.config.get('SESSION_IDLE_TIMEOUT_MINUTES', { infer: true }) * 60_000,
      cookieSecure: this.config.get('SESSION_COOKIE_SECURE', { infer: true }),
    };
  }

  get trustProxy(): string {
    return this.config.get('TRUST_PROXY', { infer: true });
  }

  get dockerProxyUrl(): string | null {
    return this.config.get('DOCKER_PROXY_URL', { infer: true }) ?? null;
  }

  get systemDiskPaths(): string[] {
    return this.config
      .get('SYSTEM_DISK_PATHS', { infer: true })
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && !p.split('/').includes('..'));
  }

  /** Host-written backup status file (validated absolute path, configuration only). */
  get backupStatusPath(): string {
    return this.config.get('BACKUP_STATUS_PATH', { infer: true });
  }

  /** Host-written hardware telemetry file (validated absolute path, configuration only). */
  get hardwareStatusPath(): string {
    return this.config.get('HARDWARE_STATUS_PATH', { infer: true });
  }

  /** Host-written SMART disk health file (validated absolute path, configuration only). */
  get smartStatusPath(): string {
    return this.config.get('SMART_STATUS_PATH', { infer: true });
  }

  get ai(): AiConfig {
    const get = <K extends keyof EnvironmentVariables>(key: K) => this.config.get(key, { infer: true });
    return {
      defaultProvider: get('AI_DEFAULT_PROVIDER'),
      userRequestsPerMinute: get('AI_USER_REQUESTS_PER_MINUTE'),
      queueTimeoutMs: get('AI_QUEUE_TIMEOUT_MS'),
      timeouts: {
        firstTokenMs: get('AI_FIRST_TOKEN_TIMEOUT_MS'),
        idleMs: get('AI_IDLE_TIMEOUT_MS'),
        totalMs: get('AI_TOTAL_TIMEOUT_MS'),
      },
      ollama: {
        baseUrl: get('OLLAMA_BASE_URL'),
        defaultModel: get('OLLAMA_DEFAULT_MODEL'),
        maxConcurrency: get('OLLAMA_MAX_CONCURRENCY'),
        numCtx: get('OLLAMA_NUM_CTX'),
        think: get('OLLAMA_THINK'),
      },
      cloud: get('CLOUD_ENABLED')
        ? {
            id: get('CLOUD_PROVIDER_ID'),
            baseUrl: get('CLOUD_BASE_URL') as string,
            apiKey: get('CLOUD_API_KEY') as string,
            defaultModel: get('CLOUD_DEFAULT_MODEL') as string,
            inputUsdPerMTok: get('CLOUD_INPUT_USD_PER_MTOK'),
            outputUsdPerMTok: get('CLOUD_OUTPUT_USD_PER_MTOK'),
            monthlyBudgetUsd: get('CLOUD_MONTHLY_BUDGET_USD'),
            maxConcurrency: get('CLOUD_MAX_CONCURRENCY'),
          }
        : null,
      gamingCloudFallback: get('GAMING_CLOUD_FALLBACK'),
    };
  }

  get chat(): ChatConfig {
    return {
      maxActiveGenerationsPerUser: this.config.get('CHAT_MAX_ACTIVE_GENERATIONS_PER_USER', { infer: true }),
    };
  }

  get embedding(): EmbeddingConfig | null {
    const provider = this.config.get('EMBEDDING_PROVIDER', { infer: true });
    if (provider === 'none') return null;
    return {
      provider,
      baseUrl: this.config.get('EMBEDDING_BASE_URL', { infer: true }) as string,
      model: this.config.get('EMBEDDING_MODEL', { infer: true }) as string,
      timeoutMs: this.config.get('EMBEDDING_TIMEOUT_MS', { infer: true }),
    };
  }

  get searxngBaseUrl(): string | null {
    return this.config.get('SEARXNG_BASE_URL', { infer: true }) ?? null;
  }

  get gitReposRoot(): string | null {
    return this.config.get('GIT_REPOS_ROOT', { infer: true }) ?? null;
  }

  get homeAssistant(): { baseUrl: string; token: string } | null {
    const baseUrl = this.config.get('HA_BASE_URL', { infer: true });
    const token = this.config.get('HA_TOKEN', { infer: true });
    if (!baseUrl || !token) return null;
    return { baseUrl, token };
  }

  get ntfy(): { baseUrl: string; topic: string; token: string | null } | null {
    const baseUrl = this.config.get('NTFY_BASE_URL', { infer: true });
    if (!baseUrl) return null;
    return {
      baseUrl,
      topic: this.config.get('NTFY_TOPIC', { infer: true }),
      token: this.config.get('NTFY_TOKEN', { infer: true }) ?? null,
    };
  }

  get voice(): {
    stt: { host: string; port: number } | null;
    tts: { host: string; port: number } | null;
    wakeWord: { host: string; port: number } | null;
    satellite: { secret: string; username: string } | null;
  } {
    const sttHost = this.config.get('WYOMING_STT_HOST', { infer: true });
    const ttsHost = this.config.get('WYOMING_TTS_HOST', { infer: true });
    const wakeHost = this.config.get('WYOMING_WAKEWORD_HOST', { infer: true });
    const satSecret = this.config.get('VOICE_SATELLITE_SECRET', { infer: true });
    const satUser = this.config.get('VOICE_SATELLITE_USER', { infer: true });
    return {
      stt: sttHost ? { host: sttHost, port: this.config.get('WYOMING_STT_PORT', { infer: true }) } : null,
      tts: ttsHost ? { host: ttsHost, port: this.config.get('WYOMING_TTS_PORT', { infer: true }) } : null,
      wakeWord: wakeHost ? { host: wakeHost, port: this.config.get('WYOMING_WAKEWORD_PORT', { infer: true }) } : null,
      satellite: satSecret && satUser ? { secret: satSecret, username: satUser } : null,
    };
  }

  get vision(): VisionConfig | null {
    const snapshotUrl = this.config.get('VISION_SNAPSHOT_URL', { infer: true });
    if (!snapshotUrl) return null;
    return {
      snapshotUrl,
      snapshotSecret: this.config.get('VISION_SNAPSHOT_SECRET', { infer: true }) ?? null,
      model: this.config.get('VISION_OLLAMA_MODEL', { infer: true }),
      timeoutMs: this.config.get('VISION_TIMEOUT_MS', { infer: true }),
    };
  }

  get automation(): { enabled: boolean; morningBriefingHour: number } {
    return {
      enabled: this.config.get('AUTOMATION_ENABLED', { infer: true }),
      morningBriefingHour: this.config.get('MORNING_BRIEFING_HOUR', { infer: true }),
    };
  }

  get media(): {
    radarr: {
      baseUrl: string;
      apiKey: string;
      defaultQualityProfile: string | null;
      animationQualityProfile: string | null;
    } | null;
    sonarr: {
      baseUrl: string;
      apiKey: string;
      defaultQualityProfile: string | null;
      animationQualityProfile: string | null;
    } | null;
    jellyfin: { baseUrl: string; apiKey: string } | null;
    samsungTvEntityId: string;
    webhookSecret: string | null;
  } {
    const rUrl = this.config.get('RADARR_BASE_URL', { infer: true });
    const rKey = this.config.get('RADARR_API_KEY', { infer: true });
    const rDefaultProfile = this.config.get('RADARR_QUALITY_PROFILE', { infer: true })?.trim() || null;
    const rAnimProfile = this.config.get('RADARR_ANIMATION_QUALITY_PROFILE', { infer: true })?.trim() || null;
    const sUrl = this.config.get('SONARR_BASE_URL', { infer: true });
    const sKey = this.config.get('SONARR_API_KEY', { infer: true });
    const sDefaultProfile = this.config.get('SONARR_QUALITY_PROFILE', { infer: true })?.trim() || null;
    const sAnimProfile = this.config.get('SONARR_ANIMATION_QUALITY_PROFILE', { infer: true })?.trim() || null;
    const jUrl = this.config.get('JELLYFIN_BASE_URL', { infer: true });
    const jKey = this.config.get('JELLYFIN_API_KEY', { infer: true });
    return {
      radarr:
        rUrl && rKey
          ? {
              baseUrl: rUrl,
              apiKey: rKey,
              defaultQualityProfile: rDefaultProfile,
              animationQualityProfile: rAnimProfile,
            }
          : null,
      sonarr:
        sUrl && sKey
          ? {
              baseUrl: sUrl,
              apiKey: sKey,
              defaultQualityProfile: sDefaultProfile,
              animationQualityProfile: sAnimProfile,
            }
          : null,
      jellyfin: jUrl && jKey ? { baseUrl: jUrl, apiKey: jKey } : null,
      samsungTvEntityId: this.config.get('SAMSUNG_TV_ENTITY_ID', { infer: true }),
      webhookSecret: this.config.get('MEDIA_WEBHOOK_SECRET', { infer: true }) ?? null,
    };
  }

  get adguard(): AdguardConfig | null {
    const baseUrl = this.config.get('ADGUARD_BASE_URL', { infer: true });
    if (!baseUrl) return null;
    return {
      baseUrl,
      username: this.config.get('ADGUARD_USERNAME', { infer: true }) ?? null,
      password: this.config.get('ADGUARD_PASSWORD', { infer: true }) ?? null,
    };
  }

  get notion(): NotionConfig | null {
    const token = this.config.get('NOTION_TOKEN', { infer: true });
    if (!token) return null;
    return {
      token,
      defaultParentPageId: this.config.get('NOTION_DEFAULT_PARENT_PAGE_ID', { infer: true }) ?? null,
    };
  }

  get github(): GithubConfig | null {
    const token = this.config.get('GITHUB_TOKEN', { infer: true });
    if (!token) return null;
    return {
      token,
      defaultOwner: this.config.get('GITHUB_DEFAULT_OWNER', { infer: true }) ?? null,
    };
  }

  get spotify(): OAuthRefreshConfig | null {
    const clientId = this.config.get('SPOTIFY_CLIENT_ID', { infer: true });
    const clientSecret = this.config.get('SPOTIFY_CLIENT_SECRET', { infer: true });
    const refreshToken = this.config.get('SPOTIFY_REFRESH_TOKEN', { infer: true });
    if (!clientId || !clientSecret || !refreshToken) return null;
    return { clientId, clientSecret, refreshToken };
  }

  get gdrive(): OAuthRefreshConfig | null {
    const clientId = this.config.get('GDRIVE_CLIENT_ID', { infer: true });
    const clientSecret = this.config.get('GDRIVE_CLIENT_SECRET', { infer: true });
    const refreshToken = this.config.get('GDRIVE_REFRESH_TOKEN', { infer: true });
    if (!clientId || !clientSecret || !refreshToken) return null;
    return { clientId, clientSecret, refreshToken };
  }

  get hostAgentSocketPath(): string | null {
    return this.config.get('HOST_AGENT_SOCKET_PATH', { infer: true }) ?? null;
  }

  get gamingTvHdmiSource(): string {
    return this.config.get('GAMING_TV_HDMI_SOURCE', { infer: true });
  }

  /** TV input restored by gaming.stop; null = leave the TV untouched. */
  get gamingTvRestoreSource(): string | null {
    return this.config.get('GAMING_TV_RESTORE_SOURCE', { infer: true }) ?? null;
  }
}

export interface StreamTimeouts {
  firstTokenMs: number;
  idleMs: number;
  totalMs: number;
}

export interface CloudProviderConfig {
  id: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  monthlyBudgetUsd: number;
  maxConcurrency: number;
}

export interface AiConfig {
  defaultProvider: string;
  userRequestsPerMinute: number;
  queueTimeoutMs: number;
  timeouts: StreamTimeouts;
  ollama: { baseUrl: string; defaultModel: string; maxConcurrency: number; numCtx: number; think: boolean };
  /** null when CLOUD_ENABLED=false: the cloud provider is not even registered. */
  cloud: CloudProviderConfig | null;
  /** Gaming Mode active: reroute standard local requests to `cloud` instead of holding (ADR-0017). */
  gamingCloudFallback: boolean;
}

export interface ChatConfig {
  /** Server-side reply generations running at once per user (pending + streaming). */
  maxActiveGenerationsPerUser: number;
}

export interface SessionConfig {
  secret: string;
  ttlMs: number;
  idleTimeoutMs: number;
  cookieSecure: boolean;
}

export interface EmbeddingConfig {
  provider: 'ollama' | 'openai-compatible';
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export interface AdguardConfig {
  baseUrl: string;
  username: string | null;
  password: string | null;
}

export interface NotionConfig {
  token: string;
  defaultParentPageId: string | null;
}

export interface GithubConfig {
  token: string;
  defaultOwner: string | null;
}

export interface OAuthRefreshConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface VisionConfig {
  snapshotUrl: string;
  snapshotSecret: string | null;
  model: string;
  timeoutMs: number;
}

export interface DatabaseConfig {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
  poolMax: number;
}
