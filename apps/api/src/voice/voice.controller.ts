import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiAuth } from '../auth/auth.decorators.js';
import {
  SynthesizeRequestDto,
  SynthesizeResponseDto,
  TranscribeRequestDto,
  TranscribeResponseDto,
  VoiceStatusDto,
} from './dto/voice.dto.js';
import { extractPcmFromWav } from './wav-utils.js';
import { WyomingClient } from './wyoming.client.js';

@ApiTags('voice')
@ApiAuth()
@Controller('voice')
export class VoiceController {
  constructor(private readonly wyoming: WyomingClient) {}

  @Get('status')
  @ApiOperation({ summary: 'Check whether local Wyoming STT/TTS services are configured' })
  @ApiOkResponse({ type: VoiceStatusDto })
  status(): VoiceStatusDto {
    return this.wyoming.status;
  }

  @Post('transcribe')
  @ApiOperation({ summary: 'Transcribe 16-bit PCM WAV audio locally via Wyoming faster-whisper' })
  @ApiOkResponse({ type: TranscribeResponseDto })
  async transcribe(@Body() body: TranscribeRequestDto): Promise<TranscribeResponseDto> {
    const wav = Buffer.from(body.audioBase64, 'base64');
    const pcm = extractPcmFromWav(wav);
    const text = await this.wyoming.transcribe(pcm, body.language ?? 'es');
    return { text };
  }

  @Post('synthesize')
  @ApiOperation({ summary: 'Synthesize speech locally via Wyoming Piper (returns base64 WAV)' })
  @ApiOkResponse({ type: SynthesizeResponseDto })
  async synthesize(@Body() body: SynthesizeRequestDto): Promise<SynthesizeResponseDto> {
    const wav = await this.wyoming.synthesize(body.text);
    return { audioBase64: wav.toString('base64'), mimeType: 'audio/wav' };
  }
}
