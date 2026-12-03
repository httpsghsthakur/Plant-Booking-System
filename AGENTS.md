# AGENTS.md — Engineering Guidelines

## Project Identity
This is the independent **Kishtwar Gold Nuts LLP** Plant Booking & Business Management Platform. It must never depend on PlantIQ infrastructure, APIs, or authentication.

## Non-Negotiable Rules
1. **Integer Paise Only**: Never use `number` floating-point arithmetic for money. Use `bigint` or integer paise (`Math.round` only at explicit display/input boundaries, never in ledger math).
2. **State Machines**: Maintain independent `bookingStatus`, `paymentStatus`, `fulfilmentStatus`, `reservationStatus`, and `refundStatus` enums. Enforce transitions in domain services (`src/modules/`).
3. **Server-Side Authorization**: Every `/api/v1/admin/*` and customer-scoped `/api/v1/*` route must enforce session authentication, role/permission checks, and resource ownership checks on the server.
4. **Atomic Inventory & Financial Transactions**: Use `prisma.$transaction` with row-level locking (`SELECT ... FOR UPDATE`) for inventory reservations, payment verifications, and dispatch creation.
5. **No Silent Deletions**: Never delete confirmed bookings, verified payments, issued documents, or completed dispatches. Use archival, reversals, and compensating ledger entries.
6. **External Integrations**: Never fabricate external email, WhatsApp, SMS, or S3 responses. When credentials are missing, return structured `AWAITING_CONFIGURATION` states and log honestly.
7. **Bilingual Support**: All customer-facing UI, validation errors, payment instructions, and notification templates must support English (`en`) and Hindi (`hi`).
