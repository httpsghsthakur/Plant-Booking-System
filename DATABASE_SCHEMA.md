# DATABASE_SCHEMA.md — PostgreSQL Schema & Entity Relationships

## Overview
All tables use UUID primary keys (`id`) and separate human-readable `public_reference` codes where exposed to customers or staff (e.g., `KGN-BK-2026-0001`, `KGN-PAY-2026-0001`).

All monetary amounts are stored as **integer paise** (`BIGINT`), and all timestamps are stored in UTC (`TIMESTAMPTZ`), displayed in `Asia/Kolkata` in the UI.

## Core Entity Groups
1. **Identity & Access**: `users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `sessions`, `email_verification_tokens`, `password_reset_tokens`, `mfa_credentials`
2. **Customer CRM**: `customers`, `customer_account_links`, `customer_addresses`, `customer_tags`, `customer_tag_assignments`, `customer_notes`, `customer_consents`
3. **Catalogue & Seasons**: `nursery_locations`, `plant_varieties`, `plant_images`, `seasons`, `season_varieties`, `season_prices`, `policy_versions`
4. **Inventory**: `production_batches`, `inventory_balances`, `inventory_movements`, `inventory_reservations`, `inventory_allocations`, `inventory_adjustments`
5. **Bookings**: `bookings`, `booking_items`, `booking_amendments`, `booking_status_events`, `booking_notes`, `booking_policy_acceptances`, `booking_relationships`
6. **Financials**: `payments`, `payment_proofs`, `payment_verifications`, `payment_allocations`, `financial_ledger_entries`, `bank_statement_imports`, `bank_statement_transactions`, `reconciliation_records`, `refund_requests`, `refund_transactions`, `financial_adjustments`
7. **Fulfilment**: `transporters`, `dispatches`, `dispatch_items`, `delivery_batches`, `delivery_batch_bookings`, `delivery_confirmations`
8. **Documents & Comms**: `documents`, `document_versions`, `notification_templates`, `notifications`, `notification_delivery_attempts`, `support_requests`
9. **System & Imports**: `import_jobs`, `import_rows`, `import_errors`, `audit_logs`, `system_settings`, `company_profiles`, `payment_accounts`, `idempotency_keys`, `outbox_events`, `background_job_records`

## Data Integrity Guarantees
- `onDelete: Restrict` on financial, booking, and inventory foreign keys — no silent cascading deletion of business history.
- Unique constraints on `public_reference`, `normalized_transaction_reference` checks in verification, `storage_object_key`, `document_number`, `verification_token`, and `(nursery_location_id, season_id, plant_variety_id)` on `inventory_balances`.
- Row-level locking (`SELECT ... FOR UPDATE`) on `inventory_balances` and `bookings` during reservations, payment verifications, and dispatches.
