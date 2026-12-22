import { Module } from '@nestjs/common';
import { VoiceController } from './voice.controller.js';
import { WyomingClient } from './wyoming.client.js';

@Module({
  controllers: [VoiceController],
  providers: [WyomingClient],
  exports: [WyomingClient],
})
export class VoiceModule {}
