import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';

export class CurrentUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'miguel' })
  username: string;

  @ApiProperty({ example: 'Miguel' })
  displayName: string;

  @ApiProperty({ enum: UserRole })
  role: UserRole;

  @ApiPropertyOptional({ description: 'Whether TOTP 2FA is enabled for this user' })
  totpEnabled?: boolean;
}
