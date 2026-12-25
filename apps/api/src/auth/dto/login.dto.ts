import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../auth.constants.js';

// Only length bounds here (they cap argon2 work); format rules would leak policy to attackers.
export class LoginDto {
  @ApiProperty({ example: 'miguel', maxLength: 64 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  username: string;

  @ApiProperty({ format: 'password', maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiPropertyOptional({ example: '123456', maxLength: 32, description: 'TOTP or recovery code (when 2FA is enabled)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  totpCode?: string;
}

export class ReauthenticateDto {
  @ApiProperty({ format: 'password', maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiPropertyOptional({ example: '123456', maxLength: 32, description: 'TOTP or recovery code (when 2FA is enabled)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  totpCode?: string;
}
