# Kishtwar Gold Nuts LLP — Walnut Plant Booking & Nursery Operations Platform

Independent plant pre-booking, payment verification, inventory reservation, and nursery dispatch management platform built for **Kishtwar Gold Nuts LLP** (Kishtwar, Jammu & Kashmir).

---

## Architecture Overview

| Layer | Technology | Location |
| --- | --- | --- |
| **Frontend SPA** | React 19, TypeScript (strict), Vite, Tailwind CSS, React Router, i18next, Lucide Icons | `src/` |
| **Backend API & SPA Host** | Rust (`axum`, `sqlx`, `tokio`, `argon2`, `hmac`, `sha2`, `tower-http` with gzip/brotli) | `backend/` |
| **Database & Auth** | Supabase PostgreSQL (RLS enabled on all public tables) + Supabase Auth | `backend/src/db_init.rs` |
| **Multilingual Support** | English (`en`), Hindi (`hi`), and regional Indian languages with RTL (`ur`, `ks`) & DB cache | `src/i18n/`, `backend/src/routes/translation.rs` |
| **Deployment** | Multi-stage Docker build serving both `/api/v1/*` and `dist/client` on Render | `Dockerfile`, `render.yaml` |

---

## Core Business Invariants

1. **Sellable Availability & Transparent Pricing**
   - Public storefront, catalogue, variety detail, and checkout share one availability rule: a variety is bookable only when the active season is `OPEN`, fixed seasonal pricing (`unit_price_paise`) is `> 0`, and sellable stock (`quality_approved + bookable_future − safety_buffer − reserved − allocated`) is `> 0`.
   - Unbookable rows display the exact reason (`SEASON_PAUSED`, `SEASON_UPCOMING`, `SEASON_CLOSED`, `PRICE_NOT_SET`, or `SOLD_OUT`) and disable quantity entry.
2. **24-Hour Unpaid Hold & 10% Verified Advance Rule**
   - Creating a booking places an atomic 24-hour `ACTIVE` reservation using `SELECT ... FOR UPDATE` row locking on `inventory_balances`.
   - Uploading a payment proof never confirms a booking. Only an authorized administrator verifying bank/UPI credit (`net_verified_paise >= required_advance_paise`) transitions the booking to `CONFIRMED`.
   - Reversing a payment below the 10% threshold automatically reverts `CONFIRMED` to `AWAITING_ADVANCE`, flags `operational_hold_reason = 'PAYMENT_REVERSED_REVIEW_REQUIRED'`, and blocks fulfilment until reconciled.
3. **100% Verified Payment & Separate Readiness Before Dispatch**
   - Full payment verification unlocks financial eligibility only (`outstanding_paise === 0`) — it never marks plants ready or dispatches them.
   - Dispatch (`DISPATCHED`) or nursery self-pickup (`COLLECTED`) requires: `CONFIRMED` booking + `100%` verified payment + `READY` plant status + no operational hold + `OPEN` season dispatch + `physical_qty >= item_qty` inside the transaction.
4. **Integer Paise & Append-Only Financial Ledger**
   - Every monetary calculation uses `i64` / `BigInt` integer paise (`₹1 = 100 paise`).
   - Verified receipts, payment reversals, and completed refunds are recorded as immutable rows in `financial_ledger_entries`.
5. **No Silent Deletions**
   - Confirmed bookings, verified payments, and dispatches are never silently deleted; reversals, compensating ledger entries, and archival states are used instead.

---

## Security Controls

- **Server-Side RBAC & Staff MFA Gate**: Every `/api/v1/admin/*` route enforces session authentication and granular permission checks (`payment:verify`, `payment_account:manage`, `inventory:manage`, `dispatch:create`, `import:preview`, `import:commit`, `team:manage`). When `REQUIRE_STAFF_MFA=true`, password-only sessions receive `mfa_verified = false` and Bearer tokens require `aal2`.
- **Private Payment Proofs**: Proofs are validated by content/size, stored privately, authorized via `require_payment_proof_viewer` (booking owner or finance staff only — not general booking-view staff), served via short-lived HMAC-signed URLs, re-authorized at download time, and sent with `Cache-Control: no-store, private`.
- **Atomic Payout Audit & Security Alert**: Changing official UPI/bank details requires `payment_account:manage` and writes masked (`****1234`) old/new values to `audit_logs` + an `IN_APP` security alert inside the same database transaction.
- **Session-Scoped Frontend Cache**: Public catalogue routes use an SWR memory cache, while protected routes are scoped to `sessionGeneration` and abort in-flight requests on logout or session change.
- **HTTP Hardening**: `CompressionLayer` (gzip/brotli), `RequestBodyLimitLayer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, and `Content-Security-Policy`.

---

## Customer & Admin Features

### Customer Storefront & Portal
- **Home (`/`) & Catalogue (`/plants`, `/plants/:slug`)**: Grafted walnut varieties with photos, botanical & rootstock specs, seasonal pricing, live sellable stock, and opt-in reopen alerts (`/alerts/subscribe`).
- **Checkout (`/booking/checkout`) & Payment (`/booking/payment/:bookingId`)**: 24-hour reservation, transporter vs. self-pickup fulfillment, 10% advance calculation, UPI/bank instructions, and private proof upload.
- **Grower Portal (`/account`, `/account/bookings/:id`, `/account/profile`)**: Receipt-style booking tracker (separate Payment, Plant Readiness, and Dispatch/Pickup states), downloadable booking & payment receipt, cancellation request workflow, and editable orchard/delivery profile.
- **Public Info (`/policies`, `/contact`, `/verify-document/:token`)**: Current policy version & cancellation/refund procedure, persistent inquiry form (`KGN-INQ-...`), and document authenticity verification.

### Admin Portal (`/admin/*`)
- **Operations**: Dashboard with prioritized **Operations Work Queue**, Season Control Centre (with confirmation prompts), Bookings Management (search, status filter, manual booking + inline **+ Add New Customer**), Payment Verification Queue (verify/reject/reverse + proof viewer), Dispatch & Delivery Gate (blocker tags, Mark Ready, Schedule Dispatch / Record Self-Pickup), and Cancellations & Refunds.
- **Catalogue & Stock**: Full Plant Varieties & Fixed Pricing manager (add/edit all EN & HI fields, photo upload/URL, safe delete) and directly editable Inventory Balances with anti-overbooking protection.
- **Customers & Comms**: Customer CRM (search + Add Grower), Contact Inquiries inbox (filter + official Reply with Resend email integration & WhatsApp/mailto quick links), Broadcast Notifications, and standalone Reports & Analytics with CSV export.
- **System & Access**: Historical CSV Import Wizard (template download, dry-run validation, commit), Language & Translation Overrides, Team & Roles, Audit Logs, and Settings (Company Profile + Official UPI/Bank Account).

---

## Project Structure

```text
├── backend/
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs                # Axum router, middleware, compression, SPA fallback
│       ├── config.rs              # Environment configuration
│       ├── db_init.rs             # Idempotent PostgreSQL schema, migrations & RLS setup
│       ├── auth.rs                # Session/Bearer auth, RBAC, MFA & proof ownership checks
│       ├── state_machines.rs      # Booking, payment & fulfilment transition guards
│       ├── money.rs               # Checked integer-paise financial calculations
│       └── routes/
│           ├── auth.rs            # Register, login, logout, verify-email, session, profile
│           ├── catalogue.rs       # Plants, seasons, company, policies, alerts, contact, verify-doc
│           ├── bookings.rs        # Customer bookings, checkout, payment proof upload/download
│           ├── admin.rs           # Dashboard, bookings, payments, dispatch, inventory, refunds, audit
│           ├── admin_extended.rs  # Varieties, manual bookings, CRM, inquiries, team, imports, settings
│           └── translation.rs     # Multilingual dictionary & Hugging Face/cloud translation cache
├── src/
│   ├── App.tsx                    # Lazy-loaded customer & admin routes with auth guards
│   ├── lib/
│   │   ├── api.ts                 # Session-scoped SWR fetch client + AbortController isolation
│   │   ├── availability.ts        # Shared sellable-availability & season badge helpers
│   │   └── supabase.ts            # Supabase Auth client helpers
│   ├── context/AuthContext.tsx    # Session hydration & generation bump on auth changes
│   ├── components/                # CustomerLayout, AdminLayout, LanguageSwitcher, Modal
│   └── pages/
│       ├── customer/              # Home, Catalogue, Checkout, Payment, Account, Auth, PublicInfo
│       └── admin/                 # Dashboard, Bookings, Payments, Seasons, Varieties, Operations, Control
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
npm run dev
```

### Rust Backend
```bash
cd backend
cargo run --release
```

### Production Docker Build
```bash
docker build -t kgnuts-platform .
docker run -p 3000:3000 --env-file .env kgnuts-platform
```
