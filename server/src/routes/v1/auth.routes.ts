import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import {
  loginWithPassword,
  logoutSession,
  registerCustomer,
  requestPasswordReset,
  resetPasswordWithToken,
  verifyEmailToken,
} from '../../modules/auth/auth.service.js';
import { dispatchNotification } from '../../modules/notifications/notification.service.js';
import { serializeBigInt } from '../../lib/errors.js';

export const authRouter = Router();

// Express provides password authentication only. Never silently downgrade
// customer deployments configured for Rust email verification.
authRouter.use(['/otp/config', '/login', '/register'], (_req, res, next) => {
  const policy = (process.env.CUSTOMER_EMAIL_OTP_ENABLED ?? 'false').trim().toLowerCase();
  if (!['false', '0'].includes(policy)) {
    res.status(503).json({
      ok: false,
      error: { code: 'AWAITING_CONFIGURATION', message: 'Email OTP requires the Rust API.' },
    });
    return;
  }
  next();
});
authRouter.get('/otp/config', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ ok: true, data: { enabled: false } });
});

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128)
  .regex(/[A-Z]/, 'Password must include an uppercase letter.')
  .regex(/[a-z]/, 'Password must include a lowercase letter.')
  .regex(/[0-9]/, 'Password must include a digit.');

const registerSchema = z.object({
  email: z.string().email(),
  password: strongPasswordSchema,
  fullName: z.string().min(2).max(120),
  mobile: z.string().min(8).max(20),
  preferredLang: z.enum(['en', 'hi']).optional(),
});

authRouter.post('/register', async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);
    const result = await registerCustomer(input);
    await dispatchNotification({
      recipientId: result.userId,
      recipientEmail: result.email,
      eventKey: 'ACCOUNT_REGISTERED',
      language: input.preferredLang ?? 'en',
      channel: 'EMAIL',
    });
    res.status(201).json({
      ok: true,
      requestId: req.requestId,
      data: {
        userId: result.userId,
        customerId: result.customerId,
        email: result.email,
        ...(env.nodeEnv !== 'production' ? { devVerificationToken: result.verificationToken } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totpCode: z.string().optional(),
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const result = await loginWithPassword({
      ...input,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.cookie(env.sessionCookieName, result.sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.nodeEnv === 'production',
      expires: result.expiresAt,
      path: '/',
    });

    res.json({
      ok: true,
      requestId: req.requestId,
      data: { user: result.user },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[env.sessionCookieName] as string | undefined;
    if (token) {
      await logoutSession(token);
    }
    res.clearCookie(env.sessionCookieName, { path: '/' });
    res.json({ ok: true, requestId: req.requestId, data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verify-email', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);
    const result = await verifyEmailToken(token);
    res.json({ ok: true, requestId: req.requestId, data: result });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/forgot-password', async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const result = await requestPasswordReset(email);
    res.json({
      ok: true,
      requestId: req.requestId,
      data: {
        requested: true,
        ...(env.nodeEnv !== 'production' && result.resetToken ? { devResetToken: result.resetToken } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', async (req, res, next) => {
  try {
    const { token, newPassword } = z
      .object({ token: z.string().min(10), newPassword: strongPasswordSchema })
      .parse(req.body);
    const result = await resetPasswordWithToken(token, newPassword);
    res.json({ ok: true, requestId: req.requestId, data: result });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/session', (req, res) => {
  if (!req.auth) {
    res.json({ ok: true, requestId: req.requestId, data: { authenticated: false, user: null } });
    return;
  }
  res.json({
    ok: true,
    requestId: req.requestId,
    data: serializeBigInt({
      authenticated: true,
      user: {
        userId: req.auth.userId,
        email: req.auth.email,
        fullName: req.auth.fullName,
        isStaff: req.auth.isStaff,
        roles: req.auth.roles,
        permissions: Array.from(req.auth.permissions),
        customerId: req.auth.customerId,
        preferredLang: req.auth.preferredLang,
      },
    }),
  });
});
