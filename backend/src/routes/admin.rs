use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::require_auth;
use crate::crypto::generate_public_ref;
use crate::error::AppError;
use crate::financial::{calculate_net_verified_paise, calculate_outstanding_paise, derive_payment_status};
use crate::routes::AppState;
use crate::state_machines::{
    assert_booking_transition, assert_fulfilment_transition, assert_individual_payment_transition,
};

pub async fn dashboard(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;

    let total_bookings: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM bookings WHERE is_archived = false")
        .fetch_one(&state.pool)
        .await?;
    let confirmed_bookings: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM bookings WHERE is_archived = false AND booking_status = 'CONFIRMED'",
    )
    .fetch_one(&state.pool)
    .await?;
    let pending_payments: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM payments WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')",
    )
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "kpis": {
                "totalBookings": total_bookings,
                "confirmedBookings": confirmed_bookings,
                "pendingBookings": 0,
                "fullyPaidBookings": 0,
                "totalCustomers": 0,
                "plantsBooked": 0,
                "plantsAvailable": 0,
                "plantsDispatched": 0,
                "totalBookingValuePaise": "0",
                "netVerifiedPaymentsPaise": "0",
                "outstandingBalancePaise": "0",
                "refundsCompletedPaise": "0"
            },
            "alerts": {
                "paymentsAwaitingVerification": pending_payments,
                "pendingCancellations": 0,
                "duplicateTransactionReferences": 0
            },
            "recentActivity": []
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyPaymentReq {
    pub verified_amount_paise: Value,
    pub notes: Option<String>,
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
        "SELECT status::text, transaction_reference, normalized_transaction_reference FROM payments WHERE id = $1 FOR UPDATE",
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

    let norm_ref: String = p_row.try_get("normalized_transaction_reference")?;
    let tx_ref: String = p_row.try_get("transaction_reference")?;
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
            "This transaction reference has already been verified.",
        ));
    }

    sqlx::query(
        "UPDATE payments SET status = 'VERIFIED', verified_amount_paise = $1, verified_by = $2, verified_at = NOW(), verification_notes = $3, updated_at = NOW() WHERE id = $4",
    )
    .bind(verified_paise)
    .bind(auth.user_id.to_string())
    .bind(&req.notes)
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    let allocs = sqlx::query("SELECT id, booking_id FROM payment_allocations WHERE payment_id = $1")
        .bind(payment_id)
        .fetch_all(&mut *tx)
        .await?;

    for a in allocs {
        let booking_id: Uuid = a.try_get("booking_id")?;
        let b_row = sqlx::query(
            "SELECT booking_status::text, total_paise, required_advance_paise FROM bookings WHERE id = $1 FOR UPDATE",
        )
        .bind(booking_id)
        .fetch_one(&mut *tx)
        .await?;

        let b_status: String = b_row.try_get("booking_status")?;
        let total_paise: i64 = b_row.try_get("total_paise")?;
        let req_adv: i64 = b_row.try_get("required_advance_paise")?;

        if b_status == "EXPIRED" || b_status == "CANCELLED" {
            return Err(AppError::conflict("BOOKING_INACTIVE", "Cannot verify payment for expired/cancelled booking."));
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
        .bind(verified_paise)
        .bind(&tx_ref)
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
        if net >= req_adv && (b_status == "AWAITING_ADVANCE" || b_status == "ADVANCE_UNDER_REVIEW") {
            assert_booking_transition(&b_status, "CONFIRMED")?;
            next_b_status = "CONFIRMED".to_string();
            sqlx::query("UPDATE bookings SET confirmed_at = NOW() WHERE id = $1")
                .bind(booking_id)
                .execute(&mut *tx)
                .await?;
        }

        sqlx::query(
            r#"
            UPDATE bookings
            SET booking_status = $1::"BookingStatus", payment_status = $2::"PaymentStatus", version = version + 1, updated_at = NOW()
            WHERE id = $3
            "#,
        )
        .bind(&next_b_status)
        .bind(new_pay_status)
        .bind(booking_id)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "idempotentReplay": false } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchReq {
    pub booking_id: Uuid,
    pub nursery_location_id: Uuid,
    pub delivery_method: String,
    pub vehicle_number: Option<String>,
    pub tracking_reference: Option<String>,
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
    let b = sqlx::query(
        r#"
        SELECT b.booking_status::text, b.fulfilment_status::text, b.total_paise, b.is_historical,
               b.operational_hold_reason, s.dispatch_status::text AS season_dispatch_status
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

    let b_status: String = b.try_get("booking_status")?;
    let f_status: String = b.try_get("fulfilment_status")?;
    let total_paise: i64 = b.try_get("total_paise")?;
    let is_hist: bool = b.try_get("is_historical")?;
    let hold: Option<String> = b.try_get("operational_hold_reason")?;
    let season_disp: String = b.try_get("season_dispatch_status")?;

    if is_hist {
        return Err(AppError::conflict("HISTORICAL_BOOKING_DISPATCH_FORBIDDEN", "Historical records cannot trigger operational dispatch."));
    }
    if season_disp != "OPEN" {
        return Err(AppError::conflict("SEASON_DISPATCH_DISABLED", "Seasonal dispatch operations are not open."));
    }
    if b_status != "CONFIRMED" {
        return Err(AppError::conflict("DISPATCH_BOOKING_NOT_CONFIRMED", "Booking must be CONFIRMED."));
    }
    if hold.is_some() {
        return Err(AppError::conflict("DISPATCH_BLOCKED_BY_HOLD", "Booking has an active operational hold."));
    }
    if f_status != "READY" && f_status != "PARTIALLY_DISPATCHED" {
        return Err(AppError::conflict("DISPATCH_PLANTS_NOT_READY", "Plants must be marked READY before dispatch."));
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

    assert_fulfilment_transition(&f_status, "DISPATCHED")?;
    let dispatch_id = Uuid::new_v4();
    let method = if req.delivery_method == "SELF_PICKUP" { "SELF_PICKUP" } else { "TRANSPORTER_DELIVERY" };

    sqlx::query(
        r#"
        INSERT INTO dispatches (id, public_reference, booking_id, nursery_location_id, delivery_method, vehicle_number, tracking_reference, dispatch_date, dispatched_by, created_at)
        VALUES ($1, $2, $3, $4, $5::"DeliveryPreference", $6, $7, NOW(), $8, NOW())
        "#,
    )
    .bind(dispatch_id)
    .bind(generate_public_ref("KGN-DSP"))
    .bind(req.booking_id)
    .bind(req.nursery_location_id)
    .bind(method)
    .bind(&req.vehicle_number)
    .bind(&req.tracking_reference)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE bookings SET fulfilment_status = 'DISPATCHED', updated_at = NOW() WHERE id = $1",
    )
    .bind(req.booking_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "id": dispatch_id } })))
}
