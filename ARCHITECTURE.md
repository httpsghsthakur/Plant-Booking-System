# ARCHITECTURE.md — System Architecture (React + Express Modular Monolith)

## Overview
The Kishtwar Gold Nuts LLP platform is a **modular monolith** with a **React (Vite + TypeScript + React Router)** SPA frontend and a **Node.js + Express + TypeScript** backend REST API, backed by **PostgreSQL (Prisma ORM)**, **Redis + BullMQ** for background jobs, and **S3-compatible private object storage** for payment screenshots and generated PDFs.

## High-Level Topology

```text
+-------------------------------------------------------------------+
|               React SPA (Vite + TypeScript + Tailwind)            |
|   Customer Portal (/)             Admin Portal (/admin)           |
|   EN / HI Bilingual UI            RBAC + TOTP MFA + Analytics     |
+---------------------------------+---------------------------------+
                                  | HTTPS (/api/v1/*)
                                  v
+-------------------------------------------------------------------+
|              Express + TypeScript API Server (server/)            |
|  - /api/v1/* REST Endpoints (Zod, AuthN/AuthZ, Rate Limit, Audit) |
|  - Domain Modules (server/src/modules/*):                         |
|    auth, customers, catalogue, seasons, bookings, inventory,      |
|    payments, refunds, dispatch, imports, documents,               |
|    notifications, analytics, audit, settings                      |
+----------+----------------------+----------------------+----------+
           |                      |                      |
           v                      v                      v
+------------------+   +--------------------+   +-------------------+
|   PostgreSQL     |   |   Redis + BullMQ   |   |  Private S3/MinIO |
|  (Prisma ORM)    |   | (server/src/worker)|   | (Signed URLs Only)|
|  Row-level locks |   | - Expiry Sweep     |   | - Payment Proofs  |
|  Append-only     |   | - Bulk CSV/XLSX    |   | - PDF Documents   |
|  Ledger & Audit  |   | - Notifications    |   | - Import Files    |
+------------------+   +--------------------+   +-------------------+
```

## Key Architectural Principles

1. **Single Centralized Booking & Inventory Service**: All channels (public web checkout, manual admin booking, telephone/WhatsApp/farm-visit entry, and CSV/XLSX import) invoke `server/src/modules/bookings` and `server/src/modules/inventory` inside `prisma.$transaction`.
2. **Atomic Concurrency Control**: Inventory availability checks and reservation creation use row-level locking (`SELECT ... FOR UPDATE` on `inventory_balances`) so concurrent checkouts can never oversell stock.
3. **Separation of Concerns**:
   - `server/src/modules/*`: Pure domain logic, state machines, financial math (integer paise).
   - `server/src/routes/v1/*`: HTTP request parsing, Zod validation, session/RBAC/ownership checks, idempotency, structured JSON responses.
   - `src/*`: React + React Router + Tailwind UI (never containing authoritative financial/inventory logic).
4. **Private File Access**: Payment screenshots and PDF documents are stored in private S3 buckets with randomized object keys and served only via short-lived signed URLs after server-side authorization.
5. **External Service Isolation**: Email (SES/SMTP), WhatsApp, and SMS providers sit behind adapter interfaces in `server/src/modules/notifications/providers/`. Unconfigured providers report `AWAITING_CONFIGURATION` without fabricating delivery.
6. **Optional Future PlantIQ Extension**: Disabled by default (`PLANTIQ_INTEGRATION_ENABLED="false"`). No runtime dependency on PlantIQ.
