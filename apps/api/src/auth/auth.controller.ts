import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import {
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
import type { SessionClientInfo } from './sessions.service.js';

function clientInfo(req: Request): SessionClientInfo {
  return { ipAddress: req.ip, userAgent: req.get('user-agent') };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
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
    const result = await this.auth.login(body.username, body.password, clientInfo(req));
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
  @ApiOperation({ summary: 'Step-up: confirm the password to enable L2 actions for 5 minutes' })
  @ApiNoContentResponse()
  @ApiTooManyRequestsResponse()
  async reauthenticate(
    @CurrentAuth() auth: AuthContext,
    @Body() body: ReauthenticateDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.reauthenticate(auth, body.password, clientInfo(req));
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
