import crypto from 'node:crypto';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { AppError } from './lib/errors.js';
import { attachAuth } from './modules/auth/auth.middleware.js';
import { v1Router } from './routes/v1/index.js';

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.appUrl,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    req.requestId = req.get('x-request-id') ?? `req_${crypto.randomBytes(8).toString('hex')}`;
    res.setHeader('x-request-id', req.requestId);
    next();
  });

  app.use(
    '/api/v1/auth/login',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  app.use(attachAuth);
  app.use('/api/v1', v1Router);

  // Serve built React SPA in production
  if (env.nodeEnv === 'production') {
    const clientDir = path.resolve(process.cwd(), 'dist/client');
    app.use(express.static(clientDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        ok: false,
        requestId: req.requestId,
        error: { code: err.code, message: err.message, details: err.details },
      });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        ok: false,
        requestId: req.requestId,
        error: { code: 'VALIDATION_ERROR', message: 'Invalid request payload.', details: err.flatten() },
      });
      return;
    }

    logger.error({ err, requestId: req.requestId }, 'Unhandled API error');
    res.status(500).json({
      ok: false,
      requestId: req.requestId,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  return app;
}

if (process.env.VITEST !== 'true') {
  const app = createApp();
  app.listen(env.port, () => {
    logger.info({ port: env.port, env: env.nodeEnv }, 'Kishtwar Gold Nuts LLP API server started');
  });
}
