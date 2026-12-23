import { Module } from '@nestjs/common';
import { IntegrationModule } from '../integrations/integration.module.js';
import { MediaWebhookController } from './media-webhook.controller.js';

// AuditService (MediaWebhookSecretGuard, audit of accepted calls) and AppConfigService come from
// the global AuditModule and AppConfigModule.
@Module({
  imports: [IntegrationModule],
  controllers: [MediaWebhookController],
})
export class MediaModule {}
