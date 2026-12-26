import { Controller, Get, Optional, Param, Query, UseFilters } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiAuth, Roles } from '../auth/auth.decorators.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  ModelInfoDto,
  ProviderIdParamDto,
  ProviderInfoDto,
  UsageQueryDto,
  UsageSummaryDto,
  UsageTimeseriesDto,
  UsageTimeseriesQueryDto,
} from './dto/ai.dto.js';
import { LlmExceptionFilter } from './llm-exception.filter.js';
import { LlmRouter } from './llm-router.js';
import { CloudLlmProvider } from './providers/cloud-llm.provider.js';
import { UsageService, currentMonth } from './usage.service.js';

@ApiTags('ai')
@ApiAuth()
@UseFilters(LlmExceptionFilter)
@Controller('ai')
export class AiController {
  constructor(
    private readonly router: LlmRouter,
    private readonly usage: UsageService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  @Get('providers')
  @ApiOperation({ summary: 'Enabled AI providers (no secrets)' })
  @ApiOkResponse({ type: [ProviderInfoDto] })
  async providers(): Promise<ProviderInfoDto[]> {
    return Promise.all(
      this.router.list().map(async (p) => ({
        id: p.id,
        locality: p.locality,
        isDefault: p.id === this.router.defaultProviderId,
        defaultModel: (await this.settings?.getEffectiveDefaultModel(p)) ?? p.defaultModel,
        capabilities: { ...p.capabilities },
        maxConcurrency: p.maxConcurrency,
        monthlyBudgetUsd:
          p instanceof CloudLlmProvider
            ? ((await this.settings?.getEffectiveCloudBudgetUsd(p)) ?? p.monthlyBudgetUsd)
            : null,
      })),
    );
  }

  @Get('providers/:id/models')
  @ApiOperation({ summary: 'Models available in a provider' })
  @ApiOkResponse({ type: [ModelInfoDto] })
  async models(@Param() params: ProviderIdParamDto): Promise<ModelInfoDto[]> {
    return this.router.get(params.id).listModels(new AbortController().signal);
  }

  @Get('usage/timeseries')
  @Roles('admin')
  @ApiOperation({ summary: 'AI usage per UTC day/hour, provider and model (admin)' })
  @ApiOkResponse({ type: UsageTimeseriesDto })
  @ApiBadRequestResponse({ description: 'Invalid dates, from >= to, or range too large for the granularity' })
  usageTimeseries(@Query() query: UsageTimeseriesQueryDto): Promise<UsageTimeseriesDto> {
    return this.usage.timeseries(query);
  }

  @Get('usage')
  @Roles('admin')
  @ApiOperation({ summary: 'Monthly AI usage per provider/model and cloud budget status (admin)' })
  @ApiOkResponse({ type: UsageSummaryDto })
  async usageSummary(@Query() query: UsageQueryDto): Promise<UsageSummaryDto> {
    const month = query.month ?? currentMonth();
    const cloud = this.router.list().filter((p): p is CloudLlmProvider => p instanceof CloudLlmProvider);
    const [rows, budgets] = await Promise.all([
      this.usage.summary(month),
      Promise.all(
        cloud.map(async (p) => ({
          provider: p.id,
          spentUsd: await this.usage.monthToDateCostUsd(p.id),
          budgetUsd: (await this.settings?.getEffectiveCloudBudgetUsd(p)) ?? p.monthlyBudgetUsd,
        })),
      ),
    ]);
    return { month, rows, budgets };
  }
}
