import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { IncomingMessage } from 'node:http';
import { CSRF_HEADER, SESSION_COOKIE } from '../auth/auth.constants.js';
import { requestContextMiddleware } from '../common/request-context.js';
import { AppConfigService } from '../config/app-config.service.js';

export const API_PREFIX = 'api';
export const OPENAPI_PATH = `${API_PREFIX}/docs`;

/** JSON body limit for every route (Express/Nest default, as before Wave 2). */
export const DEFAULT_JSON_LIMIT = '100kb';
/** Only POST /api/v1/voice/transcribe and /api/v1/voice/satellite/turn carry base64 audio (capped at ~3.5 MB). */
export const VOICE_TRANSCRIBE_JSON_LIMIT = '4mb';
/** Only POST /api/v1/vision/analyze-image carries base64 screenshots/images (capped at 5 MB decoded). */
export const VISION_ANALYZE_IMAGE_JSON_LIMIT = '6mb';
export const VOICE_TRANSCRIBE_PATH = `/${API_PREFIX}/v1/voice/transcribe`;
export const VOICE_SATELLITE_TURN_PATH = `/${API_PREFIX}/v1/voice/satellite/turn`;
export const VISION_ANALYZE_IMAGE_PATH = `/${API_PREFIX}/v1/vision/analyze-image`;

function isJsonRequest(req: IncomingMessage): boolean {
  const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  return type === 'application/json';
}

/** Express routing is case-insensitive and tolerates a trailing slash: match the same way. */
export function isVoiceTranscribeRequest(req: IncomingMessage): boolean {
  if (req.method !== 'POST') return false;
  const path = (req.url ?? '').split('?')[0]!.replace(/\/+$/, '').toLowerCase();
  return path === VOICE_TRANSCRIBE_PATH || path === VOICE_SATELLITE_TURN_PATH;
}

export function isVisionAnalyzeImageRequest(req: IncomingMessage): boolean {
  if (req.method !== 'POST') return false;
  const path = (req.url ?? '').split('?')[0]!.replace(/\/+$/, '').toLowerCase();
  return path === VISION_ANALYZE_IMAGE_PATH;
}

/**
 * Cross-cutting HTTP setup shared by main.ts and the e2e tests, so tests exercise
 * exactly the same prefix, versioning, validation and OpenAPI configuration.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfigService);

  app.disable('x-powered-by');
  // Caddy (host) is the only HTTP entry point; trust it so req.ip is the real client address.
  app.set('trust proxy', config.trustProxy);
  // Two mutually exclusive JSON parsers (selected by `type`): 4 MB only for voice transcription,
  // 100 kB everywhere else. Registering a json parser here also stops Nest from adding its default one.
  app.useBodyParser('json', {
    limit: VISION_ANALYZE_IMAGE_JSON_LIMIT,
    type: (req: IncomingMessage) => isJsonRequest(req) && isVisionAnalyzeImageRequest(req),
  });
  app.useBodyParser('json', {
    limit: VOICE_TRANSCRIBE_JSON_LIMIT,
    type: (req: IncomingMessage) => isJsonRequest(req) && isVoiceTranscribeRequest(req),
  });
  app.useBodyParser('json', {
    limit: DEFAULT_JSON_LIMIT,
    type: (req: IncomingMessage) =>
      isJsonRequest(req) && !isVoiceTranscribeRequest(req) && !isVisionAnalyzeImageRequest(req),
  });
  app.use(cookieParser());
  app.use(requestContextMiddleware);
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('JARVIS API')
        .setDescription('Central API of the JARVIS homelab assistant')
        .setVersion('1')
        .addCookieAuth(SESSION_COOKIE)
        .addApiKey({ type: 'apiKey', in: 'header', name: CSRF_HEADER }, 'csrf')
        .addSecurityRequirements('cookie')
        .addSecurityRequirements('csrf')
        .build(),
    );
    SwaggerModule.setup(OPENAPI_PATH, app, document, {
      jsonDocumentUrl: `${OPENAPI_PATH}/openapi.json`,
    });
  }
}
