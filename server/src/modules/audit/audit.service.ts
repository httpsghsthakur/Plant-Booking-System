import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'tokenHash',
  'secret',
  'secretEnc',
  'accountNumber',
  'otp',
  'pin',
]);

export function redactAuditPayload(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'bigint') return obj.toString();
  if (Array.isArray(obj)) return obj.map(redactAuditPayload);
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactAuditPayload(v);
      }
    }
    return out;
  }
  return obj;
}

export interface AuditInput {
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  previousValues?: unknown;
  newValues?: unknown;
  reason?: string;
  requestId?: string;
}

export async function recordAuditLog(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const db = tx ?? prisma;
  await db.auditLog.create({
    data: {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      previousValues: input.previousValues ? (redactAuditPayload(input.previousValues) as Prisma.InputJsonValue) : undefined,
      newValues: input.newValues ? (redactAuditPayload(input.newValues) as Prisma.InputJsonValue) : undefined,
      reason: input.reason,
      requestId: input.requestId,
    },
  });
}
