import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaClient } from '../generated/prisma/client.js';

const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * Single entry point to PostgreSQL (ADR-0023). Connects lazily on the first query, so a
 * database outage does not prevent the process from starting (readiness reports it).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: AppConfigService) {
    const db = config.database;
    super({
      adapter: new PrismaPg({
        host: db.host,
        port: db.port,
        database: db.name,
        user: db.user,
        password: db.password,
        max: db.poolMax,
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
