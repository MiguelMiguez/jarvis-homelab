import { Module } from '@nestjs/common';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { VisionController } from './vision.controller.js';

@Module({
  imports: [IntegrationModule, GamingModule],
  controllers: [VisionController],
})
export class VisionModule {}
