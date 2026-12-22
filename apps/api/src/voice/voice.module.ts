import { Module } from '@nestjs/common';
import { VoiceRateLimitGuard } from './voice-rate-limit.guard.js';
import { VoiceController } from './voice.controller.js';
import { WyomingClient } from './wyoming.client.js';

@Module({
  controllers: [VoiceController],
  providers: [WyomingClient, VoiceRateLimitGuard],
  exports: [WyomingClient],
})
export class VoiceModule {}
