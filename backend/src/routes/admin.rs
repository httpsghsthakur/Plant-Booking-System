use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::require_auth;
use crate::crypto::generate_public_ref;
use crate::error::AppError;
use crate::financial::{
    calculate_net_verified_paise, calculate_outstanding_paise, can_issue_permanent_invoice,
    derive_payment_status, validate_verification_mismatch,
};
use crate::routes::AppState;
use crate::state_machines::{
    assert_booking_transition, assert_fulfilment_transition, assert_individual_payment_transition,
};

pub async fn dashboard(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;

    // One snapshot for every dashboard counter, with one round trip to PostgreSQL.
    let summary_sql = format!(
        r#"
        WITH booking_counts AS (
            SELECT COUNT(*) AS total_bookings,
                COUNT(*) FILTER (WHERE booking_status IN ('AWAITING_ADVANCE','ADVANCE_UNDER_REVIEW')) AS pending_bookings,
                COUNT(*) FILTER (WHERE payment_status IN ('FULLY_PAID','OVERPAID')) AS fully_paid_bookings,
                COUNT(*) FILTER (WHERE booking_status = 'CONFIRMED' AND fulfilment_status IN ('NOT_STARTED','PREPARING')) AS qc_pending,
                COUNT(*) FILTER (WHERE booking_status IN ('AWAITING_ADVANCE','ADVANCE_UNDER_REVIEW')
                    AND reservation_expires_at <= NOW() + INTERVAL '6 hours') AS hold_expiring,
                COALESCE(SUM(total_paise) FILTER (WHERE booking_status NOT IN ('CANCELLED','EXPIRED')), 0)::bigint AS total_booking_value_paise
            FROM bookings WHERE is_archived = false
        ), ledger_counts AS (
            SELECT COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'VERIFIED_RECEIPT'), 0)::bigint AS verified_receipts_paise,
                COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'REFUND_COMPLETED'), 0)::bigint AS refunds_completed_paise,
                COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'PAYMENT_REVERSAL'), 0)::bigint AS reversals_paise
            FROM financial_ledger_entries
        ), payment_counts AS (
            SELECT COUNT(*) FILTER (WHERE status IN ('SUBMITTED','UNDER_REVIEW','NEEDS_CLARIFICATION')) AS pending_payments,
                COUNT(*) FILTER (WHERE is_duplicate_flagged AND status != 'REJECTED') AS duplicate_payments
            FROM payments
        )
        SELECT booking_counts.*, ledger_counts.*, payment_counts.*,
            (SELECT COUNT(*) FROM bookings b
        WHERE b.is_archived = false
          AND b.booking_status = 'CONFIRMED'
          AND (
              b.required_advance_paise = 0
              OR GREATEST(0, COALESCE((
                  SELECT SUM(CASE
                      WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                      WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                      ELSE 0
                  END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
              ), 0)) >= b.required_advance_paise
          )) AS confirmed_bookings,
            (SELECT COUNT(*) FROM customers WHERE is_archived = false) AS total_customers,
            (SELECT COALESCE(SUM(bi.quantity), 0)::bigint FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id WHERE b.is_archived = false AND b.booking_status NOT IN ('CANCELLED', 'EXPIRED')) AS plants_booked,
            (SELECT COALESCE(SUM(GREATEST(0, ({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib JOIN plant_varieties pv ON pv.id = ib.plant_variety_id WHERE pv.is_active = true) AS plants_available,
            (SELECT COALESCE(SUM(dispatched_qty), 0)::bigint FROM inventory_balances) AS plants_dispatched,
            (SELECT COUNT(*) FROM refund_requests WHERE status IN ('REQUESTED', 'UNDER_REVIEW')) AS pending_cancellations,
            (SELECT COUNT(*) FROM bookings b
        WHERE b.is_archived = false AND b.booking_status = 'CONFIRMED'
          AND b.total_paise > COALESCE((
              SELECT SUM(CASE
                  WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                  WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                  ELSE 0
              END)
              FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
          ), 0)) AS balances_due,
            (SELECT COUNT(*) FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false AND b.booking_status = 'CONFIRMED'
          AND b.is_historical = false
          AND b.fulfilment_status = 'READY'
          AND b.operational_hold_reason IS NULL
          AND s.dispatch_status = 'OPEN'
          AND NOT (
              b.delivery_preference = 'TRANSPORTER_DELIVERY'
              AND (b.delivery_charge_status IS DISTINCT FROM 'QUOTED' OR b.delivery_charge_paise IS NULL)
          )
          AND COALESCE((
              SELECT SUM(bla.quantity)
              FROM booking_lot_allocations bla
              JOIN inventory_lots il ON il.id = bla.lot_id
              WHERE bla.booking_id = b.id AND il.qc_status = 'QC_PASSED'
          ), 0) >= COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)
          AND b.total_paise <= COALESCE((
              SELECT SUM(CASE
                  WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                  WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                  ELSE 0
              END)
              FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
          ), 0)) AS ready_to_load,
            (SELECT COUNT(*) FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND b.booking_status NOT IN ('CANCELLED', 'EXPIRED', 'COMPLETED')
          AND b.fulfilment_status NOT IN ('DISPATCHED', 'DELIVERED', 'COLLECTED', 'COMPLETED')
          AND (
              b.is_historical = true
              OR b.operational_hold_reason IS NOT NULL
              OR b.booking_status != 'CONFIRMED'
              OR b.fulfilment_status != 'READY'
              OR s.dispatch_status != 'OPEN'
              OR (
                  b.delivery_preference = 'TRANSPORTER_DELIVERY'
                  AND (b.delivery_charge_status IS DISTINCT FROM 'QUOTED' OR b.delivery_charge_paise IS NULL)
              )
              OR COALESCE((
                  SELECT SUM(bla.quantity)
                  FROM booking_lot_allocations bla
                  JOIN inventory_lots il ON il.id = bla.lot_id
                  WHERE bla.booking_id = b.id AND il.qc_status = 'QC_PASSED'
              ), 0) < COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)
              OR b.total_paise > COALESCE((
                  SELECT SUM(CASE
                      WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                      WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                      ELSE 0
                  END)
                  FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
              ), 0)
          )) AS blocked_dispatch,
            (SELECT COUNT(DISTINCT d.booking_id)
        FROM dispatches d
        JOIN bookings b ON b.id = d.booking_id
        WHERE b.is_archived = false
          AND (d.dispatch_date AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS handed_over_today
        FROM booking_counts CROSS JOIN ledger_counts CROSS JOIN payment_counts
        "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );
    let counts = sqlx::query(&summary_sql).fetch_one(&state.pool).await?;
    let total_bookings: i64 = counts.try_get("total_bookings")?;
    let confirmed_bookings: i64 = counts.try_get("confirmed_bookings")?;
    let pending_bookings: i64 = counts.try_get("pending_bookings")?;
    let fully_paid_bookings: i64 = counts.try_get("fully_paid_bookings")?;
    let total_customers: i64 = counts.try_get("total_customers")?;
    let plants_booked: i64 = counts.try_get("plants_booked")?;
    let plants_available: i64 = counts.try_get("plants_available")?;
    let plants_dispatched: i64 = counts.try_get("plants_dispatched")?;
    let total_booking_value_paise: i64 = counts.try_get("total_booking_value_paise")?;
    let verified_receipts_paise: i64 = counts.try_get("verified_receipts_paise")?;
    let refunds_completed_paise: i64 = counts.try_get("refunds_completed_paise")?;
    let reversals_paise: i64 = counts.try_get("reversals_paise")?;
    let pending_payments: i64 = counts.try_get("pending_payments")?;
    let pending_cancellations: i64 = counts.try_get("pending_cancellations")?;
    let duplicate_payments: i64 = counts.try_get("duplicate_payments")?;
    let balances_due: i64 = counts.try_get("balances_due")?;
    let qc_pending: i64 = counts.try_get("qc_pending")?;
    let ready_to_load: i64 = counts.try_get("ready_to_load")?;
    let blocked_dispatch: i64 = counts.try_get("blocked_dispatch")?;
    let handed_over_today: i64 = counts.try_get("handed_over_today")?;
    let hold_expiring: i64 = counts.try_get("hold_expiring")?;
    let net_verified_paise = (verified_receipts_paise - refunds_completed_paise - reversals_paise).max(0);
    let outstanding_paise = (total_booking_value_paise - net_verified_paise).max(0);

    Ok(Json(json!({
        "ok": true,
        "data": {
            "kpis": {
                "totalBookings": total_bookings,
                "confirmedBookings": confirmed_bookings,
                "pendingBookings": pending_bookings,
                "fullyPaidBookings": fully_paid_bookings,
                "totalCustomers": total_customers,
                "plantsBooked": plants_booked,
                "plantsAvailable": plants_available,
                "plantsDispatched": plants_dispatched,
                "totalBookingValuePaise": total_booking_value_paise.to_string(),
                "netVerifiedPaymentsPaise": net_verified_paise.to_string(),
                "outstandingBalancePaise": outstanding_paise.to_string(),
                "refundsCompletedPaise": refunds_completed_paise.to_string()
            },
            "alerts": {
                "paymentsAwaitingVerification": pending_payments,
                "pendingCancellations": pending_cancellations,
                "duplicateTransactionReferences": duplicate_payments
            },
            "dispatchSummary": {
                "needsAction": blocked_dispatch,
                "readyForHandover": ready_to_load,
                "handedOverToday": handed_over_today
            },
            "workQueue": {
                "proofsToVerify": {
                    "count": pending_payments,
                    "topBlocker": if duplicate_payments > 0 { format!("{duplicate_payments} duplicate UTR flag(s)") } else if pending_payments > 0 { "Awaiting bank/UPI statement match".to_string() } else { "Clear".to_string() }
                },
                "balancesDue": {
                    "count": balances_due,
                    "topBlocker": if balances_due > 0 { "100% verified balance required before release".to_string() } else { "Clear".to_string() }
                },
                "qcPending": {
                    "count": qc_pending,
                    "topBlocker": if qc_pending > 0 { "Assign lot & mark QC ready".to_string() } else { "Clear".to_string() }
                },
                "blockedDispatch": {
                    "count": blocked_dispatch,
                    "topBlocker": if blocked_dispatch > 0 { "Unpaid balance, hold, or plants not QC ready".to_string() } else { "Clear".to_string() }
                },
                "readyToLoad": {
                    "count": ready_to_load,
                    "topBlocker": if ready_to_load > 0 { "Cleared for pick list & handover".to_string() } else { "None ready".to_string() }
                },
                "holdExpiring": {
                    "count": hold_expiring,
                    "topBlocker": if hold_expiring > 0 { "24h hold expiring within 6h".to_string() } else { "Clear".to_string() }
                }
            },
            "recentActivity": []
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitAllocationInput {
    pub booking_id: Uuid,
    pub amount_paise: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyPaymentReq {
    pub verified_amount_paise: Value,
    pub notes: Option<String>,
    pub mismatch_reason: Option<String>,
    pub confirm_mismatch: Option<bool>,
    pub payment_method: Option<String>,
    pub transaction_reference: Option<String>,
    pub payment_date: Option<String>,
    pub receiving_account_id: Option<Uuid>,
    pub receiving_account_label: Option<String>,
    pub allocations: Option<Vec<SplitAllocationInput>>,
}

pub async fn verify_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payment_id): Path<Uuid>,
    Json(req): Json<VerifyPaymentReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:verify")?;

    let verified_paise: i64 = match &req.verified_amount_paise {
        Value::Number(n) => n.as_i64().unwrap_or(0),
        Value::String(s) => s.parse::<i64>().unwrap_or(0),
        _ => 0,
    };
    if verified_paise <= 0 {
        return Err(AppError::bad_request("INVALID_AMOUNT", "Verified amount must be positive."));
    }

    let mut tx = state.pool.begin().await?;
    let p_row = sqlx::query(
        "SELECT status::text, claimed_amount_paise, payment_method::text, transaction_reference, normalized_transaction_reference, payment_date FROM payments WHERE id = $1 FOR UPDATE",
    )
    .bind(payment_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("PAYMENT_NOT_FOUND", "Payment not found."))?;

    let p_status: String = p_row.try_get("status")?;
    if p_status == "VERIFIED" {
        tx.commit().await?;
        return Ok(Json(json!({ "ok": true, "data": { "idempotentReplay": true } })));
    }
    assert_individual_payment_transition(&p_status, "VERIFIED")?;

    let claimed_paise: i64 = p_row.try_get("claimed_amount_paise")?;
    let is_mismatch = verified_paise != claimed_paise;
    let mismatch_reason = req
        .mismatch_reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    validate_verification_mismatch(
        claimed_paise,
        verified_paise,
        req.confirm_mismatch.unwrap_or(false),
        mismatch_reason,
    )?;

    let effective_notes: Option<String> = match (req.notes.as_deref().map(str::trim).filter(|s| !s.is_empty()), mismatch_reason) {
        (Some(n), Some(mr)) => Some(format!("{n} [Mismatch reason: {mr}]")),
        (None, Some(mr)) => Some(format!("[Mismatch reason: {mr}]")),
        (Some(n), None) => Some(n.to_string()),
        (None, None) => None,
    };

    let orig_method: String = p_row.try_get("payment_method")?;
    let orig_tx_ref: String = p_row.try_get("transaction_reference")?;
    let orig_pay_date: chrono::DateTime<chrono::Utc> = p_row.try_get("payment_date")?;

    let final_method = match req.payment_method.as_deref() {
        Some("BANK_TRANSFER") => "BANK_TRANSFER",
        Some("NEFT_RTGS_IMPS") => "NEFT_RTGS_IMPS",
        Some("CASH_AT_NURSERY") => "CASH_AT_NURSERY",
        Some("UPI") => "UPI",
        _ => orig_method.as_str(),
    };
    let final_tx_ref = req
        .transaction_reference
        .as_deref()
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .unwrap_or(&orig_tx_ref)
        .to_string();
    let norm_ref = crate::crypto::normalize_transaction_reference(&final_tx_ref);
    let final_pay_date = req
        .payment_date
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc())
        .unwrap_or(orig_pay_date);

    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&norm_ref)
        .execute(&mut *tx)
        .await?;

    let dup_verified: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM payments WHERE id != $1 AND normalized_transaction_reference = $2 AND status = 'VERIFIED' LIMIT 1",
    )
    .bind(payment_id)
    .bind(&norm_ref)
    .fetch_optional(&mut *tx)
    .await?;

    if dup_verified.is_some() {
        return Err(AppError::conflict(
            "DUPLICATE_VERIFIED_UTR",
            "This transaction reference has already been verified on another payment.",
        ));
    }

    sqlx::query(
        r#"
        UPDATE payments
        SET status = 'VERIFIED',
            payment_method = $1::"PaymentMethod",
            transaction_reference = $2,
            normalized_transaction_reference = $3,
            payment_date = $4,
            verified_amount_paise = $5,
            verified_by = $6,
            verified_at = NOW(),
            verification_notes = $7,
            receiving_account_id = COALESCE($8, receiving_account_id),
            receiving_account_label = COALESCE($9, receiving_account_label),
            clarification_reason = NULL,
            updated_at = NOW()
        WHERE id = $10
        "#,
    )
    .bind(final_method)
    .bind(&final_tx_ref)
    .bind(&norm_ref)
    .bind(final_pay_date)
    .bind(verified_paise)
    .bind(auth.user_id.to_string())
    .bind(&effective_notes)
    .bind(req.receiving_account_id)
    .bind(&req.receiving_account_label)
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    let mut alloc_targets: Vec<(Uuid, i64)> = Vec::new();
    if let Some(splits) = &req.allocations {
        if splits.is_empty() {
            return Err(AppError::bad_request("EMPTY_ALLOCATIONS", "At least one booking allocation is required."));
        }
        let mut sum_split = 0_i64;
        for sp in splits {
            let amt: i64 = match &sp.amount_paise {
                Value::Number(n) => n.as_i64().unwrap_or(0),
                Value::String(s) => s.parse::<i64>().unwrap_or(0),
                _ => 0,
            };
            if amt <= 0 {
                return Err(AppError::bad_request("INVALID_ALLOCATION", "Split allocation amount must be positive."));
            }
            sum_split = sum_split.saturating_add(amt);
            alloc_targets.push((sp.booking_id, amt));
        }
        if sum_split > verified_paise {
            return Err(AppError::bad_request(
                "SPLIT_EXCEEDS_CREDIT",
                "Sum of split booking allocations cannot exceed the verified credit amount.",
            ));
        }
        for (bid, amt) in &alloc_targets {
            sqlx::query(
                r#"
                INSERT INTO payment_allocations (id, payment_id, booking_id, allocated_paise, created_at)
                VALUES ($1, $2, $3, $4, NOW())
                ON CONFLICT (payment_id, booking_id) DO UPDATE SET allocated_paise = EXCLUDED.allocated_paise
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(payment_id)
            .bind(bid)
            .bind(amt)
            .execute(&mut *tx)
            .await?;
        }
    } else {
        let allocs = sqlx::query("SELECT id, booking_id FROM payment_allocations WHERE payment_id = $1")
            .bind(payment_id)
            .fetch_all(&mut *tx)
            .await?;
        if allocs.len() > 1 {
            return Err(AppError::bad_request(
                "EXPLICIT_SPLIT_REQUIRED",
                "This payment covers multiple bookings. Provide explicit split amounts for each booking.",
            ));
        }
        for a in allocs {
            let bid: Uuid = a.try_get("booking_id")?;
            sqlx::query("UPDATE payment_allocations SET allocated_paise = $1 WHERE payment_id = $2 AND booking_id = $3")
                .bind(verified_paise)
                .bind(payment_id)
                .bind(bid)
                .execute(&mut *tx)
                .await?;
            alloc_targets.push((bid, verified_paise));
        }
    }

    let mut enqueue_email = false;
    for (booking_id, applied_paise) in alloc_targets {
        let b_row = sqlx::query(
            "SELECT public_reference, booking_status::text, season_id, total_paise, required_advance_paise, reservation_expires_at, delivery_preference::text, delivery_charge_status, delivery_charge_paise FROM bookings WHERE id = $1 FOR UPDATE",
        )
        .bind(booking_id)
        .fetch_one(&mut *tx)
        .await?;

        let public_ref: String = b_row.try_get("public_reference")?;
        let mut b_status: String = b_row.try_get("booking_status")?;
        let season_id: Uuid = b_row.try_get("season_id")?;
        let total_paise: i64 = b_row.try_get("total_paise")?;
        let req_adv: i64 = b_row.try_get("required_advance_paise")?;
        let deliv_pref: String = b_row.try_get("delivery_preference")?;
        let deliv_status: String = b_row
            .try_get::<Option<String>, _>("delivery_charge_status")
            .ok()
            .flatten()
            .unwrap_or_else(|| "NOT_REQUIRED".to_string());
        let deliv_charge: Option<i64> = b_row.try_get("delivery_charge_paise").ok().flatten();

        if b_status == "CANCELLED" {
            return Err(AppError::conflict("BOOKING_CANCELLED", "Cannot apply payment to a cancelled booking. Route to refund review."));
        }
        if b_status == "EXPIRED" {
            // Check available stock before reinstating an expired hold
            let items = sqlx::query("SELECT plant_variety_id, quantity, variety_name_snapshot FROM booking_items WHERE booking_id = $1")
                .bind(booking_id)
                .fetch_all(&mut *tx)
                .await?;
            for it in items {
                let vid: Uuid = it.try_get("plant_variety_id")?;
                let qty: i32 = it.try_get("quantity")?;
                let vname: String = it.try_get("variety_name_snapshot")?;
                let avail_sql = format!(
                    "SELECT COALESCE(SUM(GREATEST(0, ({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib WHERE ib.season_id = $1 AND ib.plant_variety_id = $2",
                    qc = crate::stock::LOT_QC_PASSED_READY_SQL,
                    assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL
                );
                let avail: i64 = sqlx::query_scalar(&avail_sql)
                    .bind(season_id)
                    .bind(vid)
                    .fetch_one(&mut *tx)
                    .await?;
                if avail < i64::from(qty) {
                    return Err(AppError::conflict(
                        "EXPIRED_HOLD_NO_STOCK",
                        format!("Hold expired and {vname} no longer has {qty} plants available ({avail} left). Route payment for refund review."),
                    ));
                }
            }
            assert_booking_transition("EXPIRED", "AWAITING_ADVANCE")?;
            b_status = "AWAITING_ADVANCE".to_string();
        }

        sqlx::query(
            r#"
            INSERT INTO financial_ledger_entries (id, booking_id, payment_id, entry_type, amount_paise, currency, source_reference, recorded_by, recorded_at)
            VALUES ($1, $2, $3, 'VERIFIED_RECEIPT', $4, 'INR', $5, $6, NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(booking_id)
        .bind(payment_id)
        .bind(applied_paise)
        .bind(&final_tx_ref)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;

        let ledger = sqlx::query("SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1")
            .bind(booking_id)
            .fetch_all(&mut *tx)
            .await?;

        let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
        for l in ledger {
            let et: String = l.try_get("entry_type")?;
            let amt: i64 = l.try_get("amount_paise")?;
            match et.as_str() {
                "VERIFIED_RECEIPT" => r_sum += amt,
                "REFUND_COMPLETED" => ref_sum += amt,
                "PAYMENT_REVERSAL" => rev_sum += amt,
                _ => {}
            }
        }
        let net = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
        let new_pay_status = derive_payment_status(total_paise, req_adv, net).as_str();

        let mut next_b_status = b_status.clone();
        if applied_paise > 0
            && net > 0
            && req_adv > 0
            && net >= req_adv
            && (b_status == "AWAITING_ADVANCE" || b_status == "ADVANCE_UNDER_REVIEW")
        {
            assert_booking_transition(&b_status, "CONFIRMED")?;
            next_b_status = "CONFIRMED".to_string();
            sqlx::query("UPDATE bookings SET confirmed_at = COALESCE(confirmed_at, NOW()) WHERE id = $1")
                .bind(booking_id)
                .execute(&mut *tx)
                .await?;
        }

        sqlx::query(
            r#"
            UPDATE bookings
            SET booking_status = $1::"BookingStatus",
                payment_status = $2::"PaymentStatus",
                operational_hold_reason = CASE
                    WHEN operational_hold_reason IN ('PAYMENT_REVERSED_REVIEW_REQUIRED', 'PAYMENT_REVERSED_AFTER_HANDOVER') AND $4 >= $5 THEN NULL
                    ELSE operational_hold_reason
                END,
                version = version + 1,
                updated_at = NOW()
            WHERE id = $3
            "#,
        )
        .bind(&next_b_status)
        .bind(new_pay_status)
        .bind(booking_id)
        .bind(net)
        .bind(req_adv)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'PAYMENT_VERIFIED', 'BOOKING', $4, $5, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(auth.user_id.to_string())
        .bind(auth.roles.join(","))
        .bind(booking_id.to_string())
        .bind(json!({
            "oldBookingStatus": b_status,
            "newBookingStatus": next_b_status,
            "newPaymentStatus": new_pay_status,
            "claimedPaise": claimed_paise,
            "verifiedPaise": applied_paise,
            "netVerifiedPaise": net,
            "mismatchConfirmed": is_mismatch,
            "mismatchReason": mismatch_reason
        }))
        .execute(&mut *tx)
        .await?;

        sync_booking_documents_tx(
            &mut tx,
            booking_id,
            net,
            total_paise,
            req_adv,
            &auth.user_id.to_string(),
            None,
        )
        .await?;

        let has_active_invoice: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM booking_documents WHERE booking_id = $1 AND document_type = 'PERMANENT_INVOICE' AND status = 'ACTIVE')",
        )
        .bind(booking_id)
        .fetch_one(&mut *tx)
        .await?;

        if crate::payment_emails::enqueue_payment_verification_email_tx(
            &mut tx,
            &state.config,
            &crate::payment_emails::EnqueuePaymentEmailInput {
                payment_id,
                booking_id,
                public_reference: public_ref,
                just_credited_paise: applied_paise,
                net_verified_paise: net,
                total_paise,
                required_advance_paise: req_adv,
                delivery_preference: deliv_pref,
                delivery_charge_status: deliv_status,
                delivery_charge_paise: deliv_charge,
                has_active_invoice,
            },
        )
        .await?
        {
            enqueue_email = true;
        }
    }

    tx.commit().await?;
    if enqueue_email {
        let pool_bg = state.pool.clone();
        let cfg_bg = state.config.clone();
        tokio::spawn(async move {
            crate::payment_emails::process_pending_payment_emails(&pool_bg, &cfg_bg).await;
        });
    }
    Ok(Json(json!({ "ok": true, "data": { "idempotentReplay": false } })))
}

async fn sync_booking_documents_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    booking_id: Uuid,
    net_verified_paise: i64,
    total_paise: i64,
    req_adv_paise: i64,
    actor_id: &str,
    void_reason: Option<&str>,
) -> Result<(), AppError> {
    let deliv_row = sqlx::query(
        "SELECT delivery_preference::text, delivery_charge_status, delivery_charge_paise FROM bookings WHERE id = $1",
    )
    .bind(booking_id)
    .fetch_one(&mut **tx)
    .await?;
    let deliv_pref: String = deliv_row.try_get("delivery_preference")?;
    let deliv_status: String = deliv_row
        .try_get::<Option<String>, _>("delivery_charge_status")
        .ok()
        .flatten()
        .unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let deliv_charge: Option<i64> = deliv_row.try_get("delivery_charge_paise").ok().flatten();

    let adv_met = (req_adv_paise > 0 && net_verified_paise >= req_adv_paise)
        || (req_adv_paise == 0 && net_verified_paise > 0);
    let full_met = can_issue_permanent_invoice(
        total_paise,
        net_verified_paise,
        &deliv_pref,
        &deliv_status,
        deliv_charge,
    );

    if adv_met {
        let has_receipt: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM booking_documents WHERE booking_id = $1 AND document_type = 'TEMPORARY_ADVANCE_RECEIPT' AND status = 'ACTIVE')",
        )
        .bind(booking_id)
        .fetch_one(&mut **tx)
        .await?;

        if !has_receipt {
            sqlx::query(
                r#"
                INSERT INTO booking_documents (id, booking_id, document_type, document_number, status, amount_paise, total_booking_paise, issued_by, issued_at)
                VALUES ($1, $2, 'TEMPORARY_ADVANCE_RECEIPT', $3, 'ACTIVE', $4, $5, $6, NOW())
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(booking_id)
            .bind(generate_public_ref("KGN-RCPT"))
            .bind(net_verified_paise)
            .bind(total_paise)
            .bind(actor_id)
            .execute(&mut **tx)
            .await?;
        }
    } else if let Some(reason) = void_reason {
        sqlx::query(
            "UPDATE booking_documents SET status = 'VOIDED', voided_at = NOW(), void_reason = $1 WHERE booking_id = $2 AND document_type = 'TEMPORARY_ADVANCE_RECEIPT' AND status = 'ACTIVE'",
        )
        .bind(reason)
        .bind(booking_id)
        .execute(&mut **tx)
        .await?;
    }

    if full_met {
        let has_invoice: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM booking_documents WHERE booking_id = $1 AND document_type = 'PERMANENT_INVOICE' AND status = 'ACTIVE')",
        )
        .bind(booking_id)
        .fetch_one(&mut **tx)
        .await?;

        if !has_invoice {
            sqlx::query(
                r#"
                INSERT INTO booking_documents (id, booking_id, document_type, document_number, status, amount_paise, total_booking_paise, issued_by, issued_at)
                VALUES ($1, $2, 'PERMANENT_INVOICE', $3, 'ACTIVE', $4, $5, $6, NOW())
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(booking_id)
            .bind(generate_public_ref("KGN-INV"))
            .bind(net_verified_paise)
            .bind(total_paise)
            .bind(actor_id)
            .execute(&mut **tx)
            .await?;
        }
    } else if let Some(reason) = void_reason {
        sqlx::query(
            "UPDATE booking_documents SET status = 'VOIDED', voided_at = NOW(), void_reason = $1 WHERE booking_id = $2 AND document_type = 'PERMANENT_INVOICE' AND status = 'ACTIVE'",
        )
        .bind(reason)
        .bind(booking_id)
        .execute(&mut **tx)
        .await?;
    }

    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchReq {
    pub booking_id: Uuid,
    pub nursery_location_id: Uuid,
    pub delivery_method: String,
    pub vehicle_number: Option<String>,
    pub tracking_reference: Option<String>,
    pub idempotency_key: Option<String>,
    pub verified_total_qty: Option<i32>,
}

/// Enforces all 7 mandatory dispatch invariants inside a FOR UPDATE transaction.
pub async fn create_dispatch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<DispatchReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dispatch:create")?;

    let mut tx = state.pool.begin().await?;
    if let Some(ref idem_key) = req.idempotency_key {
        let trimmed = idem_key.trim();
        if !trimmed.is_empty() {
            if let Some(existing_id) = sqlx::query_scalar::<_, Uuid>(
                "SELECT id FROM dispatches WHERE idempotency_key = $1 LIMIT 1",
            )
            .bind(trimmed)
            .fetch_optional(&mut *tx)
            .await?
            {
                tx.commit().await?;
                return Ok(Json(json!({ "ok": true, "data": { "id": existing_id, "idempotentReplay": true } })));
            }
        }
    }

    let b = sqlx::query(
        r#"
        SELECT b.season_id, b.booking_status::text, b.fulfilment_status::text, b.total_paise, b.is_historical,
               b.operational_hold_reason, b.delivery_preference::text, b.delivery_charge_paise, b.delivery_charge_status,
               b.scheduled_handover_date,
               s.dispatch_status::text AS season_dispatch_status,
               s.expected_dispatch_start, s.expected_dispatch_end
        FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        WHERE b.id = $1
        FOR UPDATE OF b
        "#,
    )
    .bind(req.booking_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let season_id: Uuid = b.try_get("season_id")?;
    let b_status: String = b.try_get("booking_status")?;
    let f_status: String = b.try_get("fulfilment_status")?;
    let total_paise: i64 = b.try_get("total_paise")?;
    let is_hist: bool = b.try_get("is_historical")?;
    let hold: Option<String> = b.try_get("operational_hold_reason")?;
    let deliv_pref: String = b.try_get("delivery_preference")?;
    let deliv_charge_paise: Option<i64> = b.try_get("delivery_charge_paise").ok().flatten();
    let deliv_charge_status: String = b.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let season_disp: String = b.try_get("season_dispatch_status")?;
    let disp_start: chrono::DateTime<Utc> = b.try_get("expected_dispatch_start")?;
    let disp_end: chrono::DateTime<Utc> = b.try_get("expected_dispatch_end")?;
    let order_scheduled: Option<chrono::DateTime<Utc>> = b.try_get("scheduled_handover_date").ok().flatten();

    if is_hist {
        return Err(AppError::conflict("HISTORICAL_BOOKING_DISPATCH_FORBIDDEN", "Historical records cannot trigger operational dispatch."));
    }
    if season_disp != "OPEN" {
        return Err(AppError::conflict("SEASON_DISPATCH_DISABLED", "Seasonal dispatch operations are not open."));
    }
    if let Some((sched_msg, _)) = crate::dispatch_eligibility::check_dispatch_schedule_ist(disp_start, disp_end, order_scheduled) {
        return Err(AppError::conflict("DISPATCH_OUTSIDE_SCHEDULE_WINDOW", sched_msg));
    }
    if b_status != "CONFIRMED" {
        return Err(AppError::conflict("DISPATCH_BOOKING_NOT_CONFIRMED", "Booking must be CONFIRMED."));
    }
    if hold.is_some() {
        return Err(AppError::conflict("DISPATCH_BLOCKED_BY_HOLD", "Booking has an active operational hold."));
    }
    if deliv_pref == "TRANSPORTER_DELIVERY" && (deliv_charge_status != "QUOTED" || deliv_charge_paise.is_none()) {
        return Err(AppError::conflict("DELIVERY_QUOTE_REQUIRED", "Delivery charge must be quoted before dispatch."));
    }
    if matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED") {
        return Err(AppError::conflict("ALREADY_HANDED_OVER", "This order has already been handed over."));
    }
    if f_status != "READY" && f_status != "PARTIALLY_DISPATCHED" {
        return Err(AppError::conflict("DISPATCH_PLANTS_NOT_READY", "Plants must be marked READY before dispatch."));
    }

    let items_total_qty: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0)::bigint FROM booking_items WHERE booking_id = $1",
    )
    .bind(req.booking_id)
    .fetch_one(&mut *tx)
    .await?;
    let assigned_qc_qty: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(bla.quantity), 0)::bigint FROM booking_lot_allocations bla JOIN inventory_lots il ON il.id = bla.lot_id WHERE bla.booking_id = $1 AND il.qc_status = 'QC_PASSED'",
    )
    .bind(req.booking_id)
    .fetch_one(&mut *tx)
    .await?;
    if items_total_qty > 0 && assigned_qc_qty < items_total_qty {
        return Err(AppError::conflict(
            "QC_LOTS_NOT_ASSIGNED",
            "QC-passed plant batches must be assigned before handover.",
        ));
    }

    let ledger = sqlx::query("SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1")
        .bind(req.booking_id)
        .fetch_all(&mut *tx)
        .await?;

    let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
    for l in ledger {
        let et: String = l.try_get("entry_type")?;
        let amt: i64 = l.try_get("amount_paise")?;
        match et.as_str() {
            "VERIFIED_RECEIPT" => r_sum += amt,
            "REFUND_COMPLETED" => ref_sum += amt,
            "PAYMENT_REVERSAL" => rev_sum += amt,
            _ => {}
        }
    }
    let net = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
    let outstanding = calculate_outstanding_paise(total_paise, net);
    if outstanding > 0 {
        return Err(AppError::conflict(
            "DISPATCH_PAYMENT_INCOMPLETE",
            "100% verified payment is mandatory before dispatch or self-pickup.",
        ));
    }

    let method = if req.delivery_method == "SELF_PICKUP" { "SELF_PICKUP" } else { "TRANSPORTER_DELIVERY" };
    let next_fulfilment = if method == "SELF_PICKUP" { "COLLECTED" } else { "DISPATCHED" };
    assert_fulfilment_transition(&f_status, next_fulfilment)?;

    let items = sqlx::query(
        "SELECT id, plant_variety_id, quantity, variety_name_snapshot FROM booking_items WHERE booking_id = $1",
    )
    .bind(req.booking_id)
    .fetch_all(&mut *tx)
    .await?;

    let total_item_qty: i32 = items.iter().map(|i| i.try_get::<i32, _>("quantity").unwrap_or(0)).sum();
    if let Some(v_qty) = req.verified_total_qty {
        if v_qty != total_item_qty {
            return Err(AppError::bad_request(
                "QUANTITY_CHECK_MISMATCH",
                format!("Verified quantity ({v_qty}) does not match booking item total ({total_item_qty})."),
            ));
        }
    }

    for item in items {
        let item_qty: i32 = item.try_get("quantity")?;
        let variety_id: Uuid = item.try_get("plant_variety_id")?;
        let variety_name: String = item.try_get("variety_name_snapshot")?;

        let bal = sqlx::query(
            r#"
            SELECT id, physical_qty, allocated_qty
            FROM inventory_balances
            WHERE season_id = $1 AND plant_variety_id = $2
            ORDER BY CASE WHEN nursery_location_id = $3 THEN 0 ELSE 1 END
            FOR UPDATE
            LIMIT 1
            "#,
        )
        .bind(season_id)
        .bind(variety_id)
        .bind(req.nursery_location_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            AppError::conflict(
                "INVENTORY_NOT_FOUND",
                format!("No inventory balance found for {variety_name}."),
            )
        })?;

        let bal_id: Uuid = bal.try_get("id")?;
        let physical_qty: i32 = bal.try_get("physical_qty")?;
        if physical_qty < item_qty {
            return Err(AppError::conflict(
                "INSUFFICIENT_PHYSICAL_STOCK",
                format!("Insufficient physical stock for {variety_name}: {physical_qty} available, {item_qty} required."),
            ));
        }

        sqlx::query(
            r#"
            UPDATE inventory_balances
            SET physical_qty = physical_qty - $1,
                quality_approved_qty = GREATEST(0, quality_approved_qty - $1),
                allocated_qty = GREATEST(0, allocated_qty - $1),
                reserved_qty = CASE
                    WHEN allocated_qty >= $1 THEN reserved_qty
                    ELSE GREATEST(0, reserved_qty - ($1 - allocated_qty))
                END,
                dispatched_qty = dispatched_qty + $1,
                version = version + 1,
                updated_at = NOW()
            WHERE id = $2
            "#,
        )
        .bind(item_qty)
        .bind(bal_id)
        .execute(&mut *tx)
        .await?;
    }

    let dispatch_id = Uuid::new_v4();
    let dispatch_ref = generate_public_ref("KGN-DSP");
    let idem_val = req.idempotency_key.as_deref().map(str::trim).filter(|s| !s.is_empty());

    sqlx::query(
        r#"
        INSERT INTO dispatches (id, public_reference, booking_id, nursery_location_id, delivery_method, vehicle_number, tracking_reference, idempotency_key, dispatch_date, dispatched_by, created_at)
        VALUES ($1, $2, $3, $4, $5::"DeliveryPreference", $6, $7, $8, NOW(), $9, NOW())
        "#,
    )
    .bind(dispatch_id)
    .bind(&dispatch_ref)
    .bind(req.booking_id)
    .bind(req.nursery_location_id)
    .bind(method)
    .bind(&req.vehicle_number)
    .bind(&req.tracking_reference)
    .bind(idem_val)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    let lot_allocs = sqlx::query(
        "SELECT bla.lot_id, bla.quantity, il.available_qty FROM booking_lot_allocations bla JOIN inventory_lots il ON il.id = bla.lot_id WHERE bla.booking_id = $1",
    )
    .bind(req.booking_id)
    .fetch_all(&mut *tx)
    .await?;

    for la in lot_allocs {
        let lot_id: Uuid = la.try_get("lot_id")?;
        let lqty: i32 = la.try_get("quantity")?;
        let cur_avail: i32 = la.try_get("available_qty")?;
        sqlx::query(
            "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, booking_id, reason, actor_id, created_at) VALUES ($1, $2, 'DISPATCH', $3, $4, $4, $5, $6, $7, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(lot_id)
        .bind(-lqty)
        .bind(cur_avail)
        .bind(req.booking_id)
        .bind(format!("Dispatched via {method}"))
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"UPDATE bookings SET fulfilment_status = $1::"FulfilmentStatus", updated_at = NOW() WHERE id = $2"#,
    )
    .bind(next_fulfilment)
    .bind(req.booking_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'DISPATCH_CREATED', 'BOOKING', $4, $5, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(req.booking_id.to_string())
    .bind(json!({ "oldFulfilmentStatus": f_status, "newFulfilmentStatus": next_fulfilment, "deliveryMethod": method, "dispatchId": dispatch_id }))
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({
        "ok": true,
        "data": {
            "id": dispatch_id,
            "publicReference": dispatch_ref,
            "deliveryMethod": method,
            "totalQty": total_item_qty,
            "trackingReference": req.tracking_reference,
            "vehicleNumber": req.vehicle_number,
            "recordedAt": Utc::now()
        }
    })))
}

#[derive(Deserialize)]
pub struct BookingFilterQuery {
    pub q: Option<String>,
    pub status: Option<String>,
}

pub async fn list_bookings(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<BookingFilterQuery>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:view")?;

    let q = params.q.unwrap_or_default().trim().to_string();
    let like = format!("%{q}%");
    let status_filter = params
        .status
        .unwrap_or_default()
        .trim()
        .to_uppercase();

    let rows = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_source::text, b.booking_status::text,
               b.payment_status::text, b.fulfilment_status::text, b.total_paise,
               b.required_advance_paise, b.operational_hold_reason, b.delivery_preference::text,
               b.delivery_charge_paise, b.delivery_charge_status,
               b.reservation_expires_at, b.confirmed_at, b.created_at,
               c.id AS customer_id, c.full_name, c.mobile, c.public_reference AS cust_ref, s.name AS season_name,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS qty,
               (SELECT string_agg(bi.variety_name_snapshot || ' x' || bi.quantity::text, ', ') FROM booking_items bi WHERE bi.booking_id = b.id) AS items_summary,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise,
               EXISTS(
                   SELECT 1 FROM payment_allocations pa
                   JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
               ) AS has_pending_proof,
               COALESCE((SELECT SUM(bla.quantity) FROM booking_lot_allocations bla WHERE bla.booking_id = b.id), 0)::bigint AS assigned_lot_qty
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND ($1 = '' OR b.public_reference ILIKE $2 OR c.full_name ILIKE $2 OR c.mobile ILIKE $2 OR c.public_reference ILIKE $2)
          AND (
              $3 = '' OR $3 = 'ALL'
              OR ($3 = 'UNPAID' AND b.payment_status IN ('UNPAID', 'ADVANCE_PARTIALLY_PAID'))
              OR ($3 = 'PROOF_PENDING' AND (b.booking_status = 'ADVANCE_UNDER_REVIEW' OR EXISTS(
                  SELECT 1 FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
                  WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
              )))
              OR ($3 = 'CONFIRMED' AND b.booking_status = 'CONFIRMED')
              OR ($3 = 'BLOCKED' AND (
                  b.operational_hold_reason IS NOT NULL
                  OR b.booking_status != 'CONFIRMED'
                  OR b.fulfilment_status != 'READY'
                  OR (
                      b.delivery_preference = 'TRANSPORTER_DELIVERY'
                      AND (b.delivery_charge_status IS DISTINCT FROM 'QUOTED' OR b.delivery_charge_paise IS NULL)
                  )
                  OR b.total_paise > COALESCE((
                      SELECT SUM(CASE
                          WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                          WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                          ELSE 0
                      END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
                  ), 0)
              ))
              OR ($3 = 'HOLD_EXPIRING' AND b.booking_status IN ('AWAITING_ADVANCE', 'ADVANCE_UNDER_REVIEW') AND b.reservation_expires_at <= NOW() + INTERVAL '6 hours')
              OR b.booking_status::text = $3
          )
        ORDER BY b.created_at DESC
        LIMIT 100
        "#,
    )
    .bind(&q)
    .bind(&like)
    .bind(&status_filter)
    .fetch_all(&state.pool)
    .await?;

    let items: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let total_paise = r.try_get::<i64, _>("total_paise").unwrap_or(0);
            let net_verified = r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
            let outstanding = total_paise.saturating_sub(net_verified).max(0);
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "publicReference": r.try_get::<String, _>("public_reference").ok(),
                "bookingSource": r.try_get::<String, _>("booking_source").ok(),
                "bookingStatus": r.try_get::<String, _>("booking_status").ok(),
                "paymentStatus": r.try_get::<String, _>("payment_status").ok(),
                "fulfilmentStatus": r.try_get::<String, _>("fulfilment_status").ok(),
                "deliveryPreference": r.try_get::<String, _>("delivery_preference").ok(),
                "deliveryChargePaise": r.try_get::<Option<i64>, _>("delivery_charge_paise").ok().flatten().map(|v| v.to_string()),
                "deliveryChargeStatus": r.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string()),
                "operationalHoldReason": r.try_get::<Option<String>, _>("operational_hold_reason").ok().flatten(),
                "reservationExpiresAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("reservation_expires_at").ok(),
                "confirmedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("confirmed_at").ok().flatten(),
                "totalPaise": total_paise.to_string(),
                "requiredAdvancePaise": r.try_get::<i64, _>("required_advance_paise").unwrap_or(0).to_string(),
                "netVerifiedPaise": net_verified.to_string(),
                "outstandingPaise": outstanding.to_string(),
                "hasPendingProof": r.try_get::<bool, _>("has_pending_proof").unwrap_or(false),
                "assignedLotQty": r.try_get::<i64, _>("assigned_lot_qty").unwrap_or(0),
                "itemsSummary": r.try_get::<Option<String>, _>("items_summary").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                "customer": {
                    "id": r.try_get::<Uuid, _>("customer_id").ok(),
                    "fullName": r.try_get::<String, _>("full_name").ok(),
                    "mobile": r.try_get::<String, _>("mobile").ok(),
                    "publicReference": r.try_get::<String, _>("cust_ref").ok(),
                },
                "season": { "name": r.try_get::<String, _>("season_name").ok() },
                "items": [{ "quantity": r.try_get::<i64, _>("qty").unwrap_or(0) }]
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": { "items": items, "total": items.len(), "page": 1, "pageSize": 100 } })))
}

pub async fn get_admin_booking_detail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:view")?;

    let b = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_source::text, b.booking_status::text,
               b.payment_status::text, b.fulfilment_status::text, b.subtotal_paise, b.total_paise,
               b.required_advance_paise, b.operational_hold_reason, b.delivery_preference::text,
               b.delivery_charge_paise, b.delivery_charge_status, b.packed_weight_grams,
               b.is_weight_estimated, b.delivery_quote_notes, b.delivery_quoted_at,
               b.delivery_address_snapshot,
               b.reservation_expires_at, b.confirmed_at, b.remarks, b.created_at,
               c.id AS customer_id, c.full_name, c.mobile, c.email, c.public_reference AS cust_ref,
               s.id AS season_id, s.name AS season_name, s.dispatch_status::text AS season_dispatch_status
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let total_paise: i64 = b.try_get("total_paise")?;
    let req_adv: i64 = b.try_get("required_advance_paise")?;

    let ledger_rows = sqlx::query(
        r#"
        SELECT id, payment_id, entry_type::text, amount_paise, source_reference, recorded_by, recorded_at
        FROM financial_ledger_entries
        WHERE booking_id = $1
        ORDER BY recorded_at DESC
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
    let ledger: Vec<Value> = ledger_rows
        .into_iter()
        .map(|l| {
            let et: String = l.try_get("entry_type").unwrap_or_default();
            let amt: i64 = l.try_get("amount_paise").unwrap_or(0);
            match et.as_str() {
                "VERIFIED_RECEIPT" => r_sum += amt,
                "REFUND_COMPLETED" => ref_sum += amt,
                "PAYMENT_REVERSAL" => rev_sum += amt,
                _ => {}
            }
            json!({
                "id": l.try_get::<Uuid, _>("id").ok(),
                "paymentId": l.try_get::<Option<Uuid>, _>("payment_id").ok().flatten(),
                "entryType": et,
                "amountPaise": amt.to_string(),
                "sourceReference": l.try_get::<Option<String>, _>("source_reference").ok().flatten(),
                "recordedBy": l.try_get::<String, _>("recorded_by").ok(),
                "recordedAt": l.try_get::<chrono::DateTime<Utc>, _>("recorded_at").ok(),
            })
        })
        .collect();

    let net_verified = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
    let outstanding = calculate_outstanding_paise(total_paise, net_verified);

    let pay_rows = sqlx::query(
        r#"
        SELECT p.id, p.public_reference, p.payment_method::text, p.claimed_amount_paise,
               p.verified_amount_paise, p.transaction_reference, p.payment_date, p.status::text,
               p.verification_notes, p.clarification_reason, p.created_at, p.verified_at,
               pa.allocated_paise
        FROM payment_allocations pa
        JOIN payments p ON p.id = pa.payment_id
        WHERE pa.booking_id = $1
        ORDER BY p.created_at DESC
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let payments: Vec<Value> = pay_rows
        .into_iter()
        .map(|pr| {
            let st: String = pr.try_get("status").unwrap_or_default();
            let v_amt: Option<i64> = pr.try_get("verified_amount_paise").ok().flatten();
            let a_amt: i64 = pr.try_get("allocated_paise").unwrap_or(0);
            let credited = if st == "VERIFIED" { v_amt.unwrap_or(a_amt).min(a_amt) } else { 0 };
            json!({
                "id": pr.try_get::<Uuid, _>("id").ok(),
                "publicReference": pr.try_get::<String, _>("public_reference").ok(),
                "paymentMethod": pr.try_get::<String, _>("payment_method").ok(),
                "claimedAmountPaise": pr.try_get::<i64, _>("claimed_amount_paise").unwrap_or(0).to_string(),
                "verifiedAmountPaise": v_amt.map(|v| v.to_string()),
                "currentlyCreditedPaise": credited.to_string(),
                "transactionReference": pr.try_get::<String, _>("transaction_reference").ok(),
                "paymentDate": pr.try_get::<chrono::DateTime<Utc>, _>("payment_date").ok(),
                "status": st,
                "verificationNotes": pr.try_get::<Option<String>, _>("verification_notes").ok().flatten(),
                "clarificationReason": pr.try_get::<Option<String>, _>("clarification_reason").ok().flatten(),
                "createdAt": pr.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                "verifiedAt": pr.try_get::<Option<chrono::DateTime<Utc>>, _>("verified_at").ok().flatten(),
            })
        })
        .collect();

    let item_rows = sqlx::query(
        "SELECT id, plant_variety_id, variety_name_snapshot, quantity, unit_price_paise, line_total_paise FROM booking_items WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let items: Vec<Value> = item_rows
        .into_iter()
        .map(|i| {
            json!({
                "id": i.try_get::<Uuid, _>("id").ok(),
                "plantVarietyId": i.try_get::<Uuid, _>("plant_variety_id").ok(),
                "varietyNameSnapshot": i.try_get::<String, _>("variety_name_snapshot").ok(),
                "quantity": i.try_get::<i32, _>("quantity").ok(),
                "unitPricePaise": i.try_get::<i64, _>("unit_price_paise").unwrap_or(0).to_string(),
                "lineTotalPaise": i.try_get::<i64, _>("line_total_paise").unwrap_or(0).to_string(),
            })
        })
        .collect();

    let lot_rows = sqlx::query(
        r#"
        SELECT bla.id, bla.lot_id, bla.quantity, bla.assigned_at, il.lot_code, il.qc_status, il.readiness_type, nl.name AS location_name
        FROM booking_lot_allocations bla
        JOIN inventory_lots il ON il.id = bla.lot_id
        JOIN nursery_locations nl ON nl.id = il.nursery_location_id
        WHERE bla.booking_id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let assigned_lots: Vec<Value> = lot_rows
        .into_iter()
        .map(|l| {
            json!({
                "id": l.try_get::<Uuid, _>("id").ok(),
                "lotId": l.try_get::<Uuid, _>("lot_id").ok(),
                "lotCode": l.try_get::<String, _>("lot_code").ok(),
                "quantity": l.try_get::<i32, _>("quantity").ok(),
                "qcStatus": l.try_get::<String, _>("qc_status").ok(),
                "readinessType": l.try_get::<String, _>("readiness_type").ok(),
                "locationName": l.try_get::<String, _>("location_name").ok(),
                "assignedAt": l.try_get::<chrono::DateTime<Utc>, _>("assigned_at").ok(),
            })
        })
        .collect();

        let doc_rows = sqlx::query(
            "SELECT id, document_type, document_number, status, amount_paise, total_booking_paise, issued_at, voided_at, void_reason FROM booking_documents WHERE booking_id = $1 ORDER BY issued_at ASC",
        )
        .bind(booking_id)
        .fetch_all(&state.pool)
        .await?;

        let documents: Vec<Value> = doc_rows
            .into_iter()
            .map(|d| {
                json!({
                    "id": d.try_get::<Uuid, _>("id").ok(),
                    "documentType": d.try_get::<String, _>("document_type").ok(),
                    "documentNumber": d.try_get::<String, _>("document_number").ok(),
                    "status": d.try_get::<String, _>("status").ok(),
                    "amountPaise": d.try_get::<i64, _>("amount_paise").unwrap_or(0).to_string(),
                    "totalBookingPaise": d.try_get::<i64, _>("total_booking_paise").unwrap_or(0).to_string(),
                    "issuedAt": d.try_get::<chrono::DateTime<Utc>, _>("issued_at").ok(),
                    "voidedAt": d.try_get::<Option<chrono::DateTime<Utc>>, _>("voided_at").ok().flatten(),
                    "voidReason": d.try_get::<Option<String>, _>("void_reason").ok().flatten(),
                })
            })
            .collect();

        let email_rows = sqlx::query(
            r#"
            SELECT id, payment_id, recipient_email, email_kind, subject, status, attempts, last_error, sent_at, created_at
            FROM payment_verification_emails
            WHERE booking_id = $1
            ORDER BY created_at DESC
            "#,
        )
        .bind(booking_id)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();

        let email_notifications: Vec<Value> = email_rows
            .into_iter()
            .map(|er| {
                json!({
                    "id": er.try_get::<Uuid, _>("id").ok(),
                    "paymentId": er.try_get::<Uuid, _>("payment_id").ok(),
                    "recipientEmail": er.try_get::<Option<String>, _>("recipient_email").ok().flatten(),
                    "emailKind": er.try_get::<String, _>("email_kind").ok(),
                    "subject": er.try_get::<String, _>("subject").ok(),
                    "status": er.try_get::<String, _>("status").ok(),
                    "attempts": er.try_get::<i32, _>("attempts").unwrap_or(0),
                    "lastError": er.try_get::<Option<String>, _>("last_error").ok().flatten(),
                    "sentAt": er.try_get::<Option<chrono::DateTime<Utc>>, _>("sent_at").ok().flatten(),
                    "createdAt": er.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                })
            })
            .collect();

        Ok(Json(json!({
        "ok": true,
        "data": {
            "id": booking_id,
            "publicReference": b.try_get::<String, _>("public_reference")?,
            "bookingSource": b.try_get::<String, _>("booking_source")?,
            "bookingStatus": b.try_get::<String, _>("booking_status")?,
            "paymentStatus": b.try_get::<String, _>("payment_status")?,
            "fulfilmentStatus": b.try_get::<String, _>("fulfilment_status")?,
            "deliveryPreference": b.try_get::<String, _>("delivery_preference")?,
            "operationalHoldReason": b.try_get::<Option<String>, _>("operational_hold_reason")?,
            "reservationExpiresAt": b.try_get::<chrono::DateTime<Utc>, _>("reservation_expires_at")?,
            "confirmedAt": b.try_get::<Option<chrono::DateTime<Utc>>, _>("confirmed_at")?,
            "remarks": b.try_get::<Option<String>, _>("remarks")?,
            "createdAt": b.try_get::<chrono::DateTime<Utc>, _>("created_at")?,
            "totalPaise": total_paise.to_string(),
            "subtotalPaise": b.try_get::<i64, _>("subtotal_paise").unwrap_or(total_paise).to_string(),
            "deliveryChargePaise": b.try_get::<Option<i64>, _>("delivery_charge_paise").ok().flatten().map(|v| v.to_string()),
            "deliveryChargeStatus": b.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string()),
            "packedWeightKg": b.try_get::<Option<i64>, _>("packed_weight_grams").ok().flatten().map(|g| format!("{:.2}", (g as f64) / 1000.0)),
            "isWeightEstimated": b.try_get::<Option<bool>, _>("is_weight_estimated").ok().flatten().unwrap_or(false),
            "deliveryQuoteNotes": b.try_get::<Option<String>, _>("delivery_quote_notes").ok().flatten(),
            "deliveryQuotedAt": b.try_get::<Option<chrono::DateTime<Utc>>, _>("delivery_quoted_at").ok().flatten(),
            "deliveryAddressSnapshot": b.try_get::<Value, _>("delivery_address_snapshot").ok(),
            "requiredAdvancePaise": req_adv.to_string(),
            "netVerifiedPaise": net_verified.to_string(),
            "outstandingPaise": outstanding.to_string(),
            "customer": {
                "id": b.try_get::<Uuid, _>("customer_id")?,
                "fullName": b.try_get::<String, _>("full_name")?,
                "mobile": b.try_get::<String, _>("mobile")?,
                "email": b.try_get::<Option<String>, _>("email")?,
                "publicReference": b.try_get::<String, _>("cust_ref")?,
            },
            "season": {
                "id": b.try_get::<Uuid, _>("season_id")?,
                "name": b.try_get::<String, _>("season_name")?,
                "dispatchStatus": b.try_get::<String, _>("season_dispatch_status")?,
            },
            "items": items,
            "payments": payments,
            "ledgerEntries": ledger,
            "assignedLots": assigned_lots,
            "documents": documents,
            "emailNotifications": email_notifications
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetDeliveryChargeReq {
    pub packed_weight_kg: f64,
    pub is_weight_estimated: Option<bool>,
    pub delivery_charge_paise: i64,
    pub reason: Option<String>,
}

pub async fn set_booking_delivery_charge(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
    Json(req): Json<SetDeliveryChargeReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dispatch:create")
        .or_else(|_| auth.require_permission("payment:verify"))
        .or_else(|_| auth.require_permission("settings:manage"))?;

    if req.delivery_charge_paise < 0 {
        return Err(AppError::bad_request("INVALID_DELIVERY_CHARGE", "Delivery charge cannot be negative."));
    }
    if !req.packed_weight_kg.is_finite() || req.packed_weight_kg <= 0.0 {
        return Err(AppError::bad_request("INVALID_WEIGHT", "Packed shipment weight (kg) must be positive."));
    }
    let packed_weight_grams = (req.packed_weight_kg * 1000.0).round() as i64;
    if packed_weight_grams <= 0 {
        return Err(AppError::bad_request("INVALID_WEIGHT", "Packed shipment weight must be greater than 0."));
    }

    let mut tx = state.pool.begin().await?;
    let b = sqlx::query(
        r#"
        SELECT booking_status::text, fulfilment_status::text, delivery_preference::text,
               subtotal_paise, tax_paise, adjustment_paise, total_paise, required_advance_paise,
               delivery_charge_paise, delivery_charge_status, packed_weight_grams,
               delivery_address_snapshot
        FROM bookings WHERE id = $1 FOR UPDATE
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let b_status: String = b.try_get("booking_status")?;
    let f_status: String = b.try_get("fulfilment_status")?;
    let deliv_pref: String = b.try_get("delivery_preference")?;
    let subtotal_paise: i64 = b.try_get("subtotal_paise")?;
    let tax_paise: i64 = b.try_get("tax_paise")?;
    let adjustment_paise: i64 = b.try_get("adjustment_paise")?;
    let old_total_paise: i64 = b.try_get("total_paise")?;
    let req_adv: i64 = b.try_get("required_advance_paise")?;
    let old_charge: Option<i64> = b.try_get("delivery_charge_paise").ok().flatten();
    let old_weight_grams: Option<i64> = b.try_get("packed_weight_grams").ok().flatten();
    let addr_snapshot: Value = b.try_get("delivery_address_snapshot")?;

    if deliv_pref != "TRANSPORTER_DELIVERY" {
        return Err(AppError::conflict("PICKUP_NO_DELIVERY_CHARGE", "Self-pickup bookings do not require a delivery charge."));
    }
    if matches!(b_status.as_str(), "CANCELLED" | "EXPIRED" | "COMPLETED")
        || matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED")
    {
        return Err(AppError::conflict("BOOKING_CLOSED", "Cannot modify delivery charge on a cancelled, expired, or completed booking."));
    }

    let ledger = sqlx::query("SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1")
        .bind(booking_id)
        .fetch_all(&mut *tx)
        .await?;
    let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
    for l in ledger {
        let et: String = l.try_get("entry_type")?;
        let amt: i64 = l.try_get("amount_paise")?;
        match et.as_str() {
            "VERIFIED_RECEIPT" => r_sum += amt,
            "REFUND_COMPLETED" => ref_sum += amt,
            "PAYMENT_REVERSAL" => rev_sum += amt,
            _ => {}
        }
    }
    let net_verified = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
    if req_adv > 0 && net_verified < req_adv {
        return Err(AppError::conflict(
            "ADVANCE_NOT_VERIFIED",
            "Delivery charges can only be saved after at least 10% of the plant subtotal is verified.",
        ));
    }

    let reason = req.reason.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if old_charge.is_some() && reason.is_none() {
        return Err(AppError::bad_request(
            "REASON_REQUIRED",
            "A reason is required when editing an existing delivery charge.",
        ));
    }

    let has_settled_invoice: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM booking_documents WHERE booking_id = $1 AND document_type = 'PERMANENT_INVOICE' AND status = 'ACTIVE')",
    )
    .bind(booking_id)
    .fetch_one(&mut *tx)
    .await?;
    if has_settled_invoice || (net_verified >= old_total_paise && old_charge.is_some()) {
        return Err(AppError::conflict(
            "SETTLED_INVOICE_ADJUSTMENT_REQUIRED",
            "Final payment was already verified. Use an audited adjustment workflow rather than silently altering a settled order or invoice.",
        ));
    }

    let new_total_paise = subtotal_paise + tax_paise + req.delivery_charge_paise + adjustment_paise;
    let new_pay_status = derive_payment_status(new_total_paise, req_adv, net_verified).as_str();
    let is_est = req.is_weight_estimated.unwrap_or(false);

    sqlx::query(
        r#"
        UPDATE bookings
        SET delivery_charge_paise = $1,
            additional_charges_paise = $1,
            total_paise = $2,
            payment_status = $3::"PaymentStatus",
            delivery_charge_status = 'QUOTED',
            packed_weight_grams = $4,
            is_weight_estimated = $5,
            delivery_quote_notes = $6,
            delivery_quoted_by = $7,
            delivery_quoted_at = NOW(),
            version = version + 1,
            updated_at = NOW()
        WHERE id = $8
        "#,
    )
    .bind(req.delivery_charge_paise)
    .bind(new_total_paise)
    .bind(new_pay_status)
    .bind(packed_weight_grams)
    .bind(is_est)
    .bind(reason)
    .bind(auth.user_id.to_string())
    .bind(booking_id)
    .execute(&mut *tx)
    .await?;

    let action = if old_charge.is_some() { "DELIVERY_CHARGE_UPDATED" } else { "DELIVERY_CHARGE_SAVED" };
    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, previous_values, new_values, reason, created_at) VALUES ($1, $2, $3, $4, 'BOOKING', $5, $6, $7, $8, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(action)
    .bind(booking_id.to_string())
    .bind(json!({
        "deliveryChargePaise": old_charge,
        "packedWeightGrams": old_weight_grams,
        "totalPaise": old_total_paise,
    }))
    .bind(json!({
        "deliveryChargePaise": req.delivery_charge_paise,
        "packedWeightGrams": packed_weight_grams,
        "isWeightEstimated": is_est,
        "totalPaise": new_total_paise,
        "destination": addr_snapshot,
    }))
    .bind(reason)
    .execute(&mut *tx)
    .await?;

    sync_booking_documents_tx(
        &mut tx,
        booking_id,
        net_verified,
        new_total_paise,
        req_adv,
        &auth.user_id.to_string(),
        None,
    )
    .await?;

    tx.commit().await?;
    Ok(Json(json!({
        "ok": true,
        "data": {
            "deliveryChargePaise": req.delivery_charge_paise.to_string(),
            "deliveryChargeStatus": "QUOTED",
            "totalPaise": new_total_paise.to_string(),
            "paymentStatus": new_pay_status
        }
    })))
}

pub async fn list_payments(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:view")?;

    let rows = sqlx::query(
        r#"
        SELECT p.id, p.public_reference, p.payment_method::text, p.claimed_amount_paise,
               p.verified_amount_paise, p.transaction_reference, p.payment_date, p.status::text,
               p.is_duplicate_flagged, p.verification_notes, p.receiving_account_id,
               p.receiving_account_label, p.clarification_reason, p.created_at, p.verified_at,
               c.full_name, c.mobile, c.email,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type = 'PAYMENT_REVERSAL' THEN -fle.amount_paise
                       ELSE 0
                   END)
                   FROM financial_ledger_entries fle WHERE fle.payment_id = p.id
               ), 0)::bigint AS currently_credited_paise,
               (
                   SELECT MIN(b.reservation_expires_at)
                   FROM payment_allocations pa
                   JOIN bookings b ON b.id = pa.booking_id
                   WHERE pa.payment_id = p.id
               ) AS earliest_hold_expires_at
        FROM payments p
        JOIN customers c ON c.id = p.customer_id
        ORDER BY
            CASE WHEN p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION') THEN 0 ELSE 1 END ASC,
            earliest_hold_expires_at ASC NULLS LAST,
            p.created_at ASC
        LIMIT 100
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let payment_ids: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| r.try_get::<Uuid, _>("id").ok())
        .collect();

    let mut proofs_by_payment: std::collections::HashMap<Uuid, Vec<Value>> = std::collections::HashMap::new();
    let mut alloc_rows_by_payment: std::collections::HashMap<Uuid, Vec<sqlx::postgres::PgRow>> = std::collections::HashMap::new();
    let mut ledger_by_booking: std::collections::HashMap<Uuid, Vec<Value>> = std::collections::HashMap::new();

    if !payment_ids.is_empty() {
        let all_proofs = sqlx::query(
            "SELECT payment_id, id, original_filename, content_type, file_size, sha256_hash, scan_status, created_at FROM payment_proofs WHERE payment_id = ANY($1) ORDER BY created_at DESC",
        )
        .bind(&payment_ids)
        .fetch_all(&state.pool)
        .await?;

        for pr in all_proofs {
            if let Ok(pid) = pr.try_get::<Uuid, _>("payment_id") {
                proofs_by_payment.entry(pid).or_default().push(json!({
                    "id": pr.try_get::<Uuid, _>("id").ok(),
                    "originalFilename": pr.try_get::<String, _>("original_filename").ok(),
                    "contentType": pr.try_get::<String, _>("content_type").ok(),
                    "fileSize": pr.try_get::<i32, _>("file_size").ok(),
                    "sha256Hash": pr.try_get::<String, _>("sha256_hash").ok(),
                    "scanStatus": pr.try_get::<String, _>("scan_status").ok(),
                    "createdAt": pr.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                }));
            }
        }

        let all_allocs = sqlx::query(
            r#"
            SELECT pa.payment_id, pa.allocated_paise, b.id AS booking_id, b.public_reference, b.subtotal_paise, b.total_paise,
                   b.required_advance_paise, b.booking_status::text, b.payment_status::text,
                   b.fulfilment_status::text, b.operational_hold_reason, b.reservation_expires_at,
                   b.delivery_preference::text, b.delivery_charge_paise, b.delivery_charge_status,
                   COALESCE((
                       SELECT SUM(CASE
                           WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                           WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                           ELSE 0
                       END)
                       FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
                   ), 0)::bigint AS net_verified_paise
            FROM payment_allocations pa
            JOIN bookings b ON b.id = pa.booking_id
            WHERE pa.payment_id = ANY($1)
            "#,
        )
        .bind(&payment_ids)
        .fetch_all(&state.pool)
        .await?;

        let mut booking_ids: Vec<Uuid> = Vec::new();
        for al in all_allocs {
            if let Ok(bid) = al.try_get::<Uuid, _>("booking_id") {
                booking_ids.push(bid);
            }
            if let Ok(pid) = al.try_get::<Uuid, _>("payment_id") {
                alloc_rows_by_payment.entry(pid).or_default().push(al);
            }
        }
        booking_ids.sort_unstable();
        booking_ids.dedup();

        if !booking_ids.is_empty() {
            let all_ledgers = sqlx::query(
                r#"
                SELECT booking_id, id, entry_type::text, amount_paise, source_reference, recorded_at
                FROM (
                    SELECT booking_id, id, entry_type, amount_paise, source_reference, recorded_at,
                           ROW_NUMBER() OVER (PARTITION BY booking_id ORDER BY recorded_at DESC) AS rn
                    FROM financial_ledger_entries
                    WHERE booking_id = ANY($1)
                ) ranked
                WHERE rn <= 12
                ORDER BY recorded_at DESC
                "#,
            )
            .bind(&booking_ids)
            .fetch_all(&state.pool)
            .await?;

            for le in all_ledgers {
                if let Ok(bid) = le.try_get::<Uuid, _>("booking_id") {
                    ledger_by_booking.entry(bid).or_default().push(json!({
                        "id": le.try_get::<Uuid, _>("id").ok(),
                        "entryType": le.try_get::<String, _>("entry_type").ok(),
                        "amountPaise": le.try_get::<i64, _>("amount_paise").unwrap_or(0).to_string(),
                        "sourceReference": le.try_get::<Option<String>, _>("source_reference").ok().flatten(),
                        "recordedAt": le.try_get::<chrono::DateTime<Utc>, _>("recorded_at").ok(),
                    }));
                }
            }
        }
    }

    let mut list: Vec<Value> = Vec::with_capacity(rows.len());
    for r in rows {
        let pid: Uuid = r.try_get("id")?;
        let p_status: String = r.try_get("status").unwrap_or_default();
        let raw_credited: i64 = r.try_get::<i64, _>("currently_credited_paise").unwrap_or(0).max(0);
        let currently_credited = if p_status == "REVERSED" || p_status == "REJECTED" {
            0
        } else {
            raw_credited
        };

        let proofs = proofs_by_payment.remove(&pid).unwrap_or_default();
        let alloc_rows = alloc_rows_by_payment.remove(&pid).unwrap_or_default();
        let mut allocations: Vec<Value> = Vec::with_capacity(alloc_rows.len());
        for al in alloc_rows {
            let bid: Uuid = al.try_get("booking_id")?;
            let total_paise: i64 = al.try_get("total_paise").unwrap_or(0);
            let net_verified: i64 = al.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
            let outstanding: i64 = total_paise.saturating_sub(net_verified).max(0);
            let ledger_entries = ledger_by_booking.get(&bid).cloned().unwrap_or_default();

            allocations.push(json!({
                "allocatedPaise": al.try_get::<i64, _>("allocated_paise").unwrap_or(0).to_string(),
                "booking": {
                    "id": bid,
                    "publicReference": al.try_get::<String, _>("public_reference").ok(),
                    "subtotalPaise": al.try_get::<i64, _>("subtotal_paise").unwrap_or(total_paise).to_string(),
                    "totalPaise": total_paise.to_string(),
                    "requiredAdvancePaise": al.try_get::<i64, _>("required_advance_paise").unwrap_or(0).to_string(),
                    "netVerifiedPaise": net_verified.to_string(),
                    "outstandingPaise": outstanding.to_string(),
                    "bookingStatus": al.try_get::<String, _>("booking_status").ok(),
                    "paymentStatus": al.try_get::<String, _>("payment_status").ok(),
                    "fulfilmentStatus": al.try_get::<String, _>("fulfilment_status").ok(),
                    "deliveryPreference": al.try_get::<String, _>("delivery_preference").ok(),
                    "deliveryChargePaise": al.try_get::<Option<i64>, _>("delivery_charge_paise").ok().flatten().map(|v| v.to_string()),
                    "deliveryChargeStatus": al.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string()),
                    "operationalHoldReason": al.try_get::<Option<String>, _>("operational_hold_reason").ok().flatten(),
                    "reservationExpiresAt": al.try_get::<chrono::DateTime<Utc>, _>("reservation_expires_at").ok(),
                    "ledgerEntries": ledger_entries
                }
            }));
        }

        list.push(json!({
            "id": pid,
            "publicReference": r.try_get::<String, _>("public_reference").ok(),
            "paymentMethod": r.try_get::<String, _>("payment_method").ok(),
            "claimedAmountPaise": r.try_get::<i64, _>("claimed_amount_paise").unwrap_or(0).to_string(),
            "verifiedAmountPaise": r.try_get::<Option<i64>, _>("verified_amount_paise").ok().flatten().map(|v| v.to_string()),
            "currentlyCreditedPaise": currently_credited.to_string(),
            "transactionReference": r.try_get::<String, _>("transaction_reference").ok(),
            "paymentDate": r.try_get::<chrono::DateTime<chrono::Utc>, _>("payment_date").ok(),
            "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
            "verifiedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("verified_at").ok().flatten(),
            "verificationNotes": r.try_get::<Option<String>, _>("verification_notes").ok().flatten(),
            "receivingAccountId": r.try_get::<Option<Uuid>, _>("receiving_account_id").ok().flatten(),
            "receivingAccountLabel": r.try_get::<Option<String>, _>("receiving_account_label").ok().flatten(),
            "clarificationReason": r.try_get::<Option<String>, _>("clarification_reason").ok().flatten(),
            "status": p_status,
            "isDuplicateFlagged": r.try_get::<bool, _>("is_duplicate_flagged").unwrap_or(false),
            "earliestHoldExpiresAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("earliest_hold_expires_at").ok().flatten(),
            "customer": {
                "fullName": r.try_get::<String, _>("full_name").ok(),
                "mobile": r.try_get::<String, _>("mobile").ok(),
                "email": r.try_get::<Option<String>, _>("email").ok().flatten(),
            },
            "proofs": proofs,
            "allocations": allocations
        }));
    }

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn list_seasons(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let rows = sqlx::query(
        r#"
        SELECT s.id, s.code, s.name, s.name_hi, s.financial_year, s.status::text,
               s.dispatch_status::text, s.booking_opens_at, s.booking_closes_at,
               s.final_payment_opens_at, s.final_payment_deadline,
               s.expected_dispatch_start, s.expected_dispatch_end,
               s.auto_open_booking, s.auto_close_booking, s.public_announcement_en,
               (SELECT COUNT(*) FROM bookings b WHERE b.season_id = s.id)::bigint AS booking_count
        FROM seasons s
        ORDER BY s.booking_opens_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "code": r.try_get::<String, _>("code").ok(),
                "name": r.try_get::<String, _>("name").ok(),
                "nameHi": r.try_get::<String, _>("name_hi").ok(),
                "financialYear": r.try_get::<String, _>("financial_year").ok(),
                "status": r.try_get::<String, _>("status").ok(),
                "dispatchStatus": r.try_get::<String, _>("dispatch_status").ok(),
                "bookingOpensAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("booking_opens_at").ok(),
                "bookingClosesAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("booking_closes_at").ok(),
                "finalPaymentOpensAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("final_payment_opens_at").ok().flatten(),
                "finalPaymentDeadline": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("final_payment_deadline").ok().flatten(),
                "expectedDispatchStart": r.try_get::<chrono::DateTime<chrono::Utc>, _>("expected_dispatch_start").ok(),
                "expectedDispatchEnd": r.try_get::<chrono::DateTime<chrono::Utc>, _>("expected_dispatch_end").ok(),
                "autoOpenBooking": r.try_get::<bool, _>("auto_open_booking").unwrap_or(false),
                "autoCloseBooking": r.try_get::<bool, _>("auto_close_booking").unwrap_or(false),
                "publicAnnouncementEn": r.try_get::<Option<String>, _>("public_announcement_en").ok().flatten(),
                "_count": { "bookings": r.try_get::<i64, _>("booking_count").unwrap_or(0) }
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonWindowReq {
    pub action: String,
}

pub async fn transition_season_window(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(season_id): Path<Uuid>,
    Json(req): Json<SeasonWindowReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let next_status = match req.action.as_str() {
        "OPEN" | "REOPEN" => "OPEN",
        "PAUSE" => "PAUSED",
        "CLOSE" => "CLOSED",
        "ARCHIVE" => "ARCHIVED",
        _ => return Err(AppError::bad_request("INVALID_ACTION", "Unsupported season action.")),
    };

    if next_status == "OPEN" {
        let report = compute_season_readiness(&state.pool, season_id).await?;
        if !report["ready"].as_bool().unwrap_or(false) {
            return Err(AppError::conflict(
                "SEASON_NOT_LAUNCH_READY",
                "Launch readiness check failed: verify seasonal prices, QC-passed lot-backed stock, active policy, payment account, and season dates before opening.",
            ));
        }
    }

    sqlx::query(r#"UPDATE seasons SET status = $1::"SeasonStatus", updated_at = NOW() WHERE id = $2"#)
        .bind(next_status)
        .bind(season_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(json!({ "ok": true, "data": { "status": next_status } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonDispatchReq {
    pub dispatch_status: String,
}

pub async fn transition_season_dispatch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(season_id): Path<Uuid>,
    Json(req): Json<SeasonDispatchReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let next = match req.dispatch_status.as_str() {
        "NOT_STARTED" | "PREPARATION" | "OPEN" | "PAUSED" | "COMPLETED" => req.dispatch_status.as_str(),
        _ => return Err(AppError::bad_request("INVALID_STATUS", "Invalid dispatch status.")),
    };

    sqlx::query(r#"UPDATE seasons SET dispatch_status = $1::"DispatchOperationalStatus", updated_at = NOW() WHERE id = $2"#)
        .bind(next)
        .bind(season_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(json!({ "ok": true, "data": { "dispatchStatus": next } })))
}

pub async fn list_inventory(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:view")?;

    let inv_sql = format!(
        r#"
        SELECT ib.id, ib.season_id, ib.plant_variety_id, ib.nursery_location_id,
               ib.projected_qty, ib.physical_qty,
               ({qc}) AS lot_qc_passed_ready_qty,
               ({pending}) AS lot_pending_qc_qty,
               ({assigned}) AS lot_assigned_open_qty,
               ib.damaged_qty, ib.rejected_qty, ib.mortality_qty,
               ib.safety_buffer_qty, ib.bookable_future_qty,
               ib.reserved_qty, ib.allocated_qty, ib.dispatched_qty,
               pv.name AS variety_name, pv.variety_code, s.name AS season_name, nl.name AS nursery_name
        FROM inventory_balances ib
        JOIN plant_varieties pv ON pv.id = ib.plant_variety_id
        JOIN seasons s ON s.id = ib.season_id
        JOIN nursery_locations nl ON nl.id = ib.nursery_location_id
        WHERE pv.is_active = true
        ORDER BY pv.name ASC
        "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        pending = crate::stock::LOT_PENDING_QC_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );
    let rows = sqlx::query(&inv_sql)
        .fetch_all(&state.pool)
        .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let lot_qc_passed_ready = r.try_get::<i32, _>("lot_qc_passed_ready_qty").unwrap_or(0);
            let lot_pending_qc = r.try_get::<i32, _>("lot_pending_qc_qty").unwrap_or(0);
            let lot_assigned_open = r.try_get::<i32, _>("lot_assigned_open_qty").unwrap_or(0);
            let qa = lot_qc_passed_ready + lot_assigned_open;
            let sb = r.try_get::<i32, _>("safety_buffer_qty").unwrap_or(0);
            let res = r.try_get::<i32, _>("reserved_qty").unwrap_or(0);
            let alloc = r.try_get::<i32, _>("allocated_qty").unwrap_or(0);
            let future = r.try_get::<i32, _>("bookable_future_qty").unwrap_or(0);
            let ready_sellable = crate::stock::compute_ready_sellable_qty(lot_qc_passed_ready, lot_assigned_open, sb, res, alloc);
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "seasonId": r.try_get::<Uuid, _>("season_id").ok(),
                "plantVarietyId": r.try_get::<Uuid, _>("plant_variety_id").ok(),
                "nurseryLocationId": r.try_get::<Uuid, _>("nursery_location_id").ok(),
                "projectedQty": r.try_get::<i32, _>("projected_qty").unwrap_or(0),
                "physicalQty": r.try_get::<i32, _>("physical_qty").unwrap_or(0),
                "qualityApprovedQty": qa,
                "pendingQcQty": lot_pending_qc,
                "lotBackedReadyQty": lot_qc_passed_ready,
                "damagedQty": r.try_get::<i32, _>("damaged_qty").unwrap_or(0),
                "rejectedQty": r.try_get::<i32, _>("rejected_qty").unwrap_or(0),
                "mortalityQty": r.try_get::<i32, _>("mortality_qty").unwrap_or(0),
                "safetyBufferQty": sb,
                "bookableFutureQty": future,
                "readySellableQty": ready_sellable,
                "reservedQty": res,
                "allocatedQty": alloc,
                "dispatchedQty": r.try_get::<i32, _>("dispatched_qty").unwrap_or(0),
                "plantVariety": {
                    "id": r.try_get::<Uuid, _>("plant_variety_id").ok(),
                    "name": r.try_get::<String, _>("variety_name").ok(),
                    "varietyCode": r.try_get::<String, _>("variety_code").ok(),
                },
                "season": { "id": r.try_get::<Uuid, _>("season_id").ok(), "name": r.try_get::<String, _>("season_name").ok() },
                "nurseryLocation": { "id": r.try_get::<Uuid, _>("nursery_location_id").ok(), "name": r.try_get::<String, _>("nursery_name").ok() },
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn list_customers(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("customer:view")?;

    let rows = sqlx::query(
        r#"
        SELECT c.id, c.public_reference, c.full_name, c.mobile, c.category::text,
               (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id)::bigint AS booking_count
        FROM customers c
        WHERE c.is_archived = false
        ORDER BY c.created_at DESC
        LIMIT 100
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "publicReference": r.try_get::<String, _>("public_reference").ok(),
                "fullName": r.try_get::<String, _>("full_name").ok(),
                "mobile": r.try_get::<String, _>("mobile").ok(),
                "category": r.try_get::<String, _>("category").ok(),
                "_count": { "bookings": r.try_get::<i64, _>("booking_count").unwrap_or(0) }
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn list_refunds(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("refund:view")?;

    let rows = sqlx::query(
        r#"
        SELECT rr.id, rr.public_reference, rr.booking_id, rr.status::text, rr.requested_amount_paise,
               rr.approved_amount_paise, rr.reason, rr.decision_reason, rr.payout_reference, rr.payout_reason,
               rr.decided_at, rr.paid_out_at, rr.created_at,
               b.public_reference AS booking_ref, b.total_paise, b.booking_status::text,
               c.full_name AS customer_name, c.mobile AS customer_mobile,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS stock_to_release,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise,
               COALESCE((
                   SELECT SUM(p.claimed_amount_paise)
                   FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
               ), 0)::bigint AS pending_credits_paise
        FROM refund_requests rr
        JOIN bookings b ON b.id = rr.booking_id
        JOIN customers c ON c.id = b.customer_id
        ORDER BY rr.created_at DESC
        LIMIT 100
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "publicReference": r.try_get::<String, _>("public_reference").ok(),
                "bookingId": r.try_get::<Uuid, _>("booking_id").ok(),
                "status": r.try_get::<String, _>("status").ok(),
                "requestedAmountPaise": r.try_get::<i64, _>("requested_amount_paise").unwrap_or(0).to_string(),
                "approvedAmountPaise": r.try_get::<Option<i64>, _>("approved_amount_paise").ok().flatten().map(|v| v.to_string()),
                "reason": r.try_get::<String, _>("reason").ok(),
                "decisionReason": r.try_get::<Option<String>, _>("decision_reason").ok().flatten(),
                "payoutReference": r.try_get::<Option<String>, _>("payout_reference").ok().flatten(),
                "payoutReason": r.try_get::<Option<String>, _>("payout_reason").ok().flatten(),
                "decidedAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("decided_at").ok().flatten(),
                "paidOutAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("paid_out_at").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                "netVerifiedPaise": r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0).to_string(),
                "pendingCreditsPaise": r.try_get::<i64, _>("pending_credits_paise").unwrap_or(0).max(0).to_string(),
                "stockToRelease": r.try_get::<i64, _>("stock_to_release").unwrap_or(0),
                "booking": {
                    "id": r.try_get::<Uuid, _>("booking_id").ok(),
                    "publicReference": r.try_get::<String, _>("booking_ref").ok(),
                    "totalPaise": r.try_get::<i64, _>("total_paise").unwrap_or(0).to_string(),
                    "bookingStatus": r.try_get::<String, _>("booking_status").ok(),
                    "customer": {
                        "fullName": r.try_get::<String, _>("customer_name").ok(),
                        "mobile": r.try_get::<String, _>("customer_mobile").ok()
                    }
                }
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn analytics_varieties(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("analytics:view")?;

    let rows = sqlx::query(
        r#"
        SELECT bi.variety_name_snapshot AS variety, COALESCE(SUM(bi.quantity), 0)::bigint AS total_plants
        FROM booking_items bi
        JOIN bookings b ON b.id = bi.booking_id
        WHERE b.booking_status NOT IN ('CANCELLED', 'EXPIRED')
        GROUP BY bi.variety_name_snapshot
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "variety": r.try_get::<String, _>("variety").ok(),
                "totalPlants": r.try_get::<i64, _>("total_plants").unwrap_or(0),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReasonReq {
    pub reason: String,
}

pub async fn reject_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payment_id): Path<Uuid>,
    Json(req): Json<ReasonReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:verify")?;

    let mut tx = state.pool.begin().await?;
    let status: String = sqlx::query_scalar("SELECT status::text FROM payments WHERE id = $1 FOR UPDATE")
        .bind(payment_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("PAYMENT_NOT_FOUND", "Payment not found."))?;
    assert_individual_payment_transition(&status, "REJECTED")?;

    sqlx::query(
        "UPDATE payments SET status = 'REJECTED', verified_by = $1, verified_at = NOW(), verification_notes = $2, updated_at = NOW() WHERE id = $3",
    )
    .bind(auth.user_id.to_string())
    .bind(req.reason.trim())
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        UPDATE bookings SET booking_status = 'AWAITING_ADVANCE', updated_at = NOW()
        WHERE id IN (SELECT booking_id FROM payment_allocations WHERE payment_id = $1)
          AND booking_status = 'ADVANCE_UNDER_REVIEW'
        "#,
    )
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "status": "REJECTED" } })))
}

pub async fn request_clarification(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payment_id): Path<Uuid>,
    Json(req): Json<ReasonReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:verify")?;
    let reason = req.reason.trim();
    if reason.is_empty() {
        return Err(AppError::bad_request("REASON_REQUIRED", "Clarification reason is required."));
    }

    let mut tx = state.pool.begin().await?;
    let status: String = sqlx::query_scalar("SELECT status::text FROM payments WHERE id = $1 FOR UPDATE")
        .bind(payment_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("PAYMENT_NOT_FOUND", "Payment not found."))?;
    assert_individual_payment_transition(&status, "NEEDS_CLARIFICATION")?;

    sqlx::query(
        "UPDATE payments SET status = 'NEEDS_CLARIFICATION', clarification_reason = $1, verification_notes = $1, verified_by = $2, updated_at = NOW() WHERE id = $3",
    )
    .bind(reason)
    .bind(auth.user_id.to_string())
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'PAYMENT_CLARIFICATION_REQUESTED', 'PAYMENT', $4, $5, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(payment_id.to_string())
    .bind(json!({ "reason": reason }))
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "status": "NEEDS_CLARIFICATION" } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordBookingPaymentReq {
    pub payment_method: String,
    pub amount_paise: Value,
    pub transaction_reference: String,
    pub payment_date: String,
    pub receiving_account_id: Option<Uuid>,
    pub receiving_account_label: Option<String>,
    pub notes: Option<String>,
}

pub async fn record_booking_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
    Json(req): Json<RecordBookingPaymentReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:verify")?;

    let amount_paise: i64 = match &req.amount_paise {
        Value::Number(n) => n.as_i64().unwrap_or(0),
        Value::String(s) => s.parse::<i64>().unwrap_or(0),
        _ => 0,
    };
    if amount_paise <= 0 {
        return Err(AppError::bad_request("INVALID_AMOUNT", "Received amount must be positive."));
    }
    let tx_ref = req.transaction_reference.trim();
    let norm_ref = crate::crypto::normalize_transaction_reference(tx_ref);
    if norm_ref.len() < 4 {
        return Err(AppError::bad_request("INVALID_REFERENCE", "Valid UTR / bank / receipt reference is required."));
    }

    let pay_date = chrono::NaiveDate::parse_from_str(&req.payment_date[..10.min(req.payment_date.len())], "%Y-%m-%d")
        .map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc())
        .unwrap_or_else(|_| Utc::now());

    let method = match req.payment_method.as_str() {
        "BANK_TRANSFER" => "BANK_TRANSFER",
        "NEFT_RTGS_IMPS" => "NEFT_RTGS_IMPS",
        "CASH_AT_NURSERY" => "CASH_AT_NURSERY",
        _ => "UPI",
    };

    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&norm_ref)
        .execute(&mut *tx)
        .await?;

    let existing_ref = sqlx::query(
        "SELECT id, public_reference, status::text FROM payments WHERE normalized_transaction_reference = $1 AND status IN ('VERIFIED', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION') LIMIT 1",
    )
    .bind(&norm_ref)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(ex) = existing_ref {
        let ex_status: String = ex.try_get("status")?;
        let ex_ref: String = ex.try_get("public_reference")?;
        if ex_status == "VERIFIED" {
            return Err(AppError::conflict(
                "DUPLICATE_VERIFIED_UTR",
                format!("This transaction reference has already been verified on payment {ex_ref}."),
            ));
        }
        return Err(AppError::conflict(
            "PENDING_PROOF_EXISTS_FOR_UTR",
            format!("A customer payment proof ({ex_ref}) with this transaction reference is already pending review. Approve or reject that proof in the Payment Verification Queue instead of recording a separate manual receipt."),
        ));
    }

    let b_row = sqlx::query(
        "SELECT public_reference, customer_id, season_id, booking_status::text, total_paise, required_advance_paise, delivery_preference::text, delivery_charge_status, delivery_charge_paise FROM bookings WHERE id = $1 FOR UPDATE",
    )
    .bind(booking_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let public_ref: String = b_row.try_get("public_reference")?;
    let customer_id: Uuid = b_row.try_get("customer_id")?;
    let season_id: Uuid = b_row.try_get("season_id")?;
    let mut b_status: String = b_row.try_get("booking_status")?;
    let total_paise: i64 = b_row.try_get("total_paise")?;
    let req_adv: i64 = b_row.try_get("required_advance_paise")?;
    let deliv_pref: String = b_row.try_get("delivery_preference")?;
    let deliv_status: String = b_row
        .try_get::<Option<String>, _>("delivery_charge_status")
        .ok()
        .flatten()
        .unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let deliv_charge: Option<i64> = b_row.try_get("delivery_charge_paise").ok().flatten();

    if b_status == "CANCELLED" {
        return Err(AppError::conflict("BOOKING_CANCELLED", "Cannot record payment on a cancelled booking."));
    }
    if b_status == "EXPIRED" {
        let items = sqlx::query("SELECT plant_variety_id, quantity, variety_name_snapshot FROM booking_items WHERE booking_id = $1")
            .bind(booking_id)
            .fetch_all(&mut *tx)
            .await?;
        for it in items {
            let vid: Uuid = it.try_get("plant_variety_id")?;
            let qty: i32 = it.try_get("quantity")?;
            let vname: String = it.try_get("variety_name_snapshot")?;
            let avail_sql = format!(
                "SELECT COALESCE(SUM(GREATEST(0, ({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib WHERE ib.season_id = $1 AND ib.plant_variety_id = $2",
                qc = crate::stock::LOT_QC_PASSED_READY_SQL,
                assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL
            );
            let avail: i64 = sqlx::query_scalar(&avail_sql)
                .bind(season_id)
                .bind(vid)
                .fetch_one(&mut *tx)
                .await?;
            if avail < i64::from(qty) {
                return Err(AppError::conflict(
                    "EXPIRED_HOLD_NO_STOCK",
                    format!("Hold expired and {vname} no longer has {qty} plants available ({avail} left)."),
                ));
            }
        }
        assert_booking_transition("EXPIRED", "AWAITING_ADVANCE")?;
        b_status = "AWAITING_ADVANCE".to_string();
    }

    let pay_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO payments (
            id, public_reference, customer_id, payment_method, claimed_amount_paise, verified_amount_paise,
            currency, transaction_reference, normalized_transaction_reference, payment_date,
            status, submitted_by, verified_by, verified_at, verification_notes,
            receiving_account_id, receiving_account_label, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4::"PaymentMethod", $5, $5, 'INR', $6, $7, $8, 'VERIFIED', $9, $9, NOW(), $10, $11, $12, NOW(), NOW())
        "#,
    )
    .bind(pay_id)
    .bind(generate_public_ref("KGN-PAY"))
    .bind(customer_id)
    .bind(method)
    .bind(amount_paise)
    .bind(tx_ref)
    .bind(&norm_ref)
    .bind(pay_date)
    .bind(auth.user_id.to_string())
    .bind(&req.notes)
    .bind(req.receiving_account_id)
    .bind(&req.receiving_account_label)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO payment_allocations (id, payment_id, booking_id, allocated_paise, created_at) VALUES ($1, $2, $3, $4, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(pay_id)
    .bind(booking_id)
    .bind(amount_paise)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO financial_ledger_entries (id, booking_id, payment_id, entry_type, amount_paise, currency, source_reference, recorded_by, recorded_at)
        VALUES ($1, $2, $3, 'VERIFIED_RECEIPT', $4, 'INR', $5, $6, NOW())
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(booking_id)
    .bind(pay_id)
    .bind(amount_paise)
    .bind(tx_ref)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    let ledger = sqlx::query("SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1")
        .bind(booking_id)
        .fetch_all(&mut *tx)
        .await?;
    let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
    for l in ledger {
        let et: String = l.try_get("entry_type")?;
        let amt: i64 = l.try_get("amount_paise")?;
        match et.as_str() {
            "VERIFIED_RECEIPT" => r_sum += amt,
            "REFUND_COMPLETED" => ref_sum += amt,
            "PAYMENT_REVERSAL" => rev_sum += amt,
            _ => {}
        }
    }
    let net = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
    let new_pay_status = derive_payment_status(total_paise, req_adv, net).as_str();

    let mut next_b_status = b_status.clone();
    if net > 0 && req_adv > 0 && net >= req_adv && (b_status == "AWAITING_ADVANCE" || b_status == "ADVANCE_UNDER_REVIEW") {
        assert_booking_transition(&b_status, "CONFIRMED")?;
        next_b_status = "CONFIRMED".to_string();
        sqlx::query("UPDATE bookings SET confirmed_at = COALESCE(confirmed_at, NOW()) WHERE id = $1")
            .bind(booking_id)
            .execute(&mut *tx)
            .await?;
    }

    sqlx::query(
        r#"
        UPDATE bookings
        SET booking_status = $1::"BookingStatus",
            payment_status = $2::"PaymentStatus",
            operational_hold_reason = CASE
                WHEN operational_hold_reason IN ('PAYMENT_REVERSED_REVIEW_REQUIRED', 'PAYMENT_REVERSED_AFTER_HANDOVER') AND $4 >= $5 THEN NULL
                ELSE operational_hold_reason
            END,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $3
        "#,
    )
    .bind(&next_b_status)
    .bind(new_pay_status)
    .bind(booking_id)
    .bind(net)
    .bind(req_adv)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'DIRECT_PAYMENT_RECORDED', 'BOOKING', $4, $5, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(booking_id.to_string())
    .bind(json!({ "paymentId": pay_id, "amountPaise": amount_paise, "newBookingStatus": next_b_status, "newPaymentStatus": new_pay_status }))
    .execute(&mut *tx)
    .await?;

    sync_booking_documents_tx(
        &mut tx,
        booking_id,
        net,
        total_paise,
        req_adv,
        &auth.user_id.to_string(),
        None,
    )
    .await?;

    let has_active_invoice: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM booking_documents WHERE booking_id = $1 AND document_type = 'PERMANENT_INVOICE' AND status = 'ACTIVE')",
    )
    .bind(booking_id)
    .fetch_one(&mut *tx)
    .await?;

    let enqueue_email = crate::payment_emails::enqueue_payment_verification_email_tx(
        &mut tx,
        &state.config,
        &crate::payment_emails::EnqueuePaymentEmailInput {
            payment_id: pay_id,
            booking_id,
            public_reference: public_ref,
            just_credited_paise: amount_paise,
            net_verified_paise: net,
            total_paise,
            required_advance_paise: req_adv,
            delivery_preference: deliv_pref,
            delivery_charge_status: deliv_status,
            delivery_charge_paise: deliv_charge,
            has_active_invoice,
        },
    )
    .await?;

    tx.commit().await?;
    if enqueue_email {
        let pool_bg = state.pool.clone();
        let cfg_bg = state.config.clone();
        tokio::spawn(async move {
            crate::payment_emails::process_pending_payment_emails(&pool_bg, &cfg_bg).await;
        });
    }
    Ok(Json(json!({ "ok": true, "data": { "id": pay_id, "netVerifiedPaise": net.to_string(), "bookingStatus": next_b_status, "paymentStatus": new_pay_status } })))
}

pub async fn reverse_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payment_id): Path<Uuid>,
    Json(req): Json<ReasonReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:reverse")?;

    let mut tx = state.pool.begin().await?;
    let p_row = sqlx::query(
        "SELECT status::text, transaction_reference, verified_amount_paise FROM payments WHERE id = $1 FOR UPDATE",
    )
    .bind(payment_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("PAYMENT_NOT_FOUND", "Payment not found."))?;

    let status: String = p_row.try_get("status")?;
    let tx_ref: String = p_row.try_get("transaction_reference")?;
    let rev_amt: i64 = p_row.try_get::<Option<i64>, _>("verified_amount_paise")?.unwrap_or(0);
    assert_individual_payment_transition(&status, "REVERSED")?;

    sqlx::query(
        "UPDATE payments SET status = 'REVERSED', verification_notes = $1, updated_at = NOW() WHERE id = $2",
    )
    .bind(req.reason.trim())
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    let allocs = sqlx::query("SELECT booking_id, allocated_paise FROM payment_allocations WHERE payment_id = $1")
        .bind(payment_id)
        .fetch_all(&mut *tx)
        .await?;

    for a in allocs {
        let booking_id: Uuid = a.try_get("booking_id")?;
        let amt: i64 = a.try_get("allocated_paise")?;
        let reversal_amount = if amt > 0 { amt } else { rev_amt };

        sqlx::query(
            r#"
            INSERT INTO financial_ledger_entries (id, booking_id, payment_id, entry_type, amount_paise, currency, source_reference, recorded_by, recorded_at)
            VALUES ($1, $2, $3, 'PAYMENT_REVERSAL', $4, 'INR', $5, $6, NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(booking_id)
        .bind(payment_id)
        .bind(reversal_amount)
        .bind(&tx_ref)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;

        let b_row = sqlx::query(
            "SELECT booking_status::text, fulfilment_status::text, total_paise, required_advance_paise FROM bookings WHERE id = $1 FOR UPDATE",
        )
        .bind(booking_id)
        .fetch_one(&mut *tx)
        .await?;
        let b_status: String = b_row.try_get("booking_status")?;
        let f_status: String = b_row.try_get("fulfilment_status")?;
        let total_paise: i64 = b_row.try_get("total_paise")?;
        let req_adv: i64 = b_row.try_get("required_advance_paise")?;

        let ledger = sqlx::query("SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1")
            .bind(booking_id)
            .fetch_all(&mut *tx)
            .await?;
        let (mut r_sum, mut ref_sum, mut rev_sum) = (0_i64, 0_i64, 0_i64);
        for l in ledger {
            let et: String = l.try_get("entry_type")?;
            let lamt: i64 = l.try_get("amount_paise")?;
            match et.as_str() {
                "VERIFIED_RECEIPT" => r_sum += lamt,
                "REFUND_COMPLETED" => ref_sum += lamt,
                "PAYMENT_REVERSAL" => rev_sum += lamt,
                _ => {}
            }
        }
        let net = calculate_net_verified_paise(r_sum, ref_sum, rev_sum);
        let new_pay_status = derive_payment_status(total_paise, req_adv, net).as_str();
        let already_handed_over = matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED");

        sync_booking_documents_tx(
            &mut tx,
            booking_id,
            net,
            total_paise,
            req_adv,
            &auth.user_id.to_string(),
            Some(req.reason.trim()),
        )
        .await?;

        if already_handed_over {
            sqlx::query(
                r#"
                UPDATE bookings
                SET payment_status = $1::"PaymentStatus",
                    operational_hold_reason = 'PAYMENT_REVERSED_AFTER_HANDOVER',
                    version = version + 1,
                    updated_at = NOW()
                WHERE id = $2
                "#,
            )
            .bind(new_pay_status)
            .bind(booking_id)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'PAYMENT_REVERSED_AFTER_HANDOVER', 'BOOKING', $4, $5, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(auth.user_id.to_string())
            .bind(auth.roles.join(","))
            .bind(booking_id.to_string())
            .bind(json!({ "fulfilmentStatus": f_status, "newPaymentStatus": new_pay_status, "netVerifiedPaise": net, "reason": req.reason.trim() }))
            .execute(&mut *tx)
            .await?;
        } else if b_status == "CONFIRMED" && net < req_adv {
            sqlx::query(
                r#"
                UPDATE bookings
                SET booking_status = 'AWAITING_ADVANCE'::"BookingStatus",
                    payment_status = $1::"PaymentStatus",
                    confirmed_at = NULL,
                    operational_hold_reason = 'PAYMENT_REVERSED_REVIEW_REQUIRED',
                    version = version + 1,
                    updated_at = NOW()
                WHERE id = $2
                "#,
            )
            .bind(new_pay_status)
            .bind(booking_id)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                r#"
                INSERT INTO booking_status_events (id, booking_id, machine, previous_status, new_status, actor_id, reason, created_at)
                VALUES ($1, $2, 'BOOKING', 'CONFIRMED', 'AWAITING_ADVANCE', $3, $4, NOW())
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(booking_id)
            .bind(auth.user_id.to_string())
            .bind(format!("Payment reversed ({}); net verified below 10% advance.", req.reason.trim()))
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'PAYMENT_REVERSED', 'BOOKING', $4, $5, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(auth.user_id.to_string())
            .bind(auth.roles.join(","))
            .bind(booking_id.to_string())
            .bind(json!({ "oldBookingStatus": b_status, "newBookingStatus": "AWAITING_ADVANCE", "newPaymentStatus": new_pay_status, "holdReason": "PAYMENT_REVERSED_REVIEW_REQUIRED" }))
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                r#"UPDATE bookings SET payment_status = $1::"PaymentStatus", version = version + 1, updated_at = NOW() WHERE id = $2"#,
            )
            .bind(new_pay_status)
            .bind(booking_id)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "status": "REVERSED" } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSeasonReq {
    pub code: String,
    pub name: String,
    pub name_hi: String,
    pub financial_year: String,
    pub booking_opens_at: chrono::DateTime<chrono::Utc>,
    pub booking_closes_at: chrono::DateTime<chrono::Utc>,
    pub final_payment_opens_at: Option<chrono::DateTime<chrono::Utc>>,
    pub final_payment_deadline: Option<chrono::DateTime<chrono::Utc>>,
    pub expected_dispatch_start: chrono::DateTime<chrono::Utc>,
    pub expected_dispatch_end: chrono::DateTime<chrono::Utc>,
    pub auto_open_booking: Option<bool>,
    pub auto_close_booking: Option<bool>,
    pub public_announcement_en: Option<String>,
}

pub async fn create_season(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateSeasonReq>,
) -> Result<(axum::http::StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let sid = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO seasons (
            id, code, name, name_hi, financial_year, status, dispatch_status,
            booking_opens_at, booking_closes_at, auto_open_booking, auto_close_booking,
            final_payment_opens_at, final_payment_deadline, expected_dispatch_start, expected_dispatch_end,
            public_announcement_en, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, 'DRAFT', 'NOT_STARTED', $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), NOW())
        "#,
    )
    .bind(sid)
    .bind(req.code.trim().to_uppercase())
    .bind(req.name.trim())
    .bind(req.name_hi.trim())
    .bind(req.financial_year.trim())
    .bind(req.booking_opens_at)
    .bind(req.booking_closes_at)
    .bind(req.auto_open_booking.unwrap_or(false))
    .bind(req.auto_close_booking.unwrap_or(false))
    .bind(req.final_payment_opens_at)
    .bind(req.final_payment_deadline)
    .bind(req.expected_dispatch_start)
    .bind(req.expected_dispatch_end)
    .bind(&req.public_announcement_en)
    .execute(&state.pool)
    .await?;

    Ok((axum::http::StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": sid } }))))
}

pub async fn request_final_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(season_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:view")?;

    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM bookings WHERE season_id = $1 AND booking_status = 'CONFIRMED' AND payment_status IN ('ADVANCE_PAID', 'PARTIALLY_PAID', 'ADVANCE_PARTIALLY_PAID')",
    )
    .bind(season_id)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(json!({ "ok": true, "data": { "bookingsNotified": count } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryAdjustReq {
    pub inventory_balance_id: Uuid,
    pub adjustment_type: String,
    pub quantity: i32,
    pub reason: Option<String>,
}

pub async fn adjust_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<InventoryAdjustReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;
    if req.quantity <= 0 {
        return Err(AppError::bad_request("INVALID_QUANTITY", "Quantity must be positive."));
    }

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT season_id, plant_variety_id, nursery_location_id, quality_approved_qty, bookable_future_qty, reserved_qty, allocated_qty FROM inventory_balances WHERE id = $1 FOR UPDATE",
    )
    .bind(req.inventory_balance_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("INVENTORY_NOT_FOUND", "Inventory balance not found."))?;

    let season_id: Uuid = row.try_get("season_id")?;
    let plant_variety_id: Uuid = row.try_get("plant_variety_id")?;
    let nursery_location_id: Uuid = row.try_get("nursery_location_id")?;

    let lot_metrics = crate::stock::compute_lot_stock_metrics_tx(&mut tx, season_id, plant_variety_id, nursery_location_id).await?;
    let quality_approved = lot_metrics.effective_qc_approved_qty;
    let bookable_future: i32 = row.try_get("bookable_future_qty")?;
    let reserved: i32 = row.try_get("reserved_qty")?;
    let allocated: i32 = row.try_get("allocated_qty")?;

    match req.adjustment_type.as_str() {
        "ADD_PHYSICAL" => {
            // Receiving plants increases physical_qty and creates a PENDING_QC lot.
            // Only recorded QC inspection may increase QC-approved / sellable stock.
            sqlx::query("UPDATE inventory_balances SET physical_qty = physical_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                .bind(req.quantity)
                .bind(req.inventory_balance_id)
                .execute(&mut *tx)
                .await?;

            let lot_id = Uuid::new_v4();
            let lot_code = generate_public_ref("LOT");
            let lot_note = req.reason.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Added via Add Stock (awaiting QC inspection)");
            sqlx::query(
                r#"
                INSERT INTO inventory_lots (
                    id, lot_code, season_id, plant_variety_id, nursery_location_id,
                    initial_qty, available_qty, qc_status, readiness_type,
                    notes, received_by, created_at, updated_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, $6, 'PENDING_QC', 'READY_NOW', $7, $8, NOW(), NOW())
                "#,
            )
            .bind(lot_id)
            .bind(&lot_code)
            .bind(season_id)
            .bind(plant_variety_id)
            .bind(nursery_location_id)
            .bind(req.quantity)
            .bind(lot_note)
            .bind(auth.user_id.to_string())
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, to_location_id, reason, actor_id, created_at) VALUES ($1, $2, 'RECEIVE', $3, 0, $3, $4, $5, $6, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(lot_id)
            .bind(req.quantity)
            .bind(nursery_location_id)
            .bind(lot_note)
            .bind(auth.user_id.to_string())
            .execute(&mut *tx)
            .await?;
        }
        other => {
            // Deduct loss from matching lots (PENDING_QC / QC_HOLD first if available, then QC_PASSED if needed),
            // ensuring QC-approved stock never drops below reserved + allocated commitments.
            let total_lot_avail: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(available_qty), 0)::bigint FROM inventory_lots WHERE season_id = $1 AND plant_variety_id = $2 AND nursery_location_id = $3 AND available_qty > 0",
            )
            .bind(season_id)
            .bind(plant_variety_id)
            .bind(nursery_location_id)
            .fetch_one(&mut *tx)
            .await?;

            let mut remaining_to_deduct = req.quantity;
            let mut qc_passed_deducted = 0_i32;

            if total_lot_avail > 0 {
                let candidate_lots = sqlx::query(
                    r#"
                    SELECT id, available_qty, qc_status
                    FROM inventory_lots
                    WHERE season_id = $1 AND plant_variety_id = $2 AND nursery_location_id = $3 AND available_qty > 0
                    ORDER BY CASE qc_status WHEN 'PENDING_QC' THEN 0 WHEN 'QC_HOLD' THEN 1 WHEN 'QC_PASSED' THEN 2 ELSE 3 END, created_at ASC
                    FOR UPDATE
                    "#,
                )
                .bind(season_id)
                .bind(plant_variety_id)
                .bind(nursery_location_id)
                .fetch_all(&mut *tx)
                .await?;

                for cl in candidate_lots {
                    if remaining_to_deduct <= 0 {
                        break;
                    }
                    let cl_id: Uuid = cl.try_get("id")?;
                    let cl_avail: i32 = cl.try_get("available_qty")?;
                    let cl_qc: String = cl.try_get("qc_status")?;
                    let take = remaining_to_deduct.min(cl_avail);
                    if cl_qc == "QC_PASSED" {
                        qc_passed_deducted += take;
                    }
                    let next_avail = cl_avail - take;
                    sqlx::query("UPDATE inventory_lots SET available_qty = $1, updated_at = NOW() WHERE id = $2")
                        .bind(next_avail)
                        .bind(cl_id)
                        .execute(&mut *tx)
                        .await?;
                    sqlx::query(
                        "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, reason, actor_id, created_at) VALUES ($1, $2, 'ADJUST', $3, $4, $5, $6, $7, NOW())",
                    )
                    .bind(Uuid::new_v4())
                    .bind(cl_id)
                    .bind(-take)
                    .bind(cl_avail)
                    .bind(next_avail)
                    .bind(req.reason.as_deref().unwrap_or(other))
                    .bind(auth.user_id.to_string())
                    .execute(&mut *tx)
                    .await?;
                    remaining_to_deduct -= take;
                }
            }

            if (quality_approved - qc_passed_deducted + bookable_future) < (reserved + allocated) {
                return Err(AppError::conflict(
                    "OVERBOOKING_PREVENTED",
                    format!(
                        "Cannot reduce quality-approved stock below already reserved + allocated plants ({}).",
                        reserved + allocated
                    ),
                ));
            }

            match other {
                "MORTALITY" => {
                    sqlx::query("UPDATE inventory_balances SET physical_qty = GREATEST(0, physical_qty - $1), mortality_qty = mortality_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                        .bind(req.quantity)
                        .bind(req.inventory_balance_id)
                        .execute(&mut *tx)
                        .await?;
                }
                "QUALITY_REJECT" => {
                    sqlx::query("UPDATE inventory_balances SET physical_qty = GREATEST(0, physical_qty - $1), rejected_qty = rejected_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                        .bind(req.quantity)
                        .bind(req.inventory_balance_id)
                        .execute(&mut *tx)
                        .await?;
                }
                _ => {
                    sqlx::query("UPDATE inventory_balances SET physical_qty = GREATEST(0, physical_qty - $1), damaged_qty = damaged_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                        .bind(req.quantity)
                        .bind(req.inventory_balance_id)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
    }

    crate::stock::sync_balance_qc_from_lots_tx(&mut tx, season_id, plant_variety_id, nursery_location_id).await?;

    let note = req.reason.clone().unwrap_or_else(|| req.adjustment_type.clone());
    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, reason, created_at) VALUES ($1, $2, $3, 'INVENTORY_ADJUSTED', 'INVENTORY_BALANCE', $4, $5, $6, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(req.inventory_balance_id.to_string())
    .bind(json!({ "adjustmentType": req.adjustment_type, "quantity": req.quantity }))
    .bind(&note)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "adjusted": true } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryEditReq {
    pub physical_qty: i32,
    pub quality_approved_qty: i32,
    pub damaged_qty: Option<i32>,
    pub rejected_qty: Option<i32>,
    pub mortality_qty: Option<i32>,
    pub safety_buffer_qty: Option<i32>,
    pub bookable_future_qty: Option<i32>,
    pub reason: Option<String>,
}

pub async fn update_inventory_balance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<InventoryEditReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    let damaged = req.damaged_qty.unwrap_or(0);
    let rejected = req.rejected_qty.unwrap_or(0);
    let mortality = req.mortality_qty.unwrap_or(0);
    let safety_buffer = req.safety_buffer_qty.unwrap_or(0);
    let bookable_future = req.bookable_future_qty.unwrap_or(0);

    if req.physical_qty < 0
        || req.quality_approved_qty < 0
        || damaged < 0
        || rejected < 0
        || mortality < 0
        || safety_buffer < 0
        || bookable_future < 0
    {
        return Err(AppError::bad_request("INVALID_QUANTITY", "Inventory quantities cannot be negative."));
    }

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT season_id, plant_variety_id, nursery_location_id, reserved_qty, allocated_qty FROM inventory_balances WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("INVENTORY_NOT_FOUND", "Inventory balance not found."))?;

    let season_id: Uuid = row.try_get("season_id")?;
    let plant_variety_id: Uuid = row.try_get("plant_variety_id")?;
    let nursery_location_id: Uuid = row.try_get("nursery_location_id")?;
    let reserved: i32 = row.try_get("reserved_qty")?;
    let allocated: i32 = row.try_get("allocated_qty")?;
    let lot_metrics = crate::stock::compute_lot_stock_metrics_tx(&mut tx, season_id, plant_variety_id, nursery_location_id).await?;
    let effective_qc = lot_metrics.effective_qc_approved_qty;
    let committed = reserved + allocated;

    if (effective_qc + bookable_future) < committed {
        return Err(AppError::conflict(
            "OVERBOOKING_PREVENTED",
            format!(
                "Lot-backed QC Approved + Bookable Future ({}) cannot be less than already Reserved + Allocated ({committed}).",
                effective_qc + bookable_future
            ),
        ));
    }

    sqlx::query(
        r#"
        UPDATE inventory_balances
        SET physical_qty = $1,
            quality_approved_qty = $2,
            damaged_qty = $3,
            rejected_qty = $4,
            mortality_qty = $5,
            safety_buffer_qty = $6,
            bookable_future_qty = $7,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $8
        "#,
    )
    .bind(req.physical_qty)
    .bind(effective_qc)
    .bind(damaged)
    .bind(rejected)
    .bind(mortality)
    .bind(safety_buffer)
    .bind(bookable_future)
    .bind(id)
    .execute(&mut *tx)
    .await?;

    let reason_str = req.reason.unwrap_or_else(|| "Direct inventory balance edit".to_string());
    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, reason, created_at) VALUES ($1, $2, $3, 'INVENTORY_EDITED', 'INVENTORY_BALANCE', $4, $5, $6, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(id.to_string())
    .bind(json!({
        "physicalQty": req.physical_qty,
        "qualityApprovedQty": req.quality_approved_qty,
        "damagedQty": damaged,
        "rejectedQty": rejected,
        "mortalityQty": mortality,
        "safetyBufferQty": safety_buffer,
        "bookableFutureQty": bookable_future
    }))
    .bind(&reason_str)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
}

pub async fn mark_plants_ready(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dispatch:create")?;

    let row = sqlx::query("SELECT booking_status::text, fulfilment_status::text FROM bookings WHERE id = $1")
        .bind(booking_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;
    let b_status: String = row.try_get("booking_status")?;
    let f_status: String = row.try_get("fulfilment_status")?;
    if b_status != "CONFIRMED" {
        return Err(AppError::conflict("BOOKING_NOT_CONFIRMED", "Only confirmed bookings can be marked ready."));
    }
    let items_total_qty: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0)::bigint FROM booking_items WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_one(&state.pool)
    .await?;
    let assigned_qc_qty: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(bla.quantity), 0)::bigint FROM booking_lot_allocations bla JOIN inventory_lots il ON il.id = bla.lot_id WHERE bla.booking_id = $1 AND il.qc_status = 'QC_PASSED'",
    )
    .bind(booking_id)
    .fetch_one(&state.pool)
    .await?;
    if items_total_qty > 0 && assigned_qc_qty < items_total_qty {
        return Err(AppError::conflict(
            "QC_LOTS_NOT_ASSIGNED",
            "Choose QC-passed plant batches for all plants before marking them ready.",
        ));
    }
    assert_fulfilment_transition(&f_status, "READY")?;

    sqlx::query("UPDATE bookings SET fulfilment_status = 'READY', updated_at = NOW() WHERE id = $1")
        .bind(booking_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(json!({ "ok": true, "data": { "fulfilmentStatus": "READY" } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecideRefundReq {
    pub decision: String,
    pub decision_reason: String,
    pub approved_amount_paise: Option<Value>,
}

pub async fn decide_refund(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(refund_id): Path<Uuid>,
    Json(req): Json<DecideRefundReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("refund:approve")?;

    let reason = req.decision_reason.trim();
    if reason.is_empty() {
        return Err(AppError::bad_request("REASON_REQUIRED", "Decision reason is required."));
    }

    let next = if req.decision == "APPROVE" { "APPROVED" } else { "REJECTED" };
    let approved_amt: Option<i64> = req.approved_amount_paise.as_ref().and_then(|v| match v {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse::<i64>().ok(),
        _ => None,
    });

    sqlx::query(
        r#"
        UPDATE refund_requests
        SET status = $1::"RefundStatus",
            approved_amount_paise = CASE WHEN $1 = 'APPROVED' THEN COALESCE($2, requested_amount_paise) ELSE approved_amount_paise END,
            decision_reason = $3,
            decided_by = $4,
            decided_at = NOW(),
            updated_at = NOW()
        WHERE id = $5 AND status IN ('REQUESTED', 'UNDER_REVIEW')
        "#,
    )
    .bind(next)
    .bind(approved_amt)
    .bind(reason)
    .bind(auth.user_id.to_string())
    .bind(refund_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({ "ok": true, "data": { "status": next } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordRefundPayoutReq {
    pub payout_reference: String,
    pub payout_reason: String,
    pub payout_amount_paise: Option<Value>,
}

pub async fn record_refund_payout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(refund_id): Path<Uuid>,
    Json(req): Json<RecordRefundPayoutReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("refund:approve")?;

    let payout_ref = req.payout_reference.trim();
    let payout_reason = req.payout_reason.trim();
    if payout_ref.len() < 3 || payout_reason.is_empty() {
        return Err(AppError::bad_request(
            "PAYOUT_DETAILS_REQUIRED",
            "Payout reference and payout reason are both required.",
        ));
    }

    let mut tx = state.pool.begin().await?;
    let rr = sqlx::query(
        "SELECT booking_id, status::text, COALESCE(approved_amount_paise, requested_amount_paise) AS amt FROM refund_requests WHERE id = $1 FOR UPDATE",
    )
    .bind(refund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("REFUND_NOT_FOUND", "Refund request not found."))?;

    let st: String = rr.try_get("status")?;
    if st != "APPROVED" {
        return Err(AppError::conflict(
            "REFUND_NOT_APPROVED",
            "Refund must be APPROVED before recording payout.",
        ));
    }
    let booking_id: Uuid = rr.try_get("booking_id")?;
    let default_amt: i64 = rr.try_get("amt")?;
    let payout_amt: i64 = req
        .payout_amount_paise
        .as_ref()
        .and_then(|v| match v {
            Value::Number(n) => n.as_i64(),
            Value::String(s) => s.parse::<i64>().ok(),
            _ => None,
        })
        .unwrap_or(default_amt);

    sqlx::query(
        r#"
        UPDATE refund_requests
        SET status = 'COMPLETED'::"RefundStatus",
            payout_reference = $1,
            payout_reason = $2,
            paid_out_by = $3,
            paid_out_at = NOW(),
            updated_at = NOW()
        WHERE id = $4
        "#,
    )
    .bind(payout_ref)
    .bind(payout_reason)
    .bind(auth.user_id.to_string())
    .bind(refund_id)
    .execute(&mut *tx)
    .await?;

    if payout_amt > 0 {
        sqlx::query(
            r#"
            INSERT INTO financial_ledger_entries (id, booking_id, entry_type, amount_paise, currency, source_reference, recorded_by, recorded_at)
            VALUES ($1, $2, 'REFUND_COMPLETED', $3, 'INR', $4, $5, NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(booking_id)
        .bind(payout_amt)
        .bind(payout_ref)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"UPDATE bookings SET booking_status = 'CANCELLED'::"BookingStatus", cancelled_at = COALESCE(cancelled_at, NOW()), updated_at = NOW() WHERE id = $1"#,
    )
    .bind(booking_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, reason, created_at) VALUES ($1, $2, $3, 'REFUND_PAID_OUT', 'REFUND_REQUEST', $4, $5, $6, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(refund_id.to_string())
    .bind(json!({ "bookingId": booking_id, "payoutReference": payout_ref, "payoutAmountPaise": payout_amt }))
    .bind(payout_reason)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "status": "COMPLETED" } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogQuery {
    pub actor: Option<String>,
    pub action: Option<String>,
    pub q: Option<String>,
}

pub async fn list_audit_logs(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<AuditLogQuery>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("audit:view")?;

    let actor = params.actor.unwrap_or_default().trim().to_string();
    let action = params.action.unwrap_or_default().trim().to_string();
    let q = params.q.unwrap_or_default().trim().to_string();
    let actor_like = format!("%{actor}%");
    let action_like = format!("%{action}%");
    let q_like = format!("%{q}%");

    let rows = sqlx::query(
        r#"
        SELECT id, actor_id, actor_role, action, entity_type, entity_id, previous_values AS old_values, new_values, reason, created_at
        FROM audit_logs
        WHERE ($1 = '' OR actor_id ILIKE $2 OR actor_role ILIKE $2)
          AND ($3 = '' OR action ILIKE $4)
          AND ($5 = '' OR entity_id ILIKE $6 OR reason ILIKE $6)
        ORDER BY created_at DESC
        LIMIT 150
        "#,
    )
    .bind(&actor)
    .bind(&actor_like)
    .bind(&action)
    .bind(&action_like)
    .bind(&q)
    .bind(&q_like)
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "actorId": r.try_get::<Option<String>, _>("actor_id").ok().flatten(),
                "actorRole": r.try_get::<String, _>("actor_role").ok(),
                "action": r.try_get::<String, _>("action").ok(),
                "entityType": r.try_get::<String, _>("entity_type").ok(),
                "entityId": r.try_get::<Option<String>, _>("entity_id").ok().flatten(),
                "oldValues": r.try_get::<Option<Value>, _>("old_values").ok().flatten(),
                "newValues": r.try_get::<Option<Value>, _>("new_values").ok().flatten(),
                "reason": r.try_get::<Option<String>, _>("reason").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanySettingsReq {
    pub legal_name: String,
    pub brand_name: String,
    pub email: String,
    pub phone: String,
    pub address: String,
    pub gstin: Option<String>,
    pub logo_url: Option<String>,
    pub support_phone: Option<String>,
    pub support_email: Option<String>,
    pub support_hours_ist: Option<String>,
    pub grievance_officer_name: Option<String>,
    pub grievance_contact: Option<String>,
}

pub async fn update_company_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CompanySettingsReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let clean_logo = req.logo_url.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty());
    if let Some(logo) = clean_logo {
        let valid_scheme = logo.starts_with("https://")
            || logo.starts_with("http://")
            || logo.starts_with('/')
            || logo.starts_with("data:image/png;base64,")
            || logo.starts_with("data:image/jpeg;base64,")
            || logo.starts_with("data:image/webp;base64,")
            || logo.starts_with("data:image/svg+xml;base64,");
        if !valid_scheme || logo.len() > 700_000 {
            return Err(AppError::bad_request(
                "INVALID_LOGO_URL",
                "Logo must be a valid https:// URL, relative /path, or base64 image under 500 KB.",
            ));
        }
    }

    let support_phone = req.support_phone.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let support_email = req.support_email.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let support_hours_ist = req.support_hours_ist.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let grievance_officer_name = req.grievance_officer_name.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let grievance_contact = req.grievance_contact.as_deref().map(str::trim).filter(|s| !s.is_empty());

    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM company_profiles LIMIT 1")
        .fetch_optional(&state.pool)
        .await?;

    if let Some(id) = existing {
        sqlx::query(
            r#"
            UPDATE company_profiles
            SET legal_name = $1, brand_name = $2, email = $3, phone = $4, address = $5, gstin = $6, logo_url = $7,
                support_phone = $8, support_email = $9, support_hours_ist = $10, grievance_officer_name = $11, grievance_contact = $12,
                is_configured = true, updated_at = NOW()
            WHERE id = $13
            "#,
        )
        .bind(&req.legal_name)
        .bind(&req.brand_name)
        .bind(&req.email)
        .bind(&req.phone)
        .bind(&req.address)
        .bind(&req.gstin)
        .bind(clean_logo)
        .bind(support_phone)
        .bind(support_email)
        .bind(support_hours_ist)
        .bind(grievance_officer_name)
        .bind(grievance_contact)
        .bind(id)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO company_profiles (
                id, legal_name, brand_name, email, phone, address, gstin, logo_url,
                support_phone, support_email, support_hours_ist, grievance_officer_name, grievance_contact,
                is_configured, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true, NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(&req.legal_name)
        .bind(&req.brand_name)
        .bind(&req.email)
        .bind(&req.phone)
        .bind(&req.address)
        .bind(&req.gstin)
        .bind(clean_logo)
        .bind(support_phone)
        .bind(support_email)
        .bind(support_hours_ist)
        .bind(grievance_officer_name)
        .bind(grievance_contact)
        .execute(&state.pool)
        .await?;
    }

    let _ = sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'COMPANY_SUPPORT_SETTINGS_UPDATED', 'COMPANY_PROFILE', 'PRIMARY', $4, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(json!({
        "brandName": req.brand_name,
        "supportPhone": support_phone,
        "supportEmail": support_email,
        "supportHoursIst": support_hours_ist,
        "grievanceOfficerName": grievance_officer_name,
        "grievanceContact": grievance_contact,
        "logoUpdated": clean_logo.is_some(),
    }))
    .execute(&state.pool)
    .await;

    Ok(Json(json!({ "ok": true, "data": { "saved": true } })))
}

fn sanitize_csv_cell(s: &str) -> String {
    let escaped = if s.starts_with('=') || s.starts_with('+') || s.starts_with('-') || s.starts_with('@') {
        format!("'{s}")
    } else {
        s.to_string()
    };
    format!("\"{}\"", escaped.replace('"', "\"\""))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCsvQuery {
    pub season_id: Option<Uuid>,
    pub from: Option<String>,
    pub to: Option<String>,
}

pub async fn export_reports_csv(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<ExportCsvQuery>,
) -> Result<(HeaderMap, String), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("reports:export")?;

    let from_dt = params
        .from
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc());
    let to_dt = params
        .to
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(23, 59, 59))
        .map(|dt| dt.and_utc());

    let rows = sqlx::query(
        r#"
        SELECT b.public_reference, c.full_name, c.mobile, s.name AS season_name,
               b.booking_status::text, b.payment_status::text, b.fulfilment_status::text,
               b.total_paise,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND ($1::uuid IS NULL OR b.season_id = $1)
          AND ($2::timestamptz IS NULL OR b.created_at >= $2)
          AND ($3::timestamptz IS NULL OR b.created_at <= $3)
        ORDER BY b.created_at DESC
        LIMIT 5000
        "#,
    )
    .bind(params.season_id)
    .bind(from_dt)
    .bind(to_dt)
    .fetch_all(&state.pool)
    .await?;

    let range_label = format!(
        "Date Range: {} to {} | Season: {}",
        params.from.as_deref().filter(|s| !s.is_empty()).unwrap_or("All"),
        params.to.as_deref().filter(|s| !s.is_empty()).unwrap_or("All"),
        params.season_id.map(|id| id.to_string()).unwrap_or_else(|| "All".to_string())
    );
    let mut csv = format!("{}\n", sanitize_csv_cell(&range_label));
    csv.push_str("Booking Ref,Customer,Mobile,Season,Status,Payment Status,Fulfilment,Total Paise,Net Verified Paise,Remaining Paise\n");
    for r in rows {
        let total_p = r.try_get::<i64, _>("total_paise").unwrap_or(0);
        let net_p = r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
        let rem_p = total_p.saturating_sub(net_p).max(0);
        let line = [
            sanitize_csv_cell(&r.try_get::<String, _>("public_reference").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("full_name").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("mobile").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("season_name").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("booking_status").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("payment_status").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("fulfilment_status").unwrap_or_default()),
            total_p.to_string(),
            net_p.to_string(),
            rem_p.to_string(),
        ]
        .join(",");
        csv.push_str(&line);
        csv.push('\n');
    }

    let mut out_headers = HeaderMap::new();
    out_headers.insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    out_headers.insert(
        axum::http::header::CONTENT_DISPOSITION,
        axum::http::HeaderValue::from_static("attachment; filename=\"kgnuts-bookings-export.csv\""),
    );
    Ok((out_headers, csv))
}

pub async fn list_nursery_locations(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:view")?;

    let rows = sqlx::query(
        "SELECT id, code, name, district, state, address, is_active FROM nursery_locations ORDER BY name ASC",
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "code": r.try_get::<String, _>("code").ok(),
                "name": r.try_get::<String, _>("name").ok(),
                "district": r.try_get::<Option<String>, _>("district").ok().flatten(),
                "state": r.try_get::<Option<String>, _>("state").ok().flatten(),
                "address": r.try_get::<Option<String>, _>("address").ok().flatten(),
                "isActive": r.try_get::<bool, _>("is_active").unwrap_or(true),
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn list_inventory_lots(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:view")?;

    let rows = sqlx::query(
        r#"
        SELECT il.id, il.lot_code, il.season_id, il.plant_variety_id, il.nursery_location_id,
               il.initial_qty, il.available_qty, il.qc_status, il.readiness_type,
               il.expected_ready_date, il.notes, il.received_by, il.inspected_by, il.inspected_at, il.created_at,
               pv.name AS variety_name, pv.variety_code, s.name AS season_name, nl.name AS location_name
        FROM inventory_lots il
        JOIN plant_varieties pv ON pv.id = il.plant_variety_id
        JOIN seasons s ON s.id = il.season_id
        JOIN nursery_locations nl ON nl.id = il.nursery_location_id
        ORDER BY il.created_at DESC
        LIMIT 200
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "lotCode": r.try_get::<String, _>("lot_code").ok(),
                "seasonId": r.try_get::<Uuid, _>("season_id").ok(),
                "plantVarietyId": r.try_get::<Uuid, _>("plant_variety_id").ok(),
                "nurseryLocationId": r.try_get::<Uuid, _>("nursery_location_id").ok(),
                "initialQty": r.try_get::<i32, _>("initial_qty").unwrap_or(0),
                "availableQty": r.try_get::<i32, _>("available_qty").unwrap_or(0),
                "qcStatus": r.try_get::<String, _>("qc_status").ok(),
                "readinessType": r.try_get::<String, _>("readiness_type").ok(),
                "expectedReadyDate": r.try_get::<Option<chrono::DateTime<Utc>>, _>("expected_ready_date").ok().flatten(),
                "notes": r.try_get::<Option<String>, _>("notes").ok().flatten(),
                "receivedBy": r.try_get::<String, _>("received_by").ok(),
                "inspectedBy": r.try_get::<Option<String>, _>("inspected_by").ok().flatten(),
                "inspectedAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("inspected_at").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                "varietyName": r.try_get::<String, _>("variety_name").ok(),
                "varietyCode": r.try_get::<String, _>("variety_code").ok(),
                "seasonName": r.try_get::<String, _>("season_name").ok(),
                "locationName": r.try_get::<String, _>("location_name").ok(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiveLotReq {
    pub lot_code: Option<String>,
    pub season_id: Uuid,
    pub plant_variety_id: Uuid,
    pub nursery_location_id: Uuid,
    pub quantity: i32,
    pub qc_status: Option<String>,
    pub readiness_type: Option<String>,
    pub expected_ready_date: Option<String>,
    pub reason: Option<String>,
}

pub async fn receive_inventory_lot(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ReceiveLotReq>,
) -> Result<(axum::http::StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    if req.quantity <= 0 {
        return Err(AppError::bad_request("INVALID_QUANTITY", "Lot quantity must be positive."));
    }
    // Receiving plants always enters PENDING_QC (or QC_HOLD if specified);
    // only recorded inspection via Inspect Lot may approve quantities into QC_PASSED.
    let qc_status = match req.qc_status.as_deref() {
        Some("QC_HOLD") => "QC_HOLD",
        _ => "PENDING_QC",
    };
    let readiness_type = if req.readiness_type.as_deref() == Some("FUTURE_SEASON") {
        "FUTURE_SEASON"
    } else {
        "READY_NOW"
    };
    let lot_code = req
        .lot_code
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| generate_public_ref("LOT"));
    let exp_date = req
        .expected_ready_date
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc());
    let reason = req.reason.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Lot received at nursery");

    let mut tx = state.pool.begin().await?;
    let lot_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO inventory_lots (
            id, lot_code, season_id, plant_variety_id, nursery_location_id,
            initial_qty, available_qty, qc_status, readiness_type, expected_ready_date,
            notes, received_by, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, NOW(), NOW())
        "#,
    )
    .bind(lot_id)
    .bind(&lot_code)
    .bind(req.season_id)
    .bind(req.plant_variety_id)
    .bind(req.nursery_location_id)
    .bind(req.quantity)
    .bind(qc_status)
    .bind(readiness_type)
    .bind(exp_date)
    .bind(reason)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    // Sync inventory_balances (only physical_qty + future_qty; QC_PASSED is updated by inspect_inventory_lot)
    let fut_add = if readiness_type == "FUTURE_SEASON" { req.quantity } else { 0 };

    sqlx::query(
        r#"
        INSERT INTO inventory_balances (id, nursery_location_id, season_id, plant_variety_id, physical_qty, quality_approved_qty, bookable_future_qty, updated_at)
        VALUES ($1, $2, $3, $4, $5, 0, $6, NOW())
        ON CONFLICT (nursery_location_id, season_id, plant_variety_id) DO UPDATE
        SET physical_qty = inventory_balances.physical_qty + $5,
            bookable_future_qty = inventory_balances.bookable_future_qty + $6,
            version = inventory_balances.version + 1,
            updated_at = NOW()
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(req.nursery_location_id)
    .bind(req.season_id)
    .bind(req.plant_variety_id)
    .bind(req.quantity)
    .bind(fut_add)
    .execute(&mut *tx)
    .await?;

    crate::stock::sync_balance_qc_from_lots_tx(&mut tx, req.season_id, req.plant_variety_id, req.nursery_location_id).await?;

    sqlx::query(
        "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, to_location_id, reason, actor_id, created_at) VALUES ($1, $2, 'RECEIVE', $3, 0, $3, $4, $5, $6, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(lot_id)
    .bind(req.quantity)
    .bind(req.nursery_location_id)
    .bind(reason)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((axum::http::StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": lot_id, "lotCode": lot_code } }))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectLotReq {
    pub qc_status: String,
    pub reason: String,
    pub accepted_qty: Option<i32>,
}

pub async fn inspect_inventory_lot(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(lot_id): Path<Uuid>,
    Json(req): Json<InspectLotReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    let next_qc = match req.qc_status.as_str() {
        "QC_PASSED" | "QC_HOLD" | "REJECTED" => req.qc_status.as_str(),
        _ => return Err(AppError::bad_request("INVALID_QC_STATUS", "QC status must be QC_PASSED, QC_HOLD, or REJECTED.")),
    };
    let reason = req.reason.trim();
    if reason.is_empty() {
        return Err(AppError::bad_request("REASON_REQUIRED", "Inspection reason is required."));
    }

    let mut tx = state.pool.begin().await?;
    let lot = sqlx::query(
        "SELECT lot_code, season_id, plant_variety_id, nursery_location_id, available_qty, qc_status, readiness_type FROM inventory_lots WHERE id = $1 FOR UPDATE",
    )
    .bind(lot_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("LOT_NOT_FOUND", "Inventory lot not found."))?;

    let lot_code: String = lot.try_get("lot_code")?;
    let old_qc: String = lot.try_get("qc_status")?;
    let avail: i32 = lot.try_get("available_qty")?;
    let season_id: Uuid = lot.try_get("season_id")?;
    let variety_id: Uuid = lot.try_get("plant_variety_id")?;
    let location_id: Uuid = lot.try_get("nursery_location_id")?;
    let readiness: String = lot.try_get("readiness_type")?;

    if let Some(aq) = req.accepted_qty {
        if aq <= 0 || aq > avail {
            return Err(AppError::bad_request("INVALID_ACCEPTED_QTY", format!("Accepted quantity must be between 1 and {avail}.")));
        }
        if next_qc == "QC_PASSED" && aq < avail {
            let rem = avail - aq;
            sqlx::query(
                "UPDATE inventory_lots SET available_qty = $1, updated_at = NOW() WHERE id = $2",
            )
            .bind(rem)
            .bind(lot_id)
            .execute(&mut *tx)
            .await?;

            let child_id = Uuid::new_v4();
            let child_code = format!("{lot_code}-P{}", &child_id.to_string()[..4].to_uppercase());
            sqlx::query(
                r#"
                INSERT INTO inventory_lots (
                    id, lot_code, season_id, plant_variety_id, nursery_location_id,
                    initial_qty, available_qty, qc_status, readiness_type,
                    notes, received_by, inspected_by, inspected_at, created_at, updated_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, $6, 'QC_PASSED', $7, $8, $9, $9, NOW(), NOW(), NOW())
                "#,
            )
            .bind(child_id)
            .bind(&child_code)
            .bind(season_id)
            .bind(variety_id)
            .bind(location_id)
            .bind(aq)
            .bind(&readiness)
            .bind(reason)
            .bind(auth.user_id.to_string())
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, reason, actor_id, created_at) VALUES ($1, $2, 'QC_SPLIT', $3, $4, $5, $6, $7, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(lot_id)
            .bind(-aq)
            .bind(avail)
            .bind(rem)
            .bind(format!("Partial QC pass ({aq} -> {child_code}): {reason}"))
            .bind(auth.user_id.to_string())
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, reason, actor_id, created_at) VALUES ($1, $2, 'QC_INSPECT', $3, 0, $3, $4, $5, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(child_id)
            .bind(aq)
            .bind(format!("{old_qc} -> QC_PASSED (partial): {reason}"))
            .bind(auth.user_id.to_string())
            .execute(&mut *tx)
            .await?;

            crate::stock::sync_balance_qc_from_lots_tx(&mut tx, season_id, variety_id, location_id).await?;
            tx.commit().await?;
            return Ok(Json(json!({ "ok": true, "data": { "qcStatus": "QC_PASSED", "acceptedQty": aq, "childLotCode": child_code } })));
        }
    }

    sqlx::query(
        "UPDATE inventory_lots SET qc_status = $1, inspected_by = $2, inspected_at = NOW(), notes = $3, updated_at = NOW() WHERE id = $4",
    )
    .bind(next_qc)
    .bind(auth.user_id.to_string())
    .bind(reason)
    .bind(lot_id)
    .execute(&mut *tx)
    .await?;

    if readiness == "READY_NOW" && old_qc != next_qc && old_qc == "QC_PASSED" && next_qc == "REJECTED" {
        sqlx::query(
            "UPDATE inventory_balances SET rejected_qty = rejected_qty + $1, version = version + 1, updated_at = NOW() WHERE nursery_location_id = $2 AND season_id = $3 AND plant_variety_id = $4",
        )
        .bind(avail)
        .bind(location_id)
        .bind(season_id)
        .bind(variety_id)
        .execute(&mut *tx)
        .await?;
    }

    crate::stock::sync_balance_qc_from_lots_tx(&mut tx, season_id, variety_id, location_id).await?;

    sqlx::query(
        "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, reason, actor_id, created_at) VALUES ($1, $2, 'QC_INSPECT', 0, $3, $3, $4, $5, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(lot_id)
    .bind(avail)
    .bind(format!("{old_qc} -> {next_qc}: {reason}"))
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "qcStatus": next_qc } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferLotReq {
    pub to_location_id: Uuid,
    pub quantity: i32,
    pub reason: String,
}

pub async fn transfer_inventory_lot(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(lot_id): Path<Uuid>,
    Json(req): Json<TransferLotReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    if req.quantity <= 0 || req.reason.trim().is_empty() {
        return Err(AppError::bad_request("INVALID_TRANSFER", "Positive quantity and reason are required."));
    }

    let mut tx = state.pool.begin().await?;
    let lot = sqlx::query(
        "SELECT lot_code, season_id, plant_variety_id, nursery_location_id, available_qty, qc_status, readiness_type FROM inventory_lots WHERE id = $1 FOR UPDATE",
    )
    .bind(lot_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("LOT_NOT_FOUND", "Inventory lot not found."))?;

    let avail: i32 = lot.try_get("available_qty")?;
    let from_loc: Uuid = lot.try_get("nursery_location_id")?;
    let season_id: Uuid = lot.try_get("season_id")?;
    let variety_id: Uuid = lot.try_get("plant_variety_id")?;
    let qc_status: String = lot.try_get("qc_status")?;
    let readiness: String = lot.try_get("readiness_type")?;
    let lot_code: String = lot.try_get("lot_code")?;

    if from_loc == req.to_location_id {
        return Err(AppError::bad_request("SAME_LOCATION", "Destination location must differ from current location."));
    }
    if req.quantity > avail {
        return Err(AppError::conflict("INSUFFICIENT_LOT_QTY", format!("Only {avail} available in lot {lot_code}.")));
    }

    let new_avail = avail - req.quantity;
    sqlx::query("UPDATE inventory_lots SET available_qty = $1, updated_at = NOW() WHERE id = $2")
        .bind(new_avail)
        .bind(lot_id)
        .execute(&mut *tx)
        .await?;

    let dest_lot_id = Uuid::new_v4();
    let dest_lot_code = format!("{lot_code}-T{}", &dest_lot_id.to_string()[..4].to_uppercase());
    sqlx::query(
        r#"
        INSERT INTO inventory_lots (id, lot_code, season_id, plant_variety_id, nursery_location_id, initial_qty, available_qty, qc_status, readiness_type, notes, received_by, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, NOW(), NOW())
        "#,
    )
    .bind(dest_lot_id)
    .bind(&dest_lot_code)
    .bind(season_id)
    .bind(variety_id)
    .bind(req.to_location_id)
    .bind(req.quantity)
    .bind(&qc_status)
    .bind(&readiness)
    .bind(format!("Transferred from {lot_code}: {}", req.reason.trim()))
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    let qa_delta = if qc_status == "QC_PASSED" && readiness == "READY_NOW" { req.quantity } else { 0 };
    let fut_delta = if readiness == "FUTURE_SEASON" { req.quantity } else { 0 };

    sqlx::query(
        "UPDATE inventory_balances SET physical_qty = GREATEST(0, physical_qty - $1), quality_approved_qty = GREATEST(0, quality_approved_qty - $2), bookable_future_qty = GREATEST(0, bookable_future_qty - $3), version = version + 1, updated_at = NOW() WHERE nursery_location_id = $4 AND season_id = $5 AND plant_variety_id = $6",
    )
    .bind(req.quantity)
    .bind(qa_delta)
    .bind(fut_delta)
    .bind(from_loc)
    .bind(season_id)
    .bind(variety_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO inventory_balances (id, nursery_location_id, season_id, plant_variety_id, physical_qty, quality_approved_qty, bookable_future_qty, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (nursery_location_id, season_id, plant_variety_id) DO UPDATE
        SET physical_qty = inventory_balances.physical_qty + $5,
            quality_approved_qty = inventory_balances.quality_approved_qty + $6,
            bookable_future_qty = inventory_balances.bookable_future_qty + $7,
            version = inventory_balances.version + 1,
            updated_at = NOW()
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(req.to_location_id)
    .bind(season_id)
    .bind(variety_id)
    .bind(req.quantity)
    .bind(qa_delta)
    .bind(fut_delta)
    .execute(&mut *tx)
    .await?;

    crate::stock::sync_balance_qc_from_lots_tx(&mut tx, season_id, variety_id, from_loc).await?;
    crate::stock::sync_balance_qc_from_lots_tx(&mut tx, season_id, variety_id, req.to_location_id).await?;

    sqlx::query(
        "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, from_location_id, to_location_id, reason, actor_id, created_at) VALUES ($1, $2, 'TRANSFER', $3, $4, $5, $6, $7, $8, $9, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(lot_id)
    .bind(-req.quantity)
    .bind(avail)
    .bind(new_avail)
    .bind(from_loc)
    .bind(req.to_location_id)
    .bind(req.reason.trim())
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "transferredLotId": dest_lot_id, "lotCode": dest_lot_code } })))
}

pub async fn list_lot_movements(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(lot_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:view")?;

    let rows = sqlx::query(
        r#"
        SELECT lm.id, lm.movement_type, lm.quantity_delta, lm.old_qty, lm.new_qty,
               lm.reason, lm.actor_id, lm.created_at,
               fl.name AS from_location, tl.name AS to_location
        FROM lot_movements lm
        LEFT JOIN nursery_locations fl ON fl.id = lm.from_location_id
        LEFT JOIN nursery_locations tl ON tl.id = lm.to_location_id
        WHERE lm.lot_id = $1
        ORDER BY lm.created_at DESC
        "#,
    )
    .bind(lot_id)
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "movementType": r.try_get::<String, _>("movement_type").ok(),
                "quantityDelta": r.try_get::<i32, _>("quantity_delta").unwrap_or(0),
                "oldQty": r.try_get::<i32, _>("old_qty").unwrap_or(0),
                "newQty": r.try_get::<i32, _>("new_qty").unwrap_or(0),
                "reason": r.try_get::<String, _>("reason").ok(),
                "actorId": r.try_get::<String, _>("actor_id").ok(),
                "fromLocation": r.try_get::<Option<String>, _>("from_location").ok().flatten(),
                "toLocation": r.try_get::<Option<String>, _>("to_location").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignBookingLotReq {
    pub lot_id: Uuid,
    pub quantity: i32,
    pub idempotency_key: Option<String>,
}

pub async fn assign_booking_lot(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
    Json(req): Json<AssignBookingLotReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dispatch:create")?;

    if req.quantity <= 0 {
        return Err(AppError::bad_request("INVALID_QUANTITY", "Quantity must be positive."));
    }
    let idem_key = req.idempotency_key.as_deref().map(str::trim).filter(|s| !s.is_empty());

    let mut tx = state.pool.begin().await?;

    // Serialize concurrent batch assignments for the same booking
    sqlx::query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE")
        .bind(booking_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    if let Some(ik) = idem_key {
        let existing: Option<(Uuid, i32)> = sqlx::query_as(
            "SELECT lot_id, quantity FROM booking_lot_allocations WHERE booking_id = $1 AND idempotency_key = $2 LIMIT 1",
        )
        .bind(booking_id)
        .bind(ik)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((ex_lot_id, ex_qty)) = existing {
            let ex_code: String = sqlx::query_scalar("SELECT lot_code FROM inventory_lots WHERE id = $1")
                .bind(ex_lot_id)
                .fetch_optional(&mut *tx)
                .await?
                .unwrap_or_default();
            tx.commit().await?;
            return Ok(Json(json!({
                "ok": true,
                "data": { "lotCode": ex_code, "assignedQty": ex_qty, "idempotentReplay": true }
            })));
        }
    }

    let lot = sqlx::query(
        "SELECT lot_code, available_qty, qc_status, plant_variety_id FROM inventory_lots WHERE id = $1 FOR UPDATE",
    )
    .bind(req.lot_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("LOT_NOT_FOUND", "Inventory lot not found."))?;

    let avail: i32 = lot.try_get("available_qty")?;
    let lot_code: String = lot.try_get("lot_code")?;
    let qc_status: String = lot.try_get("qc_status")?;
    let lot_variety_id: Uuid = lot.try_get("plant_variety_id")?;
    if qc_status == "REJECTED" {
        return Err(AppError::conflict("LOT_REJECTED", "Cannot assign a rejected lot."));
    }
    if qc_status != "QC_PASSED" {
        return Err(AppError::conflict("LOT_NOT_QC_PASSED", "Only QC_PASSED lots can be assigned to an order."));
    }
    if req.quantity > avail {
        return Err(AppError::conflict("INSUFFICIENT_LOT_QTY", format!("Lot {lot_code} only has {avail} plants available.")));
    }

    // Prevent retry / double-assignment from allocating more plants than the order requires
    let ordered_variety_qty: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0)::bigint FROM booking_items WHERE booking_id = $1 AND plant_variety_id = $2",
    )
    .bind(booking_id)
    .bind(lot_variety_id)
    .fetch_one(&mut *tx)
    .await?;
    if ordered_variety_qty <= 0 {
        return Err(AppError::bad_request(
            "VARIETY_NOT_IN_ORDER",
            "Selected lot variety is not part of this booking.",
        ));
    }
    let already_assigned_variety_qty: i64 = sqlx::query_scalar(
        r#"
        SELECT COALESCE(SUM(bla.quantity), 0)::bigint
        FROM booking_lot_allocations bla
        JOIN inventory_lots il ON il.id = bla.lot_id
        WHERE bla.booking_id = $1 AND il.plant_variety_id = $2
        "#,
    )
    .bind(booking_id)
    .bind(lot_variety_id)
    .fetch_one(&mut *tx)
    .await?;
    if already_assigned_variety_qty + i64::from(req.quantity) > ordered_variety_qty {
        return Err(AppError::conflict(
            "ALLOCATION_EXCEEDS_ORDER_QTY",
            format!(
                "Cannot assign {} plants: {} of {} ordered plants are already assigned to this booking.",
                req.quantity, already_assigned_variety_qty, ordered_variety_qty
            ),
        ));
    }

    let new_avail = avail - req.quantity;
    sqlx::query("UPDATE inventory_lots SET available_qty = $1, updated_at = NOW() WHERE id = $2")
        .bind(new_avail)
        .bind(req.lot_id)
        .execute(&mut *tx)
        .await?;

    sqlx::query(
        r#"
        INSERT INTO booking_lot_allocations (id, booking_id, lot_id, quantity, assigned_by, assigned_at, idempotency_key)
        VALUES ($1, $2, $3, $4, $5, NOW(), $6)
        ON CONFLICT (booking_id, lot_id) DO UPDATE
        SET quantity = booking_lot_allocations.quantity + EXCLUDED.quantity,
            idempotency_key = COALESCE(EXCLUDED.idempotency_key, booking_lot_allocations.idempotency_key)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(booking_id)
    .bind(req.lot_id)
    .bind(req.quantity)
    .bind(auth.user_id.to_string())
    .bind(idem_key)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, booking_id, reason, actor_id, created_at) VALUES ($1, $2, 'ASSIGN', $3, $4, $5, $6, 'Assigned to booking', $7, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(req.lot_id)
    .bind(-req.quantity)
    .bind(avail)
    .bind(new_avail)
    .bind(booking_id)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "lotCode": lot_code, "assignedQty": req.quantity, "idempotentReplay": false } })))
}

pub async fn get_dispatch_pick_list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dispatch:create")?;

    let b = sqlx::query(
        r#"
        SELECT b.public_reference, b.delivery_preference::text, b.booking_status::text, b.payment_status::text, b.fulfilment_status::text,
               c.full_name, c.mobile, b.delivery_address_snapshot
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        WHERE b.id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let items = sqlx::query(
        "SELECT variety_name_snapshot, quantity FROM booking_items WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let lots = sqlx::query(
        r#"
        SELECT bla.quantity, il.lot_code, il.qc_status, nl.name AS location_name, pv.name AS variety_name
        FROM booking_lot_allocations bla
        JOIN inventory_lots il ON il.id = bla.lot_id
        JOIN nursery_locations nl ON nl.id = il.nursery_location_id
        JOIN plant_varieties pv ON pv.id = il.plant_variety_id
        WHERE bla.booking_id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "bookingId": booking_id,
            "publicReference": b.try_get::<String, _>("public_reference").ok(),
            "deliveryPreference": b.try_get::<String, _>("delivery_preference").ok(),
            "bookingStatus": b.try_get::<String, _>("booking_status").ok(),
            "paymentStatus": b.try_get::<String, _>("payment_status").ok(),
            "fulfilmentStatus": b.try_get::<String, _>("fulfilment_status").ok(),
            "customerName": b.try_get::<String, _>("full_name").ok(),
            "customerMobile": b.try_get::<String, _>("mobile").ok(),
            "deliveryAddress": b.try_get::<Value, _>("delivery_address_snapshot").ok(),
            "items": items.into_iter().map(|i| json!({
                "varietyName": i.try_get::<String, _>("variety_name_snapshot").ok(),
                "quantity": i.try_get::<i32, _>("quantity").unwrap_or(0),
            })).collect::<Vec<_>>(),
            "assignedLots": lots.into_iter().map(|l| json!({
                "lotCode": l.try_get::<String, _>("lot_code").ok(),
                "varietyName": l.try_get::<String, _>("variety_name").ok(),
                "locationName": l.try_get::<String, _>("location_name").ok(),
                "qcStatus": l.try_get::<String, _>("qc_status").ok(),
                "quantity": l.try_get::<i32, _>("quantity").unwrap_or(0),
            })).collect::<Vec<_>>()
        }
    })))
}

async fn compute_season_readiness(pool: &sqlx::PgPool, season_id: Uuid) -> Result<Value, AppError> {
    let priced_varieties: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM season_prices sp JOIN plant_varieties pv ON pv.id = sp.plant_variety_id WHERE sp.season_id = $1 AND sp.is_active = true AND sp.unit_price_paise > 0 AND pv.is_active = true",
    )
    .bind(season_id)
    .fetch_one(pool)
    .await?;

    let active_varieties: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM plant_varieties WHERE is_active = true")
        .fetch_one(pool)
        .await?;

    let lot_backed_stock: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(available_qty), 0)::bigint FROM inventory_lots WHERE season_id = $1 AND qc_status = 'QC_PASSED' AND readiness_type = 'READY_NOW' AND available_qty > 0",
    )
    .bind(season_id)
    .fetch_one(pool)
    .await?;

    let pending_qc_stock: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(available_qty), 0)::bigint FROM inventory_lots WHERE season_id = $1 AND qc_status = 'PENDING_QC' AND available_qty > 0",
    )
    .bind(season_id)
    .fetch_one(pool)
    .await?;

    let readiness_sellable_sql = format!(
        "SELECT COALESCE(SUM(GREATEST(0, ({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib JOIN plant_varieties pv ON pv.id = ib.plant_variety_id WHERE ib.season_id = $1 AND pv.is_active = true",
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );
    let sellable_stock: i64 = sqlx::query_scalar(&readiness_sellable_sql)
        .bind(season_id)
        .fetch_one(pool)
        .await?;

    let has_policy: bool = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM policy_versions WHERE is_current = true")
        .fetch_one(pool)
        .await?
        > 0;

    let has_payment_account: bool = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM payment_accounts WHERE is_active = true")
        .fetch_one(pool)
        .await?
        > 0;

    let dates_valid: bool = sqlx::query_scalar::<_, bool>(
        "SELECT COALESCE((booking_opens_at < booking_closes_at AND expected_dispatch_start <= expected_dispatch_end), false) FROM seasons WHERE id = $1",
    )
    .bind(season_id)
    .fetch_optional(pool)
    .await?
    .unwrap_or(false);

    let ready = priced_varieties > 0 && sellable_stock > 0 && has_policy && has_payment_account && dates_valid;
    Ok(json!({
        "ready": ready,
        "pricedVarieties": priced_varieties,
        "activeVarieties": active_varieties,
        "sellableStock": sellable_stock,
        "lotBackedStock": lot_backed_stock,
        "pendingQcStock": pending_qc_stock,
        "hasPolicy": has_policy,
        "hasPaymentAccount": has_payment_account,
        "datesValid": dates_valid
    }))
}

pub async fn season_launch_readiness(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(season_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let report = compute_season_readiness(&state.pool, season_id).await?;
    Ok(Json(json!({ "ok": true, "data": report })))
}

pub async fn request_final_payment_preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(season_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let eligible_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*) FROM bookings b
        WHERE b.season_id = $1 AND b.booking_status = 'CONFIRMED'
          AND b.payment_status IN ('ADVANCE_PAID', 'PARTIALLY_PAID', 'ADVANCE_PARTIALLY_PAID')
          AND NOT EXISTS (
              SELECT 1 FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
              WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
          )
        "#,
    )
    .bind(season_id)
    .fetch_one(&state.pool)
    .await?;

    let excluded_under_review: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*) FROM bookings b
        WHERE b.season_id = $1 AND b.booking_status = 'CONFIRMED'
          AND EXISTS (
              SELECT 1 FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
              WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
          )
        "#,
    )
    .bind(season_id)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "recipientCount": eligible_count,
            "excludedCount": excluded_under_review,
            "exclusionReason": "Bookings with proofs already under review are excluded",
            "channels": ["IN_APP", "EMAIL"],
            "sampleCopy": "Your advance is confirmed. Please complete the remaining balance before dispatch so we can clear your plants for handover."
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodaysWorkQuery {
    pub season_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub scope: Option<String>,
    pub q: Option<String>,
}

pub async fn todays_work(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<TodaysWorkQuery>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;

    let can_verify_payment = auth.has_permission("payment:verify");
    let can_view_payment = can_verify_payment || auth.has_permission("payment:view");
    let can_reverse_payment = auth.has_permission("payment:reverse");
    let can_manage_inventory = auth.has_permission("inventory:manage");
    let can_dispatch = auth.has_permission("dispatch:create");
    let can_view_bookings = auth.has_permission("booking:view");

    let q = params.q.unwrap_or_default().trim().to_string();
    let like = format!("%{q}%");
    let mine_only = params.scope.as_deref().unwrap_or("ALL").eq_ignore_ascii_case("MINE");
    let my_id = auth.user_id.to_string();

    let rows = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_status::text, b.payment_status::text,
               b.fulfilment_status::text, b.total_paise, b.required_advance_paise,
               b.operational_hold_reason, b.delivery_preference::text,
               b.delivery_charge_paise, b.delivery_charge_status,
               b.reservation_expires_at, b.assigned_staff_id, b.created_at,
               c.full_name, c.mobile,
               COALESCE((SELECT u.preferred_lang FROM customer_account_links cal JOIN users u ON u.id = cal.user_id WHERE cal.customer_id = c.id LIMIT 1), 'en') AS preferred_lang,
               s.id AS season_id, s.name AS season_name, s.dispatch_status::text AS season_dispatch_status,
               s.expected_dispatch_start,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS total_qty,
               (SELECT string_agg(bi.quantity::text || ' ' || bi.variety_name_snapshot, ', ') FROM booking_items bi WHERE bi.booking_id = b.id) AS variety_summary,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise,
               COALESCE((SELECT SUM(bla.quantity) FROM booking_lot_allocations bla WHERE bla.booking_id = b.id), 0)::bigint AS assigned_lot_qty,
               (
                   SELECT nl.name FROM booking_lot_allocations bla
                   JOIN inventory_lots il ON il.id = bla.lot_id
                   JOIN nursery_locations nl ON nl.id = il.nursery_location_id
                   WHERE bla.booking_id = b.id LIMIT 1
               ) AS lot_location_name,
               (
                   SELECT p.id FROM payment_allocations pa
                   JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
                   ORDER BY p.created_at ASC LIMIT 1
               ) AS pending_payment_id,
               (
                   SELECT p.status::text FROM payment_allocations pa
                   JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('REJECTED', 'REVERSED')
                   ORDER BY p.updated_at DESC LIMIT 1
               ) AS exception_payment_status,
               (
                   SELECT MAX(n.created_at) FROM notifications n
                   WHERE n.event_key = 'BALANCE_REQUEST'
                     AND (n.dedupe_key LIKE 'BALANCE_REQUEST:' || b.id::text || ':%' OR n.body LIKE '%' || b.public_reference || '%')
               ) AS last_balance_requested_at
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND b.booking_status NOT IN ('CANCELLED', 'COMPLETED')
          AND ($1::uuid IS NULL OR b.season_id = $1)
          AND ($2 = '' OR b.public_reference ILIKE $3 OR c.full_name ILIKE $3 OR (CASE WHEN $4 THEN c.mobile ILIKE $3 ELSE false END))
          AND (
              $5::uuid IS NULL
              OR EXISTS (
                  SELECT 1 FROM booking_lot_allocations bla
                  JOIN inventory_lots il ON il.id = bla.lot_id
                  WHERE bla.booking_id = b.id AND il.nursery_location_id = $5
              )
              OR NOT EXISTS (SELECT 1 FROM booking_lot_allocations bla WHERE bla.booking_id = b.id)
          )
        ORDER BY b.reservation_expires_at ASC, b.created_at ASC
        LIMIT 150
        "#,
    )
    .bind(params.season_id)
    .bind(&q)
    .bind(&like)
    .bind(can_view_bookings || can_verify_payment)
    .bind(params.location_id)
    .fetch_all(&state.pool)
    .await?;

    let now = Utc::now();
    let urgent_cutoff = now + chrono::Duration::hours(6);

    let mut tasks: Vec<Value> = Vec::new();
    let mut urgent_count = 0_i64;
    let mut payments_count = 0_i64;
    let mut balances_count = 0_i64;
    let mut prep_count = 0_i64;
    let mut handover_count = 0_i64;
    let mut exceptions_count = 0_i64;
    let mut upcoming_schedule: Vec<Value> = Vec::new();

    for r in rows {
        let booking_id: Uuid = r.try_get("id")?;
        let public_ref: String = r.try_get("public_reference")?;
        let b_status: String = r.try_get("booking_status")?;
        let p_status: String = r.try_get("payment_status")?;
        let f_status: String = r.try_get("fulfilment_status")?;
        let total_paise: i64 = r.try_get("total_paise")?;
        let req_adv: i64 = r.try_get("required_advance_paise")?;
        let net_verified: i64 = r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
        let outstanding = total_paise.saturating_sub(net_verified).max(0);
        let hold_reason: Option<String> = r.try_get("operational_hold_reason")?;
        let delivery_pref: String = r.try_get("delivery_preference")?;
        let deliv_charge_status: String = r.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string());
        let delivery_quote_pending = delivery_pref == "TRANSPORTER_DELIVERY"
            && matches!(deliv_charge_status.as_str(), "PENDING_QUOTE" | "NEEDS_REVIEW");
        let res_expires: chrono::DateTime<Utc> = r.try_get("reservation_expires_at")?;
        let assigned_staff: Option<String> = r.try_get("assigned_staff_id")?;
        let customer_name: String = r.try_get("full_name")?;
        let customer_lang: String = r.try_get::<Option<String>, _>("preferred_lang")?.unwrap_or_else(|| "en".to_string());
        let season_id: Uuid = r.try_get("season_id")?;
        let season_name: String = r.try_get("season_name")?;
        let season_disp: String = r.try_get("season_dispatch_status")?;
        let expected_disp: chrono::DateTime<Utc> = r.try_get("expected_dispatch_start")?;
        let total_qty: i64 = r.try_get("total_qty")?;
        let variety_summary: String = r.try_get::<Option<String>, _>("variety_summary")?.unwrap_or_else(|| format!("{total_qty} plants"));
        let assigned_lot_qty: i64 = r.try_get("assigned_lot_qty")?;
        let location_name: String = r.try_get::<Option<String>, _>("lot_location_name")?.unwrap_or_else(|| "Main Nursery".to_string());
        let pending_pay_id: Option<Uuid> = r.try_get("pending_payment_id")?;
        let exc_pay_status: Option<String> = r.try_get("exception_payment_status")?;
        let last_bal_req: Option<chrono::DateTime<Utc>> = r.try_get("last_balance_requested_at")?;

        if mine_only && assigned_staff.as_deref() != Some(&my_id) {
            continue;
        }

        let mut pending_pay_json = Value::Null;
        if can_view_payment {
            if let Some(pid) = pending_pay_id {
                if let Ok(Some(pr)) = sqlx::query(
                    "SELECT public_reference, payment_method::text, claimed_amount_paise, transaction_reference, status::text, created_at FROM payments WHERE id = $1",
                )
                .bind(pid)
                .fetch_optional(&state.pool)
                .await
                {
                    pending_pay_json = json!({
                        "id": pid,
                        "publicReference": pr.try_get::<String, _>("public_reference").ok(),
                        "paymentMethod": pr.try_get::<String, _>("payment_method").ok(),
                        "claimedAmountPaise": pr.try_get::<i64, _>("claimed_amount_paise").unwrap_or(0).to_string(),
                        "transactionReference": pr.try_get::<String, _>("transaction_reference").ok(),
                        "status": pr.try_get::<String, _>("status").ok(),
                        "createdAt": pr.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                    });
                }
            }
        }

        let is_hold_urgent = matches!(b_status.as_str(), "AWAITING_ADVANCE" | "ADVANCE_UNDER_REVIEW") && res_expires <= urgent_cutoff;
        let readiness_label = match f_status.as_str() {
            "READY" => "Plants ready",
            "DISPATCHED" => "Dispatched",
            "COLLECTED" => "Collected",
            _ if assigned_lot_qty > 0 => "Lot assigned · QC pending",
            _ => "Lot needed",
        };

        let make_base = |queue: &str, owner: &str, urgent: bool, action_code: &str, action_label: &str, blocker: Option<String>| {
            json!({
                "taskId": format!("{booking_id}:{queue}"),
                "queue": queue,
                "isUrgent": urgent,
                "bookingId": booking_id,
                "publicReference": public_ref,
                "customerName": customer_name,
                "customerLang": customer_lang,
                "varietySummary": variety_summary,
                "totalQuantity": total_qty,
                "totalPaise": total_paise.to_string(),
                "requiredAdvancePaise": req_adv.to_string(),
                "netVerifiedPaise": net_verified.to_string(),
                "outstandingPaise": outstanding.to_string(),
                "bookingStatus": b_status,
                "paymentStatus": p_status,
                "fulfilmentStatus": f_status,
                "operationalHoldReason": hold_reason,
                "deliveryPreference": delivery_pref,
                "seasonId": season_id,
                "seasonName": season_name,
                "locationName": location_name,
                "dueAt": if matches!(b_status.as_str(), "AWAITING_ADVANCE" | "ADVANCE_UNDER_REVIEW") { res_expires } else { expected_disp },
                "defaultOwner": owner,
                "assignedStaffId": assigned_staff,
                "assignedToMe": assigned_staff.as_deref() == Some(&my_id),
                "readinessLabel": readiness_label,
                "assignedLotQty": assigned_lot_qty,
                "blockerReason": blocker,
                "primaryAction": { "code": action_code, "label": action_label },
                "pendingPayment": pending_pay_json,
                "lastBalanceRequestedAt": last_bal_req,
            })
        };

        // 1. Exceptions
        let is_exception = hold_reason.is_some()
            || b_status == "EXPIRED"
            || exc_pay_status.as_deref() == Some("REVERSED")
            || exc_pay_status.as_deref() == Some("REJECTED");
        if is_exception {
            let reason_txt = hold_reason
                .clone()
                .or_else(|| if b_status == "EXPIRED" { Some("24h hold expired".to_string()) } else { None })
                .or_else(|| exc_pay_status.as_ref().map(|s| format!("Payment {s}")))
                .unwrap_or_else(|| "Requires operational review".to_string());
            exceptions_count += 1;
            if is_hold_urgent || hold_reason.is_some() {
                urgent_count += 1;
            }
            tasks.push(make_base(
                "EXCEPTIONS",
                "Payment Reviewer",
                true,
                "REVIEW_EXCEPTION",
                "Review exception",
                Some(reason_txt),
            ));
        }

        // 2. Payments to review
        if pending_pay_id.is_some() {
            payments_count += 1;
            if is_hold_urgent {
                urgent_count += 1;
            }
            tasks.push(make_base(
                "PAYMENTS_TO_REVIEW",
                "Payment Reviewer",
                is_hold_urgent,
                "REVIEW_PROOF",
                "Review proof",
                Some("Proof uploaded — verify against bank/UPI statement".to_string()),
            ));
        }

        // 3. Plant prep (parallel workstream for confirmed bookings not yet ready or needing delivery quote)
        if b_status == "CONFIRMED" && (matches!(f_status.as_str(), "NOT_STARTED" | "PREPARING") || delivery_quote_pending) {
            prep_count += 1;
            let (code, lbl, blocker) = if delivery_quote_pending {
                ("SET_DELIVERY_CHARGE", "Set delivery charge", Some("Delivery charge pending weight & destination quote".to_string()))
            } else if assigned_lot_qty <= 0 {
                ("ASSIGN_LOT", "Assign lot", None)
            } else {
                ("MARK_READY", "Mark plants ready", None)
            };
            tasks.push(make_base("PLANT_PREP", "Nursery Lead", false, code, lbl, blocker));
        }

        // 4. Balances to request (advance verified, delivery quoted if applicable, money due, plants ready, no unresolved proof)
        if b_status == "CONFIRMED"
            && net_verified >= req_adv
            && !delivery_quote_pending
            && outstanding > 0
            && f_status == "READY"
            && pending_pay_id.is_none()
        {
            balances_count += 1;
            let inr = outstanding / 100;
            let lbl = format!("Request ₹{inr} balance");
            tasks.push(make_base(
                "BALANCES_TO_REQUEST",
                "Payment Reviewer",
                false,
                "REQUEST_BALANCE",
                &lbl,
                Some(format!("₹{inr} due before handover")),
            ));
        }

        // 5. Ready for handover
        if b_status == "CONFIRMED"
            && !delivery_quote_pending
            && outstanding == 0
            && f_status == "READY"
            && hold_reason.is_none()
            && season_disp == "OPEN"
        {
            handover_count += 1;
            let lbl = if delivery_pref == "SELF_PICKUP" {
                "Record pickup"
            } else {
                "Record dispatch"
            };
            tasks.push(make_base(
                "READY_FOR_HANDOVER",
                "Dispatch Operator",
                false,
                "RECORD_HANDOVER",
                lbl,
                None,
            ));
            upcoming_schedule.push(json!({
                "bookingId": booking_id,
                "publicReference": public_ref,
                "customerName": customer_name,
                "varietySummary": variety_summary,
                "deliveryPreference": delivery_pref,
                "scheduledAt": expected_disp,
            }));
        }
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "lastUpdatedAt": now,
            "permissions": {
                "canVerifyPayment": can_verify_payment,
                "canViewPayment": can_view_payment,
                "canReversePayment": can_reverse_payment,
                "canManageInventory": can_manage_inventory,
                "canDispatch": can_dispatch,
                "canViewBookings": can_view_bookings
            },
            "counts": {
                "urgent": urgent_count,
                "paymentsToReview": payments_count,
                "balancesToRequest": balances_count,
                "plantPrep": prep_count,
                "readyForHandover": handover_count,
                "exceptions": exceptions_count
            },
            "tasks": tasks,
            "upcomingSchedule": upcoming_schedule.into_iter().take(6).collect::<Vec<_>>()
        }
    })))
}

pub async fn request_single_booking_balance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:view")?;

    let b = sqlx::query(
        r#"
        SELECT b.public_reference, b.total_paise, b.delivery_preference::text, b.delivery_charge_status,
               b.delivery_charge_paise,
               c.id AS customer_id, c.full_name,
               COALESCE((SELECT u.preferred_lang FROM customer_account_links cal JOIN users u ON u.id = cal.user_id WHERE cal.customer_id = c.id LIMIT 1), 'en') AS preferred_lang,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        WHERE b.id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let deliv_pref: String = b.try_get("delivery_preference")?;
    let deliv_status: String = b
        .try_get::<Option<String>, _>("delivery_charge_status")
        .ok()
        .flatten()
        .unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let deliv_charge: Option<i64> = b.try_get("delivery_charge_paise").ok().flatten();
    if crate::financial::is_delivery_quote_pending(&deliv_pref, &deliv_status, deliv_charge) {
        return Err(AppError::conflict(
            "DELIVERY_QUOTE_REQUIRED",
            "Delivery charge must be quoted before requesting final balance payment.",
        ));
    }

    let total_paise: i64 = b.try_get("total_paise")?;
    let net_verified: i64 = b.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
    let outstanding = total_paise.saturating_sub(net_verified).max(0);
    if outstanding <= 0 {
        return Err(AppError::conflict("NO_BALANCE_DUE", "This booking has no remaining balance due."));
    }

    let public_ref: String = b.try_get("public_reference")?;
    let customer_id: Uuid = b.try_get("customer_id")?;
    let lang: String = b.try_get::<Option<String>, _>("preferred_lang")?.unwrap_or_else(|| "en".to_string());
    let inr = outstanding / 100;

    let now = Utc::now();
    sqlx::query(
        r#"
        INSERT INTO notifications (id, recipient_id, event_key, channel, language, title, body, status, dedupe_key, created_at)
        VALUES ($1, $2, 'BALANCE_REQUEST', 'IN_APP', $3, $4, $5, 'DELIVERED', $6, $7)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(customer_id.to_string())
    .bind(&lang)
    .bind(format!("Balance due for {public_ref}"))
    .bind(format!("Please complete your remaining ₹{inr} balance for booking {public_ref} so we can release your plants."))
    .bind(format!("BALANCE_REQUEST:{booking_id}:{}", now.timestamp_millis()))
    .bind(now)
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({ "ok": true, "data": { "requestedAt": now, "amountPaise": outstanding.to_string() } })))
}

pub async fn assign_booking_to_me(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;

    sqlx::query("UPDATE bookings SET assigned_staff_id = $1, updated_at = NOW() WHERE id = $2")
        .bind(auth.user_id.to_string())
        .bind(booking_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(json!({ "ok": true, "data": { "assignedStaffId": auth.user_id.to_string() } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsSummaryQuery {
    pub season_id: Option<Uuid>,
    pub variety_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub source: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
}

pub async fn analytics_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<AnalyticsSummaryQuery>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;

    let can_view_financials = auth.has_permission("payment:view")
        || auth.has_permission("payment:verify")
        || auth.has_permission("reports:export");

    let source_filter = params.source.unwrap_or_default().trim().to_uppercase();
    let from_dt = params
        .from
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc());
    let to_dt = params
        .to
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d[..10.min(d.len())], "%Y-%m-%d").ok())
        .and_then(|d| d.and_hms_opt(23, 59, 59))
        .map(|dt| dt.and_utc());

    // 1. Booking cohort rows (filtered)
    let booking_rows = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_source::text, b.booking_status::text,
               b.payment_status::text, b.fulfilment_status::text, b.total_paise,
               b.required_advance_paise, b.operational_hold_reason, b.delivery_preference::text,
               b.created_at, s.final_payment_deadline, s.expected_dispatch_start, s.dispatch_status::text AS season_dispatch_status,
               c.full_name AS customer_name,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS total_qty,
               COALESCE((
                   SELECT SUM(CASE WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise ELSE 0 END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS receipts_paise,
               COALESCE((
                   SELECT SUM(CASE WHEN fle.entry_type = 'REFUND_COMPLETED' THEN fle.amount_paise ELSE 0 END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS refunds_paise,
               COALESCE((
                   SELECT SUM(CASE WHEN fle.entry_type = 'PAYMENT_REVERSAL' THEN fle.amount_paise ELSE 0 END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS reversals_paise,
               EXISTS(
                   SELECT 1 FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
               ) AS has_pending_proof
        FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        JOIN customers c ON c.id = b.customer_id
        WHERE b.is_archived = false
          AND ($1::uuid IS NULL OR b.season_id = $1)
          AND ($2 = '' OR $2 = 'ALL' OR b.booking_source::text = $2)
          AND ($3::timestamptz IS NULL OR b.created_at >= $3)
          AND ($4::timestamptz IS NULL OR b.created_at <= $4)
          AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM booking_items bi WHERE bi.booking_id = b.id AND bi.plant_variety_id = $5))
        ORDER BY b.created_at DESC
        "#,
    )
    .bind(params.season_id)
    .bind(&source_filter)
    .bind(from_dt)
    .bind(to_dt)
    .bind(params.variety_id)
    .fetch_all(&state.pool)
    .await?;

    let now = Utc::now();
    let in_7_days = now + chrono::Duration::days(7);

    let mut cash_in_paise = 0_i64;
    let mut refunds_out_paise = 0_i64;
    let mut reversals_paise = 0_i64;
    let mut confirmed_order_value_paise = 0_i64;
    let mut cancelled_order_value_paise = 0_i64;
    let mut balance_still_due_paise = 0_i64;
    let mut plants_confirmed = 0_i64;
    let mut handover_due_7d = 0_i64;

    let mut aging_not_requested = 0_i64;
    let mut aging_not_due = 0_i64;
    let mut aging_due_today = 0_i64;
    let mut aging_1_7 = 0_i64;
    let mut aging_8_30 = 0_i64;
    let mut aging_31_plus = 0_i64;
    let mut aging_no_due_date = 0_i64;

    let mut awaiting_advance_count = 0_i64;
    let mut proof_under_review_count = 0_i64;
    let mut under_10_pct_count = 0_i64;

    let mut cohort_reserved = 0_i64;
    let mut cohort_advance_verified = 0_i64;
    let mut cohort_fully_paid = 0_i64;
    let mut cohort_handed_over = 0_i64;

    let mut due_this_week = 0_i64;
    let mut ready_but_unpaid = 0_i64;
    let mut paid_but_not_ready = 0_i64;
    let mut authorized_to_load = 0_i64;
    let mut handed_over_pickup = 0_i64;
    let mut handed_over_transporter = 0_i64;
    let mut without_promise_date = 0_i64;

    let mut overdue_rows: Vec<Value> = Vec::new();
    let mut blocked_orders: Vec<Value> = Vec::new();

    #[derive(Default)]
    struct SourceAgg {
        valid_bookings: i64,
        confirmed_bookings: i64,
        fulfilled_plants: i64,
    }
    let mut source_map: std::collections::BTreeMap<String, SourceAgg> = std::collections::BTreeMap::new();

    for r in &booking_rows {
        let b_id: Uuid = r.try_get("id")?;
        let pub_ref: String = r.try_get("public_reference")?;
        let source: String = r.try_get("booking_source")?;
        let b_status: String = r.try_get("booking_status")?;
        let f_status: String = r.try_get("fulfilment_status")?;
        let total_paise: i64 = r.try_get("total_paise")?;
        let req_adv: i64 = r.try_get("required_advance_paise")?;
        let hold_reason: Option<String> = r.try_get("operational_hold_reason")?;
        let deliv_pref: String = r.try_get("delivery_preference")?;
        let deadline: Option<chrono::DateTime<Utc>> = r.try_get("final_payment_deadline")?;
        let disp_start: Option<chrono::DateTime<Utc>> = r.try_get("expected_dispatch_start").ok();
        let season_disp: String = r.try_get("season_dispatch_status")?;
        let cust_name: String = r.try_get("customer_name")?;
        let qty: i64 = r.try_get("total_qty")?;
        let rec: i64 = r.try_get("receipts_paise")?;
        let ref_p: i64 = r.try_get("refunds_paise")?;
        let rev_p: i64 = r.try_get("reversals_paise")?;
        let has_pending: bool = r.try_get("has_pending_proof")?;

        cash_in_paise += rec;
        refunds_out_paise += ref_p;
        reversals_paise += rev_p;

        let net_credited = calculate_net_verified_paise(rec, ref_p, rev_p);
        let due = total_paise.saturating_sub(net_credited).max(0);
        let is_truly_confirmed = (b_status == "CONFIRMED" || b_status == "COMPLETED") && (req_adv == 0 || net_credited >= req_adv);

        if b_status != "CANCELLED" && b_status != "EXPIRED" {
            cohort_reserved += 1;
            let sa = source_map.entry(source.clone()).or_default();
            sa.valid_bookings += 1;
            if is_truly_confirmed {
                sa.confirmed_bookings += 1;
            }
            if matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED") {
                sa.fulfilled_plants += qty;
            }
        }

        if b_status == "CANCELLED" {
            cancelled_order_value_paise += total_paise;
        } else if is_truly_confirmed {
            confirmed_order_value_paise += total_paise;
            plants_confirmed += qty;
            cohort_advance_verified += 1;
            if due == 0 {
                cohort_fully_paid += 1;
            }
            if matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED") {
                cohort_handed_over += 1;
            }

            if due > 0 && b_status == "CONFIRMED" {
                balance_still_due_paise += due;
                match deadline {
                    None => aging_no_due_date += due,
                    Some(dl) => {
                        let days_past = (now - dl).num_days();
                        if days_past < 0 {
                            if f_status == "READY" {
                                aging_not_due += due;
                            } else {
                                aging_not_requested += due;
                            }
                        } else if days_past == 0 {
                            aging_due_today += due;
                        } else if days_past <= 7 {
                            aging_1_7 += due;
                        } else if days_past <= 30 {
                            aging_8_30 += due;
                        } else {
                            aging_31_plus += due;
                        }
                        if days_past >= 0 {
                            overdue_rows.push(json!({
                                "bookingId": b_id,
                                "publicReference": pub_ref,
                                "customerName": cust_name,
                                "duePaise": due.to_string(),
                                "daysPastDue": days_past,
                            }));
                        }
                    }
                }
            }
        }

        if b_status == "AWAITING_ADVANCE" {
            awaiting_advance_count += 1;
        } else if b_status == "ADVANCE_UNDER_REVIEW" || has_pending {
            proof_under_review_count += 1;
        }
        if net_credited > 0 && net_credited < req_adv {
            under_10_pct_count += 1;
        }

        let is_handed_over = matches!(f_status.as_str(), "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED");
        if is_handed_over {
            if deliv_pref == "SELF_PICKUP" {
                handed_over_pickup += 1;
            } else {
                handed_over_transporter += 1;
            }
        } else if is_truly_confirmed && b_status == "CONFIRMED" {
            match disp_start {
                None => without_promise_date += 1,
                Some(ds) if ds <= in_7_days => {
                    handover_due_7d += 1;
                    due_this_week += 1;
                }
                _ => {}
            }
            if f_status == "READY" && due > 0 {
                ready_but_unpaid += 1;
            }
            if due == 0 && f_status != "READY" {
                paid_but_not_ready += 1;
            }
            if due == 0 && f_status == "READY" && hold_reason.is_none() && season_disp == "OPEN" {
                authorized_to_load += 1;
            } else {
                let mut blockers = Vec::new();
                if due > 0 { blockers.push("Balance due"); }
                if f_status != "READY" { blockers.push("Plants not ready"); }
                if hold_reason.is_some() { blockers.push("Operational hold"); }
                if season_disp != "OPEN" { blockers.push("Season dispatch paused"); }
                if !blockers.is_empty() {
                    blocked_orders.push(json!({
                        "bookingId": b_id,
                        "publicReference": pub_ref,
                        "customerName": cust_name,
                        "blockers": blockers,
                        "duePaise": due.to_string(),
                    }));
                }
            }
        }
    }

    // 2. Variety Demand & Stock by stable plant_variety_id
    let variety_rows = sqlx::query(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.variety_code, pv.is_active,
               COALESCE((
                   SELECT array_agg(DISTINCT r.old_slug) FROM plant_variety_slug_redirects r WHERE r.plant_variety_id = pv.id
               ), ARRAY[]::text[]) AS label_history,
               COALESCE((
                   SELECT SUM(bi.quantity) FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false
                     AND ($1::uuid IS NULL OR b.season_id = $1)
               ), 0)::bigint AS requested_units,
               COALESCE((
                   SELECT SUM(bi.quantity) FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false AND b.booking_status IN ('CONFIRMED', 'COMPLETED')
                     AND (
                         b.required_advance_paise = 0
                         OR GREATEST(0, COALESCE((
                             SELECT SUM(CASE
                                 WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                                 WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                                 ELSE 0
                             END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
                         ), 0)) >= b.required_advance_paise
                     )
                     AND ($1::uuid IS NULL OR b.season_id = $1)
               ), 0)::bigint AS confirmed_units,
               COALESCE((
                   SELECT SUM(bi.quantity) FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false
                     AND (
                         b.booking_status IN ('AWAITING_ADVANCE', 'ADVANCE_UNDER_REVIEW', 'EXPIRED')
                         OR (
                             b.booking_status = 'CONFIRMED'
                             AND b.required_advance_paise > 0
                             AND GREATEST(0, COALESCE((
                                 SELECT SUM(CASE
                                     WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                                     WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                                     ELSE 0
                                 END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
                             ), 0)) < b.required_advance_paise
                         )
                     )
                     AND ($1::uuid IS NULL OR b.season_id = $1)
               ), 0)::bigint AS unpaid_expired_units,
               COALESCE((
                   SELECT SUM(bi.quantity) FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false AND b.booking_status = 'CANCELLED'
                     AND ($1::uuid IS NULL OR b.season_id = $1)
               ), 0)::bigint AS cancelled_units,
               COALESCE((
                   SELECT SUM(bi.quantity) FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false AND b.fulfilment_status IN ('DISPATCHED', 'COLLECTED', 'DELIVERED', 'COMPLETED')
                     AND ($1::uuid IS NULL OR b.season_id = $1)
               ), 0)::bigint AS handover_units,
               COALESCE((
                   SELECT SUM(bi.line_total_paise) / NULLIF(SUM(bi.quantity), 0)
                   FROM booking_items bi
                   JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.plant_variety_id = pv.id AND b.is_archived = false AND b.booking_status != 'CANCELLED'
               ), 0)::bigint AS avg_agreed_price_paise
        FROM plant_varieties pv
        WHERE (
            pv.is_active = true
            OR EXISTS (
                SELECT 1 FROM booking_items bi
                JOIN bookings b ON b.id = bi.booking_id
                WHERE bi.plant_variety_id = pv.id AND b.is_archived = false
            )
        )
          AND ($2::uuid IS NULL OR pv.id = $2)
        ORDER BY pv.is_active DESC, pv.name ASC
        "#,
    )
    .bind(params.season_id)
    .bind(params.variety_id)
    .fetch_all(&state.pool)
    .await?;

    let ready_stock_sql = format!(
        "SELECT COALESCE(SUM(GREATEST(0, ({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib WHERE ib.plant_variety_id = $1 AND ($2::uuid IS NULL OR ib.season_id = $2) AND ($3::uuid IS NULL OR ib.nursery_location_id = $3)",
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL
    );
    let mut variety_demand: Vec<Value> = Vec::with_capacity(variety_rows.len());
    for vr in variety_rows {
        let vid: Uuid = vr.try_get("id")?;
        let ready_stock: i64 = sqlx::query_scalar(&ready_stock_sql)
            .bind(vid)
            .bind(params.season_id)
            .bind(params.location_id)
            .fetch_one(&state.pool)
            .await?;

        variety_demand.push(json!({
            "varietyId": vid,
            "slug": vr.try_get::<String, _>("slug").ok(),
            "name": vr.try_get::<String, _>("name").ok(),
            "varietyCode": vr.try_get::<String, _>("variety_code").ok(),
            "isActive": vr.try_get::<bool, _>("is_active").unwrap_or(true),
            "labelHistory": vr.try_get::<Vec<String>, _>("label_history").unwrap_or_default(),
            "requestedUnits": vr.try_get::<i64, _>("requested_units").unwrap_or(0),
            "confirmedUnits": vr.try_get::<i64, _>("confirmed_units").unwrap_or(0),
            "unpaidExpiredUnits": vr.try_get::<i64, _>("unpaid_expired_units").unwrap_or(0),
            "cancelledUnits": vr.try_get::<i64, _>("cancelled_units").unwrap_or(0),
            "handoverUnits": vr.try_get::<i64, _>("handover_units").unwrap_or(0),
            "readyStock": ready_stock,
            "avgAgreedPricePaise": vr.try_get::<i64, _>("avg_agreed_price_paise").unwrap_or(0).to_string(),
        }));
    }

    // 3. Stock & Quality rows (preserve negative discrepancies!)
    let stock_sql = format!(
        r#"
        SELECT ib.id, pv.id AS variety_id, pv.name AS variety_name, nl.name AS location_name,
               ib.physical_qty,
               ({qc}) AS lot_qc_passed_ready_qty,
               ({assigned}) AS lot_assigned_open_qty,
               ib.safety_buffer_qty,
               ib.reserved_qty, ib.allocated_qty, ib.bookable_future_qty,
               ib.damaged_qty, ib.rejected_qty, ib.mortality_qty
        FROM inventory_balances ib
        JOIN plant_varieties pv ON pv.id = ib.plant_variety_id
        JOIN nursery_locations nl ON nl.id = ib.nursery_location_id
        WHERE ($1::uuid IS NULL OR ib.season_id = $1)
          AND ($2::uuid IS NULL OR ib.plant_variety_id = $2)
          AND ($3::uuid IS NULL OR ib.nursery_location_id = $3)
        ORDER BY pv.name ASC
        "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL
    );
    let stock_rows = sqlx::query(&stock_sql)
        .bind(params.season_id)
        .bind(params.variety_id)
        .bind(params.location_id)
        .fetch_all(&state.pool)
        .await?;

    let mut uncommitted_ready_total = 0_i64;
    let stock_breakdown: Vec<Value> = stock_rows
        .into_iter()
        .map(|sr| {
            let lot_qc_ready = sr.try_get::<i32, _>("lot_qc_passed_ready_qty").unwrap_or(0);
            let lot_assigned = sr.try_get::<i32, _>("lot_assigned_open_qty").unwrap_or(0);
            let qa = lot_qc_ready + lot_assigned;
            let sb = sr.try_get::<i32, _>("safety_buffer_qty").unwrap_or(0);
            let res = sr.try_get::<i32, _>("reserved_qty").unwrap_or(0);
            let alloc = sr.try_get::<i32, _>("allocated_qty").unwrap_or(0);
            let uncommitted = lot_qc_ready - sb - res - (alloc - lot_assigned).max(0);
            uncommitted_ready_total += i64::from(uncommitted);
            json!({
                "id": sr.try_get::<Uuid, _>("id").ok(),
                "varietyId": sr.try_get::<Uuid, _>("variety_id").ok(),
                "varietyName": sr.try_get::<String, _>("variety_name").ok(),
                "locationName": sr.try_get::<String, _>("location_name").ok(),
                "physicalQty": sr.try_get::<i32, _>("physical_qty").unwrap_or(0),
                "qcPassedQty": qa,
                "safetyBufferQty": sb,
                "activeHoldsQty": res,
                "allocatedQty": alloc,
                "uncommittedReadyQty": uncommitted,
                "hasNegativeDiscrepancy": uncommitted < 0,
                "bookableFutureQty": sr.try_get::<i32, _>("bookable_future_qty").unwrap_or(0),
                "lossQty": sr.try_get::<i32, _>("damaged_qty").unwrap_or(0)
                    + sr.try_get::<i32, _>("rejected_qty").unwrap_or(0)
                    + sr.try_get::<i32, _>("mortality_qty").unwrap_or(0),
            })
        })
        .collect();

    // 4. Financial Exceptions & Weekly Cash Series (gated by can_view_financials)
    let mut weekly_cash: Vec<Value> = Vec::new();
    let mut method_totals: Vec<Value> = Vec::new();
    let mut exceptions_summary = json!({ "restricted": true });

    if can_view_financials {
        let wk_rows = sqlx::query(
            r#"
            SELECT date_trunc('week', recorded_at AT TIME ZONE 'Asia/Kolkata')::date AS wk,
                   COALESCE(SUM(CASE WHEN entry_type = 'VERIFIED_RECEIPT' THEN amount_paise ELSE 0 END), 0)::bigint AS cash_in,
                   COALESCE(SUM(CASE WHEN entry_type = 'REFUND_COMPLETED' THEN amount_paise ELSE 0 END), 0)::bigint AS refunds_out
            FROM financial_ledger_entries
            GROUP BY 1
            ORDER BY 1 ASC
            LIMIT 26
            "#,
        )
        .fetch_all(&state.pool)
        .await?;

        weekly_cash = wk_rows
            .into_iter()
            .map(|w| {
                json!({
                    "weekStart": w.try_get::<chrono::NaiveDate, _>("wk").ok(),
                    "cashInPaise": w.try_get::<i64, _>("cash_in").unwrap_or(0).to_string(),
                    "refundsOutPaise": w.try_get::<i64, _>("refunds_out").unwrap_or(0).to_string(),
                })
            })
            .collect();

        let meth_rows = sqlx::query(
            r#"
            SELECT payment_method::text, COALESCE(receiving_account_label, 'Default Official Account') AS account_label,
                   COUNT(*)::bigint AS tx_count,
                   COALESCE(SUM(verified_amount_paise), 0)::bigint AS total_paise
            FROM payments
            WHERE status = 'VERIFIED'
            GROUP BY 1, 2
            ORDER BY total_paise DESC
            "#,
        )
        .fetch_all(&state.pool)
        .await?;

        method_totals = meth_rows
            .into_iter()
            .map(|m| {
                json!({
                    "paymentMethod": m.try_get::<String, _>("payment_method").ok(),
                    "accountLabel": m.try_get::<String, _>("account_label").ok(),
                    "count": m.try_get::<i64, _>("tx_count").unwrap_or(0),
                    "totalPaise": m.try_get::<i64, _>("total_paise").unwrap_or(0).to_string(),
                })
            })
            .collect();

        let dup_utr: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM payments WHERE is_duplicate_flagged = true AND status != 'REJECTED'")
            .fetch_one(&state.pool)
            .await?;
        let reversed_cnt: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM payments WHERE status = 'REVERSED'")
            .fetch_one(&state.pool)
            .await?;
        let approved_unpaid_refunds: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM refund_requests WHERE status = 'APPROVED'")
            .fetch_one(&state.pool)
            .await?;
        let claimed_pending_paise: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(claimed_amount_paise), 0)::bigint FROM payments WHERE status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')",
        )
        .fetch_one(&state.pool)
        .await?;

        exceptions_summary = json!({
            "restricted": false,
            "duplicateReferences": dup_utr,
            "reversedPayments": reversed_cnt,
            "approvedUnpaidRefunds": approved_unpaid_refunds,
            "claimedPendingPaise": claimed_pending_paise.to_string(),
        });
    }

    let net_cash_movement = cash_in_paise - refunds_out_paise;
    let net_credited_paise = calculate_net_verified_paise(cash_in_paise, refunds_out_paise, reversals_paise);

    Ok(Json(json!({
        "ok": true,
        "data": {
            "asOf": now,
            "canViewFinancials": can_view_financials,
            "overview": {
                "cashInPaise": if can_view_financials { Some(cash_in_paise.to_string()) } else { None },
                "refundsOutPaise": if can_view_financials { Some(refunds_out_paise.to_string()) } else { None },
                "netCashMovementPaise": if can_view_financials { Some(net_cash_movement.to_string()) } else { None },
                "netCreditedPaise": if can_view_financials { Some(net_credited_paise.to_string()) } else { None },
                "reversalsPaise": if can_view_financials { Some(reversals_paise.to_string()) } else { None },
                "confirmedOrderValuePaise": confirmed_order_value_paise.to_string(),
                "cancelledOrderValuePaise": cancelled_order_value_paise.to_string(),
                "balanceStillDuePaise": balance_still_due_paise.to_string(),
                "plantsConfirmed": plants_confirmed,
                "uncommittedReadyStock": uncommitted_ready_total,
                "handoverDue7Days": handover_due_7d
            },
            "money": {
                "weeklyCashSeries": weekly_cash,
                "methodTotals": method_totals,
                "exceptions": exceptions_summary,
                "pipeline": {
                    "awaitingAdvanceCount": awaiting_advance_count,
                    "proofUnderReviewCount": proof_under_review_count,
                    "under10PercentCount": under_10_pct_count
                },
                "agingBuckets": {
                    "notRequestedPaise": aging_not_requested.to_string(),
                    "requestedNotDuePaise": aging_not_due.to_string(),
                    "dueTodayPaise": aging_due_today.to_string(),
                    "overdue1To7Paise": aging_1_7.to_string(),
                    "overdue8To30Paise": aging_8_30.to_string(),
                    "overdue31PlusPaise": aging_31_plus.to_string(),
                    "noDueDatePaise": aging_no_due_date.to_string(),
                },
                "overdueRows": overdue_rows.into_iter().take(15).collect::<Vec<_>>()
            },
            "demand": {
                "varieties": variety_demand,
                "cohortFunnel": {
                    "reserved": cohort_reserved,
                    "advanceVerified": cohort_advance_verified,
                    "fullyPaid": cohort_fully_paid,
                    "handedOver": cohort_handed_over
                },
                "sources": source_map.into_iter().map(|(k, v)| json!({
                    "source": k,
                    "validBookings": v.valid_bookings,
                    "confirmedBookings": v.confirmed_bookings,
                    "fulfilledPlants": v.fulfilled_plants,
                })).collect::<Vec<_>>()
            },
            "stockAndQuality": {
                "breakdown": stock_breakdown
            },
            "dispatchAndPickup": {
                "dueThisWeek": due_this_week,
                "readyButUnpaid": ready_but_unpaid,
                "paidButNotReady": paid_but_not_ready,
                "authorizedToLoad": authorized_to_load,
                "handedOverPickup": handed_over_pickup,
                "handedOverTransporter": handed_over_transporter,
                "withoutPromiseDate": without_promise_date,
                "blockedOrders": blocked_orders.into_iter().take(15).collect::<Vec<_>>()
            }
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchOrdersQuery {
    pub q: Option<String>,
    pub method: Option<String>,
    pub today: Option<String>,
    pub season_id: Option<Uuid>,
}

pub async fn list_dispatch_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<DispatchOrdersQuery>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:view")?;

    let perms = crate::dispatch_eligibility::DispatchPermissions {
        can_verify_payment: auth.has_permission("payment:verify"),
        can_manage_inventory: auth.has_permission("inventory:manage"),
        can_dispatch: auth.has_permission("dispatch:create"),
        can_manage_settings: auth.has_permission("settings:manage"),
        can_view_bookings: auth.has_permission("booking:view"),
    };

    let q = params.q.unwrap_or_default().trim().to_string();
    let like = format!("%{q}%");
    let method_filter = params.method.unwrap_or_default().trim().to_uppercase();
    let today_only = matches!(params.today.as_deref(), Some("1") | Some("true"));

    let rows = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_status::text, b.fulfilment_status::text,
               b.is_historical, b.operational_hold_reason, b.delivery_preference::text,
               b.delivery_charge_paise, b.delivery_charge_status,
               b.total_paise, b.required_advance_paise, b.scheduled_handover_date, b.created_at,
               c.full_name, c.mobile,
               s.name AS season_name, s.dispatch_status::text AS season_dispatch_status,
               s.expected_dispatch_start, s.expected_dispatch_end,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS total_qty,
               (SELECT string_agg(bi.variety_name_snapshot || ' × ' || bi.quantity::text, ', ') FROM booking_items bi WHERE bi.booking_id = b.id) AS items_summary,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise,
               EXISTS(
                   SELECT 1 FROM payment_allocations pa
                   JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
               ) AS has_pending_proof,
               COALESCE((
                   SELECT SUM(bla.quantity)
                   FROM booking_lot_allocations bla
                   JOIN inventory_lots il ON il.id = bla.lot_id
                   WHERE bla.booking_id = b.id AND il.qc_status = 'QC_PASSED'
               ), 0)::bigint AS assigned_qc_lot_qty,
               (
                   SELECT d.dispatch_date FROM dispatches d
                   WHERE d.booking_id = b.id ORDER BY d.dispatch_date DESC LIMIT 1
               ) AS last_dispatch_date,
               (
                   SELECT COALESCE(u.full_name, d.dispatched_by)
                   FROM dispatches d
                   LEFT JOIN users u ON u.id::text = d.dispatched_by
                   WHERE d.booking_id = b.id ORDER BY d.dispatch_date DESC LIMIT 1
               ) AS last_dispatched_by,
               (
                   SELECT d.tracking_reference FROM dispatches d
                   WHERE d.booking_id = b.id ORDER BY d.dispatch_date DESC LIMIT 1
               ) AS last_tracking_ref,
               (
                   SELECT (d.dispatch_date AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
                   FROM dispatches d WHERE d.booking_id = b.id ORDER BY d.dispatch_date DESC LIMIT 1
               ) AS handed_over_today
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND b.booking_status NOT IN ('CANCELLED', 'EXPIRED')
          AND ($1::uuid IS NULL OR b.season_id = $1)
          AND ($2 = '' OR b.public_reference ILIKE $3 OR c.full_name ILIKE $3 OR c.mobile ILIKE $3)
          AND ($4 = '' OR $4 = 'ALL' OR b.delivery_preference::text = $4)
        ORDER BY b.created_at DESC
        LIMIT 200
        "#,
    )
    .bind(params.season_id)
    .bind(&q)
    .bind(&like)
    .bind(&method_filter)
    .fetch_all(&state.pool)
    .await?;

    let mut needs_action_count = 0_i64;
    let mut ready_count = 0_i64;
    let mut done_count = 0_i64;
    let mut handed_over_today_count = 0_i64;
    let mut season_dispatch_status = "PAUSED".to_string();
    let mut orders: Vec<Value> = Vec::new();

    for r in rows {
        let bid: Uuid = r.try_get("id")?;
        let public_ref: String = r.try_get("public_reference")?;
        let b_status: String = r.try_get("booking_status")?;
        let f_status: String = r.try_get("fulfilment_status")?;
        let is_hist: bool = r.try_get("is_historical")?;
        let hold_reason: Option<String> = r.try_get("operational_hold_reason")?;
        let deliv_pref: String = r.try_get("delivery_preference")?;
        let deliv_charge: Option<i64> = r.try_get("delivery_charge_paise").ok().flatten();
        let deliv_status: String = r
            .try_get::<Option<String>, _>("delivery_charge_status")
            .ok()
            .flatten()
            .unwrap_or_else(|| "NOT_REQUIRED".to_string());
        let total_paise: i64 = r.try_get("total_paise")?;
        let req_adv: i64 = r.try_get("required_advance_paise")?;
        let net_verified: i64 = r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
        let has_pending_proof: bool = r.try_get("has_pending_proof")?;
        let total_qty: i64 = r.try_get("total_qty")?;
        let assigned_qc_qty: i64 = r.try_get("assigned_qc_lot_qty")?;
        let season_disp: String = r.try_get("season_dispatch_status")?;
        season_dispatch_status = season_disp.clone();
        let disp_start: chrono::DateTime<Utc> = r.try_get("expected_dispatch_start")?;
        let disp_end: chrono::DateTime<Utc> = r.try_get("expected_dispatch_end")?;
        let order_scheduled: Option<chrono::DateTime<Utc>> = r.try_get("scheduled_handover_date").ok().flatten();
        let sched_blocker = crate::dispatch_eligibility::check_dispatch_schedule_ist(disp_start, disp_end, order_scheduled);

        let bid_str = bid.to_string();
        let elig = crate::dispatch_eligibility::evaluate_dispatch_eligibility(
            &crate::dispatch_eligibility::DispatchEligibilityInput {
                booking_id: &bid_str,
                public_reference: &public_ref,
                booking_status: &b_status,
                fulfilment_status: &f_status,
                is_historical: is_hist,
                operational_hold_reason: hold_reason.as_deref(),
                delivery_preference: &deliv_pref,
                delivery_charge_status: &deliv_status,
                delivery_charge_paise: deliv_charge,
                total_paise,
                required_advance_paise: req_adv,
                net_verified_paise: net_verified,
                has_pending_proof,
                total_plant_qty: total_qty,
                assigned_qc_lot_qty: assigned_qc_qty,
                season_dispatch_status: &season_disp,
                schedule_blocker_en: sched_blocker.as_ref().map(|(e, _)| e.as_str()),
                schedule_blocker_hi: sched_blocker.as_ref().map(|(_, h)| h.as_str()),
            },
            &perms,
        );

        let handed_today = r.try_get::<Option<bool>, _>("handed_over_today")?.unwrap_or(false);
        match elig.bucket.as_str() {
            "NEEDS_ACTION" => needs_action_count += 1,
            "READY_FOR_HANDOVER" => ready_count += 1,
            "DONE" => {
                done_count += 1;
                if handed_today {
                    handed_over_today_count += 1;
                }
            }
            _ => continue,
        }

        if today_only && elig.bucket == "DONE" && !handed_today {
            continue;
        }

        orders.push(json!({
            "id": bid,
            "publicReference": public_ref,
            "customerName": r.try_get::<String, _>("full_name")?,
            "customerMobile": r.try_get::<String, _>("mobile")?,
            "itemsSummary": r.try_get::<Option<String>, _>("items_summary")?.unwrap_or_else(|| format!("{total_qty} plants")),
            "totalQuantity": total_qty,
            "deliveryPreference": deliv_pref,
            "scheduledDate": order_scheduled.unwrap_or(disp_start),
            "seasonName": r.try_get::<String, _>("season_name")?,
            "eligibility": elig,
            "lastHandover": {
                "recordedAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("last_dispatch_date")?,
                "recordedBy": r.try_get::<Option<String>, _>("last_dispatched_by")?,
                "trackingReference": r.try_get::<Option<String>, _>("last_tracking_ref")?,
                "handedOverToday": handed_today,
            }
        }));
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "seasonDispatchStatus": season_dispatch_status,
            "counts": {
                "needsAction": needs_action_count,
                "readyForHandover": ready_count,
                "done": done_count,
                "handedOverToday": handed_over_today_count,
            },
            "permissions": {
                "canDispatch": perms.can_dispatch,
                "canVerifyPayment": perms.can_verify_payment,
                "canManageInventory": perms.can_manage_inventory,
                "canManageSettings": perms.can_manage_settings,
            },
            "orders": orders
        }
    })))
}

pub async fn get_dispatch_order_detail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:view")?;

    let perms = crate::dispatch_eligibility::DispatchPermissions {
        can_verify_payment: auth.has_permission("payment:verify"),
        can_manage_inventory: auth.has_permission("inventory:manage"),
        can_dispatch: auth.has_permission("dispatch:create"),
        can_manage_settings: auth.has_permission("settings:manage"),
        can_view_bookings: auth.has_permission("booking:view"),
    };

    let b = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.season_id, b.booking_status::text, b.fulfilment_status::text,
               b.is_historical, b.operational_hold_reason, b.delivery_preference::text,
               b.delivery_charge_paise, b.delivery_charge_status, b.delivery_address_snapshot,
               b.subtotal_paise, b.total_paise, b.required_advance_paise, b.scheduled_handover_date,
               c.full_name, c.mobile,
               s.name AS season_name, s.dispatch_status::text AS season_dispatch_status,
               s.expected_dispatch_start, s.expected_dispatch_end,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END) FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise,
               EXISTS(
                   SELECT 1 FROM payment_allocations pa
                   JOIN payments p ON p.id = pa.payment_id
                   WHERE pa.booking_id = b.id AND p.status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION')
               ) AS has_pending_proof
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let season_id: Uuid = b.try_get("season_id")?;
    let public_ref: String = b.try_get("public_reference")?;
    let b_status: String = b.try_get("booking_status")?;
    let f_status: String = b.try_get("fulfilment_status")?;
    let is_hist: bool = b.try_get("is_historical")?;
    let hold_reason: Option<String> = b.try_get("operational_hold_reason")?;
    let deliv_pref: String = b.try_get("delivery_preference")?;
    let deliv_charge: Option<i64> = b.try_get("delivery_charge_paise").ok().flatten();
    let deliv_status: String = b
        .try_get::<Option<String>, _>("delivery_charge_status")
        .ok()
        .flatten()
        .unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let subtotal_paise: i64 = b.try_get("subtotal_paise")?;
    let total_paise: i64 = b.try_get("total_paise")?;
    let req_adv: i64 = b.try_get("required_advance_paise")?;
    let net_verified: i64 = b.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
    let has_pending_proof: bool = b.try_get("has_pending_proof")?;
    let season_disp: String = b.try_get("season_dispatch_status")?;

    let items = sqlx::query(
        "SELECT plant_variety_id, variety_name_snapshot, quantity FROM booking_items WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let mut total_qty = 0_i64;
    let mut variety_ids: Vec<Uuid> = Vec::new();
    let mut item_json: Vec<Value> = Vec::new();
    for it in &items {
        let q = i64::from(it.try_get::<i32, _>("quantity").unwrap_or(0));
        total_qty += q;
        let vid: Uuid = it.try_get("plant_variety_id")?;
        variety_ids.push(vid);
        item_json.push(json!({
            "plantVarietyId": vid,
            "varietyName": it.try_get::<String, _>("variety_name_snapshot")?,
            "quantity": q,
        }));
    }

    let assigned_rows = sqlx::query(
        r#"
        SELECT bla.lot_id, bla.quantity, il.lot_code, il.qc_status, il.nursery_location_id,
               nl.name AS location_name, pv.name AS variety_name
        FROM booking_lot_allocations bla
        JOIN inventory_lots il ON il.id = bla.lot_id
        JOIN nursery_locations nl ON nl.id = il.nursery_location_id
        JOIN plant_varieties pv ON pv.id = il.plant_variety_id
        WHERE bla.booking_id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let mut assigned_qc_qty = 0_i64;
    let mut assigned_lots: Vec<Value> = Vec::new();
    let mut primary_location_id: Option<Uuid> = None;
    for ar in assigned_rows {
        let q = i64::from(ar.try_get::<i32, _>("quantity").unwrap_or(0));
        let qc: String = ar.try_get("qc_status")?;
        if qc == "QC_PASSED" {
            assigned_qc_qty += q;
        }
        if primary_location_id.is_none() {
            primary_location_id = ar.try_get("nursery_location_id").ok();
        }
        assigned_lots.push(json!({
            "lotId": ar.try_get::<Uuid, _>("lot_id")?,
            "lotCode": ar.try_get::<String, _>("lot_code")?,
            "qcStatus": qc,
            "locationName": ar.try_get::<String, _>("location_name")?,
            "varietyName": ar.try_get::<String, _>("variety_name")?,
            "quantity": q,
        }));
    }

    let suggested_rows = sqlx::query(
        r#"
        SELECT il.id, il.lot_code, il.available_qty, il.qc_status, il.nursery_location_id,
               nl.name AS location_name, pv.id AS variety_id, pv.name AS variety_name
        FROM inventory_lots il
        JOIN nursery_locations nl ON nl.id = il.nursery_location_id
        JOIN plant_varieties pv ON pv.id = il.plant_variety_id
        WHERE il.season_id = $1
          AND il.qc_status = 'QC_PASSED'
          AND il.available_qty > 0
          AND il.plant_variety_id = ANY($2)
        ORDER BY il.created_at ASC
        LIMIT 20
        "#,
    )
    .bind(season_id)
    .bind(&variety_ids)
    .fetch_all(&state.pool)
    .await?;

    let suggested_lots: Vec<Value> = suggested_rows
        .into_iter()
        .map(|sr| {
            json!({
                "id": sr.try_get::<Uuid, _>("id").ok(),
                "lotCode": sr.try_get::<String, _>("lot_code").ok(),
                "availableQty": sr.try_get::<i32, _>("available_qty").unwrap_or(0),
                "qcStatus": sr.try_get::<String, _>("qc_status").ok(),
                "nurseryLocationId": sr.try_get::<Uuid, _>("nursery_location_id").ok(),
                "locationName": sr.try_get::<String, _>("location_name").ok(),
                "varietyId": sr.try_get::<Uuid, _>("variety_id").ok(),
                "varietyName": sr.try_get::<String, _>("variety_name").ok(),
            })
        })
        .collect();

    if primary_location_id.is_none() {
        primary_location_id = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM nursery_locations ORDER BY created_at ASC LIMIT 1",
        )
        .fetch_optional(&state.pool)
        .await?;
    }

    let dispatch_rows = sqlx::query(
        r#"
        SELECT d.id, d.public_reference, d.delivery_method::text, d.dispatch_date,
               d.vehicle_number, d.tracking_reference,
               COALESCE(u.full_name, d.dispatched_by) AS dispatched_by_name
        FROM dispatches d
        LEFT JOIN users u ON u.id::text = d.dispatched_by
        WHERE d.booking_id = $1
        ORDER BY d.dispatch_date DESC
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let dispatches: Vec<Value> = dispatch_rows
        .into_iter()
        .map(|d| {
            json!({
                "id": d.try_get::<Uuid, _>("id").ok(),
                "publicReference": d.try_get::<String, _>("public_reference").ok(),
                "deliveryMethod": d.try_get::<String, _>("delivery_method").ok(),
                "dispatchDate": d.try_get::<chrono::DateTime<Utc>, _>("dispatch_date").ok(),
                "vehicleNumber": d.try_get::<Option<String>, _>("vehicle_number").ok().flatten(),
                "trackingReference": d.try_get::<Option<String>, _>("tracking_reference").ok().flatten(),
                "recordedBy": d.try_get::<String, _>("dispatched_by_name").ok(),
            })
        })
        .collect();

    let ledger_rows = sqlx::query(
        "SELECT id, entry_type::text, amount_paise, source_reference, recorded_at FROM financial_ledger_entries WHERE booking_id = $1 ORDER BY recorded_at DESC LIMIT 20",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;
    let ledger_entries: Vec<Value> = ledger_rows
        .into_iter()
        .map(|le| {
            json!({
                "id": le.try_get::<Uuid, _>("id").ok(),
                "entryType": le.try_get::<String, _>("entry_type").ok(),
                "amountPaise": le.try_get::<i64, _>("amount_paise").unwrap_or(0).to_string(),
                "sourceReference": le.try_get::<Option<String>, _>("source_reference").ok().flatten(),
                "recordedAt": le.try_get::<chrono::DateTime<Utc>, _>("recorded_at").ok(),
            })
        })
        .collect();

    let audit_rows = sqlx::query(
        "SELECT id, action, actor_role, reason, created_at FROM audit_logs WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(booking_id.to_string())
    .fetch_all(&state.pool)
    .await?;
    let audit_logs: Vec<Value> = audit_rows
        .into_iter()
        .map(|al| {
            json!({
                "id": al.try_get::<Uuid, _>("id").ok(),
                "action": al.try_get::<String, _>("action").ok(),
                "actorRole": al.try_get::<String, _>("actor_role").ok(),
                "reason": al.try_get::<Option<String>, _>("reason").ok().flatten(),
                "createdAt": al.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
            })
        })
        .collect();

    let disp_start: chrono::DateTime<Utc> = b.try_get("expected_dispatch_start")?;
    let disp_end: chrono::DateTime<Utc> = b.try_get("expected_dispatch_end")?;
    let order_scheduled: Option<chrono::DateTime<Utc>> = b.try_get("scheduled_handover_date").ok().flatten();
    let sched_blocker = crate::dispatch_eligibility::check_dispatch_schedule_ist(disp_start, disp_end, order_scheduled);

    let bid_str = booking_id.to_string();
    let elig = crate::dispatch_eligibility::evaluate_dispatch_eligibility(
        &crate::dispatch_eligibility::DispatchEligibilityInput {
            booking_id: &bid_str,
            public_reference: &public_ref,
            booking_status: &b_status,
            fulfilment_status: &f_status,
            is_historical: is_hist,
            operational_hold_reason: hold_reason.as_deref(),
            delivery_preference: &deliv_pref,
            delivery_charge_status: &deliv_status,
            delivery_charge_paise: deliv_charge,
            total_paise,
            required_advance_paise: req_adv,
            net_verified_paise: net_verified,
            has_pending_proof,
            total_plant_qty: total_qty,
            assigned_qc_lot_qty: assigned_qc_qty,
            season_dispatch_status: &season_disp,
            schedule_blocker_en: sched_blocker.as_ref().map(|(e, _)| e.as_str()),
            schedule_blocker_hi: sched_blocker.as_ref().map(|(_, h)| h.as_str()),
        },
        &perms,
    );

    let show_delivery_address = deliv_pref == "TRANSPORTER_DELIVERY"
        && (perms.can_dispatch || perms.can_view_bookings);
    let delivery_address: Option<Value> = if show_delivery_address {
        b.try_get::<Value, _>("delivery_address_snapshot").ok()
    } else {
        None
    };

    Ok(Json(json!({
        "ok": true,
        "data": {
            "order": {
                "id": booking_id,
                "publicReference": public_ref,
                "customerName": b.try_get::<String, _>("full_name")?,
                "customerMobile": b.try_get::<String, _>("mobile")?,
                "deliveryPreference": deliv_pref,
                "deliveryAddress": delivery_address,
                "items": item_json,
                "totalQuantity": total_qty,
                "subtotalPaise": subtotal_paise.to_string(),
                "deliveryChargePaise": deliv_charge.map(|v| v.to_string()),
                "deliveryChargeStatus": deliv_status,
                "totalPaise": total_paise.to_string(),
                "netVerifiedPaise": net_verified.to_string(),
                "scheduledDate": order_scheduled.unwrap_or(disp_start),
                "seasonName": b.try_get::<String, _>("season_name")?,
                "seasonDispatchStatus": season_disp,
                "nurseryLocationId": primary_location_id,
            },
            "eligibility": elig,
            "assignedLots": assigned_lots,
            "suggestedLots": suggested_lots,
            "dispatches": dispatches,
            "permissions": {
                "canDispatch": perms.can_dispatch,
                "canVerifyPayment": perms.can_verify_payment,
                "canManageInventory": perms.can_manage_inventory,
                "canManageSettings": perms.can_manage_settings,
            },
            "details": {
                "bookingStatus": b_status,
                "fulfilmentStatus": f_status,
                "operationalHoldReason": hold_reason,
                "ledgerEntries": ledger_entries,
                "auditLogs": audit_logs,
            }
        }
    })))
}
