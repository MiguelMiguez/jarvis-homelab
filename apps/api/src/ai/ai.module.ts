import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { GamingModule } from '../gaming/gaming.module.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { LlmRouter } from './llm-router.js';
import { LLM_PROVIDERS, type LlmProvider } from './llm.types.js';
import { OllamaProvider } from './providers/ollama.provider.js';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.provider.js';
import { UsageService } from './usage.service.js';

/** AIProviderModule: provider registry, routing policy, limits and usage metrics. */
@Module({
  imports: [GamingModule],
  controllers: [AiController],
  providers: [
    {
      provide: LLM_PROVIDERS,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LlmProvider[] => {
        const ai = config.ai;
        const providers: LlmProvider[] = [new OllamaProvider(ai.ollama, ai.timeouts)];
        // Cloud is opt-in (CLOUD_ENABLED): when disabled it is not even instantiated.
        if (ai.cloud) providers.push(new OpenAiCompatibleProvider(ai.cloud, ai.timeouts));
        return providers;
      },
    },
    LlmRouter,
    UsageService,
    AiService,
  ],
  exports: [AiService, LlmRouter, UsageService],
})
export class AIProviderModule {}
