import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module.js';
import { VoiceRateLimitGuard } from './voice-rate-limit.guard.js';
import { VoiceSatelliteSecretGuard } from './voice-satellite-secret.guard.js';
import { VoiceSatelliteService } from './voice-satellite.service.js';
import { VoiceController } from './voice.controller.js';
import { WyomingClient } from './wyoming.client.js';

@Module({
  imports: [ChatModule],
  controllers: [VoiceController],
  providers: [WyomingClient, VoiceRateLimitGuard, VoiceSatelliteSecretGuard, VoiceSatelliteService],
  exports: [WyomingClient],
})
export class VoiceModule {}
