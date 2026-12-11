-- ============================================================================
-- Kishtwar Gold Nuts LLP — Clean Commercial Launch Reset Script (Dry-Run First)
-- ============================================================================
-- PURPOSE:
--   Prepare a clean database with ZERO dummy orders, bookings, test payments,
--   proofs, invoices, delivery quotes, refunds, or dispatches while preserving:
--     1) ALL existing accounts: admin, staff, AND customer users/profiles
--        (login email, password_hash, roles, permissions, and MFA unchanged)
--     2) Approved plant varieties, seasonal prices, nursery locations, policies,
--        company settings, and receiving payment accounts
--     3) Approved physical inventory & verified QC_PASSED lots
--     4) Public booking & dispatch PAUSED until owner approval
--
-- SAFETY:
--   * NEVER run against a database that has started receiving real customer orders.
--   * ALWAYS take a restorable pg_dump backup first:
--       pg_dump "$DATABASE_URL" -Fc -f kgn_pre_clean_backup.dump
--   * By default this script ends with ROLLBACK (dry run). Review the before/after
--     counts, then replace the final ROLLBACK; with COMMIT; only when ready.
-- ============================================================================

--   * For psql CLI, run with: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/hostinger_clean_launch.sql
--   * For Supabase SQL Editor, paste directly (BEGIN ... ROLLBACK/COMMIT is atomic).

BEGIN;

-- 1. BEFORE COUNTS (Review these in dry-run output)
SELECT 'BEFORE' AS phase,
       (SELECT COUNT(*) FROM bookings) AS bookings,
       (SELECT COUNT(*) FROM booking_items) AS booking_items,
       (SELECT COUNT(*) FROM payments) AS payments,
       (SELECT COUNT(*) FROM payment_proofs) AS payment_proofs,
       (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger_entries,
       (SELECT COUNT(*) FROM booking_documents) AS documents,
       (SELECT COUNT(*) FROM dispatches) AS dispatches,
       (SELECT COUNT(*) FROM booking_lot_allocations) AS lot_allocations,
       (SELECT COUNT(*) FROM customers) AS customers,
       (SELECT COUNT(*) FROM users) AS total_users,
       (SELECT COUNT(*) FROM plant_varieties WHERE is_active = true) AS active_varieties;

-- 2. REMOVE ALL TRANSACTIONAL / DUMMY ORDER RECORDS (FK-safe order)
DELETE FROM dispatches;
DELETE FROM booking_lot_allocations;
DELETE FROM lot_movements WHERE booking_id IS NOT NULL OR movement_type IN ('ASSIGN', 'DISPATCH');
DELETE FROM booking_documents;
DELETE FROM financial_ledger_entries;
DELETE FROM payment_allocations;
DELETE FROM payment_proofs;
DELETE FROM refunds;
DELETE FROM cancellations;
DELETE FROM payments;
DELETE FROM inventory_reservations;
DELETE FROM booking_status_events;
DELETE FROM booking_items;
DELETE FROM bookings;
DELETE FROM contact_inquiries WHERE linked_booking_id IS NOT NULL;
DELETE FROM notifications
WHERE event_key IN (
    'BOOKING_CREATED', 'BOOKING_CONFIRMED', 'BOOKING_CANCELLED',
    'PAYMENT_VERIFIED', 'PAYMENT_REJECTED', 'PAYMENT_REVERSED',
    'FINAL_PAYMENT_REQUESTED', 'FINAL_PAYMENT_REMINDER',
    'DISPATCH_CREATED', 'REFUND_APPROVED', 'REFUND_PAID'
)
   OR dedupe_key LIKE 'booking:%'
   OR dedupe_key LIKE 'final-pay:%';
DELETE FROM audit_logs
WHERE entity_type IN (
    'BOOKING', 'Booking', 'PAYMENT', 'Payment',
    'DISPATCH', 'Dispatch', 'REFUND', 'Refund',
    'CANCELLATION', 'DELIVERY_CHARGE', 'BOOKING_DOCUMENT'
);

-- 3. KEEP ALL ACCOUNTS INTACT
--    Do NOT delete, reset, or recreate any admin, staff, or customer account
--    in `users` or `customers` (login credentials, roles, permissions, and MFA remain untouched).

-- 4. RECONCILE INVENTORY LOTS & BALANCES FROM REMAINING NON-BOOKING MOVEMENTS
--    (Restores dispatched/assigned test quantities back into lot available_qty and
--     reconciles physical_qty & quality_approved_qty from remaining lots.)
UPDATE inventory_lots il
SET available_qty = LEAST(
        il.initial_qty,
        GREATEST(0, COALESCE((
            SELECT SUM(lm.quantity_delta)::int
            FROM lot_movements lm
            WHERE lm.lot_id = il.id
        ), il.initial_qty))
    ),
    updated_at = NOW()
WHERE il.qc_status <> 'REJECTED';

UPDATE inventory_balances ib
SET reserved_qty = 0,
    allocated_qty = 0,
    dispatched_qty = 0,
    physical_qty = COALESCE((
        SELECT SUM(il.available_qty)::int
        FROM inventory_lots il
        WHERE il.season_id = ib.season_id
          AND il.plant_variety_id = ib.plant_variety_id
          AND il.nursery_location_id = ib.nursery_location_id
          AND il.qc_status <> 'REJECTED'
          AND il.available_qty > 0
    ), 0),
    quality_approved_qty = COALESCE((
        SELECT SUM(il.available_qty)::int
        FROM inventory_lots il
        WHERE il.season_id = ib.season_id
          AND il.plant_variety_id = ib.plant_variety_id
          AND il.nursery_location_id = ib.nursery_location_id
          AND il.qc_status = 'QC_PASSED'
          AND il.readiness_type = 'READY_NOW'
          AND il.available_qty > 0
    ), 0),
    version = ib.version + 1,
    updated_at = NOW();

-- 5. ENSURE PUBLIC BOOKING & DISPATCH REMAIN PAUSED UNTIL OWNER APPROVAL
UPDATE seasons
SET status = CASE WHEN status::text = 'OPEN' THEN 'PAUSED'::"SeasonStatus" ELSE status END,
    dispatch_status = CASE WHEN dispatch_status::text = 'OPEN' THEN 'PAUSED'::"SeasonDispatchStatus" ELSE dispatch_status END,
    updated_at = NOW()
WHERE is_archived = false;

-- 6. AFTER COUNTS (Verify zero orders/payments/dispatches & preserved admin/varieties)
SELECT 'AFTER' AS phase,
       (SELECT COUNT(*) FROM bookings) AS bookings,
       (SELECT COUNT(*) FROM booking_items) AS booking_items,
       (SELECT COUNT(*) FROM payments) AS payments,
       (SELECT COUNT(*) FROM payment_proofs) AS payment_proofs,
       (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger_entries,
       (SELECT COUNT(*) FROM booking_documents) AS documents,
       (SELECT COUNT(*) FROM dispatches) AS dispatches,
       (SELECT COUNT(*) FROM booking_lot_allocations) AS lot_allocations,
       (SELECT COUNT(*) FROM customers) AS customers,
       (SELECT COUNT(*) FROM users) AS total_users,
       (SELECT COUNT(*) FROM plant_varieties WHERE is_active = true) AS active_varieties;

-- DRY-RUN DEFAULT: rolls back all changes.
-- Replace ROLLBACK; with COMMIT; only after reviewing BEFORE/AFTER counts and confirming your pg_dump backup.
ROLLBACK;
