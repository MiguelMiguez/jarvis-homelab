import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Common shape of every status section: data is never invented. When `available` is false only
 * `reason` is present; when true, the section-specific fields are present and `reason` is absent.
 */
export class SectionAvailabilityDto {
  @ApiProperty({ type: Boolean, description: 'false when the source is missing, unconfigured or failing' })
  available: boolean;

  @ApiPropertyOptional({ type: String, description: 'Only when `available` is false', example: 'docker-socket-proxy unreachable' })
  reason?: string;
}
