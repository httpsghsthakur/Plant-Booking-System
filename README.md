# Kishtwar Gold Nuts LLP — Walnut Plant Booking & Nursery Operations Platform

An independent, production-grade **agricultural pre-booking, financial ledger reconciliation, lot-level inventory & QC, and nursery dispatch platform** built for **Kishtwar Gold Nuts LLP** (Kishtwar, Jammu & Kashmir).

Designed to handle seasonal pre-bookings with **zero payment-gateway dependency** (UPI / QR / NEFT / RTGS / bank transfer + private proof verification), **strict integer-paise accounting**, **row-locked 24-hour inventory holds**, and **bilingual English & Hindi** customer workflows.

---

## Why This Platform Stands Out (Engineering Highlights)

Most booking apps treat "order status" as a single flag. In real nursery operations, **booking confirmation**, **cash collected**, and **plant readiness** are three independent state machines:

1. **Is this booking confirmed?** (`BookingStatus`: `AWAITING_ADVANCE` → `ADVANCE_UNDER_REVIEW` → `CONFIRMED` / `EXPIRED` / `CANCELLED`)
2. **How much has actually been collected?** (`PaymentStatus` + append-only `financial_ledger_entries` in `i64`/`BigInt` paise)
3. **Are these plants cleared for handover?** (`FulfilmentStatus` + lot-level QC + `100%` verified payment + open season dispatch)

Every screen—from the customer portal to **Today’s Work**, **Payments**, **Dispatch Gate**, and **Nursery Analytics**—reads from this single source of truth.

---

For Hostinger VPS deployment, see [VPS setup and migration checks](HOSTINGER.md).

## Architecture Overview

| Layer | Technology | Location |
| --- | --- | --- |
| **Frontend SPA** | React 19, TypeScript (strict), Vite (chunk-split), Tailwind CSS, React Router v7, i18next, Lucide Icons | `src/` |
| **Backend API & SPA Host** | Rust (`axum`, `sqlx`, `tokio`, `argon2`, `hmac`, `sha2`, `tower-http` with gzip/brotli) | `backend/` |
| **Database & Auth** | PostgreSQL (Supabase) with Row-Level Security (RLS) on all public tables + Supabase Auth | `backend/src/db_init.rs` |
| **Multilingual Support** | English (`en`), Hindi (`hi`), and regional translation overrides (`ur`, `ks`) | `src/i18n/`, `backend/src/routes/translation.rs` |
| **Deployment** | Multi-stage Docker build serving `/api/v1/*` and `dist/client` | `Dockerfile`, `render.yaml` |

```text
┌───────────────────────────┐        HTTPS / JSON + Bearer JWT / Cookie        ┌─────────────────────────────┐
│   React 19 + Vite SPA     │ ───────────────────────────────────────────────▶ │   Rust / Axum API Server    │
│  (Storefront + Admin UI)  │ ◀─────────────────────────────────────────────── │  • Server-Timing & Req IDs  │
└───────────────────────────┘   Cache-Control: public 30s (catalogue)          │  • CSRF + RBAC + MFA Gates  │
                                Cache-Control: no-store, private (auth/admin)  │  • Background Hold Expiry   │
                                                                               └──────────────┬──────────────┘
                                                                                              │ sqlx PgPool (FOR UPDATE)
                                                                                              ▼
                                                                               ┌─────────────────────────────┐
                                                                               │   PostgreSQL (Supabase)     │
                                                                               │  • Append-only Ledger       │
                                                                               │  • Lot & Movement History   │
                                                                               │  • Immutable Audit Logs     │
                                                                               └─────────────────────────────┘
```

---

## Core Business & Financial Invariants

1. **Integer Paise Arithmetic & Append-Only Ledger**
   - Every monetary calculation uses `i64` (Rust) and `BigInt` (TypeScript) integer paise (`₹1 = 100 paise`). Floating-point arithmetic is never used in ledger math.
   - Verified receipts (`VERIFIED_RECEIPT`), payment reversals (`PAYMENT_REVERSAL`), and completed refund payouts (`REFUND_COMPLETED`) are stored as immutable rows in `financial_ledger_entries`.
   - **No silent deletions**: Confirmed bookings, verified payments, and dispatches are never deleted. Reversing a payment appends a `PAYMENT_REVERSAL` entry, drops `currentlyCreditedPaise` to `₹0`, recomputes booking/payment eligibility, and flags `PAYMENT_REVERSED_REVIEW_REQUIRED` (or `PAYMENT_REVERSED_AFTER_HANDOVER` if plants already left).

2. **24-Hour Unpaid Hold & 10% Verified Advance Rule**
   - Checkout places an atomic 24-hour `ACTIVE` reservation using `SELECT ... FOR UPDATE` on `inventory_balances`.
   - Uploading a payment screenshot transitions the booking to `ADVANCE_UNDER_REVIEW`—**never `CONFIRMED`**—and never silently extends the 24-hour hold.
   - A background Tokio worker (`FOR UPDATE SKIP LOCKED`) atomically expires overdue `AWAITING_ADVANCE` holds and releases `reserved_qty` once, while flagging `ADVANCE_UNDER_REVIEW` bookings past expiry (`HOLD_EXPIRED_UNDER_REVIEW`) for stock recheck before confirmation or refund routing.
   - Only an authorized reviewer verifying bank/UPI credit (`net_verified_paise >= required_advance_paise`) transitions the booking to `CONFIRMED`.
   - **One transfer, one credit**: Normalized transaction references (`UTR`) are guarded against duplicate verification and concurrent review; multi-booking transfers require explicit split allocations.

3. **Lot-Level Inventory, QC & Idempotent Dispatch Gate**
   - **Ready vs. Future Stock**: `Sellable Now` (`quality_approved_qty - safety_buffer_qty - reserved_qty - allocated_qty`) is strictly separated from `Bookable for Later` (`bookable_future_qty`).
   - **Lot Traceability**: Staff receive lots (`inventory_lots`), record QC inspections (`PENDING_QC`, `QC_PASSED`, `QC_HOLD`, `REJECTED`), transfer between nursery locations, and audit every count delta in `lot_movements`.
   - **Handover Gate**: Dispatch (`DISPATCHED`) or self-pickup (`COLLECTED`) requires: `CONFIRMED` booking + `100%` verified payment (`outstanding_paise == 0`) + `READY` plant status + no operational hold + `OPEN` season dispatch + quantity verification + `idempotency_key` protection so retries or double-clicks never decrement stock twice.

4. **Canonical Catalogue Identity**
   - Variety slug changes record historical URLs in `plant_variety_slug_redirects` so legacy product links automatically redirect to the canonical variety URL.

---

## Security & Access Control

- **Server-Side RBAC & Staff MFA**: Every `/api/v1/admin/*` endpoint enforces session authentication, granular permissions (`dashboard:view`, `booking:view`, `payment:verify`, `payment:reverse`, `payment_account:manage`, `inventory:manage`, `dispatch:create`, `refund:approve`, `reports:export`, `team:manage`, `audit:view`), and MFA (`mfa_verified` / `aal2` when `REQUIRE_STAFF_MFA=true`).
- **Private Payment Proofs**: Proofs are stored privately, authorized via `require_payment_proof_viewer` (booking owner or finance staff only), served through short-lived HMAC-signed URLs with explicit `Content-Type` and `Cache-Control: no-store, private`, and fetched via authenticated `Bearer` blob requests in the admin UI.
- **Masked Payout & Audit Trails**: Updating official UPI/bank accounts requires `payment_account:manage`, prompts for confirmation with masked account numbers (`****1234`), and writes masked before/after values to `audit_logs`.
- **HTTP & Session Hardening**: CSRF origin guard, `CompressionLayer` (gzip/brotli), `RequestBodyLimitLayer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Content-Security-Policy`, and session-generation abort/cache isolation on logout.

---

## Platform Features

### Customer Storefront & Grower Portal
- **Home (`/`) & Catalogue (`/plants`, `/plants/:slug`)**: Variety cards with real photos (`PlantImage` fallback), botanical/rootstock specs, seasonal pricing, separated ready vs. future availability, canonical slug redirects, and opt-in reopen alerts (`/alerts/subscribe`).
- **Checkout (`/booking/checkout`) & Payment (`/booking/payment/:bookingId`)**: 24-hour hold with exact IST expiry, transporter vs. self-pickup selection, 10% advance calculation, official QR/UPI/bank details, private proof upload, and clarification/rejection resubmission (`Update proof`).
- **Grower Portal (`/account`, `/account/bookings/:id`, `/account/profile`)**: Separate Booking, Payment, and Plant Readiness/Handover cards, net verified credit & remaining balance, downloadable receipt, cancellation requests, and orchard profile management.
- **Public Info (`/policies`, `/contact`, `/verify-document/:token`)**: Published booking/refund policy, persistent inquiry submissions (`KGN-INQ-...`), and document verification.

### Admin & Nursery Operations Portal (`/admin/*`)
- **Dashboard (`/admin`) & Today’s Work (`/admin/todays-work`)**: Prioritized work queue (`Urgent`, `Payments to review`, `Balances to request`, `Plant prep`, `Ready for handover`, `Exceptions`) with role-aware actions, shift-persisted filters, and mobile full-screen action sheet.
- **Seasons & Booking (`/admin/seasons`)**: State-gated transitions (`Resume booking` on paused seasons), `Preview storefront`, `Check launch readiness` (prices, stock, policy, payment account), IST deadline extension, and `Request Final Payments` recipient/copy preview.
- **Bookings (`/admin/bookings`)**: Saved filter tabs (`Unpaid`, `Proof pending`, `Confirmed`, `Blocked`, `Hold expiring`), manual booking creation with inline `+ Add New Customer` (no customer preselected), 3-status detail modal, payment ledger, and `Record received payment` for phone/farm-visit orders.
- **Payments (`/admin/payments/verification`)**: Queue tabs sorted by hold expiry, `Currently Credited` vs. historical/reversed display, side-by-side proof & ledger panel, `Verify received payment` impact summary, `Request clarification`, `Reject proof`, and `Reverse Payment` impact preview.
- **Dispatch & Delivery (`/admin/dispatch`)**: Unmet-requirement blocker tags, `Assign lot`, `Mark QC ready`, printable lot-level pick list (`Print pick list`), final variety & quantity check, and idempotent `Record pickup` / `Record dispatch`.
- **Cancellations & Refunds (`/admin/refunds`)**: Separate `Requested`, `Approved`, and `Paid out` workflows—approval never counts as bank payout; `Record payout` captures UTR & reason and posts `REFUND_COMPLETED`.
- **Plant Varieties (`/admin/varieties`) & Inventory (`/admin/inventory`)**: Variety editing with slug-mismatch & missing-price warnings, side-by-side photo preview, archival instead of destructive delete, plus `Receive lot`, `Inspect lot`, `Transfer`, and `View movements`.
- **CRM, Inquiries, Comms, Analytics & Access**:
  - **Customer CRM (`/admin/customers`)**: Grower profile modal with bookings, balances, inquiry history, preferred language, and prefilled `+ Create booking`.
  - **Contact Inquiries (`/admin/inquiries`)**: `Assign to me`, internal staff notes vs. outgoing replies (Resend email + WhatsApp/mailto), customer linking, and `Reopen`.
  - **Notifications (`/admin/notifications`)**: `Preview recipients` → `Send test to myself` → `Confirm send`, with `Retry failed` only on failed deliveries.
  - **Nursery Analytics (`/admin/analytics`)**: 5-tab decision suite (`Overview`, `Money`, `Demand & Customers`, `Stock & Quality`, `Dispatch & Pickup`) with `Unavailable`-safe formatting, `AppErrorBoundary`, and filter-aware CSV export.
  - **CSV Imports, Languages, Team & Roles, Audit Logs, Settings**: Dry-run CSV validation with row-level errors, locale/review translation filters, role permission previews & access revocation, masked read-only audit logs, and tabbed Business Profile / Payment Accounts / Policies / Nursery Locations settings.

---

## Performance & Caching Engineering

- **`Server-Timing` & `X-Request-Id`**: Every API response includes `Server-Timing: app;dur=...` and `X-Request-Id` with aggregate-safe structured logging (`tracing`).
- **Strict Cache Boundaries**: Immutable caching for hashed `/assets/*`, `no-cache` for HTML, 30s `public, max-age=30, stale-while-revalidate=30` for allowlisted public catalogue reads, and `no-store, private` for all authenticated/admin endpoints.
- **Bundle Splitting & Safe Timeouts**: `vite.config.ts` splits `recharts` (`admin-charts`) and React core (`vendor-react`) out of the storefront bundle; `src/lib/api.ts` enforces a 15-second `AbortController` timeout with clean retry errors.

---

## Project Structure

```text
├── backend/
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs                # Axum router, Server-Timing/Cache middleware, hold-expiry worker
│       ├── config.rs              # Environment configuration
│       ├── db_init.rs             # Idempotent PostgreSQL schema, migrations & RLS setup
│       ├── auth.rs                # Session/Bearer auth, RBAC, MFA & proof ownership checks
│       ├── state_machines.rs      # Booking, payment & fulfilment transition guards
│       ├── financial.rs           # Checked integer-paise financial calculations
│       └── routes/
│           ├── auth.rs            # Register, login, logout, verify-email, session, profile
│           ├── catalogue.rs       # Plants, canonical slug redirects, seasons, company, policies
│           ├── bookings.rs        # Customer bookings, checkout, payment proof upload/download
│           ├── admin.rs           # Today's Work, Analytics, Dashboard, Bookings, Payments, Lots, Dispatch, Refunds, Audit
│           ├── admin_extended.rs  # Varieties, manual bookings, CRM, inquiries, team, imports, settings
│           └── translation.rs     # Multilingual dictionary & translation cache
├── src/
│   ├── App.tsx                    # Lazy-loaded customer & admin routes + AppErrorBoundary
│   ├── lib/
│   │   ├── api.ts                 # Session-scoped SWR fetch client, 15s timeout, IST & status helpers
│   │   ├── availability.ts        # Shared sellable-availability & season badge helpers
│   │   └── supabase.ts            # Supabase Auth client helpers
│   ├── context/AuthContext.tsx    # Session hydration & generation bump on auth changes
│   ├── components/                # CustomerLayout, AdminLayout, LanguageSwitcher, Modal, PlantImage
│   └── pages/
│       ├── customer/              # Home, Catalogue, Checkout, Payment, Account, Auth, PublicInfo
│       └── admin/                 # TodaysWork, Dashboard, Bookings, Payments, Seasons, Varieties, Operations, Control
├── STAGING_SIGNOFF_CHECKLIST.md   # Launch-blocker & nursery shift rehearsal sign-off log
├── PERFORMANCE_BASELINE_CHECKLIST.md # Warm/idle p50/p75/p95 benchmark & rollback template
├── Dockerfile                     # Multi-stage build (Node frontend + Rust backend)
└── package.json
```

---

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (Supabase) |
| `AUTH_SECRET` | Yes | HMAC secret for session cookies & signed proof download URLs |
| `SESSION_COOKIE_NAME` | No | Session cookie name (defaults in `backend/src/config.rs`) |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes | Supabase anon key for auth verification |
| `REQUIRE_STAFF_MFA` | Recommended (`true` in prod) | Enforces MFA (`mfa_verified` / `aal2`) for all staff permissions |
| `RESEND_API_KEY` | Optional | Enables live email replies from `/admin/inquiries` |
| `MAIL_FROM` | Optional | Sender address used with Resend |
| `HF_API_TOKEN` | Optional | Hugging Face Inference token for cloud multilingual translations |
| `PORT` | No | HTTP listen port (default `3000` / Render `$PORT`) |

---

## Local Development & Build

### Frontend
```bash
npm ci
npm run typecheck
npm run build:web
npm test
```

### Rust Backend
```bash
cd backend
cargo test
cargo run --release
```

### Production Docker Build
```bash
docker build -t kgnuts-platform .
docker run -p 3000:3000 --env-file .env kgnuts-platform
```

---

## Staging Sign-Off & Release Gates

Before reopening public bookings or promoting **Today’s Work** as the default admin landing page, execute and record all checks in:
- [STAGING_SIGNOFF_CHECKLIST.md](file:///e:/Downloads/KG%20Nuts%20Plants%20Booking/STAGING_SIGNOFF_CHECKLIST.md) — Payment verification, reversals, 24h hold concurrency, lot/QC/handover gates, refund payout separation, RBAC/MFA, and backup restore tests.
- [PERFORMANCE_BASELINE_CHECKLIST.md](file:///e:/Downloads/KG%20Nuts%20Plants%20Booking/PERFORMANCE_BASELINE_CHECKLIST.md) — 30-run warm `p50`/`p75`/`p95` measurements, 20-minute & 2-hour idle trials, cache header verification, hosting decision, and rollback target.
