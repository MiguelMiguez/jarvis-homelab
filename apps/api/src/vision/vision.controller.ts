import { BadRequestException, Body, Controller, Post, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiPayloadTooLargeResponse, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import { GamingModeStateService } from '../gaming/gaming-mode.state.js';
import { VisionClient } from '../integrations/vision/vision.client.js';
import { ToolError } from '../tools/tool-error.js';
import { AnalyzeImageRequestDto, AnalyzeImageResponseDto } from './dto/vision.dto.js';

/**
 * Strictly local on-demand screen/image analysis (ADR-0028).
 * Never sends image bytes to cloud providers and pauses during Gaming Mode.
 */
@ApiTags('vision')
@ApiAuth()
@Controller('vision')
export class VisionController {
  constructor(
    private readonly vision: VisionClient,
    private readonly gaming: GamingModeStateService,
    private readonly audit: AuditService,
  ) {}

  @Post('analyze-image')
  @ApiOperation({ summary: 'Analyze an attached image or screenshot strictly on local Ollama (ADR-0028)' })
  @ApiOkResponse({ type: AnalyzeImageResponseDto })
  @ApiPayloadTooLargeResponse({ description: 'JSON body over 6 MB' })
  async analyzeImage(
    @CurrentAuth() auth: AuthContext,
    @Body() body: AnalyzeImageRequestDto,
  ): Promise<AnalyzeImageResponseDto> {
    if (await this.gaming.isActive()) {
      throw new ServiceUnavailableException('La visión local está en pausa mientras Gaming Mode está activo.');
    }

    try {
      const result = await this.vision.analyzeImageBase64(body.imageBase64, body.mimeType, body.prompt);
      await this.audit.record({
        actor: { type: 'user', userId: auth.user.id },
        action: 'vision.analyze_image',
        outcome: 'success',
        metadata: { model: result.model, imageBytes: result.imageBytes, mimeType: body.mimeType },
      });
      return result;
    } catch (error) {
      if (error instanceof ToolError) {
        if (error.code === 'invalid_arguments') throw new BadRequestException(error.message);
        throw new ServiceUnavailableException(error.message);
      }
      throw error;
    }
  }
}
