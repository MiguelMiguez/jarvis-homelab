import { ApiProperty } from '@nestjs/swagger';

const section = (description: string) =>
  ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: `${description}. Always has \`available\`; when false, \`reason\` explains why (data is never invented).`,
  });

export class SystemStatusDto {
  @ApiProperty({ enum: ['ok', 'degraded'] }) status: 'ok' | 'degraded';
  @ApiProperty({ format: 'date-time' }) checkedAt: string;
  @ApiProperty({ type: [String], example: ['Disk / is 93% full'] }) warnings: string[];
  @section('uptimeSeconds, cpu {cores, model, loadAverage, loadPerCore1m}, memory {totalBytes, availableBytes, usedPercent}, api {rssBytes, memoryLimitBytes, usedPercentOfLimit}')
  host: unknown;
  @section('items[]: {path, totalBytes, usedBytes, availableBytes, usedPercent}')
  disks: unknown;
  @section('state: up | down')
  database: unknown;
  @section('items[]: {name, image, state, health, status, project, service} via docker-socket-proxy (read-only)')
  containers: unknown;
  @section('loadedModels[]: {id, sizeBytes, vramBytes, expiresAt} from Ollama /api/ps')
  ollama: unknown;
  @section('GPU metrics (not available from the API container yet)')
  gpu: unknown;
}
