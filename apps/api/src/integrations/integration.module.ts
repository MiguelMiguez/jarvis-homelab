import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { DOCKER_READ_CLIENT, type DockerReadClient } from './docker/docker-read-client.js';
import { DockerSocketProxyClient } from './docker/docker-socket-proxy.client.js';
import { HomeAssistantClient } from './home-assistant/ha.client.js';
import { NtfyClient } from './notify/ntfy.client.js';
import { SearxngClient } from './search/searxng.client.js';

/**
 * IntegrationModule: clients for homelab services, each behind a dedicated adapter.
 * Includes read-only Docker, SearXNG (ADR-0024), Home Assistant (ADR-0009), and ntfy (ADR-0012).
 */
@Module({
  providers: [
    {
      provide: DOCKER_READ_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): DockerReadClient | null =>
        config.dockerProxyUrl ? new DockerSocketProxyClient(config.dockerProxyUrl) : null,
    },
    {
      provide: SearxngClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new SearxngClient(config),
    },
    {
      provide: HomeAssistantClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new HomeAssistantClient(config),
    },
    {
      provide: NtfyClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new NtfyClient(config),
    },
  ],
  exports: [DOCKER_READ_CLIENT, SearxngClient, HomeAssistantClient, NtfyClient],
})
export class IntegrationModule {}
