import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service.js';
import { SESSION_COOKIE, SESSION_COOKIE_PATH, type AuthContext } from './auth.constants.js';
import { ApiAuth, CurrentAuth, Public } from './auth.decorators.js';
import { AuthService } from './auth.service.js';
import { CurrentUserDto } from './dto/current-user.dto.js';
import { LoginDto, ReauthenticateDto } from './dto/login.dto.js';
import {
  TotpDisableDto,
  TotpEnableDto,
  TotpEnableResponseDto,
  TotpSetupResponseDto,
  TotpStatusDto,
} from './dto/totp.dto.js';
import type { SessionClientInfo } from './sessions.service.js';
import { TotpService } from './totp.service.js';

function clientInfo(req: Request): SessionClientInfo {
  return { ipAddress: req.ip, userAgent: req.get('user-agent') };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly totp: TotpService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in; sets the httpOnly session cookie' })
  @ApiOkResponse({ type: CurrentUserDto })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials (same answer for unknown users)' })
  @ApiTooManyRequestsResponse({ description: 'Rate limited or account temporarily locked' })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUserDto> {
    const result = await this.auth.login(body.username, body.password, clientInfo(req), body.totpCode);
    res.cookie(SESSION_COOKIE, result.token, {
      ...this.cookieOptions(),
      expires: result.expiresAt,
    });
    return result.user;
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiAuth()
  @ApiOperation({ summary: 'Revoke the current session and clear the cookie' })
  @ApiNoContentResponse()
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(auth, clientInfo(req));
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  @Get('me')
  @ApiAuth()
  @ApiOperation({ summary: 'Current user' })
  @ApiOkResponse({ type: CurrentUserDto })
  me(@CurrentAuth() auth: AuthContext): CurrentUserDto {
    return auth.user;
  }

  @Post('reauthenticate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiAuth()
  @ApiOperation({ summary: 'Step-up: confirm the password (and TOTP if enabled) to enable L2 actions for 5 minutes' })
  @ApiNoContentResponse()
  @ApiTooManyRequestsResponse()
  async reauthenticate(
    @CurrentAuth() auth: AuthContext,
    @Body() body: ReauthenticateDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.reauthenticate(auth, body.password, clientInfo(req), body.totpCode);
  }

  @Get('totp/status')
  @ApiAuth()
  @ApiOperation({ summary: 'Get TOTP 2FA status for the current user' })
  @ApiOkResponse({ type: TotpStatusDto })
  async totpStatus(@CurrentAuth() auth: AuthContext): Promise<TotpStatusDto> {
    return this.totp.status(auth.user.id);
  }

  @Post('totp/setup')
  @HttpCode(HttpStatus.OK)
  @ApiAuth()
  @ApiOperation({ summary: 'Begin TOTP 2FA setup; returns a secret and otpauth URI once' })
  @ApiOkResponse({ type: TotpSetupResponseDto })
  @ApiConflictResponse({ description: 'TOTP is already enabled' })
  async totpSetup(@CurrentAuth() auth: AuthContext, @Req() req: Request): Promise<TotpSetupResponseDto> {
    return this.totp.setup(auth.user.id, auth.user.username, clientInfo(req));
  }

  @Post('totp/enable')
  @HttpCode(HttpStatus.OK)
  @ApiAuth()
  @ApiOperation({ summary: 'Verify a pending TOTP secret and enable 2FA; returns recovery codes once' })
  @ApiOkResponse({ type: TotpEnableResponseDto })
  @ApiBadRequestResponse({ description: 'TOTP setup has not been started' })
  @ApiConflictResponse({ description: 'TOTP is already enabled' })
  @ApiUnauthorizedResponse({ description: 'Invalid TOTP code' })
  async totpEnable(
    @CurrentAuth() auth: AuthContext,
    @Body() body: TotpEnableDto,
    @Req() req: Request,
  ): Promise<TotpEnableResponseDto> {
    return this.totp.enable(auth.user.id, body.code, clientInfo(req));
  }

  @Post('totp/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiAuth()
  @ApiOperation({ summary: 'Disable TOTP 2FA after confirming password and TOTP/recovery code' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'TOTP is not enabled' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials' })
  async totpDisable(
    @CurrentAuth() auth: AuthContext,
    @Body() body: TotpDisableDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.totp.disable(auth.user.id, body.password, body.code, clientInfo(req));
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.session.cookieSecure,
      sameSite: 'strict',
      path: SESSION_COOKIE_PATH,
    };
  }
}
