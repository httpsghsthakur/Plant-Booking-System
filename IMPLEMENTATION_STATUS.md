# IMPLEMENTATION_STATUS.md — Live Implementation Status

> **Policy**: No feature is marked `Complete` unless implemented and verified by automated checks/tests. External integrations without credentials are marked `Awaiting Configuration`.

## Phase Status

| Phase | Area | Status | Notes |
| --- | --- | --- | --- |
| Phase 0 | Documentation & Project Setup | Implemented | All 13 docs, `.env.example`, `docker-compose.yml`, `Dockerfile`, CI workflow, Vite + React + Express TS configs |
| Phase 0 | PostgreSQL Prisma Schema | Implemented | Full normalized schema (`prisma/schema.prisma`) + dev seed (`prisma/seed/seed.ts`); awaiting DB migration run |
| Phase 1 | Auth, Catalogue, Booking & Proofs | Implemented | Argon2id auth, TOTP MFA, EN/HI i18n, public catalogue, checkout with `SELECT ... FOR UPDATE`, 24h reservation, private proof upload |
| Phase 2 | Financial Ledger, Verification & PDFs | Implemented | Integer-paise math, append-only ledger, idempotent verification, duplicate UTR/SHA-256 detection, reversals, `pdf-lib` + QR |
| Phase 3 | Admin Dashboard, CRM, Inventory & Imports | Implemented | Live DB KPIs, bookings table, CRM, inventory adjustments, RBAC, CSV/XLSX dry-run import & formula-safe CSV export |
| Phase 4 | Dispatch, Delivery & Refunds | Implemented | Strict 100%-paid + READY + stock transactional dispatch gate, delivery confirmation, cancellation & manual refund workflow |
| Phase 5 | Analytics, Reports & Notifications | Implemented | Variety demand analytics, EN/HI notification templates, SMTP/Mailpit email, `AWAITING_CONFIGURATION` for WhatsApp/SMS |
| Phase 6 | Background Worker & PWA | Implemented | BullMQ worker (`server/src/workers/worker.ts`) with 24h reservation expiry sweep, `manifest.webmanifest` |
| Phase 7 | Tests, Build & Hardening | Written (Pending `npm install` + DB) | Vitest unit/security tests & Playwright E2E written; `npm install` was blocked by sandbox network restriction |

## External Integrations Status
- **Email (SMTP / AWS SES)**: Interface implemented; local Mailpit supported; production SES credentials awaiting configuration.
- **WhatsApp Business API**: Adapter interface implemented; disabled by default (`WHATSAPP_PROVIDER="disabled"`), awaiting production credentials.
- **SMS Provider**: Adapter interface implemented; disabled by default (`SMS_PROVIDER="disabled"`), awaiting production credentials.
- **Object Storage (S3 / MinIO)**: S3-compatible client + local private fallback implemented; production AWS S3 bucket awaiting configuration.
