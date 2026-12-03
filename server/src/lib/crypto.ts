import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function signHmac(payload: string): string {
  return crypto.createHmac('sha256', env.authSecret).update(payload).digest('hex');
}

export function verifyHmac(payload: string, signature: string): boolean {
  const expected = signHmac(payload);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function normalizeTransactionReference(ref: string): string {
  return ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generatePublicRef(prefix: string): string {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${rand}`;
}
