import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { DOCKER_READ_CLIENT, type DockerReadClient } from './docker/docker-read-client.js';
import { DockerSocketProxyClient } from './docker/docker-socket-proxy.client.js';

/**
 * IntegrationModule: clients for homelab services, each behind an interface. Today: read-only
 * Docker via docker-socket-proxy. Next: Home Assistant (Phase 6) and the host agent (Phase 8).
 */
@Module({
  providers: [
    {
      provide: DOCKER_READ_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): DockerReadClient | null =>
        config.dockerProxyUrl ? new DockerSocketProxyClient(config.dockerProxyUrl) : null,
    },
  ],
  exports: [DOCKER_READ_CLIENT],
})
export class IntegrationModule {}
