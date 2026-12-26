import { Module } from '@nestjs/common';
import { IntegrationModule } from '../integrations/integration.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ProductivityController } from './productivity.controller.js';
import { ProductivityService } from './productivity.service.js';

@Module({
  imports: [ProfileModule, IntegrationModule],
  controllers: [ProductivityController],
  providers: [ProductivityService],
  exports: [ProductivityService],
})
export class ProductivityModule {}
