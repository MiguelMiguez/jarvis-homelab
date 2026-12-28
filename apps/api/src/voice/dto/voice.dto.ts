import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBase64, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class VoiceStatusDto {
  @ApiProperty()
  sttConfigured!: boolean;

  @ApiProperty()
  ttsConfigured!: boolean;

  @ApiProperty()
  wakeWordConfigured!: boolean;

  @ApiProperty()
  satelliteConfigured!: boolean;

  @ApiProperty()
  visionConfigured!: boolean;
}

export class TranscribeRequestDto {
  @ApiProperty({ description: 'WAV PCM 16-bit audio encoded in base64 (max ~2.5 MB decoded).' })
  @IsString()
  @MinLength(60)
  @MaxLength(3_500_000)
  @IsBase64()
  audioBase64!: string;

  @ApiPropertyOptional({ default: 'es', maxLength: 10 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}

export class TranscribeResponseDto {
  @ApiProperty()
  text!: string;
}

export class SynthesizeRequestDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @MinLength(1)
  @MaxLength(1_000)
  text!: string;
}

export class SynthesizeResponseDto {
  @ApiProperty()
  audioBase64!: string;

  @ApiProperty({ example: 'audio/wav' })
  mimeType!: string;
}

export class SatelliteTurnRequestDto extends TranscribeRequestDto {
  @ApiPropertyOptional({ description: 'Optional existing voice conversation id to continue.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  conversationId?: string;

  @ApiPropertyOptional({
    enum: ['audio', 'text'],
    default: 'audio',
    description: 'audio streams TTS WAV chunks; text skips TTS and streams text deltas only.',
  })
  @IsOptional()
  @IsIn(['audio', 'text'])
  replyMode?: 'audio' | 'text';

  @ApiPropertyOptional({
    default: false,
    description: 'When true, starts an isolated voice context without prior conversation history.',
  })
  @IsOptional()
  @IsBoolean()
  newSession?: boolean;
}
