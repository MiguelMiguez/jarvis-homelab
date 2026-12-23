import { Module } from '@nestjs/common';
import { IntegrationModule } from '../integrations/integration.module.js';
import { GamingModeStateService } from './gaming-mode.state.js';

/** GamingModule: API-side view of the host Gaming Mode (ADR-0017), shared by AI routing, tools and automation. */
@Module({
  imports: [IntegrationModule],
  providers: [GamingModeStateService],
  exports: [GamingModeStateService],
})
export class GamingModule {}
