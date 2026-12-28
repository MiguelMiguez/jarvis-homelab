import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { HostAgentClient } from './agent/host-agent.client.js';
import { AdguardClient } from './adguard/adguard.client.js';
import { DOCKER_READ_CLIENT, type DockerReadClient } from './docker/docker-read-client.js';
import { DockerSocketProxyClient } from './docker/docker-socket-proxy.client.js';
import { GdriveClient } from './gdrive/gdrive.client.js';
import { GitReposClient } from './git/git-repos.client.js';
import { GithubClient } from './github/github.client.js';
import { HomeAssistantClient } from './home-assistant/ha.client.js';
import { MediaClient } from './media/media.client.js';
import { NotionClient } from './notion/notion.client.js';
import { NtfyClient } from './notify/ntfy.client.js';
import { SearxngClient } from './search/searxng.client.js';
import { WebFetchClient } from './search/web-fetch.client.js';
import { SpotifyClient } from './spotify/spotify.client.js';
import { VisionClient } from './vision/vision.client.js';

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
      provide: WebFetchClient,
      useFactory: () => new WebFetchClient(),
    },
    {
      provide: GitReposClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new GitReposClient(config),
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
    {
      provide: VisionClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new VisionClient(config),
    },
    {
      provide: AdguardClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new AdguardClient(config),
    },
    {
      provide: NotionClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new NotionClient(config),
    },
    {
      provide: GithubClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new GithubClient(config),
    },
    {
      provide: SpotifyClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new SpotifyClient(config),
    },
    {
      provide: GdriveClient,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new GdriveClient(config),
    },
    HostAgentClient,
  ],
  exports: [
    DOCKER_READ_CLIENT,
    SearxngClient,
    WebFetchClient,
    GitReposClient,
    HomeAssistantClient,
    NtfyClient,
    MediaClient,
    VisionClient,
    AdguardClient,
    NotionClient,
    GithubClient,
    SpotifyClient,
    GdriveClient,
    HostAgentClient,
  ],
})
export class IntegrationModule {}
