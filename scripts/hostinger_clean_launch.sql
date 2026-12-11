-- ============================================================================
-- Kishtwar Gold Nuts LLP — Clean Commercial Launch Reset Script (Dry-Run First)
-- ============================================================================
-- PURPOSE:
--   Prepare a fresh/clean Hostinger launch database with ZERO dummy orders,
--   bookings, test payments, proofs, invoices, or dispatches while preserving:
--     1) Existing Admin & Staff accounts (login email, password_hash, roles, MFA)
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
       (SELECT COUNT(*) FROM users u WHERE EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')) AS preserved_staff_admins,
       (SELECT COUNT(*) FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')) AS dummy_customer_users,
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
DELETE FROM booking_items;
DELETE FROM bookings;
DELETE FROM contact_inquiries;
DELETE FROM notifications;
DELETE FROM audit_logs;

-- 3. REMOVE DUMMY CUSTOMER PROFILES & CUSTOMER-ONLY LOGIN ACCOUNTS
--    PRESERVES all admin/staff accounts in `users` (even if used for test orders!)
DELETE FROM customers;
DELETE FROM users u
WHERE NOT EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER'
);

-- 4. RESET DUMMY HOLD/ALLOCATION/DISPATCH COUNTERS ON INVENTORY BALANCES
--    (Preserves physical_qty, safety_buffer_qty, bookable_future_qty, and verified QC_PASSED lots)
UPDATE inventory_lots il
SET available_qty = il.initial_qty,
    updated_at = NOW()
WHERE il.qc_status <> 'REJECTED';

UPDATE inventory_balances ib
SET reserved_qty = 0,
    allocated_qty = 0,
    dispatched_qty = 0,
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
       (SELECT COUNT(*) FROM users u WHERE EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')) AS preserved_staff_admins,
       (SELECT COUNT(*) FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')) AS dummy_customer_users,
       (SELECT COUNT(*) FROM plant_varieties WHERE is_active = true) AS active_varieties;

-- DRY-RUN DEFAULT: rolls back all changes.
-- Replace ROLLBACK; with COMMIT; only after reviewing BEFORE/AFTER counts and confirming your pg_dump backup.
ROLLBACK;
