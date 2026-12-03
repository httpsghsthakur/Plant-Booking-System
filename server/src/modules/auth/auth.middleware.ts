import { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { AuthContext } from '../../permissions/rbac.js';
import { resolveSession } from './auth.service.js';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
    requestId?: string;
  }
}

export async function attachAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = req.cookies?.[env.sessionCookieName] as string | undefined;
    if (token) {
      const ctx = await resolveSession(token);
      if (ctx) {
        req.auth = ctx;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    return;
  }
  next();
}
