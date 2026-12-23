import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { HostAgentClient } from './agent/host-agent.client.js';
import { DOCKER_READ_CLIENT, type DockerReadClient } from './docker/docker-read-client.js';
import { DockerSocketProxyClient } from './docker/docker-socket-proxy.client.js';
import { HomeAssistantClient } from './home-assistant/ha.client.js';
import { MediaClient } from './media/media.client.js';
import { NtfyClient } from './notify/ntfy.client.js';
import { SearxngClient } from './search/searxng.client.js';

/**
 * IntegrationModule: clients for homelab services, each behind a dedicated adapter.
 * Includes read-only Docker, SearXNG (ADR-0024), Home Assistant (ADR-0009), ntfy (ADR-0012),
 * Media (ADR-0018), and Host Agent (ADR-0010).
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
    {
      provide: MediaClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new MediaClient(config),
    },
    HostAgentClient,
  ],
  exports: [DOCKER_READ_CLIENT, SearxngClient, HomeAssistantClient, NtfyClient, MediaClient, HostAgentClient],
})
export class IntegrationModule {}
