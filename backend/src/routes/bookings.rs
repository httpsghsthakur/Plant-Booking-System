use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use base64::Engine;
use chrono::{Duration, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::require_auth;
use crate::crypto::{generate_public_ref, normalize_transaction_reference};
use crate::error::AppError;
use crate::financial::{
    calculate_booking_totals, calculate_net_verified_paise, calculate_outstanding_paise,
    calculate_overpayment_paise, BookingLineInput,
};
use crate::routes::AppState;
use crate::state_machines::assert_booking_transition;
use crate::storage::{
    create_signed_download_url, generate_private_object_key, read_private_local,
    store_private_local, validate_upload_bytes, verify_signed_download_params,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookingItemReq {
    pub plant_variety_id: Uuid,
    pub quantity: i32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBookingReq {
    pub season_id: Uuid,
    pub delivery_preference: String,
    pub delivery_address_snapshot: Value,
    pub items: Vec<BookingItemReq>,
    pub remarks: Option<String>,
    pub accepted_policy: bool,
    pub policy_version_id: Option<Uuid>,
    pub policy_version_code: Option<String>,
}

pub async fn create_booking(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateBookingReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let customer_id = auth
        .customer_id
        .ok_or_else(|| AppError::bad_request("CUSTOMER_PROFILE_REQUIRED", "Customer profile required."))?;

    if !req.accepted_policy {
        return Err(AppError::bad_request("POLICY_NOT_ACCEPTED", "Policy acceptance is required."));
    }
    if req.items.is_empty() {
        return Err(AppError::bad_request("EMPTY_BOOKING", "Select at least one plant variety."));
    }

    let mut tx = state.pool.begin().await?;

    let season_row = sqlx::query(
        r#"
        SELECT id, status::text, booking_opens_at, booking_closes_at, policy_version_id, is_archived
        FROM seasons
        WHERE id = $1
        "#,
    )
    .bind(req.season_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("SEASON_NOT_FOUND", "Booking season not found."))?;

    let season_status: String = season_row.try_get("status")?;
    let opens_at: chrono::DateTime<Utc> = season_row.try_get("booking_opens_at")?;
    let closes_at: chrono::DateTime<Utc> = season_row.try_get("booking_closes_at")?;
    let is_archived: bool = season_row.try_get("is_archived")?;
    let now = Utc::now();

    if is_archived || season_status != "OPEN" || now < opens_at || now > closes_at {
        return Err(AppError::bad_request(
            "SEASON_NOT_OPEN",
            "Selected season is not currently accepting public pre-bookings.",
        ));
    }

    // Always resolve against the active published policy (`is_current = true`) that checkout displayed,
    // never silently downgrading to a stale season.policy_version_id.
    let current_policy = sqlx::query(
        "SELECT id, version_code FROM policy_versions WHERE is_current = true ORDER BY published_at DESC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::internal("No active policy version configured."))?;
    let policy_id: Uuid = current_policy.try_get("id")?;
    let active_policy_code: String = current_policy.try_get("version_code")?;

    if let Some(submitted_id) = req.policy_version_id {
        if submitted_id != policy_id {
            return Err(AppError::conflict(
                "POLICY_VERSION_CHANGED",
                format!("Booking & cancellation policy has been updated to {active_policy_code}. Please review and accept the updated terms before reserving."),
            ));
        }
    }
    if let Some(ref submitted_code) = req.policy_version_code {
        if submitted_code.trim() != active_policy_code {
            return Err(AppError::conflict(
                "POLICY_VERSION_CHANGED",
                format!("Booking & cancellation policy has been updated to {active_policy_code}. Please review and accept the updated terms before reserving."),
            ));
        }
    }

    struct ResolvedLine {
        variety_id: Uuid,
        season_price_id: Uuid,
        variety_name: String,
        quantity: i32,
        unit_price_paise: i64,
        line_total_paise: i64,
        inventory_balance_id: Uuid,
    }

    let mut resolved = Vec::new();
    for item in &req.items {
        if item.quantity <= 0 {
            return Err(AppError::bad_request("INVALID_QUANTITY", "Quantity must be positive."));
        }
        let vrow = sqlx::query(
            "SELECT id, name, min_booking_qty, max_booking_qty, is_active FROM plant_varieties WHERE id = $1",
        )
        .bind(item.plant_variety_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("VARIETY_NOT_FOUND", "Plant variety not found."))?;

        let is_active: bool = vrow.try_get("is_active")?;
        let min_qty: i32 = vrow.try_get("min_booking_qty")?;
        let max_qty: i32 = vrow.try_get("max_booking_qty")?;
        let variety_name: String = vrow.try_get("name")?;
        if !is_active || item.quantity < min_qty || item.quantity > max_qty {
            return Err(AppError::bad_request(
                "QUANTITY_OUT_OF_RANGE",
                format!("Quantity for {variety_name} must be between {min_qty} and {max_qty}."),
            ));
        }

        let price_row = sqlx::query(
            "SELECT id, unit_price_paise FROM season_prices WHERE season_id = $1 AND plant_variety_id = $2 AND is_active = true LIMIT 1",
        )
        .bind(req.season_id)
        .bind(item.plant_variety_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::bad_request("PRICE_NOT_CONFIGURED", "Fixed price not configured."))?;

        let season_price_id: Uuid = price_row.try_get("id")?;
        let unit_price_paise: i64 = price_row.try_get("unit_price_paise")?;
        if unit_price_paise <= 0 {
            return Err(AppError::bad_request(
                "PRICE_NOT_CONFIGURED",
                "Fixed seasonal price must be greater than zero.",
            ));
        }

        // Atomic row-level lock on inventory_balances prevents overselling under concurrency,
        // while availability is strictly derived from QC_PASSED READY_NOW lots.
        let bal_sql = format!(
            r#"
            SELECT ib.id, ib.nursery_location_id, ib.bookable_future_qty, ib.safety_buffer_qty, ib.reserved_qty, ib.allocated_qty
            FROM inventory_balances ib
            WHERE ib.season_id = $1 AND ib.plant_variety_id = $2
            ORDER BY (({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))) DESC
            LIMIT 1
            FOR UPDATE
            "#,
            qc = crate::stock::LOT_QC_PASSED_READY_SQL,
            assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
        );
        let bal_row = sqlx::query(&bal_sql)
            .bind(req.season_id)
            .bind(item.plant_variety_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::conflict("INVENTORY_NOT_FOUND", "No inventory balance found."))?;

        let bal_id: Uuid = bal_row.try_get("id")?;
        let loc_id: Uuid = bal_row.try_get("nursery_location_id")?;
        let bf: i32 = bal_row.try_get("bookable_future_qty")?;
        let sb: i32 = bal_row.try_get("safety_buffer_qty")?;
        let res_q: i32 = bal_row.try_get("reserved_qty")?;
        let alloc_q: i32 = bal_row.try_get("allocated_qty")?;
        let lot_metrics = crate::stock::compute_lot_stock_metrics_tx(&mut tx, req.season_id, item.plant_variety_id, loc_id).await?;
        let available = crate::stock::compute_ready_sellable_qty(
            lot_metrics.lot_qc_passed_ready_qty,
            lot_metrics.lot_assigned_open_qty,
            sb,
            res_q,
            alloc_q,
        ) + bf;

        if available < item.quantity {
            return Err(AppError::conflict(
                "INSUFFICIENT_INVENTORY",
                format!("Insufficient inventory for {variety_name}. Available: {}", available.max(0)),
            ));
        }

        sqlx::query("UPDATE inventory_balances SET reserved_qty = reserved_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
            .bind(item.quantity)
            .bind(bal_id)
            .execute(&mut *tx)
            .await?;

        let line_total_paise = unit_price_paise
            .checked_mul(i64::from(item.quantity))
            .ok_or_else(|| AppError::bad_request("AMOUNT_OVERFLOW", "Line total overflow."))?;

        resolved.push(ResolvedLine {
            variety_id: item.plant_variety_id,
            season_price_id,
            variety_name,
            quantity: item.quantity,
            unit_price_paise,
            line_total_paise,
            inventory_balance_id: bal_id,
        });
    }

    let totals = calculate_booking_totals(
        &resolved
            .iter()
            .map(|r| BookingLineInput {
                quantity: r.quantity,
                unit_price_paise: r.unit_price_paise,
            })
            .collect::<Vec<_>>(),
        0,
        0,
        0,
    )?;

    let booking_id = Uuid::new_v4();
    let public_ref = generate_public_ref("KGN-BK");
    let expires_at = now + Duration::hours(24);
    let deliv_pref = if req.delivery_preference == "SELF_PICKUP" {
        "SELF_PICKUP"
    } else {
        "TRANSPORTER_DELIVERY"
    };

    let delivery_charge_status = if deliv_pref == "TRANSPORTER_DELIVERY" {
        "PENDING_QUOTE"
    } else {
        "NOT_REQUIRED"
    };

    sqlx::query(
        r#"
        INSERT INTO bookings (
            id, public_reference, customer_id, season_id, booking_source, booking_status,
            payment_status, fulfilment_status, currency, subtotal_paise, tax_paise,
            additional_charges_paise, adjustment_paise, total_paise, required_advance_paise,
            policy_version_id, delivery_preference, delivery_charge_status, delivery_address_snapshot, remarks,
            reservation_expires_at, created_by, created_at, updated_at, version
        )
        VALUES (
            $1, $2, $3, $4, 'ONLINE_WEB', 'AWAITING_ADVANCE',
            'UNPAID', 'NOT_STARTED', 'INR', $5, 0,
            0, 0, $6, $7,
            $8, $9::"DeliveryPreference", $14, $10, $11,
            $12, $13, NOW(), NOW(), 1
        )
        "#,
    )
    .bind(booking_id)
    .bind(&public_ref)
    .bind(customer_id)
    .bind(req.season_id)
    .bind(totals.subtotal_paise)
    .bind(totals.total_paise)
    .bind(totals.required_advance_paise)
    .bind(policy_id)
    .bind(deliv_pref)
    .bind(&req.delivery_address_snapshot)
    .bind(&req.remarks)
    .bind(expires_at)
    .bind(auth.user_id.to_string())
    .bind(delivery_charge_status)
    .execute(&mut *tx)
    .await?;

    for r in &resolved {
        let item_id = Uuid::new_v4();
        sqlx::query(
            r#"
            INSERT INTO booking_items (id, booking_id, plant_variety_id, season_price_id, variety_name_snapshot, quantity, unit_price_paise, line_total_paise, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
            "#,
        )
        .bind(item_id)
        .bind(booking_id)
        .bind(r.variety_id)
        .bind(r.season_price_id)
        .bind(&r.variety_name)
        .bind(r.quantity)
        .bind(r.unit_price_paise)
        .bind(r.line_total_paise)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO inventory_reservations (id, booking_item_id, inventory_balance_id, quantity, status, expires_at, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 'ACTIVE', $5, NOW(), NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(item_id)
        .bind(r.inventory_balance_id)
        .bind(r.quantity)
        .bind(expires_at)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"
        INSERT INTO booking_status_events (id, booking_id, machine, previous_status, new_status, actor_id, reason, created_at)
        VALUES ($1, $2, 'BOOKING', 'NEW', 'AWAITING_ADVANCE', $3, 'Booking created with 24h inventory reservation.', NOW())
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(booking_id)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "ok": true,
            "data": {
                "id": booking_id,
                "publicReference": public_ref,
                "totalPaise": totals.total_paise.to_string(),
                "requiredAdvancePaise": totals.required_advance_paise.to_string(),
                "reservationExpiresAt": expires_at
            }
        })),
    ))
}

pub async fn list_my_bookings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let Some(customer_id) = auth.customer_id else {
        return Ok(Json(json!({ "ok": true, "data": [] })));
    };

    let rows = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.booking_status::text, b.payment_status::text, b.fulfilment_status::text,
               b.total_paise, b.required_advance_paise, b.reservation_expires_at, b.operational_hold_reason,
               b.delivery_preference::text, b.created_at, s.financial_year, s.name AS season_name,
               COALESCE((SELECT SUM(bi.quantity) FROM booking_items bi WHERE bi.booking_id = b.id), 0)::bigint AS total_qty,
               COALESCE((
                   SELECT SUM(CASE
                       WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                       WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                       ELSE 0
                   END)
                   FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
               ), 0)::bigint AS net_verified_paise
        FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        WHERE b.customer_id = $1 AND b.is_archived = false
        ORDER BY b.created_at DESC
        "#,
    )
    .bind(customer_id)
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let total_paise = r.try_get::<i64, _>("total_paise").unwrap_or(0);
            let net_verified = r.try_get::<i64, _>("net_verified_paise").unwrap_or(0).max(0);
            let outstanding = total_paise.saturating_sub(net_verified).max(0);
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "publicReference": r.try_get::<String, _>("public_reference").ok(),
                "bookingStatus": r.try_get::<String, _>("booking_status").ok(),
                "paymentStatus": r.try_get::<String, _>("payment_status").ok(),
                "fulfilmentStatus": r.try_get::<String, _>("fulfilment_status").ok(),
                "deliveryPreference": r.try_get::<String, _>("delivery_preference").ok(),
                "operationalHoldReason": r.try_get::<Option<String>, _>("operational_hold_reason").ok().flatten(),
                "reservationExpiresAt": r.try_get::<chrono::DateTime<Utc>, _>("reservation_expires_at").ok(),
                "totalPaise": total_paise.to_string(),
                "requiredAdvancePaise": r.try_get::<i64, _>("required_advance_paise").unwrap_or(0).to_string(),
                "netVerifiedPaise": net_verified.to_string(),
                "outstandingPaise": outstanding.to_string(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                "season": { "name": r.try_get::<String, _>("season_name").ok(), "financialYear":r.try_get::<String, _>("financial_year").ok() },
                "items": [{ "quantity": r.try_get::<i64, _>("total_qty").unwrap_or(0) }]
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn get_booking_detail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let b = sqlx::query(
        r#"
        SELECT b.id, b.public_reference, b.customer_id, b.booking_status::text, b.payment_status::text,
               b.fulfilment_status::text, b.total_paise, b.required_advance_paise,
               b.reservation_expires_at, b.operational_hold_reason, b.delivery_preference::text,
               b.confirmed_at, b.created_at,
               s.name AS season_name, s.final_payment_deadline, s.expected_dispatch_start, s.expected_dispatch_end,
               b.policy_version_id, pv.version_code AS policy_version_code, pv.title AS policy_title, pv.title_hi AS policy_title_hi
        FROM bookings b
        JOIN seasons s ON s.id = b.season_id
        LEFT JOIN policy_versions pv ON pv.id = b.policy_version_id
        WHERE b.id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let customer_id: Uuid = b.try_get("customer_id")?;
    auth.require_customer_owner(customer_id)?;

    let summary = compute_payment_summary_tx(&state, booking_id).await?;
    let items = sqlx::query(
        "SELECT id, variety_name_snapshot, quantity, unit_price_paise, line_total_paise FROM booking_items WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let item_list: Vec<Value> = items
        .into_iter()
        .map(|i| {
            json!({
                "id": i.try_get::<Uuid, _>("id").ok(),
                "varietyNameSnapshot": i.try_get::<String, _>("variety_name_snapshot").ok(),
                "quantity": i.try_get::<i32, _>("quantity").ok(),
                "unitPricePaise": i.try_get::<i64, _>("unit_price_paise").unwrap_or(0).to_string(),
                "lineTotalPaise": i.try_get::<i64, _>("line_total_paise").unwrap_or(0).to_string(),
            })
        })
        .collect();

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

    let payments_list: Vec<Value> = pay_rows
        .into_iter()
        .map(|pr| {
            let p_status = pr.try_get::<String, _>("status").unwrap_or_default();
            let verified_amt = pr.try_get::<Option<i64>, _>("verified_amount_paise").ok().flatten();
            let alloc_amt = pr.try_get::<i64, _>("allocated_paise").unwrap_or(0);
            let currently_credited = if p_status == "VERIFIED" {
                verified_amt.unwrap_or(alloc_amt).min(alloc_amt)
            } else {
                0
            };
            json!({
                "id": pr.try_get::<Uuid, _>("id").ok(),
                "publicReference": pr.try_get::<String, _>("public_reference").ok(),
                "paymentMethod": pr.try_get::<String, _>("payment_method").ok(),
                "claimedAmountPaise": pr.try_get::<i64, _>("claimed_amount_paise").unwrap_or(0).to_string(),
                "verifiedAmountPaise": verified_amt.map(|v| v.to_string()),
                "currentlyCreditedPaise": currently_credited.to_string(),
                "transactionReference": pr.try_get::<String, _>("transaction_reference").ok(),
                "paymentDate": pr.try_get::<chrono::DateTime<Utc>, _>("payment_date").ok(),
                "status": p_status,
                "verificationNotes": pr.try_get::<Option<String>, _>("verification_notes").ok().flatten(),
                "clarificationReason": pr.try_get::<Option<String>, _>("clarification_reason").ok().flatten(),
                "createdAt": pr.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
                "verifiedAt": pr.try_get::<Option<chrono::DateTime<Utc>>, _>("verified_at").ok().flatten(),
            })
        })
        .collect();

    let ledger_rows = sqlx::query(
        r#"
        SELECT id, entry_type::text, amount_paise, source_reference, recorded_at
        FROM financial_ledger_entries
        WHERE booking_id = $1
        ORDER BY recorded_at DESC
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let ledger_list: Vec<Value> = ledger_rows
        .into_iter()
        .map(|l| {
            json!({
                "id": l.try_get::<Uuid, _>("id").ok(),
                "entryType": l.try_get::<String, _>("entry_type").ok(),
                "amountPaise": l.try_get::<i64, _>("amount_paise").unwrap_or(0).to_string(),
                "sourceReference": l.try_get::<Option<String>, _>("source_reference").ok().flatten(),
                "recordedAt": l.try_get::<chrono::DateTime<Utc>, _>("recorded_at").ok(),
            })
        })
        .collect();

    let disp_rows = sqlx::query(
        r#"
        SELECT id, public_reference, delivery_method::text, vehicle_number, carrier_name, tracking_reference, dispatch_date
        FROM dispatches
        WHERE booking_id = $1
        ORDER BY dispatch_date DESC
        "#,
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let disp_list: Vec<Value> = disp_rows
        .into_iter()
        .map(|d| {
            json!({
                "id": d.try_get::<Uuid, _>("id").ok(),
                "publicReference": d.try_get::<String, _>("public_reference").ok(),
                "deliveryMethod": d.try_get::<String, _>("delivery_method").ok(),
                "vehicleNumber": d.try_get::<Option<String>, _>("vehicle_number").ok().flatten(),
                "carrierName": d.try_get::<Option<String>, _>("carrier_name").ok().flatten(),
                "trackingReference": d.try_get::<Option<String>, _>("tracking_reference").ok().flatten(),
                "dispatchDate": d.try_get::<chrono::DateTime<Utc>, _>("dispatch_date").ok(),
            })
        })
        .collect();

    let doc_rows = sqlx::query(
        "SELECT id, document_type, document_number, status, amount_paise, total_booking_paise, issued_at, voided_at, void_reason FROM booking_documents WHERE booking_id = $1 ORDER BY issued_at ASC",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let doc_list: Vec<Value> = doc_rows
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

    Ok(Json(json!({
        "ok": true,
        "data": {
            "booking": {
                "id": booking_id,
                "publicReference": b.try_get::<String, _>("public_reference")?,
                "bookingStatus": b.try_get::<String, _>("booking_status")?,
                "paymentStatus": b.try_get::<String, _>("payment_status")?,
                "fulfilmentStatus": b.try_get::<String, _>("fulfilment_status")?,
                "deliveryPreference": b.try_get::<String, _>("delivery_preference")?,
                "operationalHoldReason": b.try_get::<Option<String>, _>("operational_hold_reason")?,
                "reservationExpiresAt": b.try_get::<chrono::DateTime<Utc>, _>("reservation_expires_at")?,
                "confirmedAt": b.try_get::<Option<chrono::DateTime<Utc>>, _>("confirmed_at")?,
                "createdAt": b.try_get::<chrono::DateTime<Utc>, _>("created_at")?,
                "totalPaise": b.try_get::<i64, _>("total_paise")?.to_string(),
                "requiredAdvancePaise": b.try_get::<i64, _>("required_advance_paise")?.to_string(),
                "season": {
                    "name": b.try_get::<String, _>("season_name")?,
                    "finalPaymentDeadline": b.try_get::<Option<chrono::DateTime<Utc>>, _>("final_payment_deadline")?,
                    "expectedDispatchStart": b.try_get::<chrono::DateTime<Utc>, _>("expected_dispatch_start")?,
                    "expectedDispatchEnd": b.try_get::<chrono::DateTime<Utc>, _>("expected_dispatch_end")?,
                },
                "policyVersion": {
                    "id": b.try_get::<Option<Uuid>, _>("policy_version_id").ok().flatten(),
                    "versionCode": b.try_get::<Option<String>, _>("policy_version_code").ok().flatten(),
                    "title": b.try_get::<Option<String>, _>("policy_title").ok().flatten(),
                    "titleHi": b.try_get::<Option<String>, _>("policy_title_hi").ok().flatten(),
                },
                "items": item_list,
                "payments": payments_list,
                "ledgerEntries": ledger_list,
                "documents": doc_list,
                "dispatches": disp_list
            },
            "paymentSummary": summary
        }
    })))
}

pub async fn get_payment_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let customer_id: Uuid = sqlx::query_scalar("SELECT customer_id FROM bookings WHERE id = $1")
        .bind(booking_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;
    auth.require_customer_owner(customer_id)?;

    let summary = compute_payment_summary_tx(&state, booking_id).await?;
    Ok(Json(json!({ "ok": true, "data": summary })))
}

async fn compute_payment_summary_tx(state: &AppState, booking_id: Uuid) -> Result<Value, AppError> {
    let b = sqlx::query(
        r#"
        SELECT public_reference, booking_status::text, subtotal_paise, total_paise, required_advance_paise,
               delivery_preference::text, delivery_charge_paise, delivery_charge_status,
               packed_weight_grams, is_weight_estimated, delivery_quoted_at
        FROM bookings WHERE id = $1
        "#,
    )
    .bind(booking_id)
    .fetch_one(&state.pool)
    .await?;

    let subtotal_paise: i64 = b.try_get("subtotal_paise")?;
    let total_paise: i64 = b.try_get("total_paise")?;
    let req_adv: i64 = b.try_get("required_advance_paise")?;
    let booking_status: String = b.try_get("booking_status")?;
    let delivery_pref: String = b.try_get("delivery_preference")?;
    let delivery_charge_paise: Option<i64> = b.try_get("delivery_charge_paise").ok().flatten();
    let delivery_charge_status: String = b.try_get::<Option<String>, _>("delivery_charge_status").ok().flatten().unwrap_or_else(|| "NOT_REQUIRED".to_string());
    let packed_weight_grams: Option<i64> = b.try_get("packed_weight_grams").ok().flatten();
    let is_weight_estimated: bool = b.try_get::<Option<bool>, _>("is_weight_estimated").ok().flatten().unwrap_or(false);
    let delivery_quoted_at: Option<chrono::DateTime<Utc>> = b.try_get("delivery_quoted_at").ok().flatten();

    let ledger_rows = sqlx::query(
        "SELECT entry_type::text, amount_paise FROM financial_ledger_entries WHERE booking_id = $1",
    )
    .bind(booking_id)
    .fetch_all(&state.pool)
    .await?;

    let mut receipts = 0_i64;
    let mut refunds = 0_i64;
    let mut reversals = 0_i64;
    for r in ledger_rows {
        let et: String = r.try_get("entry_type")?;
        let amt: i64 = r.try_get("amount_paise")?;
        match et.as_str() {
            "VERIFIED_RECEIPT" => receipts += amt,
            "REFUND_COMPLETED" => refunds += amt,
            "PAYMENT_REVERSAL" => reversals += amt,
            _ => {}
        }
    }

    let net_verified = calculate_net_verified_paise(receipts, refunds, reversals);
    let outstanding = calculate_outstanding_paise(total_paise, net_verified);
    let overpayment = calculate_overpayment_paise(total_paise, net_verified);
    let paid_pct = if total_paise > 0 {
        ((net_verified.saturating_mul(100)) / total_paise).clamp(0, 100)
    } else {
        0
    };
    let advance_met = req_adv == 0 || net_verified >= req_adv;
    let delivery_quote_pending =
        crate::financial::is_delivery_quote_pending(&delivery_pref, &delivery_charge_status, delivery_charge_paise);
    let balance_payment_eligible = !advance_met || !delivery_quote_pending;

    Ok(json!({
        "bookingId": booking_id,
        "publicReference": b.try_get::<String, _>("public_reference")?,
        "subtotalPaise": subtotal_paise.to_string(),
        "deliveryChargePaise": delivery_charge_paise.map(|v| v.to_string()),
        "deliveryChargeStatus": delivery_charge_status,
        "deliveryPreference": delivery_pref,
        "packedWeightKg": packed_weight_grams.map(|g| format!("{:.2}", (g as f64) / 1000.0)),
        "isWeightEstimated": is_weight_estimated,
        "deliveryQuotedAt": delivery_quoted_at,
        "balancePaymentEligible": balance_payment_eligible,
        "totalPaise": total_paise.to_string(),
        "requiredAdvancePaise": req_adv.to_string(),
        "netVerifiedPaise": net_verified.to_string(),
        "pendingVerificationPaise": "0",
        "outstandingPaise": outstanding.to_string(),
        "overpaymentPaise": overpayment.to_string(),
        "paidPercent": paid_pct,
        "dispatchFinanciallyEligible": booking_status == "CONFIRMED" && !delivery_quote_pending && outstanding == 0 && net_verified >= total_paise
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitPaymentReq {
    pub payment_method: String,
    pub claimed_amount_paise: Value,
    pub transaction_reference: String,
    pub payment_date: String,
}

pub async fn submit_payment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
    Json(req): Json<SubmitPaymentReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let customer_id = auth
        .customer_id
        .ok_or_else(|| AppError::forbidden("FORBIDDEN", "Customer account required."))?;

    let claimed_paise: i64 = match &req.claimed_amount_paise {
        Value::Number(n) => n.as_i64().unwrap_or(0),
        Value::String(s) => s.parse::<i64>().unwrap_or(0),
        _ => 0,
    };
    if claimed_paise <= 0 {
        return Err(AppError::bad_request("INVALID_AMOUNT", "Payment amount must be positive."));
    }

    let norm_ref = normalize_transaction_reference(&req.transaction_reference);
    if norm_ref.len() < 4 {
        return Err(AppError::bad_request("INVALID_REFERENCE", "Valid UTR/reference is required."));
    }

    let pay_date = NaiveDate::parse_from_str(&req.payment_date[..10.min(req.payment_date.len())], "%Y-%m-%d")
        .map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc())
        .unwrap_or_else(|_| Utc::now());

    let mut tx = state.pool.begin().await?;
    let b_row = sqlx::query("SELECT customer_id, booking_status::text FROM bookings WHERE id = $1 FOR UPDATE")
        .bind(booking_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let b_cust: Uuid = b_row.try_get("customer_id")?;
    let b_status: String = b_row.try_get("booking_status")?;
    if b_cust != customer_id {
        return Err(AppError::forbidden("FORBIDDEN", "Cannot submit payment for another customer."));
    }
    if b_status == "CANCELLED" || b_status == "EXPIRED" {
        return Err(AppError::conflict("BOOKING_INACTIVE", "Cannot pay for an expired or cancelled booking."));
    }

    let dup_exists: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM payments WHERE normalized_transaction_reference = $1 AND status IN ('SUBMITTED', 'UNDER_REVIEW', 'VERIFIED') LIMIT 1",
    )
    .bind(&norm_ref)
    .fetch_optional(&mut *tx)
    .await?;

    let pay_id = Uuid::new_v4();
    let method = if req.payment_method == "BANK_TRANSFER" { "BANK_TRANSFER" } else { "UPI" };

    sqlx::query(
        r#"
        INSERT INTO payments (
            id, public_reference, customer_id, payment_method, claimed_amount_paise,
            currency, transaction_reference, normalized_transaction_reference, payment_date,
            status, submitted_by, is_duplicate_flagged, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4::"PaymentMethod", $5, 'INR', $6, $7, $8, 'SUBMITTED', $9, $10, NOW(), NOW())
        "#,
    )
    .bind(pay_id)
    .bind(generate_public_ref("KGN-PAY"))
    .bind(customer_id)
    .bind(method)
    .bind(claimed_paise)
    .bind(req.transaction_reference.trim())
    .bind(&norm_ref)
    .bind(pay_date)
    .bind(auth.user_id.to_string())
    .bind(dup_exists.is_some())
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO payment_allocations (id, payment_id, booking_id, allocated_paise, created_at) VALUES ($1, $2, $3, $4, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(pay_id)
    .bind(booking_id)
    .bind(claimed_paise)
    .execute(&mut *tx)
    .await?;

    if b_status == "AWAITING_ADVANCE" {
        assert_booking_transition(&b_status, "ADVANCE_UNDER_REVIEW")?;
        sqlx::query("UPDATE bookings SET booking_status = 'ADVANCE_UNDER_REVIEW', updated_at = NOW() WHERE id = $1")
            .bind(booking_id)
            .execute(&mut *tx)
            .await?;
    }

    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": pay_id } }))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadProofReq {
    pub filename: String,
    pub content_type: String,
    pub base64_data: String,
}

pub async fn upload_proof(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payment_id): Path<Uuid>,
    Json(req): Json<UploadProofReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let cust_id: Uuid = sqlx::query_scalar("SELECT customer_id FROM payments WHERE id = $1")
        .bind(payment_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("PAYMENT_NOT_FOUND", "Payment not found."))?;
    // Reading bookings is insufficient authority to submit a payment document.
    if auth.is_staff || auth.customer_id != Some(cust_id) {
        auth.require_permission("payment:verify")?;
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&req.base64_data)
        .map_err(|_| AppError::bad_request("INVALID_BASE64", "Invalid base64 upload payload."))?;

    validate_upload_bytes(&req.content_type, &bytes, state.config.max_proof_upload_bytes)?;
    let safe_name: String = req
        .filename
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
        .take(120)
        .collect();
    let ext = safe_name.rsplit('.').next().unwrap_or("bin");
    let object_key = generate_private_object_key("proofs", ext);
    let sha256 = store_private_local(&object_key, &bytes).await?;

    let proof_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO payment_proofs (
            id, payment_id, storage_object_key, original_filename, content_type,
            file_size, sha256_hash, upload_status, scan_status, uploaded_by, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'UPLOADED', 'VALIDATED', $8, NOW())
        "#,
    )
    .bind(proof_id)
    .bind(payment_id)
    .bind(&object_key)
    .bind(&safe_name)
    .bind(&req.content_type)
    .bind(bytes.len() as i32)
    .bind(&sha256)
    .bind(auth.user_id.to_string())
    .execute(&state.pool)
    .await?;

    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": proof_id, "sha256": sha256 } }))))
}

pub async fn get_proof_url(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((payment_id, proof_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let row = sqlx::query(
        "SELECT pp.storage_object_key, p.customer_id FROM payment_proofs pp JOIN payments p ON p.id = pp.payment_id WHERE pp.id = $1 AND pp.payment_id = $2",
    )
    .bind(proof_id)
    .bind(payment_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("PROOF_NOT_FOUND", "Payment proof not found."))?;

    let cust_id: Uuid = row.try_get("customer_id")?;
    auth.require_payment_proof_viewer(cust_id)?;
    let key: String = row.try_get("storage_object_key")?;
    let url = create_signed_download_url(&state.config.auth_secret, &key, 300)?;
    Ok(Json(json!({ "ok": true, "data": { "url": url } })))
}

#[derive(Deserialize)]
pub struct DownloadQuery {
    pub key: String,
    pub exp: i64,
    pub sig: String,
}

pub async fn download_signed_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<DownloadQuery>,
) -> Result<impl IntoResponse, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let row = sqlx::query(
        "SELECT p.customer_id, pp.content_type FROM payment_proofs pp JOIN payments p ON p.id = pp.payment_id WHERE pp.storage_object_key = $1 LIMIT 1",
    )
    .bind(&q.key)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("PROOF_NOT_FOUND", "Payment proof not found."))?;

    let cust_id: Uuid = row.try_get("customer_id")?;
    let content_type: String = row
        .try_get::<Option<String>, _>("content_type")?
        .unwrap_or_else(|| "application/octet-stream".to_string());

    auth.require_payment_proof_viewer(cust_id)?;
    verify_signed_download_params(&state.config.auth_secret, &q.key, q.exp, &q.sig)?;
    let bytes = read_private_local(&q.key).await?;
    let ct_val = axum::http::HeaderValue::from_str(&content_type)
        .unwrap_or_else(|_| axum::http::HeaderValue::from_static("application/octet-stream"));
    Ok((
        [
            (header::CONTENT_TYPE, ct_val),
            (header::CONTENT_DISPOSITION, axum::http::HeaderValue::from_static("inline")),
            (header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store, private")),
        ],
        bytes,
    ))
}

#[derive(Deserialize)]
pub struct CancelReq {
    pub reason: String,
}

pub async fn request_cancellation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(booking_id): Path<Uuid>,
    Json(req): Json<CancelReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let customer_id = auth
        .customer_id
        .ok_or_else(|| AppError::forbidden("FORBIDDEN", "Customer account required."))?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        r#"
        SELECT b.customer_id, b.booking_status::text, pv.version_code AS policy_version_code
        FROM bookings b
        LEFT JOIN policy_versions pv ON pv.id = b.policy_version_id
        WHERE b.id = $1
        FOR UPDATE OF b
        "#,
    )
    .bind(booking_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("BOOKING_NOT_FOUND", "Booking not found."))?;

    let b_cust: Uuid = row.try_get("customer_id")?;
    let b_status: String = row.try_get("booking_status")?;
    let policy_code: Option<String> = row.try_get("policy_version_code").ok().flatten();
    if b_cust != customer_id {
        return Err(AppError::forbidden("FORBIDDEN", "Cannot cancel another customer booking."));
    }
    if b_status == "CONFIRMED" && policy_code.as_deref() == Some("v2.0-2026") {
        return Err(AppError::conflict(
            "CONFIRMED_BOOKING_FINAL",
            "Once we verify your advance and confirm your booking, you cannot cancel for a change of mind or get a refund for that reason. If there is a payment problem, we cannot fulfil your booking, or you receive the wrong or damaged plants, contact Payment & Order Support.",
        ));
    }
    assert_booking_transition(&b_status, "CANCELLATION_REQUESTED")?;

    let needs_policy_review = policy_code.is_none() || policy_code.as_deref() == Some("UNKNOWN-NOTEBOOK");
    sqlx::query(
        r#"
        UPDATE bookings
        SET booking_status = 'CANCELLATION_REQUESTED',
            operational_hold_reason = CASE
                WHEN $2 THEN COALESCE(operational_hold_reason, 'POLICY_VERSION_STAFF_REVIEW')
                ELSE operational_hold_reason
            END,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(booking_id)
    .bind(needs_policy_review)
    .execute(&mut *tx)
    .await?;

    let refund_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO refund_requests (id, public_reference, booking_id, requested_by, reason, status, requested_amount_paise, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, 'REQUESTED', 0, NOW(), NOW())
        "#,
    )
    .bind(refund_id)
    .bind(generate_public_ref("KGN-REF"))
    .bind(booking_id)
    .bind(auth.user_id.to_string())
    .bind(req.reason.trim())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": refund_id } }))))
}
