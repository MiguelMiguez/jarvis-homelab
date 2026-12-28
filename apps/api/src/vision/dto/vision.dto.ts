import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBase64, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const ALLOWED_VISION_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedVisionMimeType = (typeof ALLOWED_VISION_MIME_TYPES)[number];

export class AnalyzeImageRequestDto {
  @ApiProperty({ description: 'Base64-encoded image (JPEG, PNG or WebP, max ~5 MB decoded).' })
  @IsString()
  @MinLength(16)
  @MaxLength(7_000_000)
  @IsBase64()
  imageBase64!: string;

  @ApiProperty({ enum: ALLOWED_VISION_MIME_TYPES })
  @IsIn(ALLOWED_VISION_MIME_TYPES)
  mimeType!: AllowedVisionMimeType;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  prompt?: string;
}

export class AnalyzeImageResponseDto {
  @ApiProperty()
  model!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  capturedAt!: string;

  @ApiProperty()
  imageBytes!: number;
}
