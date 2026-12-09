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
    let pending_bookings: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM bookings WHERE is_archived = false AND booking_status IN ('AWAITING_ADVANCE', 'ADVANCE_UNDER_REVIEW')",
    )
    .fetch_one(&state.pool)
    .await?;
    let fully_paid_bookings: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM bookings WHERE is_archived = false AND payment_status IN ('FULLY_PAID', 'OVERPAID')",
    )
    .fetch_one(&state.pool)
    .await?;
    let total_customers: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM customers WHERE is_archived = false")
        .fetch_one(&state.pool)
        .await?;
    let plants_booked: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(bi.quantity), 0)::bigint FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id WHERE b.is_archived = false AND b.booking_status NOT IN ('CANCELLED', 'EXPIRED')",
    )
    .fetch_one(&state.pool)
    .await?;
    let plants_available: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(GREATEST(0, quality_approved_qty + bookable_future_qty - safety_buffer_qty - reserved_qty - allocated_qty)), 0)::bigint FROM inventory_balances",
    )
    .fetch_one(&state.pool)
    .await?;
    let plants_dispatched: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(dispatched_qty), 0)::bigint FROM inventory_balances",
    )
    .fetch_one(&state.pool)
    .await?;
    let total_booking_value_paise: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(total_paise), 0)::bigint FROM bookings WHERE is_archived = false AND booking_status NOT IN ('CANCELLED', 'EXPIRED')",
    )
    .fetch_one(&state.pool)
    .await?;
    let verified_receipts_paise: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM financial_ledger_entries WHERE entry_type = 'VERIFIED_RECEIPT'",
    )
    .fetch_one(&state.pool)
    .await?;
    let refunds_completed_paise: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM financial_ledger_entries WHERE entry_type = 'REFUND_COMPLETED'",
    )
    .fetch_one(&state.pool)
    .await?;
    let reversals_paise: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM financial_ledger_entries WHERE entry_type = 'PAYMENT_REVERSAL'",
    )
    .fetch_one(&state.pool)
    .await?;

    let net_verified_paise = (verified_receipts_paise - refunds_completed_paise - reversals_paise).max(0);
    let outstanding_paise = (total_booking_value_paise - net_verified_paise).max(0);

    let pending_payments: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM payments WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')",
    )
    .fetch_one(&state.pool)
    .await?;
    let pending_cancellations: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM refund_requests WHERE status IN ('REQUESTED', 'UNDER_REVIEW')",
    )
    .fetch_one(&state.pool)
    .await?;
    let duplicate_payments: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM payments WHERE is_duplicate_flagged = true AND status != 'REJECTED'",
    )
    .fetch_one(&state.pool)
    .await?;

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
        if verified_paise > 0
            && net > 0
            && req_adv > 0
            && net >= req_adv
            && (b_status == "AWAITING_ADVANCE" || b_status == "ADVANCE_UNDER_REVIEW")
        {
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
            SET booking_status = $1::"BookingStatus",
                payment_status = $2::"PaymentStatus",
                operational_hold_reason = CASE
                    WHEN operational_hold_reason = 'PAYMENT_REVERSED_REVIEW_REQUIRED' AND $4 >= $5 THEN NULL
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
        .bind(json!({ "oldBookingStatus": b_status, "newBookingStatus": next_b_status, "newPaymentStatus": new_pay_status, "verifiedPaise": verified_paise }))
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
        SELECT b.season_id, b.booking_status::text, b.fulfilment_status::text, b.total_paise, b.is_historical,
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

    let season_id: Uuid = b.try_get("season_id")?;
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

    let method = if req.delivery_method == "SELF_PICKUP" { "SELF_PICKUP" } else { "TRANSPORTER_DELIVERY" };
    let next_fulfilment = if method == "SELF_PICKUP" { "COLLECTED" } else { "DISPATCHED" };
    assert_fulfilment_transition(&f_status, next_fulfilment)?;

    let items = sqlx::query(
        "SELECT id, plant_variety_id, quantity, variety_name_snapshot FROM booking_items WHERE booking_id = $1",
    )
    .bind(req.booking_id)
    .fetch_all(&mut *tx)
    .await?;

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
    Ok(Json(json!({ "ok": true, "data": { "id": dispatch_id } })))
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
               b.created_at, c.full_name, c.mobile, c.public_reference AS cust_ref, s.name AS season_name,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS qty
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        WHERE b.is_archived = false
          AND ($1 = '' OR b.public_reference ILIKE $2 OR c.full_name ILIKE $2 OR c.mobile ILIKE $2 OR c.public_reference ILIKE $2)
          AND ($3 = '' OR $3 = 'ALL' OR b.booking_status::text = $3)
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
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "publicReference": r.try_get::<String, _>("public_reference").ok(),
                "bookingSource": r.try_get::<String, _>("booking_source").ok(),
                "bookingStatus": r.try_get::<String, _>("booking_status").ok(),
                "paymentStatus": r.try_get::<String, _>("payment_status").ok(),
                "fulfilmentStatus": r.try_get::<String, _>("fulfilment_status").ok(),
                "deliveryPreference": r.try_get::<String, _>("delivery_preference").ok(),
                "operationalHoldReason": r.try_get::<Option<String>, _>("operational_hold_reason").ok().flatten(),
                "totalPaise": r.try_get::<i64, _>("total_paise").unwrap_or(0).to_string(),
                "requiredAdvancePaise": r.try_get::<i64, _>("required_advance_paise").unwrap_or(0).to_string(),
                "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                "customer": {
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

pub async fn list_payments(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment:view")?;

    let rows = sqlx::query(
        r#"
        SELECT p.id, p.public_reference, p.payment_method::text, p.claimed_amount_paise,
               p.verified_amount_paise, p.transaction_reference, p.payment_date, p.status::text,
               p.is_duplicate_flagged, p.verification_notes, p.created_at, p.verified_at,
               c.full_name, c.mobile, c.email
        FROM payments p
        JOIN customers c ON c.id = p.customer_id
        ORDER BY p.created_at DESC
        LIMIT 100
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let mut list: Vec<Value> = Vec::with_capacity(rows.len());
    for r in rows {
        let pid: Uuid = r.try_get("id")?;

        let proof_rows = sqlx::query(
            "SELECT id, original_filename, content_type, file_size, sha256_hash, scan_status, created_at FROM payment_proofs WHERE payment_id = $1 ORDER BY created_at DESC",
        )
        .bind(pid)
        .fetch_all(&state.pool)
        .await?;

        let proofs: Vec<Value> = proof_rows
            .into_iter()
            .map(|pr| {
                json!({
                    "id": pr.try_get::<Uuid, _>("id").ok(),
                    "originalFilename": pr.try_get::<String, _>("original_filename").ok(),
                    "contentType": pr.try_get::<String, _>("content_type").ok(),
                    "fileSize": pr.try_get::<i32, _>("file_size").ok(),
                    "sha256Hash": pr.try_get::<String, _>("sha256_hash").ok(),
                    "scanStatus": pr.try_get::<String, _>("scan_status").ok(),
                    "createdAt": pr.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                })
            })
            .collect();

        let alloc_rows = sqlx::query(
            r#"
            SELECT b.id AS booking_id, b.public_reference, b.total_paise, b.required_advance_paise, b.booking_status::text
            FROM payment_allocations pa
            JOIN bookings b ON b.id = pa.booking_id
            WHERE pa.payment_id = $1
            "#,
        )
        .bind(pid)
        .fetch_all(&state.pool)
        .await?;

        let allocations: Vec<Value> = alloc_rows
            .into_iter()
            .map(|al| {
                json!({
                    "booking": {
                        "id": al.try_get::<Uuid, _>("booking_id").ok(),
                        "publicReference": al.try_get::<String, _>("public_reference").ok(),
                        "totalPaise": al.try_get::<i64, _>("total_paise").unwrap_or(0).to_string(),
                        "requiredAdvancePaise": al.try_get::<i64, _>("required_advance_paise").unwrap_or(0).to_string(),
                        "bookingStatus": al.try_get::<String, _>("booking_status").ok(),
                    }
                })
            })
            .collect();

        list.push(json!({
            "id": pid,
            "publicReference": r.try_get::<String, _>("public_reference").ok(),
            "paymentMethod": r.try_get::<String, _>("payment_method").ok(),
            "claimedAmountPaise": r.try_get::<i64, _>("claimed_amount_paise").unwrap_or(0).to_string(),
            "verifiedAmountPaise": r.try_get::<Option<i64>, _>("verified_amount_paise").ok().flatten().map(|v| v.to_string()),
            "transactionReference": r.try_get::<String, _>("transaction_reference").ok(),
            "paymentDate": r.try_get::<chrono::DateTime<chrono::Utc>, _>("payment_date").ok(),
            "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
            "verifiedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("verified_at").ok().flatten(),
            "verificationNotes": r.try_get::<Option<String>, _>("verification_notes").ok().flatten(),
            "status": r.try_get::<String, _>("status").ok(),
            "isDuplicateFlagged": r.try_get::<bool, _>("is_duplicate_flagged").unwrap_or(false),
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

    let rows = sqlx::query(
        r#"
        SELECT ib.id, ib.projected_qty, ib.physical_qty, ib.quality_approved_qty,
               ib.damaged_qty, ib.rejected_qty, ib.mortality_qty,
               ib.safety_buffer_qty, ib.bookable_future_qty,
               ib.reserved_qty, ib.allocated_qty, ib.dispatched_qty,
               pv.name AS variety_name, pv.variety_code, s.name AS season_name, nl.name AS nursery_name
        FROM inventory_balances ib
        JOIN plant_varieties pv ON pv.id = ib.plant_variety_id
        JOIN seasons s ON s.id = ib.season_id
        JOIN nursery_locations nl ON nl.id = ib.nursery_location_id
        ORDER BY pv.name ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "projectedQty": r.try_get::<i32, _>("projected_qty").unwrap_or(0),
                "physicalQty": r.try_get::<i32, _>("physical_qty").unwrap_or(0),
                "qualityApprovedQty": r.try_get::<i32, _>("quality_approved_qty").unwrap_or(0),
                "damagedQty": r.try_get::<i32, _>("damaged_qty").unwrap_or(0),
                "rejectedQty": r.try_get::<i32, _>("rejected_qty").unwrap_or(0),
                "mortalityQty": r.try_get::<i32, _>("mortality_qty").unwrap_or(0),
                "safetyBufferQty": r.try_get::<i32, _>("safety_buffer_qty").unwrap_or(0),
                "bookableFutureQty": r.try_get::<i32, _>("bookable_future_qty").unwrap_or(0),
                "reservedQty": r.try_get::<i32, _>("reserved_qty").unwrap_or(0),
                "allocatedQty": r.try_get::<i32, _>("allocated_qty").unwrap_or(0),
                "dispatchedQty": r.try_get::<i32, _>("dispatched_qty").unwrap_or(0),
                "plantVariety": {
                    "name": r.try_get::<String, _>("variety_name").ok(),
                    "varietyCode": r.try_get::<String, _>("variety_code").ok(),
                },
                "season": { "name": r.try_get::<String, _>("season_name").ok() },
                "nurseryLocation": { "name": r.try_get::<String, _>("nursery_name").ok() },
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
        SELECT rr.id, rr.public_reference, rr.status::text, rr.requested_amount_paise, rr.reason,
               b.public_reference AS booking_ref, c.full_name AS customer_name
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
                "status": r.try_get::<String, _>("status").ok(),
                "requestedAmountPaise": r.try_get::<i64, _>("requested_amount_paise").unwrap_or(0).to_string(),
                "reason": r.try_get::<String, _>("reason").ok(),
                "booking": {
                    "publicReference": r.try_get::<String, _>("booking_ref").ok(),
                    "customer": { "fullName": r.try_get::<String, _>("customer_name").ok() }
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
            "SELECT booking_status::text, total_paise, required_advance_paise FROM bookings WHERE id = $1 FOR UPDATE",
        )
        .bind(booking_id)
        .fetch_one(&mut *tx)
        .await?;
        let b_status: String = b_row.try_get("booking_status")?;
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

        if b_status == "CONFIRMED" && net < req_adv {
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
        "SELECT quality_approved_qty, bookable_future_qty, reserved_qty, allocated_qty FROM inventory_balances WHERE id = $1 FOR UPDATE",
    )
    .bind(req.inventory_balance_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("INVENTORY_NOT_FOUND", "Inventory balance not found."))?;

    let quality_approved: i32 = row.try_get("quality_approved_qty")?;
    let bookable_future: i32 = row.try_get("bookable_future_qty")?;
    let reserved: i32 = row.try_get("reserved_qty")?;
    let allocated: i32 = row.try_get("allocated_qty")?;

    if req.adjustment_type != "ADD_PHYSICAL" && (quality_approved - req.quantity + bookable_future) < (reserved + allocated) {
        return Err(AppError::conflict(
            "OVERBOOKING_PREVENTED",
            format!(
                "Cannot reduce quality-approved stock below already reserved + allocated plants ({}).",
                reserved + allocated
            ),
        ));
    }

    match req.adjustment_type.as_str() {
        "ADD_PHYSICAL" => {
            sqlx::query("UPDATE inventory_balances SET physical_qty = physical_qty + $1, quality_approved_qty = quality_approved_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                .bind(req.quantity)
                .bind(req.inventory_balance_id)
                .execute(&mut *tx)
                .await?;
        }
        "MORTALITY" => {
            sqlx::query("UPDATE inventory_balances SET mortality_qty = mortality_qty + $1, quality_approved_qty = GREATEST(0, quality_approved_qty - $1), version = version + 1, updated_at = NOW() WHERE id = $2")
                .bind(req.quantity)
                .bind(req.inventory_balance_id)
                .execute(&mut *tx)
                .await?;
        }
        "QUALITY_REJECT" => {
            sqlx::query("UPDATE inventory_balances SET rejected_qty = rejected_qty + $1, quality_approved_qty = GREATEST(0, quality_approved_qty - $1), version = version + 1, updated_at = NOW() WHERE id = $2")
                .bind(req.quantity)
                .bind(req.inventory_balance_id)
                .execute(&mut *tx)
                .await?;
        }
        _ => {
            sqlx::query("UPDATE inventory_balances SET damaged_qty = damaged_qty + $1, quality_approved_qty = GREATEST(0, quality_approved_qty - $1), version = version + 1, updated_at = NOW() WHERE id = $2")
                .bind(req.quantity)
                .bind(req.inventory_balance_id)
                .execute(&mut *tx)
                .await?;
        }
    }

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
        "SELECT reserved_qty, allocated_qty FROM inventory_balances WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("INVENTORY_NOT_FOUND", "Inventory balance not found."))?;

    let reserved: i32 = row.try_get("reserved_qty")?;
    let allocated: i32 = row.try_get("allocated_qty")?;
    let committed = reserved + allocated;

    if (req.quality_approved_qty + bookable_future) < committed {
        return Err(AppError::conflict(
            "OVERBOOKING_PREVENTED",
            format!(
                "Quality Approved + Bookable Future ({}) cannot be less than already Reserved + Allocated ({committed}).",
                req.quality_approved_qty + bookable_future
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
    .bind(req.quality_approved_qty)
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
}

pub async fn decide_refund(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(refund_id): Path<Uuid>,
    Json(req): Json<DecideRefundReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("refund:approve")?;

    let next = if req.decision == "APPROVE" { "APPROVED" } else { "REJECTED" };
    sqlx::query(
        r#"UPDATE refund_requests SET status = $1::"RefundStatus", decision_reason = $2, decided_by = $3, decided_at = NOW(), updated_at = NOW() WHERE id = $4"#,
    )
    .bind(next)
    .bind(req.decision_reason.trim())
    .bind(auth.user_id.to_string())
    .bind(refund_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({ "ok": true, "data": { "status": next } })))
}

pub async fn list_audit_logs(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("audit:view")?;

    let rows = sqlx::query(
        "SELECT id, action, entity_type, actor_role, reason, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "action": r.try_get::<String, _>("action").ok(),
                "entityType": r.try_get::<String, _>("entity_type").ok(),
                "actorRole": r.try_get::<String, _>("actor_role").ok(),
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
}

pub async fn update_company_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CompanySettingsReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM company_profiles LIMIT 1")
        .fetch_optional(&state.pool)
        .await?;

    if let Some(id) = existing {
        sqlx::query(
            "UPDATE company_profiles SET legal_name = $1, brand_name = $2, email = $3, phone = $4, address = $5, gstin = $6, is_configured = true, updated_at = NOW() WHERE id = $7",
        )
        .bind(&req.legal_name)
        .bind(&req.brand_name)
        .bind(&req.email)
        .bind(&req.phone)
        .bind(&req.address)
        .bind(&req.gstin)
        .bind(id)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO company_profiles (id, legal_name, brand_name, email, phone, address, gstin, is_configured, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, true, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(&req.legal_name)
        .bind(&req.brand_name)
        .bind(&req.email)
        .bind(&req.phone)
        .bind(&req.address)
        .bind(&req.gstin)
        .execute(&state.pool)
        .await?;
    }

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

pub async fn export_reports_csv(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<(HeaderMap, String), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("reports:export")?;

    let rows = sqlx::query(
        r#"
        SELECT b.public_reference, c.full_name, c.mobile, s.name AS season_name,
               b.booking_status::text, b.payment_status::text, b.fulfilment_status::text, b.total_paise
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        JOIN seasons s ON s.id = b.season_id
        ORDER BY b.created_at DESC
        LIMIT 5000
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let mut csv = String::from("Booking Ref,Customer,Mobile,Season,Status,Payment Status,Fulfilment,Total Paise\n");
    for r in rows {
        let line = [
            sanitize_csv_cell(&r.try_get::<String, _>("public_reference").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("full_name").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("mobile").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("season_name").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("booking_status").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("payment_status").unwrap_or_default()),
            sanitize_csv_cell(&r.try_get::<String, _>("fulfilment_status").unwrap_or_default()),
            r.try_get::<i64, _>("total_paise").unwrap_or(0).to_string(),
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
