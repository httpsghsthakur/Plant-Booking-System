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
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: env.nodeEnv === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });

  app.use(
    cors({
      origin: env.appUrl,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    })
  );

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    req.requestId = `req_${crypto.randomBytes(8).toString('hex')}`;
    res.setHeader('x-request-id', req.requestId);
    next();
  });

  // CSRF Origin / Referer enforcement for state-changing requests
  app.use('/api/v1', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next();
      return;
    }
    if (req.get('sec-fetch-site') === 'cross-site') {
      next(new AppError(403, 'CSRF_ORIGIN_MISMATCH', 'Cross-site request blocked.'));
      return;
    }
    const origin = req.get('origin');
    const referer = req.get('referer');
    const allowedOrigin = new URL(env.appUrl).origin;

    if (origin && origin !== allowedOrigin) {
      next(new AppError(403, 'CSRF_ORIGIN_MISMATCH', 'Cross-origin state-changing request blocked.'));
      return;
    }
    if (!origin && referer) {
      try {
        if (new URL(referer).origin !== allowedOrigin) {
          next(new AppError(403, 'CSRF_REFERER_MISMATCH', 'Cross-origin referer blocked.'));
          return;
        }
      } catch {
        next(new AppError(403, 'CSRF_INVALID_REFERER', 'Invalid referer header.'));
        return;
      }
    }
    next();
  });

  // Global API rate limit
  app.use(
    '/api/v1',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  // Strict rate limits for authentication endpoints
  const strictAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again later.' } },
  });

  app.use('/api/v1/auth/login', strictAuthLimiter);
  app.use('/api/v1/auth/register', strictAuthLimiter);
  app.use('/api/v1/auth/forgot-password', strictAuthLimiter);
  app.use('/api/v1/auth/reset-password', strictAuthLimiter);
  app.use('/api/v1/auth/verify-email', strictAuthLimiter);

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

    logger.error({ requestId: req.requestId }, 'Unhandled API error');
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
