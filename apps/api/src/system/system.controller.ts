import { Controller, Get, Inject, Param, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth, Roles } from '../auth/auth.decorators.js';
import { AdguardClient } from '../integrations/adguard/adguard.client.js';
import {
  DOCKER_READ_CLIENT,
  IntegrationUnavailableError,
  type DockerReadClient,
} from '../integrations/docker/docker-read-client.js';
import { BackupStatusDto } from './backup-status.dto.js';
import { BackupStatusService } from './backup-status.service.js';
import {
  ContainerLogsQueryDto,
  ContainerLogsResponseDto,
  ContainerNameParamDto,
  EndpointsHealthReportDto,
  MetricsHistoryQueryDto,
} from './dto/homelab-observability.dto.js';
import { EndpointsHealthService } from './endpoints-health.service.js';
import { HardwareTelemetryDto } from './hardware-telemetry.dto.js';
import { HardwareTelemetryService } from './hardware-telemetry.service.js';
import { MetricsHistoryService, type MetricsHistoryReport } from './metrics-history.service.js';
import { SystemStatusDto } from './system-status.dto.js';
import { SystemStatusService } from './system-status.service.js';

@ApiTags('system')
@ApiAuth()
@Controller('system')
export class SystemController {
  constructor(
    private readonly system: SystemStatusService,
    private readonly backups: BackupStatusService,
    private readonly telemetry: HardwareTelemetryService,
    private readonly endpoints: EndpointsHealthService,
    private readonly metricsHistory: MetricsHistoryService,
    private readonly adguard: AdguardClient,
    private readonly audit: AuditService,
    @Inject(DOCKER_READ_CLIENT) private readonly docker: DockerReadClient | null,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Read-only server status: host, disks, SMART, GPU, temperatures, database, containers, Ollama, backups (L0)' })
  @ApiOkResponse({ type: SystemStatusDto })
  status(@CurrentAuth() auth: AuthContext): Promise<SystemStatusDto> {
    return this.system.statusFor(auth.user.role);
  }

  @Get('hardware')
  @ApiOperation({ summary: 'Read-only host hardware & SMART telemetry: CPU/swap, all disks, GPU/VRAM/processes, temperatures, SMART (L0)' })
  @ApiOkResponse({ type: HardwareTelemetryDto })
  hardware(@CurrentAuth() auth: AuthContext): Promise<HardwareTelemetryDto> {
    return this.telemetry.viewFor(auth.user.role);
  }

  @Get('backups')
  @ApiOperation({ summary: 'Last successful host backup (restic), from the status file written by the host (L0)' })
  @ApiOkResponse({ type: BackupStatusDto })
  backupStatus(@CurrentAuth() auth: AuthContext): Promise<BackupStatusDto> {
    return this.backups.statusFor(auth.user.role);
  }

  @Get('containers/:name/logs')
  @Roles('admin')
  @ApiOperation({ summary: 'Read-only redacted logs of a jarvis-* container via docker-socket-proxy (L0, admin)' })
  @ApiOkResponse({ type: ContainerLogsResponseDto })
  async containerLogs(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ContainerNameParamDto,
    @Query() query: ContainerLogsQueryDto,
  ): Promise<ContainerLogsResponseDto> {
    if (!this.docker) {
      throw new ServiceUnavailableException('DOCKER_PROXY_URL is not configured');
    }
    try {
      const result = await this.docker.getContainerLogs(
        params.name,
        { tail: query.tail, sinceSeconds: query.sinceSeconds },
        AbortSignal.timeout(5_000),
      );
      await this.audit.record({
        actor: { type: 'user', userId: auth.user.id },
        action: 'system.container_logs',
        outcome: 'success',
        target: { type: 'container', id: params.name },
        metadata: { tail: query.tail ?? 80, lineCount: result.lines.length, truncated: result.truncated },
      });
      return result;
    } catch (error) {
      const message = error instanceof IntegrationUnavailableError ? error.message : 'Container logs unavailable';
      throw new ServiceUnavailableException(message);
    }
  }

  @Get('adguard')
  @Roles('admin')
  @ApiOperation({ summary: 'Read-only AdGuard Home DNS statistics (L0, admin)' })
  async adguardStats() {
    if (!this.adguard.configured) {
      return { available: false as const, reason: 'ADGUARD_BASE_URL not configured' };
    }
    try {
      return { available: true as const, ...(await this.adguard.getStats(AbortSignal.timeout(5_000))) };
    } catch (error) {
      const reason = error instanceof IntegrationUnavailableError ? error.message : 'AdGuard Home unreachable';
      return { available: false as const, reason };
    }
  }

  @Get('endpoints')
  @ApiOperation({ summary: 'Read-only reachability and latency check of configured internal homelab endpoints (L0)' })
  @ApiOkResponse({ type: EndpointsHealthReportDto })
  endpointsHealth(): Promise<EndpointsHealthReportDto> {
    return this.endpoints.checkAll();
  }

  @Get('metrics/history')
  @ApiOperation({ summary: 'Historical host/homelab metrics and deterministic anomaly alerts (L0)' })
  metricsHistoryReport(@Query() query: MetricsHistoryQueryDto): Promise<MetricsHistoryReport> {
    return this.metricsHistory.getHistory(query.hours ?? 24);
  }
}
