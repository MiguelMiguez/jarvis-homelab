import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../auth.constants.js';

export class TotpStatusDto {
  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  enabledAt: string | null;

  @ApiProperty({ minimum: 0 })
  recoveryCodesRemaining: number;
}

export class TotpSetupResponseDto {
  @ApiProperty({ description: 'Base32-encoded TOTP secret shown once during setup' })
  secret: string;

  @ApiProperty({ description: 'otpauth:// URI suitable for QR code generation' })
  otpauthUri: string;
}

export class TotpEnableDto {
  @ApiProperty({ example: '123456', maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code: string;
}

export class TotpEnableResponseDto {
  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ type: [String], description: 'Single-use recovery codes shown once' })
  recoveryCodes: string[];
}

export class TotpDisableDto {
  @ApiProperty({ format: 'password', maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiProperty({ example: '123456', maxLength: 32, description: 'TOTP code or recovery code' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code: string;
}
