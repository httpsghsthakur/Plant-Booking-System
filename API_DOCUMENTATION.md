# API_DOCUMENTATION.md — Versioned REST API (`/api/v1`)

All endpoints return JSON with a consistent envelope:
```json
{
  "ok": true,
  "requestId": "req_...",
  "data": {}
}
```
Errors return:
```json
{
  "ok": false,
  "requestId": "req_...",
  "error": {
    "code": "DISPATCH_PAYMENT_INCOMPLETE",
    "message": "Full payment is required before dispatch.",
    "details": {}
  }
}
```

## Endpoints

### Health
- `GET /api/v1/health` — Liveness check
- `GET /api/v1/ready` — Readiness check (DB connectivity)

### Authentication (`/api/v1/auth`)
- `POST /api/v1/auth/register` — Customer registration + email verification token
- `POST /api/v1/auth/login` — Email/password login (plus TOTP MFA challenge if enabled)
- `POST /api/v1/auth/logout` — Revoke current session
- `POST /api/v1/auth/verify-email` — Verify email token
- `POST /api/v1/auth/forgot-password` — Request password reset token
- `POST /api/v1/auth/reset-password` — Complete password reset
- `GET  /api/v1/auth/session` — Current authenticated user + permissions

### Public Catalogue (`/api/v1`)
- `GET /api/v1/plants` — List active walnut varieties with current open season pricing & availability
- `GET /api/v1/plants/:slug` — Detailed variety specification
- `GET /api/v1/seasons` — List open/upcoming seasons
- `GET /api/v1/seasons/:id/availability` — Variety availability for a season
- `GET /api/v1/company` — Configured company profile & active payment accounts
- `GET /api/v1/policies/current` — Current published booking/cancellation policy (EN & HI)
- `GET /api/v1/verify-document/:token` — Minimal public document authenticity check

### Customer Bookings & Payments (`/api/v1/bookings`, `/api/v1/payments`)
- `POST /api/v1/bookings` — Create booking + atomic 24h inventory reservation (supports `Idempotency-Key`)
- `GET  /api/v1/bookings` — List authenticated customer's bookings
- `GET  /api/v1/bookings/:id` — Booking details + payment summary
- `GET  /api/v1/bookings/:id/timeline` — Status event history
- `GET  /api/v1/bookings/:id/payment-summary` — Verified, pending, remaining, advance status
- `POST /api/v1/bookings/:id/cancellation-request` — Submit cancellation request
- `GET  /api/v1/bookings/:id/documents` — List/download issued booking documents
- `POST /api/v1/bookings/:id/payments` — Submit payment claim (amount, UTR/reference, date)
- `POST /api/v1/payments/:id/proofs/upload-url` — Get signed upload URL (or local upload token)
- `POST /api/v1/payments/:id/proofs/complete` — Finalize proof metadata + SHA-256
- `GET  /api/v1/payments/:id/status` — Check payment verification status

### Administration (`/api/v1/admin/*`)
- `GET  /api/v1/admin/dashboard` — Live KPIs & operational alerts
- `GET  /api/v1/admin/bookings` — Paginated, filterable booking table
- `POST /api/v1/admin/bookings` — Manual/phone/WhatsApp/farm-visit booking creation
- `POST /api/v1/admin/bookings/:id/amend` — Audited booking amendment
- `POST /api/v1/admin/bookings/:id/cancel` — Admin cancellation processing
- `GET  /api/v1/admin/payments` — Payment verification queue
- `POST /api/v1/admin/payments/:id/verify` — Idempotent verification + ledger entry + advance confirmation
- `POST /api/v1/admin/payments/:id/reject` — Reject payment proof with reason
- `POST /api/v1/admin/payments/:id/reverse` — Reversal + dispatch lock recalculation
- `GET  /api/v1/admin/customers` / `POST /api/v1/admin/customers` / `GET /api/v1/admin/customers/:id` / `POST /api/v1/admin/customers/:id/merge`
- `GET  /api/v1/admin/inventory` / `POST /api/v1/admin/inventory/batches` / `POST /api/v1/admin/inventory/adjustments` / `POST /api/v1/admin/inventory/transfers` / `GET /api/v1/admin/inventory/movements`
- `POST /api/v1/admin/imports` / `:id/validate` / `:id/confirm` / `:id/status` / `:id/errors`
- `GET  /api/v1/admin/dispatch/eligible` / `POST /api/v1/admin/dispatch` / `POST /api/v1/admin/dispatch/:id/deliver` / `POST /api/v1/admin/delivery-batches`
- `GET  /api/v1/admin/refunds` / `POST /api/v1/admin/refunds/:id/approve` / `:id/reject` / `:id/record-payment` / `:id/verify`
- `GET  /api/v1/admin/analytics/sales` / `finance` / `customers` / `geography` / `inventory`
- `GET  /api/v1/admin/reports/export` — Formula-injection-safe CSV/XLSX export
