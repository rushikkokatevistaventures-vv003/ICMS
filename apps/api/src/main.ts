import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');
  const httpLogger = new Logger('HTTP');
  const isProd = config.get<string>('NODE_ENV') === 'production';

  app.enableShutdownHooks();

  const trustProxy = config.get<boolean | undefined>('TRUST_PROXY') ?? isProd;
  if (trustProxy) {
    const expressApp = app.getHttpAdapter().getInstance() as {
      set: (k: string, v: unknown) => void;
    };
    expressApp.set('trust proxy', 1);
  }

  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());

  const corsRaw = config.get<string>('CORS_ORIGIN', 'http://localhost:5173');
  const corsOrigins = corsRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins.length <= 1 ? (corsOrigins[0] ?? 'http://localhost:5173') : corsOrigins,
    credentials: true,
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/v1/health/live') {
      return next();
    }
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      httpLogger.log(`${req.method} ${req.path} ${res.statusCode} ${durationMs.toFixed(1)}ms`);
    });
    return next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (!isProd) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('ICMS API')
      .setDescription('Integrated Company Management System (ICMS) REST API')
      .setVersion('1.0')
      .addCookieAuth(config.get<string>('SESSION_COOKIE_NAME', 'icms_sid'))
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = config.get<number>('PORT', 4000);
  await app.listen(port, '0.0.0.0');
  logger.log(
    `ICMS API listening on http://0.0.0.0:${port}/api/v1 (NODE_ENV=${config.get('NODE_ENV')})`,
  );
}

void bootstrap();
