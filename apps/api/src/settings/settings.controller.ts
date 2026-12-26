import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth, Roles } from '../auth/auth.decorators.js';
import { SettingsResponseDto, UpdateSettingsDto } from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@ApiTags('settings')
@ApiAuth()
@Roles('admin')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get non-secret runtime settings (DB overrides + effective defaults)' })
  @ApiOkResponse({ type: SettingsResponseDto })
  getSettings(): Promise<SettingsResponseDto> {
    return this.settings.getSettings();
  }

  @Patch()
  @ApiOperation({ summary: 'Update non-secret runtime settings (pass null to revert a key to .env default)' })
  @ApiOkResponse({ type: SettingsResponseDto })
  updateSettings(
    @CurrentAuth() auth: AuthContext,
    @Body() body: UpdateSettingsDto,
  ): Promise<SettingsResponseDto> {
    return this.settings.updateSettings(auth.user, body);
  }
}
