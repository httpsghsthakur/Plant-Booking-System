# Walnut Plant Booking & Nursery Operations

**Kishtwar Gold Nuts LLP · Kishtwar, Jammu & Kashmir, India**

[Ghanshyam Thakur](https://github.com/httpsghsthakur) · Rust · PostgreSQL · React · TypeScript

A grower can pay in full weeks before a nursery has enough healthy plants ready to ship. This platform lets growers reserve grafted walnut plants, submit payment evidence and track delivery. Nursery staff verify transfers, allocate plants from inspected batches and decide when an order can leave the nursery.

The design separates three questions. **Is the booking confirmed? How much has the nursery received? Can these plants leave today?**

[Order walkthrough](#one-order-from-reservation-to-dispatch) · [Architecture](#architecture) · [Design decisions](#design-decisions) · [Evaluation](#evaluation) · [Run locally](#run-locally)

<p align="center">
  <img src="screenshots/app-home-390.png" width="29%" alt="Mobile storefront with plant catalogue and booking shortcuts">
  <img src="screenshots/app-verify-390.png" width="29%" alt="Email verification step for a new grower using a test mailbox">
  <img src="screenshots/app-bookings-390.png" width="29%" alt="Customer booking history with active, completed and expired orders">
</p>

The mobile interface supports English and Hindi. These [screenshots](screenshots/README.md) use local test data.

## One order from reservation to dispatch

Consider a grower ordering **100 plants at ₹700 each**. With no additional charges, the order totals ₹70,000. This example comes from the [financial calculation tests](backend/src/financial.rs).

| Event | Verified amount | Balance | What the nursery can do |
| --- | ---: | ---: | --- |
| The grower reserves 100 plants | ₹0 | ₹70,000 | Hold the stock for 24 hours while awaiting the advance. |
| The grower uploads a ₹7,000 transfer receipt | ₹0 | ₹70,000 | Review the evidence against the bank record. |
| Staff verify the 10% advance | ₹7,000 | ₹63,000 | Confirm the booking and plan fulfilment. |
| Staff verify the remaining payment | ₹70,000 | ₹0 | Check batch quality, assigned quantity and dispatch authorization. |
| Staff release the plants | ₹70,000 | ₹0 | Record dispatch or pickup. For shipments, add the carrier and tracking number. |

The two final rows have identical balances. The difference is physical readiness. Separate [booking, payment and fulfilment transitions](backend/src/state_machines.rs) let the system represent that difference and explain a blocked handover to staff.

## Architecture

```mermaid
flowchart LR
    G[Grower portal] -->|HTTPS| API[Rust / Axum API]
    A[Nursery administration] -->|HTTPS| API
    API -->|SQLx transactions| DB[(PostgreSQL)]
    API -->|Authorized access| F[Private payment proofs]
    API -->|Verification codes| M[SMTP provider]
    W[Reservation expiry task] --> DB
```

The [root Dockerfile](Dockerfile) builds the React application with Vite. The [Rust service](backend/src/main.rs) serves the frontend and the versioned API from one origin. PostgreSQL stores operational records and ledger entries. A private volume holds uploaded payment files.

The repository also contains an [Express and Prisma implementation](server/src). Its endpoint coverage differs from the Rust service. Use the Rust application for the analytics, customer history and shipment workflows described here.

## Design decisions

| Problem | Implementation | Trade-off |
| --- | --- | --- |
| Two growers request the last available plants | [Booking transactions](backend/src/routes/bookings.rs) lock inventory rows before recording reservations. [Stock calculations](backend/src/stock.rs) account for holds, safety buffers and plants already assigned to lots. | Concurrent requests for the same stock may wait for one another. |
| A payment is disputed or reversed | [Financial functions](backend/src/financial.rs) use integer paise, with 100 paise per rupee. Net credit deducts completed refunds and reversals from verified receipts. | Every balance calculation must use the same ledger rules. |
| A paid order has no suitable batch | The [dispatch evaluator](backend/src/dispatch_eligibility.rs) combines payment, stock, readiness, scheduling and staff permissions. The [dispatch handler](backend/src/routes/admin.rs) checks the order again when recording handover. | The interface must explain which condition is still unmet. |
| A family shares a phone number | The [customer history query](backend/src/routes/customer_profile.sql) uses customer IDs and explicit links. It returns only the history allowed by the staff member’s permissions. | Staff must link an ambiguous inquiry before it appears in the profile. |
| Staff receive a tracking number after shipment | The [shipment editor](src/pages/admin/AdminDispatchOrderPage.tsx) sends the current record version. The server records the change and rejects conflicting edits. | A staff member reviewing an older version must reload before editing. |

### Reporting across different time periods

The [analytics dashboard](src/pages/admin/AdminAnalyticsPage.tsx) covers bookings, customers, demand, finance, inventory and dispatch. Its [PostgreSQL query](backend/src/routes/analysis.sql) calculates related metrics in one database snapshot.

For example, a grower might book in September and pay the balance in December. Selecting September includes the September order and its subsequent receipts. The cash chart places the balance in its December posting week. Inventory shows current stock. This distinction matters when comparing seasonal demand with cash flow.

### Importing previous seasons

In **Admin → CSV Imports → Past dispatches**, download the [sample CSV](public/templates/past-dispatches.csv) and replace the examples. Use a stable notebook reference such as a page and entry number. Give each variety its own row with the **line total** in rupees. Keep the reference and customer details identical across lines for one order. The optional customer reference links an existing CRM profile. A matching name or mobile alone never creates a link.

The preview groups orders by season start year and reference. Correct every error before confirming. A duplicate reference within a season blocks the whole batch. Only confirm orders already dispatched. The [importer](backend/src/routes/past_dispatches.rs) records their status without inventing dates, reserving stock, posting payments or sending messages.

Choose **2024–25** for a season starting in 2024. Select **All years → Season totals** in the notebook report to compare plant counts and recorded values. These figures stay separate from verified receipts and live bookings. Inquiries, notifications and audit logs use calendar years in India.

### Privacy and access

- [Authentication and authorization](backend/src/auth.rs) check sessions, staff permissions and customer ownership on the server.
- [Payment proof storage](backend/src/storage.rs) uses private files and signed, time-limited download links.
- [Database initialization](backend/src/db_init.rs) enables row-level security and restricts direct browser-role access to application tables.
- The [security review](SECURITY-REVIEW.md) records local findings, remediation and checks that still require a hosted environment.

## Evaluation

The **14 December 2026** local verification run passed 60 automated checks. The counts below are test results. The run did not measure production traffic, latency or business outcomes.

| Suite | Passed | Examples |
| --- | ---: | --- |
| [Rust](backend/src) | 18 | Advance calculations, overflow handling, invalid transitions, dispatch conditions and database protection |
| [Vitest](tests) | 26 | Financial arithmetic, role checks, spreadsheet imports and report calculations |
| [Playwright](tests/e2e) | 16 | Desktop and mobile navigation, bilingual pages, checkout consent and cross-tab sign-out |

### Further investigation

Two experiments would help evaluate the design under nursery workloads.

1. **Reservation contention.** Start with a fixed stock of 100 plants. Increase concurrent requests for the same variety and compare them with requests spread across varieties. Measure lock wait time, the 95th percentile of response time and the number of units reserved beyond available stock. The correctness target is zero excess units.
2. **Historical reporting.** Compare the current booking-date report with a reconstruction using only ledger events posted before a cutoff. Introduce late receipts, refunds and reversals. Reconcile each difference to an event and measure the additional query cost.

The [performance checklist](PERFORMANCE_BASELINE_CHECKLIST.md) and [staging checklist](STAGING_SIGNOFF_CHECKLIST.md) describe how to record results and verify release conditions.

## Hosting

[Hostinger deployment instructions](HOSTINGER.md) cover the single-process Node.js package for Business hosting and the separate Docker setup for a VPS.

## Run locally

Use Docker with Compose v2 for the combined application. Start with an isolated development database. The Rust service initializes the schema and runs reconciliation on startup.

1. Copy [`.env.example`](.env.example) to `.env` in the repository root. Keep it out of version control.
2. Set `APP_URL=http://localhost:3000` and generate a unique `AUTH_SECRET` of at least 32 characters. The [development Compose file](docker-compose.yml) supplies the local PostgreSQL connection.
3. Start the application and its database.

```sh
docker compose up --build app
```

Open [the storefront](http://localhost:3000) and check [API readiness](http://localhost:3000/api/v1/ready). A fresh database may have no active sales season. For customer registration and email verification, follow the [OTP setup guide](OTP_SETUP.md) and use a test mailbox. The screenshots above show a separate local run.

<details>
<summary>Configuration and verification commands</summary>

### Configuration

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL`, `APP_URL`, `PORT` | PostgreSQL connection, allowed browser origin and API port |
| `AUTH_SECRET`, `SESSION_COOKIE_NAME`, `SESSION_TTL_HOURS` | Signing secret, session cookie name and lifetime |
| `CUSTOMER_EMAIL_OTP_ENABLED`, `OTP_HMAC_SECRET` | Customer email verification and its independent signing secret |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` | Mail delivery for enabled email workflows |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Provider-managed authentication when configured. Use only the public client key in frontend builds. |
| `REQUIRE_STAFF_MFA`, `TRUSTED_PROXY_HOPS` | Staff authentication policy and trusted reverse proxy configuration |

### Run the checks

Use Node.js 22 or newer, npm and stable Rust. Run the commands from the repository root. Prisma generation supports the TypeScript tests. Keep development seeds and Prisma migrations separate from the Rust application database.

```sh
npm ci
npm run db:generate
npm run typecheck
npm run lint -- --max-warnings=0
npm test
npm audit
cargo test --locked --manifest-path backend/Cargo.toml
npm run build
npx playwright install chromium
npm run test:e2e -- --workers=1
```

</details>

For deployment prerequisites, private upload migration and rollback checks, see the [Hostinger VPS guide](HOSTINGER.md).
