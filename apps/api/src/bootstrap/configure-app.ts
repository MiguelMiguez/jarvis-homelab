import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { CSRF_HEADER, SESSION_COOKIE } from '../auth/auth.constants.js';
import { requestContextMiddleware } from '../common/request-context.js';
import { AppConfigService } from '../config/app-config.service.js';

export const API_PREFIX = 'api';
export const OPENAPI_PATH = `${API_PREFIX}/docs`;

/**
 * Cross-cutting HTTP setup shared by main.ts and the e2e tests, so tests exercise
 * exactly the same prefix, versioning, validation and OpenAPI configuration.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfigService);

  app.disable('x-powered-by');
  // Caddy (host) is the only HTTP entry point; trust it so req.ip is the real client address.
  app.set('trust proxy', config.trustProxy);
  app.useBodyParser('json', { limit: '4mb' });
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
