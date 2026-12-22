import { ApiPropertyOptional } from '@nestjs/swagger';
import { BACKUP_STALE_AFTER_HOURS } from './backup-status.service.js';
import { SectionAvailabilityDto } from './section.dto.js';

/** Fields other than `available`/`reason` are present only when `available` is true. */
export class BackupStatusDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({
    type: String,
    example: 'ok',
    description: 'Written by the host script, which only writes after a successful run (`ok`)',
  })
  status?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', example: '2026-12-21T06:00:42.000Z' })
  lastSuccessAt?: string;

  @ApiPropertyOptional({ type: Number, description: 'Seconds since `lastSuccessAt` (0 if the timestamp is in the future)' })
  ageSeconds?: number;

  @ApiPropertyOptional({
    type: Boolean,
    description: `true when the last success is older than ${BACKUP_STALE_AFTER_HOURS} h (later runs failed or did not run)`,
  })
  stale?: boolean;

  @ApiPropertyOptional({ type: Number, example: 14, description: 'restic snapshots after the last forget/prune' })
  snapshotCount?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '/srv/backup/restic',
    description: 'restic repository path on the host. Admin only: null for other roles',
  })
  repository?: string | null;
}
