# BUSINESS_RULES.md — Mandatory Business Rules & Invariants

## 1. Payment Method
- **Manual UPI & Bank Transfers Only**: Customers pay to the company's configured UPI QR code, UPI ID, or bank account.
- Customers submit transaction references (UTR/RRN) and upload payment proof screenshots (JPG, PNG, WEBP, PDF; configurable max size, default 10 MB).
- Never collect UPI PINs, bank passwords, or banking OTPs.

## 2. Two-Stage Payment & Dispatch Enforcement

### Stage 1: Booking Confirmation (10% Advance)
- Minimum required advance = **10% of `total_paise`** at booking creation (`Math.ceil(total_paise * 10 / 100)` or exact integer paise).
- Uploading a payment screenshot **never** confirms a booking.
- An authorized administrator must verify actual receipt of funds.
- Upon verification of `net_verified_paise >= required_advance_paise`:
  - Booking transitions to `CONFIRMED`.
  - Temporary inventory reservation converts to `ALLOCATED`.
  - Advance payment receipt is generated.
  - Dispatch remains **LOCKED**.

### Stage 2: Final Payment (100% Before Dispatch)
- Customers may pay the remaining balance in one or multiple instalments.
- Each payment has an independent transaction record and proof.
- Upon verification of `net_verified_paise >= total_paise`:
  - Payment status becomes `FULLY_PAID` (or `OVERPAID` if excess).
  - Financial eligibility for dispatch is **UNLOCKED**.
- **Full payment alone does not dispatch plants**: Physical dispatch requires plant readiness (`READY`), sufficient physical inventory, and an authorized admin dispatch action.
- **No Bypass**: No admin role, API endpoint, bulk import, or worker job may dispatch an operational booking with `outstanding_paise > 0`.
- **Reversal Recalculation**: If a verified payment is reversed or refunded before dispatch, financial eligibility is immediately re-evaluated and dispatch is locked if `outstanding_paise > 0`.

## 3. Financial Formulas (Integer Paise)
```text
Plant subtotal       = SUM(quantity * unit_price_paise)
Booking total        = Plant subtotal + tax_paise + additional_charges_paise - adjustment_paise
Required advance     = 10% of Booking total (in integer paise)
Net verified payment = SUM(verified receipts) - SUM(completed refunds) - SUM(payment reversals)
Outstanding balance  = MAX(0, Booking total - Net verified payment)
Overpayment          = MAX(0, Net verified payment - Booking total)
```

## 4. Reservation Expiration (24 Hours)
- Unpaid bookings hold a temporary `ACTIVE` inventory reservation for **24 hours**.
- If no valid payment proof is submitted within 24 hours:
  - Reservation transitions to `EXPIRED` / `RELEASED`.
  - Reserved inventory is returned to bookable stock.
  - Booking transitions to `EXPIRED` (record preserved permanently).
- If payment proof is submitted before expiration, reservation enters `UNDER_REVIEW` and is retained pending admin verification.
- Expired reservations can **never** silently confirm a booking after inventory has been allocated elsewhere.

## 5. Fixed Pricing
- Each plant variety has an admin-configured fixed price per season (`season_prices`).
- No dynamic pricing, quantity discounts, or customer price overrides.
- Historical bookings retain their original `unit_price_paise` snapshot.

## 6. Cancellations & Refunds
- Customers can submit cancellation requests; admins approve or reject with documented reasons.
- Booking preserves the `policy_version_id` accepted at booking creation.
- Refunds are manual and never marked `COMPLETED` merely upon approval; an actual verified refund transaction is required.

## 7. Historical Records
- Historical imports preserve original prices, dates, and statuses as historical facts.
- Historical imports **never** mutate current-season available inventory and **never** authorize new operational dispatches without full payment.

## 8. Bilingual Support
- English (`en`) and Hindi (`hi`) are supported across all customer-facing pages, validation messages, payment instructions, and notification templates.
