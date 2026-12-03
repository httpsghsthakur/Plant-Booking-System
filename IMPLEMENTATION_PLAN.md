# IMPLEMENTATION_PLAN.md — Phased Implementation Roadmap

## Phase 0 — Foundation
- Repository structure, documentation (`README.md`, `ARCHITECTURE.md`, `BUSINESS_RULES.md`, etc.)
- Next.js App Router (TypeScript strict) + Tailwind CSS + i18n (`en` / `hi`)
- PostgreSQL + Prisma ORM schema, constraints, indexes, initial migration
- Docker Compose (`postgres`, `redis`, `minio`, `mailpit`, `app`, `worker`) + GitHub Actions CI

## Phase 1 — Core Customer Booking & Authentication
- Email + password auth (Argon2id), email verification, password reset, secure sessions
- Public plant catalogue (`/plants`, `/plants/[slug]`), seasons & fixed pricing
- Checkout flow (`/booking/checkout`, `/booking/payment`, `/booking/success`) with atomic 24h inventory reservation
- Private payment proof upload (JPG/PNG/WEBP/PDF) with SHA-256 hashing
- Customer portal (`/account/*`) with bilingual EN/HI UI

## Phase 2 — Financial Integrity & Payment Verification
- Integer-paise financial engine (`src/modules/payments/financial-math.ts`)
- Admin payment verification queue (`/admin/payments/verification`)
- Duplicate UTR/reference & SHA-256 screenshot detection, idempotent approval, reversals
- Append-only financial ledger (`financial_ledger_entries`)
- Branded PDF receipt & document generation with QR verification (`/verify-document/[token]`)

## Phase 3 — Administrative Operations & Bulk Import
- Admin dashboard (`/admin`) with live database KPIs & operational alerts
- Manual booking creation (`/admin/bookings/new`) & booking management
- Customer CRM (`/admin/customers`) with tags, notes, addresses, controlled merge
- Inventory & production batch management (`/admin/inventory`, `/admin/varieties`, `/admin/seasons`)
- Bulk CSV/XLSX import wizard (`/admin/bookings/import`, `/admin/imports`) with dry-run preview & formula-injection-safe exports
- RBAC team management, audit logs, and company/payment settings

## Phase 4 — Fulfilment, Cancellation & Refunds
- Plant readiness & strict full-payment dispatch enforcement (`/admin/dispatch`, `/admin/delivery-batches`)
- Self-pickup & transporter delivery tracking
- Cancellation requests & manual refund verification workflow (`/admin/refunds`)

## Phase 5 & 6 — Analytics, Notifications, Worker & Advanced Features
- Sales, finance, geographic, and inventory analytics + CSV/XLSX/PDF exports
- Event-driven notifications (in-app, email, optional WhatsApp/SMS) with EN/HI templates
- BullMQ worker (`workers/worker.ts`) for 24h reservation expiration, imports, and notification retries
- Waitlist management, abandoned booking recovery, planting guides, PWA manifest

## Phase 7 — Testing & Production Hardening
- Vitest unit, security, and concurrency tests
- Playwright E2E scenarios (EN/HI, mobile/desktop, full booking-to-dispatch lifecycle)
- Build verification, documentation updates, and backup/recovery verification
