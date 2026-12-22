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
    };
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
  ollama: { baseUrl: string; defaultModel: string; maxConcurrency: number; numCtx: number };
  /** null when CLOUD_ENABLED=false: the cloud provider is not even registered. */
  cloud: CloudProviderConfig | null;
}

export interface SessionConfig {
  secret: string;
  ttlMs: number;
  idleTimeoutMs: number;
  cookieSecure: boolean;
}

export interface DatabaseConfig {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
  poolMax: number;
}
