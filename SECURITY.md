# SECURITY.md — Security Architecture & Controls

## 1. Authentication & Session Security
- **Password Hashing**: Argon2id (`@node-rs/argon2` / `argon2`) with strong memory and iteration parameters.
- **Sessions**: Cryptographically random opaque session tokens stored as SHA-256 hashes in PostgreSQL (`sessions`), delivered via `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookies.
- **Email Verification & Password Reset**: Time-limited, single-use, hashed tokens (`email_verification_tokens`, `password_reset_tokens`).
- **Administrator MFA**: TOTP-based multi-factor authentication (`mfa_credentials`) for administrative accounts.
- **Rate Limiting**: Login, registration, password reset, and payment submission endpoints enforce rate limits.

## 2. Authorization & Anti-IDOR
- Every API route resolves the authenticated user and enforces server-side RBAC (`src/permissions/`).
- Customer endpoints scope all queries by `customerId` owned by the authenticated user.
- Admin endpoints require explicit permission grants (e.g., `payment:verify`, `dispatch:create`, `refund:approve`).
- Sensitive actions (reversals, high-value refunds, customer merges, bank account changes, role changes) require elevated permissions and audit logging.

## 3. Financial Integrity Controls
- All monetary values use integer paise (`BigInt`).
- Payment verification is idempotent and protected by database transactions + row-level locks.
- Normalized UTR/reference uniqueness checks and SHA-256 proof hashing prevent duplicate transaction counting.
- Financial ledger entries are append-only; reversals create compensating entries.

## 4. File Upload & Storage Security
- Payment screenshots and PDFs are stored in private S3/MinIO buckets with randomized object keys.
- Magic-byte / MIME / extension validation + configurable size limit (default 10 MB).
- Unverified uploads are marked `QUARANTINED` / `PENDING_SCAN` until validated.
- Files are never exposed via public permanent URLs; access requires server-side authorization and short-lived signed URLs.

## 5. Application & Transport Security
- Strict Zod input validation on all API inputs.
- Security headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`).
- Parameterized queries via Prisma (SQL injection prevention).
- CSV/XLSX formula-injection sanitization (`=`, `+`, `-`, `@`, `\t`, `\r` prefixing) on all exports.
- Audit logs redact passwords, tokens, and raw banking credentials.
