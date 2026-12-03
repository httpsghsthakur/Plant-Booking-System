import { hash, verify } from '@node-rs/argon2';
import { authenticator } from 'otplib';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef, randomToken, sha256Hex } from '../../lib/crypto.js';
import { env } from '../../config/env.js';
import { AuthContext } from '../../permissions/rbac.js';
import { recordAuditLog } from '../audit/audit.service.js';

const failedLoginAttempts = new Map<string, { count: number; lockedUntil: number }>();

function recordFailedLogin(email: string, now: number) {
  const prev = failedLoginAttempts.get(email);
  const count = (prev && prev.lockedUntil <= now ? prev.count : 0) + 1;
  failedLoginAttempts.set(email, {
    count,
    lockedUntil: count >= 5 ? now + 15 * 60 * 1000 : 0,
  });
}

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  mobile: string;
  preferredLang?: 'en' | 'hi';
}

export async function registerCustomer(input: RegisterInput) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  const passwordHash = await hash(input.password);
  const rawToken = randomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        fullName: input.fullName.trim(),
        mobile: input.mobile.trim(),
        isStaff: false,
        preferredLang: input.preferredLang ?? 'en',
      },
    });

    const customer = await tx.customer.create({
      data: {
        publicReference: generatePublicRef('KGN-CUST'),
        fullName: input.fullName.trim(),
        email,
        mobile: input.mobile.trim(),
        registrationSource: 'ONLINE_WEB',
      },
    });

    await tx.customerAccountLink.create({
      data: {
        customerId: customer.id,
        userId: user.id,
        linkedBy: 'SELF_REGISTRATION',
      },
    });

    await tx.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    return { user, customer };
  });

  return {
    userId: result.user.id,
    customerId: result.customer.id,
    email: result.user.email,
    verificationToken: rawToken,
  };
}

export async function verifyEmailToken(rawToken: string) {
  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash },
  });

  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'Email verification token is invalid or expired.');
  }

  await prisma.$transaction([
    prisma.emailVerificationToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: new Date() },
    }),
  ]);

  return { verified: true };
}

export async function loginWithPassword(params: {
  email: string;
  password: string;
  totpCode?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const email = params.email.trim().toLowerCase();

  // In-memory brute-force protection per email (5 failed attempts -> 15m cooldown)
  const now = Date.now();
  const attemptState = failedLoginAttempts.get(email);
  if (attemptState && attemptState.lockedUntil > now) {
    throw new AppError(429, 'ACCOUNT_TEMP_LOCKED', 'Too many failed login attempts. Try again in 15 minutes.');
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      mfaCredential: true,
      userRoles: { include: { role: true } },
    },
  });

  if (!user || !user.isActive) {
    // Constant-time dummy hash check to prevent timing-based email enumeration
    await verify(
      '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      params.password
    ).catch(() => false);
    recordFailedLogin(email, now);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const valid = await verify(user.passwordHash, params.password);
  if (!valid) {
    recordFailedLogin(email, now);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  failedLoginAttempts.delete(email);

  let mfaVerified = true;
  if (user.mfaCredential?.enabled) {
    if (!params.totpCode) {
      throw new AppError(403, 'MFA_REQUIRED', 'TOTP MFA code is required for this account.');
    }
    const ok = authenticator.verify({
      token: params.totpCode,
      secret: user.mfaCredential.secretEnc,
    });
    if (!ok) {
      throw new AppError(401, 'INVALID_MFA_CODE', 'Invalid TOTP MFA code.');
    }
    mfaVerified = true;
  }

  const rawSessionToken = randomToken(32);
  const tokenHash = sha256Hex(rawSessionToken);
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 60 * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.session.create({
      data: {
        userId: user.id,
        tokenHash,
        mfaVerified,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        expiresAt,
      },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
  });

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.isStaff ? 'STAFF' : 'CUSTOMER',
    action: 'AUTH_LOGIN',
    entityType: 'User',
    entityId: user.id,
  });

  return {
    sessionToken: rawSessionToken,
    expiresAt,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      isStaff: user.isStaff,
      emailVerified: Boolean(user.emailVerifiedAt),
      preferredLang: user.preferredLang,
      roles: user.userRoles.map((ur) => ur.role.code),
    },
  };
}

export async function logoutSession(rawSessionToken: string): Promise<void> {
  const tokenHash = sha256Hex(rawSessionToken);
  await prisma.session.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function requestPasswordReset(emailInput: string) {
  const email = emailInput.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    // Do not leak email existence
    return { requested: true, resetToken: null };
  }

  const rawToken = randomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  return { requested: true, resetToken: rawToken, userId: user.id };
}

export async function resetPasswordWithToken(rawToken: string, newPassword: string) {
  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'Password reset token is invalid or expired.');
  }

  const passwordHash = await hash(newPassword);
  await prisma.$transaction([
    prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash },
    }),
    prisma.session.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  return { reset: true };
}

export async function resolveSession(rawSessionToken: string): Promise<AuthContext | null> {
  const tokenHash = sha256Hex(rawSessionToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          userRoles: {
            include: {
              role: {
                include: {
                  rolePermissions: { include: { permission: true } },
                },
              },
            },
          },
          customerAccountLinks: {
            take: 1,
            orderBy: { verifiedAt: 'desc' },
          },
        },
      },
    },
  });

  if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
    return null;
  }

  const roles = session.user.userRoles.map((ur) => ur.role.code);
  const permissions = new Set<string>();
  for (const ur of session.user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permissions.add(rp.permission.code);
    }
  }

  return {
    userId: session.user.id,
    email: session.user.email,
    fullName: session.user.fullName,
    isStaff: session.user.isStaff,
    roles,
    permissions,
    customerId: session.user.customerAccountLinks[0]?.customerId ?? null,
    mfaVerified: session.mfaVerified,
    preferredLang: session.user.preferredLang,
  };
}
