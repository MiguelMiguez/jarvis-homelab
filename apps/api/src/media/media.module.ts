import { Module } from '@nestjs/common';
import { IntegrationModule } from '../integrations/integration.module.js';
import { MediaWebhookController } from './media-webhook.controller.js';

@Module({
  imports: [IntegrationModule],
  controllers: [MediaWebhookController],
})
export class MediaModule {}
