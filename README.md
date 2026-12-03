# Kishtwar Gold Nuts LLP — Plant Booking & Business Management Platform

Production-ready, modular-monolith web application for **Kishtwar Gold Nuts LLP**, an agricultural nursery specializing in walnut plants.

## Core Business Invariants

1. **10% Verified Advance = Confirmed Booking**: Unpaid bookings hold a 24-hour temporary inventory reservation. Uploading a screenshot does **not** confirm a booking; an authorized administrator must verify the advance payment against actual bank/UPI receipts.
2. **100% Verified Payment = Financial Eligibility for Dispatch**: No booking (including partial dispatch or self-pickup) may be dispatched until net verified payments equal or exceed the booking total (`outstanding_paise === 0`).
3. **Physical Dispatch = Separate Authorized Operation**: Full payment unlocks financial eligibility only. Actual dispatch requires plant readiness, physical stock availability, and an authorized dispatch action.
4. **Integer Paise Accounting**: All monetary values are stored and computed in integer paise (`BigInt` / `Int` in PostgreSQL) — never floating-point.
5. **Append-Only Financial Ledger**: Verified receipts, refunds, reversals, and authorized adjustments are recorded as immutable ledger entries.

## Tech Stack

- **Frontend**: React 19, Vite, TypeScript (strict mode), React Router, Tailwind CSS, Lucide Icons, TanStack Table, React Hook Form, Zod, Recharts, i18next (`en` & `hi`)
- **Primary Backend**: **Rust** (`axum`, `sqlx`, `tokio`, `argon2`, `hmac`, `sha2`, `tower-http`) in `backend/` — memory-safe, zero-GC, checked `i64` integer-paise arithmetic, compile-time parameterized SQL, and row-level locking
- **Database**: PostgreSQL + Prisma migrations (`prisma/schema.prisma`)
- **Auth**: Email + Password (Argon2id), secure HTTP-only sessions, Email Verification, Password Reset, Admin TOTP MFA
- **Background Jobs**: Redis + BullMQ (`server/src/workers/`)
- **Object Storage**: S3-compatible private storage (AWS S3 / MinIO) with short-lived signed URLs
- **Documents**: Server-side PDF generation (`pdf-lib`) with QR verification (`qrcode`)
- **Import/Export**: Papa Parse (CSV) + ExcelJS (XLSX) with formula-injection protection
- **Testing**: Vitest (unit, security, concurrency) + Playwright (E2E)

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and configure values.
2. Start local infrastructure:
   ```bash
   docker compose up -d
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run database migrations and optional development seed:
   ```bash
   npx prisma migrate dev
   npm run db:seed
   ```
5. Start the web app and background worker:
   ```bash
   npm run dev
   npm run worker:dev
   ```

## Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System & modular-monolith architecture
- [BUSINESS_RULES.md](./BUSINESS_RULES.md) — Mandatory financial, reservation, and dispatch rules
- [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) — Normalized PostgreSQL schema and entity relationships
- [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) — Versioned REST API (`/api/v1/*`)
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — Phased implementation roadmap
- [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) — Accurate feature & test status
- [SECURITY.md](./SECURITY.md) — Authentication, RBAC, file security, and financial controls
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Docker, CI/CD, and production deployment guide
- [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md) — RPO/RTO targets and PITR restoration procedures
- [TESTING.md](./TESTING.md) — Test strategy and execution guide
- [AGENTS.md](./AGENTS.md) — Engineering conventions for AI and human contributors
