import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { sha256Hex } from './crypto.js';
import { AppError, serializeBigInt } from './errors.js';

export async function runWithIdempotency<T>(
  key: string | undefined,
  route: string,
  requestPayload: unknown,
  handler: () => Promise<{ statusCode: number; body: T }>
): Promise<{ statusCode: number; body: T; replayed: boolean }> {
  if (!key || key.trim().length === 0) {
    const res = await handler();
    return { ...res, replayed: false };
  }

  const trimmedKey = key.trim().slice(0, 128);
  const requestHash = sha256Hex(JSON.stringify(requestPayload ?? {}));

  const existing = await prisma.idempotencyKey.findUnique({
    where: { key: trimmedKey },
  });

  if (existing && existing.expiresAt > new Date()) {
    if (existing.requestHash !== requestHash || existing.route !== route) {
      throw new AppError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'Idempotency-Key was already used with a different request payload or route.'
      );
    }
    return {
      statusCode: existing.responseCode,
      body: existing.responseBody as T,
      replayed: true,
    };
  }

  const res = await handler();
  const serialized = serializeBigInt(res.body) as Prisma.InputJsonValue;

  await prisma.idempotencyKey.upsert({
    where: { key: trimmedKey },
    update: {
      route,
      requestHash,
      responseCode: res.statusCode,
      responseBody: serialized,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
    create: {
      key: trimmedKey,
      route,
      requestHash,
      responseCode: res.statusCode,
      responseBody: serialized,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  return { ...res, replayed: false };
}
