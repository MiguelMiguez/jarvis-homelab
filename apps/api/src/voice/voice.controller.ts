import { Body, Controller, Get, Ip, Post, Res, UseGuards } from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiAuth, Public } from '../auth/auth.decorators.js';
import {
  SatelliteTurnRequestDto,
  SynthesizeRequestDto,
  SynthesizeResponseDto,
  TranscribeRequestDto,
  TranscribeResponseDto,
  VoiceStatusDto,
} from './dto/voice.dto.js';
import { VoiceRateLimitGuard } from './voice-rate-limit.guard.js';
import { VOICE_SATELLITE_SECRET_HEADER, VoiceSatelliteSecretGuard } from './voice-satellite-secret.guard.js';
import { VoiceSatelliteService } from './voice-satellite.service.js';
import { extractPcmFromWav } from './wav-utils.js';
import { WyomingClient } from './wyoming.client.js';

@ApiTags('voice')
@ApiAuth()
@Controller('voice')
export class VoiceController {
  constructor(
    private readonly wyoming: WyomingClient,
    private readonly satellite: VoiceSatelliteService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Check whether local Wyoming STT/TTS services are configured' })
  @ApiOkResponse({ type: VoiceStatusDto })
  status(): VoiceStatusDto {
    return this.wyoming.status;
  }

  @Post('transcribe')
  @ApiOperation({ summary: 'Transcribe 16-bit PCM WAV audio locally via Wyoming faster-whisper' })
  @ApiOkResponse({ type: TranscribeResponseDto })
  @ApiPayloadTooLargeResponse({ description: 'JSON body over 4 MB' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited (per user)' })
  @UseGuards(VoiceRateLimitGuard)
  async transcribe(@Body() body: TranscribeRequestDto): Promise<TranscribeResponseDto> {
    const wav = Buffer.from(body.audioBase64, 'base64');
    const pcm = extractPcmFromWav(wav);
    const text = await this.wyoming.transcribe(pcm, body.language ?? 'es');
    return { text };
  }

  @Post('synthesize')
  @ApiOperation({ summary: 'Synthesize speech locally via Wyoming Piper (returns base64 WAV)' })
  @ApiOkResponse({ type: SynthesizeResponseDto })
  @ApiTooManyRequestsResponse({ description: 'rate_limited (per user)' })
  @UseGuards(VoiceRateLimitGuard)
  async synthesize(@Body() body: SynthesizeRequestDto): Promise<SynthesizeResponseDto> {
    const wav = await this.wyoming.synthesize(body.text);
    return { audioBase64: wav.toString('base64'), mimeType: 'audio/wav' };
  }

  @Public()
  @Post('satellite/turn')
  @UseGuards(VoiceSatelliteSecretGuard)
  @ApiHeader({ name: VOICE_SATELLITE_SECRET_HEADER, required: true })
  @ApiOperation({ summary: 'Host-only hands-free voice turn (streams NDJSON transcript + sentence WAVs)' })
  @ApiPayloadTooLargeResponse({ description: 'JSON body over 4 MB' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited (per IP)' })
  async satelliteTurn(
    @Body() body: SatelliteTurnRequestDto,
    @Res() res: Response,
    @Ip() ip?: string,
  ): Promise<void> {
    await this.satellite.handleTurn(body, res, ip);
  }
}
