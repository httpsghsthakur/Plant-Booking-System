import { describe, expect, it } from 'vitest';
import { AuthContext, requireCustomerOwner, requirePermission } from '../../server/src/permissions/rbac.js';
import {
  assertSafeObjectKey,
  validateUploadFile,
  verifySignedDownloadParams,
} from '../../server/src/lib/storage.js';
import { signHmac } from '../../server/src/lib/crypto.js';

const customerCtx: AuthContext = {
  userId: 'u1',
  email: 'farmer@example.com',
  fullName: 'Farmer',
  isStaff: false,
  roles: [],
  permissions: new Set(),
  customerId: 'cust-1',
  mfaVerified: true,
  preferredLang: 'en',
};

const financeCtx: AuthContext = {
  userId: 'u2',
  email: 'finance@example.com',
  fullName: 'Finance',
  isStaff: true,
  roles: ['FINANCE_MANAGER'],
  permissions: new Set(['payment:verify', 'booking:view']),
  customerId: null,
  mfaVerified: true,
  preferredLang: 'en',
};

describe('Security: RBAC, Anti-IDOR, Path Traversal & File Upload Validation', () => {
  it('blocks customers and unauthenticated users from admin permissions', () => {
    expect(() => requirePermission(undefined, 'payment:verify')).toThrow(/Authentication is required/);
    expect(() => requirePermission(customerCtx, 'payment:verify')).toThrow(/Missing required permission/);
    expect(() => requirePermission(financeCtx, 'payment:verify')).not.toThrow();
    expect(() => requirePermission(financeCtx, 'dispatch:create')).toThrow(/Missing required permission/);
  });

  it('blocks IDOR when customer accesses another customer booking', () => {
    expect(() => requireCustomerOwner(customerCtx, 'cust-1')).not.toThrow();
    expect(() => requireCustomerOwner(customerCtx, 'cust-2')).toThrow(/permission/);
    expect(() => requireCustomerOwner(financeCtx, 'cust-2')).not.toThrow();
  });

  it('rejects disguised executable files claiming to be PNGs', () => {
    const fakeExe = Buffer.from('MZ90000000', 'ascii');
    expect(() => validateUploadFile('image/png', fakeExe.byteLength, fakeExe)).toThrow(/does not match/);
    expect(() => validateUploadFile('application/x-msdownload', 100)).toThrow(/Only JPG, PNG, WEBP, or PDF/);

    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(() => validateUploadFile('image/png', validPng.byteLength, validPng)).not.toThrow();
  });

  it('blocks path traversal and tampered or expired signed download URLs', () => {
    expect(() => assertSafeObjectKey('../../etc/passwd')).toThrow(/Invalid or unsafe/);
    expect(() => assertSafeObjectKey('proofs/2026-12-03/../secret.png')).toThrow(/Invalid or unsafe/);

    const validKey = 'proofs/2026-12-03/0123456789abcdef0123456789abcdef.png';
    expect(() => assertSafeObjectKey(validKey)).not.toThrow();

    const futureExp = String(Math.floor(Date.now() / 1000) + 300);
    const validSig = signHmac(`${validKey}:${futureExp}`);
    expect(() => verifySignedDownloadParams(validKey, futureExp, validSig)).not.toThrow();
    expect(() => verifySignedDownloadParams(validKey, futureExp, 'tampered_sig')).toThrow(/Invalid download signature/);

    const pastExp = String(Math.floor(Date.now() / 1000) - 10);
    const pastSig = signHmac(`${validKey}:${pastExp}`);
    expect(() => verifySignedDownloadParams(validKey, pastExp, pastSig)).toThrow(/expired/);
  });
});
