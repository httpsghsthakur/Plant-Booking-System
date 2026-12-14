use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::require_auth;
use crate::crypto::generate_public_ref;
use crate::error::AppError;
use crate::financial::{calculate_booking_totals, BookingLineInput};
use crate::routes::AppState;

async fn write_audit(
    pool: &sqlx::PgPool,
    actor_id: Uuid,
    actor_role: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    reason: Option<&str>,
) {
    let _ = sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, reason, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(actor_id.to_string())
    .bind(actor_role)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(reason)
    .execute(pool)
    .await;
}

// ============================================================================
// PLANT VARIETIES & SEASONAL FIXED PRICING
// ============================================================================

pub async fn list_varieties(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:view")?;

    let rows = sqlx::query(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.name_hi, pv.variety_code, pv.botanical_name,
               pv.category, pv.description, pv.description_hi, pv.plant_age, pv.rootstock_info,
               pv.climatic_conditions, pv.planting_guide, pv.planting_guide_hi,
               pv.min_booking_qty, pv.max_booking_qty, pv.is_active, pv.image_url,
               (
                 SELECT sp.unit_price_paise
                 FROM season_prices sp
                 JOIN seasons s ON s.id = sp.season_id
                 WHERE sp.plant_variety_id = pv.id AND sp.is_active = true AND s.is_archived = false
                 ORDER BY CASE s.status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'UPCOMING' THEN 2 ELSE 3 END,
                          s.booking_opens_at DESC
                 LIMIT 1
               ) AS active_price_paise
        FROM plant_varieties pv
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
                "slug": r.try_get::<String, _>("slug").ok(),
                "name": r.try_get::<String, _>("name").ok(),
                "nameHi": r.try_get::<String, _>("name_hi").ok(),
                "varietyCode": r.try_get::<String, _>("variety_code").ok(),
                "botanicalName": r.try_get::<String, _>("botanical_name").ok(),
                "category": r.try_get::<String, _>("category").ok(),
                "description": r.try_get::<String, _>("description").ok(),
                "descriptionHi": r.try_get::<String, _>("description_hi").ok(),
                "plantAge": r.try_get::<String, _>("plant_age").ok(),
                "rootstockInfo": r.try_get::<String, _>("rootstock_info").ok(),
                "climaticConditions": r.try_get::<String, _>("climatic_conditions").ok(),
                "plantingGuide": r.try_get::<String, _>("planting_guide").ok(),
                "plantingGuideHi": r.try_get::<String, _>("planting_guide_hi").ok(),
                "minBookingQty": r.try_get::<i32, _>("min_booking_qty").unwrap_or(10),
                "maxBookingQty": r.try_get::<i32, _>("max_booking_qty").unwrap_or(5000),
                "isActive": r.try_get::<bool, _>("is_active").unwrap_or(true),
                "imageUrl": r.try_get::<Option<String>, _>("image_url").ok().flatten(),
                "unitPricePaise": r.try_get::<Option<i64>, _>("active_price_paise").ok().flatten().map(|v| v.to_string()),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertVarietyReq {
    pub name: String,
    pub name_hi: String,
    pub variety_code: String,
    pub botanical_name: String,
    pub category: String,
    pub description: String,
    pub description_hi: String,
    pub plant_age: String,
    pub rootstock_info: String,
    pub climatic_conditions: String,
    pub planting_guide: String,
    pub planting_guide_hi: String,
    pub min_booking_qty: i32,
    pub max_booking_qty: i32,
    pub unit_price_paise: i64,
    pub initial_stock_qty: Option<i32>,
    pub image_url: Option<String>,
}

pub async fn create_variety(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<UpsertVarietyReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    let vid = Uuid::new_v4();
    let slug = req
        .name
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>();

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO plant_varieties (
            id, slug, name, name_hi, variety_code, botanical_name, category,
            description, description_hi, plant_age, rootstock_info, climatic_conditions,
            planting_guide, planting_guide_hi, min_booking_qty, max_booking_qty, image_url, is_active, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, true, NOW(), NOW())
        "#,
    )
    .bind(vid)
    .bind(&slug)
    .bind(req.name.trim())
    .bind(req.name_hi.trim())
    .bind(req.variety_code.trim().to_uppercase())
    .bind(req.botanical_name.trim())
    .bind(req.category.trim())
    .bind(req.description.trim())
    .bind(req.description_hi.trim())
    .bind(req.plant_age.trim())
    .bind(req.rootstock_info.trim())
    .bind(req.climatic_conditions.trim())
    .bind(req.planting_guide.trim())
    .bind(req.planting_guide_hi.trim())
    .bind(req.min_booking_qty.max(1))
    .bind(req.max_booking_qty.max(1))
    .bind(req.image_url.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .execute(&mut *tx)
    .await?;

    // Set fixed price & initial inventory for the active/upcoming season if one exists
    if let Some(season_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM seasons WHERE is_archived = false ORDER BY CASE status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'UPCOMING' THEN 2 ELSE 3 END, booking_opens_at DESC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?
    {
        sqlx::query(
            "INSERT INTO season_prices (id, season_id, plant_variety_id, unit_price_paise, configured_by, is_active) VALUES ($1, $2, $3, $4, $5, true)",
        )
        .bind(Uuid::new_v4())
        .bind(season_id)
        .bind(vid)
        .bind(req.unit_price_paise)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;

        if let Some(nursery_id) = sqlx::query_scalar::<_, Uuid>("SELECT id FROM nursery_locations LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?
        {
            let stock = req.initial_stock_qty.unwrap_or(0).max(0);
            sqlx::query(
                "INSERT INTO inventory_balances (id, nursery_location_id, season_id, plant_variety_id, physical_qty, quality_approved_qty) VALUES ($1, $2, $3, $4, $5, $5)",
            )
            .bind(Uuid::new_v4())
            .bind(nursery_id)
            .bind(season_id)
            .bind(vid)
            .bind(stock)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;
    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "VARIETY_CREATED", "PlantVariety", &vid.to_string(), None).await;

    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": vid } }))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateVarietyPriceReq {
    pub unit_price_paise: i64,
    pub slug: Option<String>,
    pub is_active: Option<bool>,
    pub name: Option<String>,
    pub name_hi: Option<String>,
    pub variety_code: Option<String>,
    pub botanical_name: Option<String>,
    pub category: Option<String>,
    pub description: Option<String>,
    pub description_hi: Option<String>,
    pub plant_age: Option<String>,
    pub rootstock_info: Option<String>,
    pub climatic_conditions: Option<String>,
    pub planting_guide: Option<String>,
    pub planting_guide_hi: Option<String>,
    pub min_booking_qty: Option<i32>,
    pub max_booking_qty: Option<i32>,
    pub image_url: Option<String>,
}

pub async fn update_variety_price(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(variety_id): Path<Uuid>,
    Json(req): Json<UpdateVarietyPriceReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    let mut tx = state.pool.begin().await?;

    if let Some(ref raw_slug) = req.slug {
        let next_slug = raw_slug.trim().to_lowercase().replace(' ', "-");
        if !next_slug.is_empty() {
            if let Some(old_slug) = sqlx::query_scalar::<_, String>("SELECT slug FROM plant_varieties WHERE id = $1")
                .bind(variety_id)
                .fetch_optional(&mut *tx)
                .await?
            {
                if old_slug != next_slug {
                    sqlx::query(
                        "INSERT INTO plant_variety_slug_redirects (id, old_slug, plant_variety_id) VALUES ($1, $2, $3) ON CONFLICT (old_slug) DO UPDATE SET plant_variety_id = EXCLUDED.plant_variety_id",
                    )
                    .bind(Uuid::new_v4())
                    .bind(&old_slug)
                    .bind(variety_id)
                    .execute(&mut *tx)
                    .await?;

                    sqlx::query("UPDATE plant_varieties SET slug = $1, updated_at = NOW() WHERE id = $2")
                        .bind(&next_slug)
                        .bind(variety_id)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
    }

    sqlx::query(
        r#"
        UPDATE plant_varieties
        SET name = COALESCE(NULLIF($1, ''), name),
            name_hi = COALESCE(NULLIF($2, ''), name_hi),
            variety_code = COALESCE(NULLIF(UPPER($3), ''), variety_code),
            botanical_name = COALESCE(NULLIF($4, ''), botanical_name),
            category = COALESCE(NULLIF($5, ''), category),
            description = COALESCE($6, description),
            description_hi = COALESCE($7, description_hi),
            plant_age = COALESCE(NULLIF($8, ''), plant_age),
            rootstock_info = COALESCE($9, rootstock_info),
            climatic_conditions = COALESCE($10, climatic_conditions),
            planting_guide = COALESCE($11, planting_guide),
            planting_guide_hi = COALESCE($12, planting_guide_hi),
            min_booking_qty = COALESCE($13, min_booking_qty),
            max_booking_qty = COALESCE($14, max_booking_qty),
            is_active = COALESCE($15, is_active),
            image_url = COALESCE($16, image_url),
            updated_at = NOW()
        WHERE id = $17
        "#,
    )
    .bind(req.name.as_deref().map(str::trim))
    .bind(req.name_hi.as_deref().map(str::trim))
    .bind(req.variety_code.as_deref().map(str::trim))
    .bind(req.botanical_name.as_deref().map(str::trim))
    .bind(req.category.as_deref().map(str::trim))
    .bind(req.description.as_deref().map(str::trim))
    .bind(req.description_hi.as_deref().map(str::trim))
    .bind(req.plant_age.as_deref().map(str::trim))
    .bind(req.rootstock_info.as_deref().map(str::trim))
    .bind(req.climatic_conditions.as_deref().map(str::trim))
    .bind(req.planting_guide.as_deref().map(str::trim))
    .bind(req.planting_guide_hi.as_deref().map(str::trim))
    .bind(req.min_booking_qty.map(|v| v.max(1)))
    .bind(req.max_booking_qty.map(|v| v.max(1)))
    .bind(req.is_active)
    .bind(req.image_url.as_deref().map(str::trim))
    .bind(variety_id)
    .execute(&mut *tx)
    .await?;

    if let Some(season_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM seasons WHERE is_archived = false ORDER BY CASE status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'UPCOMING' THEN 2 ELSE 3 END, booking_opens_at DESC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?
    {
        sqlx::query(
            r#"
            INSERT INTO season_prices (id, season_id, plant_variety_id, unit_price_paise, configured_by, is_active)
            VALUES ($1, $2, $3, $4, $5, true)
            ON CONFLICT (season_id, plant_variety_id, is_active) DO UPDATE
            SET unit_price_paise = $4, configured_by = $5
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(season_id)
        .bind(variety_id)
        .bind(req.unit_price_paise)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "VARIETY_UPDATED", "PlantVariety", &variety_id.to_string(), None).await;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
}

pub async fn delete_variety(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(variety_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    let booking_refs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM booking_items WHERE plant_variety_id = $1")
        .bind(variety_id)
        .fetch_one(&state.pool)
        .await?;

    if booking_refs > 0 {
        return Err(AppError::conflict(
            "VARIETY_IN_USE",
            "Cannot delete a variety that has existing bookings. Mark it Inactive instead to preserve booking history.",
        ));
    }

    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM availability_alerts WHERE plant_variety_id = $1")
        .bind(variety_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM season_prices WHERE plant_variety_id = $1")
        .bind(variety_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM inventory_balances WHERE plant_variety_id = $1")
        .bind(variety_id)
        .execute(&mut *tx)
        .await?;
    let res = sqlx::query("DELETE FROM plant_varieties WHERE id = $1")
        .bind(variety_id)
        .execute(&mut *tx)
        .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found("VARIETY_NOT_FOUND", "Plant variety not found."));
    }

    tx.commit().await?;
    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "VARIETY_DELETED", "PlantVariety", &variety_id.to_string(), None).await;
    Ok(Json(json!({ "ok": true, "data": { "deleted": true } })))
}

// ============================================================================
// MANUAL BOOKING CREATION & CANCELLATION
// ============================================================================

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualBookingReq {
    pub customer_id: Uuid,
    pub season_id: Uuid,
    pub plant_variety_id: Uuid,
    pub quantity: i32,
    pub booking_source: String,
    pub delivery_preference: String,
    pub remarks: Option<String>,
}

pub async fn create_manual_booking(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ManualBookingReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("booking:create")?;
    if req.quantity <= 0 {
        return Err(AppError::bad_request("INVALID_QUANTITY", "Quantity must be positive."));
    }

    let mut tx = state.pool.begin().await?;
    let policy_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM policy_versions WHERE is_current = true ORDER BY published_at DESC LIMIT 1",
    )
    .fetch_one(&mut *tx)
    .await?;

    let v_row = sqlx::query("SELECT name FROM plant_varieties WHERE id = $1")
        .bind(req.plant_variety_id)
        .fetch_one(&mut *tx)
        .await?;
    let variety_name: String = v_row.try_get("name")?;

    let price_row = sqlx::query(
        "SELECT id, unit_price_paise FROM season_prices WHERE season_id = $1 AND plant_variety_id = $2 AND is_active = true LIMIT 1",
    )
    .bind(req.season_id)
    .bind(req.plant_variety_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::bad_request("PRICE_NOT_CONFIGURED", "Fixed seasonal price not configured."))?;
    let price_id: Uuid = price_row.try_get("id")?;
    let unit_price_paise: i64 = price_row.try_get("unit_price_paise")?;
    if unit_price_paise <= 0 {
        return Err(AppError::bad_request(
            "PRICE_NOT_CONFIGURED",
            "Fixed seasonal price must be greater than zero.",
        ));
    }

    let bal_sql = format!(
        r#"
        SELECT ib.id, ib.nursery_location_id, ib.bookable_future_qty, ib.safety_buffer_qty, ib.reserved_qty, ib.allocated_qty
        FROM inventory_balances ib
        WHERE ib.season_id = $1 AND ib.plant_variety_id = $2
        ORDER BY (({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))) DESC
        FOR UPDATE
        LIMIT 1
        "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );
    let bal_row = sqlx::query(&bal_sql)
        .bind(req.season_id)
        .bind(req.plant_variety_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::conflict("INVENTORY_NOT_FOUND", "No inventory balance found."))?;

    let bal_id: Uuid = bal_row.try_get("id")?;
    let loc_id: Uuid = bal_row.try_get("nursery_location_id")?;
    let lot_metrics = crate::stock::compute_lot_stock_metrics_tx(&mut tx, req.season_id, req.plant_variety_id, loc_id).await?;
    let avail = crate::stock::compute_ready_sellable_qty(
        lot_metrics.lot_qc_passed_ready_qty,
        lot_metrics.lot_assigned_open_qty,
        bal_row.try_get::<i32, _>("safety_buffer_qty")?,
        bal_row.try_get::<i32, _>("reserved_qty")?,
        bal_row.try_get::<i32, _>("allocated_qty")?,
    ) + bal_row.try_get::<i32, _>("bookable_future_qty")?;
    if avail < req.quantity {
        return Err(AppError::conflict("INSUFFICIENT_INVENTORY", format!("Only {avail} plants available.")));
    }

    sqlx::query("UPDATE inventory_balances SET reserved_qty = reserved_qty + $1, version = version + 1 WHERE id = $2")
        .bind(req.quantity)
        .bind(bal_id)
        .execute(&mut *tx)
        .await?;

    let totals = calculate_booking_totals(&[BookingLineInput { quantity: req.quantity, unit_price_paise }], 0, 0, 0)?;
    let booking_id = Uuid::new_v4();
    let public_ref = generate_public_ref("KGN-BK");
    let expires_at = Utc::now() + Duration::hours(24);
    let src = match req.booking_source.as_str() {
        "TELEPHONE" | "WHATSAPP" | "FARM_VISIT" | "OFFLINE" => req.booking_source.as_str(),
        _ => "ADMIN_MANUAL",
    };
    let pref = if req.delivery_preference == "SELF_PICKUP" { "SELF_PICKUP" } else { "TRANSPORTER_DELIVERY" };

    sqlx::query(
        r#"
        INSERT INTO bookings (
            id, public_reference, customer_id, season_id, booking_source, booking_status,
            payment_status, fulfilment_status, currency, subtotal_paise, total_paise, required_advance_paise,
            policy_version_id, delivery_preference, delivery_charge_status, delivery_address_snapshot, remarks,
            reservation_expires_at, created_by, created_at, updated_at, version
        )
        VALUES ($1, $2, $3, $4, $5::"BookingSource", 'AWAITING_ADVANCE', 'UNPAID', 'NOT_STARTED', 'INR', $6, $7, $8, $9, $10::"DeliveryPreference", CASE WHEN $10 = 'TRANSPORTER_DELIVERY' THEN 'PENDING_QUOTE' ELSE 'NOT_REQUIRED' END, '{}'::jsonb, $11, $12, $13, NOW(), NOW(), 1)
        "#,
    )
    .bind(booking_id)
    .bind(&public_ref)
    .bind(req.customer_id)
    .bind(req.season_id)
    .bind(src)
    .bind(totals.subtotal_paise)
    .bind(totals.total_paise)
    .bind(totals.required_advance_paise)
    .bind(policy_id)
    .bind(pref)
    .bind(&req.remarks)
    .bind(expires_at)
    .bind(auth.user_id.to_string())
    .execute(&mut *tx)
    .await?;

    let item_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO booking_items (id, booking_id, plant_variety_id, season_price_id, variety_name_snapshot, quantity, unit_price_paise, line_total_paise, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())",
    )
    .bind(item_id)
    .bind(booking_id)
    .bind(req.plant_variety_id)
    .bind(price_id)
    .bind(&variety_name)
    .bind(req.quantity)
    .bind(unit_price_paise)
    .bind(totals.subtotal_paise)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO inventory_reservations (id, booking_item_id, inventory_balance_id, quantity, status, expires_at, created_at, updated_at) VALUES ($1, $2, $3, $4, 'ACTIVE', $5, NOW(), NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(item_id)
    .bind(bal_id)
    .bind(req.quantity)
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "MANUAL_BOOKING_CREATED", "Booking", &booking_id.to_string(), None).await;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": booking_id, "publicReference": public_ref } }))))
}

// ============================================================================
// CUSTOMERS CREATE & DETAIL
// ============================================================================

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomerReq {
    pub full_name: String,
    pub mobile: String,
    pub email: Option<String>,
    pub category: Option<String>,
}

pub async fn create_customer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateCustomerReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("customer:create")?;

    let category = req.category.as_deref().unwrap_or("INDIVIDUAL_FARMER");
    if !matches!(category, "INDIVIDUAL_FARMER" | "COMMERCIAL_ORCHARD" | "NURSERY" | "DEALER" |
        "INSTITUTION" | "GOVERNMENT" | "INTERNATIONAL_ENQUIRY" | "OTHER") {
        return Err(AppError::bad_request("INVALID_CATEGORY", "Unknown customer category."));
    }
    let cid = Uuid::new_v4();
    let pub_ref = generate_public_ref("KGN-CUST");
    sqlx::query(
        r#"INSERT INTO customers (id, public_reference, full_name, email, mobile, category, registration_source, is_archived, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6::"CustomerCategory", 'ADMIN_MANUAL', false, NOW(), NOW())"#,
    )
    .bind(cid)
    .bind(&pub_ref)
    .bind(req.full_name.trim())
    .bind(&req.email)
    .bind(req.mobile.trim())
    .bind(category)
    .execute(&state.pool)
    .await?;

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "CUSTOMER_CREATED", "Customer", &cid.to_string(), None).await;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": cid, "publicReference": pub_ref } }))))
}

// ============================================================================
// NOTIFICATIONS, LANGUAGE MANAGEMENT, TEAM & PAYMENT ACCOUNT SETTINGS
// ============================================================================

pub async fn list_notifications(State(state): State<AppState>, headers: HeaderMap, axum::extract::Query(params): axum::extract::Query<super::past_dispatches::YearFilter>) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;
    let rows = sqlx::query("SELECT id, recipient_id, event_key, channel, language, title, body, status, created_at FROM notifications WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM created_at AT TIME ZONE 'Asia/Kolkata')=$1) ORDER BY created_at DESC LIMIT 100")
        .bind(params.year)
        .fetch_all(&state.pool)
        .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "recipientId": r.try_get::<String, _>("recipient_id").ok(),
                "eventKey": r.try_get::<String, _>("event_key").ok(),
                "channel": r.try_get::<String, _>("channel").ok(),
                "language": r.try_get::<String, _>("language").ok(),
                "title": r.try_get::<String, _>("title").ok(),
                "body": r.try_get::<String, _>("body").ok(),
                "status": r.try_get::<String, _>("status").ok(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BroadcastNotificationReq {
    pub title: String,
    pub body: String,
    pub channel: String,
    pub language: String,
}

pub async fn send_broadcast_notification(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<BroadcastNotificationReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let customers = sqlx::query("SELECT id FROM customers WHERE is_archived = false LIMIT 500")
        .fetch_all(&state.pool)
        .await?;

    let status = if req.channel == "IN_APP" { "DELIVERED" } else { "AWAITING_CONFIGURATION" };
    for c in &customers {
        let cid: Uuid = c.try_get("id")?;
        let _ = sqlx::query(
            "INSERT INTO notifications (id, recipient_id, event_key, channel, language, title, body, status, created_at) VALUES ($1, $2, 'ADMIN_ANNOUNCEMENT', $3, $4, $5, $6, $7, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(cid.to_string())
        .bind(&req.channel)
        .bind(&req.language)
        .bind(req.title.trim())
        .bind(req.body.trim())
        .bind(status)
        .execute(&state.pool)
        .await;
    }

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "NOTIFICATION_BROADCAST", "Notification", "ALL", Some(&req.title)).await;
    Ok(Json(json!({ "ok": true, "data": { "recipientsQueued": customers.len(), "status": status } })))
}

pub async fn list_team(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("team:manage")?;

    let rows = sqlx::query(
        r#"
        SELECT u.id, u.email, u.full_name, u.is_staff, u.is_active,
               COALESCE(ARRAY_AGG(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.id
        LEFT JOIN roles r ON r.id = ur.role_id
        GROUP BY u.id
        ORDER BY u.is_staff DESC, u.created_at DESC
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
                "email": r.try_get::<String, _>("email").ok(),
                "fullName": r.try_get::<String, _>("full_name").ok(),
                "isStaff": r.try_get::<bool, _>("is_staff").unwrap_or(false),
                "isActive": r.try_get::<bool, _>("is_active").unwrap_or(true),
                "roles": r.try_get::<Vec<String>, _>("roles").unwrap_or_default(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignRoleReq {
    pub email: String,
    pub role_code: String,
    pub is_staff: bool,
}

pub async fn assign_team_role(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AssignRoleReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("team:manage")?;

    let email = req.email.trim().to_lowercase();
    let user_id: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("USER_NOT_FOUND", "User must register first."))?;

    let role_id: Uuid = sqlx::query_scalar(
        "INSERT INTO roles (id, code, name) VALUES ($1, $2, $2) ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id",
    )
    .bind(Uuid::new_v4())
    .bind(req.role_code.trim().to_uppercase())
    .fetch_one(&state.pool)
    .await?;

    sqlx::query("UPDATE users SET is_staff = $1, updated_at = NOW() WHERE id = $2")
        .bind(req.is_staff)
        .bind(user_id)
        .execute(&state.pool)
        .await?;

    if req.is_staff {
        sqlx::query("INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(user_id)
            .bind(role_id)
            .execute(&state.pool)
            .await?;
    } else {
        sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
            .bind(user_id)
            .execute(&state.pool)
            .await?;
    }

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "TEAM_ROLE_UPDATED", "User", &user_id.to_string(), Some(&req.role_code)).await;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
}

pub async fn list_translation_overrides(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;
    let rows = sqlx::query("SELECT id, source_text, target_lang, translated_text, provider, updated_at FROM translation_cache ORDER BY updated_at DESC LIMIT 100")
        .fetch_all(&state.pool)
        .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<Uuid, _>("id").ok(),
                "sourceText": r.try_get::<String, _>("source_text").ok(),
                "targetLang": r.try_get::<String, _>("target_lang").ok(),
                "translatedText": r.try_get::<String, _>("translated_text").ok(),
                "provider": r.try_get::<String, _>("provider").ok(),
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTranslationReq {
    pub id: Uuid,
    pub translated_text: String,
}

pub async fn update_translation_override(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<UpdateTranslationReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;
    sqlx::query("UPDATE translation_cache SET translated_text = $1, provider = 'admin-manual', updated_at = NOW() WHERE id = $2")
        .bind(req.translated_text.trim())
        .bind(req.id)
        .execute(&state.pool)
        .await?;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentAccountReq {
    pub label: String,
    pub upi_id: Option<String>,
    pub bank_name: Option<String>,
    pub account_name: Option<String>,
    pub account_number: Option<String>,
    pub ifsc_code: Option<String>,
}

fn mask_acct(val: Option<&str>) -> String {
    let s = val.unwrap_or("").trim();
    if s.len() <= 4 {
        return "****".to_string();
    }
    format!("****{}", &s[s.len() - 4..])
}

pub async fn upsert_payment_account(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PaymentAccountReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("payment_account:manage")?;

    let mut tx = state.pool.begin().await?;

    let existing = sqlx::query(
        "SELECT id, upi_id, account_number FROM payment_accounts WHERE is_active = true LIMIT 1 FOR UPDATE",
    )
    .fetch_optional(&mut *tx)
    .await?;

    let (old_upi_masked, old_acct_masked) = match &existing {
        Some(row) => (
            mask_acct(row.try_get::<Option<String>, _>("upi_id").ok().flatten().as_deref()),
            mask_acct(row.try_get::<Option<String>, _>("account_number").ok().flatten().as_deref()),
        ),
        None => ("NONE".to_string(), "NONE".to_string()),
    };

    if let Some(row) = existing {
        let id: Uuid = row.try_get("id")?;
        sqlx::query(
            "UPDATE payment_accounts SET label = $1, upi_id = $2, bank_name = $3, account_name = $4, account_number = $5, ifsc_code = $6, updated_by = $7, updated_at = NOW() WHERE id = $8",
        )
        .bind(&req.label)
        .bind(&req.upi_id)
        .bind(&req.bank_name)
        .bind(&req.account_name)
        .bind(&req.account_number)
        .bind(&req.ifsc_code)
        .bind(auth.user_id.to_string())
        .bind(id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO payment_accounts (id, label, upi_id, bank_name, account_name, account_number, ifsc_code, is_active, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(&req.label)
        .bind(&req.upi_id)
        .bind(&req.bank_name)
        .bind(&req.account_name)
        .bind(&req.account_number)
        .bind(&req.ifsc_code)
        .bind(auth.user_id.to_string())
        .execute(&mut *tx)
        .await?;
    }

    // Atomic audit log & owner alert inside the same transaction; if audit fails, payout change rolls back.
    sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, previous_values, new_values, reason, created_at) VALUES ($1, $2, $3, 'PAYMENT_ACCOUNT_UPDATED', 'PAYMENT_ACCOUNT', 'PRIMARY', $4, $5, $6, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind(auth.roles.join(","))
    .bind(json!({ "upiMasked": old_upi_masked, "accountMasked": old_acct_masked }))
    .bind(json!({ "upiMasked": mask_acct(req.upi_id.as_deref()), "accountMasked": mask_acct(req.account_number.as_deref()), "approverEmail": auth.email }))
    .bind("Official UPI / bank account updated")
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO notifications (id, recipient_id, event_key, channel, language, title, body, status, created_at) VALUES ($1, $2, 'SECURITY_PAYOUT_UPDATED', 'IN_APP', 'en', $3, $4, 'DELIVERED', NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(auth.user_id.to_string())
    .bind("Security Alert: Official Payout Details Changed")
    .bind(format!("Official UPI/bank payout account was updated by {}.", auth.email))
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "saved": true } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageImportReq {
    pub import_type: String,
    pub filename: String,
    pub base64_data: String,
}

pub async fn stage_import(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<StageImportReq>,
) -> Result<Json<Value>, AppError> {
    use base64::Engine;
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("import:preview")?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(req.base64_data.trim())
        .map_err(|_| AppError::bad_request("INVALID_FILE", "Could not decode uploaded file."))?;

    if req.import_type == "PAST_DISPATCHES" {
        let data = super::past_dispatches::stage(&state.pool, &req.filename, &bytes, auth.user_id).await?;
        return Ok(Json(json!({"ok":true,"data":data})));
    }

    if req.import_type == "NOTEBOOK_ORDERS" {
        let data = crate::routes::notebook_import::stage_notebook_orders(
            &state.pool,
            &req.filename,
            &bytes,
            auth.user_id,
        )
        .await?;
        return Ok(Json(json!({ "ok": true, "data": data })));
    }

    let text = String::from_utf8_lossy(&bytes);

    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let header_line = lines
        .next()
        .ok_or_else(|| AppError::bad_request("EMPTY_FILE", "Uploaded CSV file is empty."))?;
    let headers_vec: Vec<String> = header_line
        .split(',')
        .map(|h| h.trim().trim_matches('"').to_lowercase())
        .collect();

    let mut valid_payloads: Vec<Value> = Vec::new();
    let mut errors: Vec<Value> = Vec::new();
    let mut total_rows = 0i32;

    for (idx, line) in lines.enumerate() {
        total_rows += 1;
        let row_num = (idx + 2) as i32;
        let cols: Vec<String> = line
            .split(',')
            .map(|c| c.trim().trim_matches('"').to_string())
            .collect();

        let mut map = serde_json::Map::new();
        for (i, h) in headers_vec.iter().enumerate() {
            let val = cols.get(i).cloned().unwrap_or_default();
            map.insert(h.clone(), Value::String(val));
        }

        let name = map
            .get("customer_name")
            .or_else(|| map.get("name"))
            .or_else(|| map.get("customer"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if name.is_empty() {
            errors.push(json!({
                "rowNumber": row_num,
                "field": "customer_name",
                "message": "Missing customer name"
            }));
        } else {
            valid_payloads.push(Value::Object(map));
        }
    }

    let valid_rows = valid_payloads.len() as i32;
    let error_rows = errors.len() as i32;
    let job_id = Uuid::new_v4();

    sqlx::query(
        r#"
        INSERT INTO import_jobs (id, import_type, filename, status, total_rows, valid_rows, error_rows, payload_json, errors_json, created_by, created_at)
        VALUES ($1, $2, $3, 'STAGED', $4, $5, $6, $7, $8, $9, NOW())
        "#,
    )
    .bind(job_id)
    .bind(&req.import_type)
    .bind(&req.filename)
    .bind(total_rows)
    .bind(valid_rows)
    .bind(error_rows)
    .bind(Value::Array(valid_payloads))
    .bind(Value::Array(errors.clone()))
    .bind(auth.user_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "id": job_id,
            "totalRows": total_rows,
            "validRows": valid_rows,
            "errorRows": error_rows,
            "errors": errors
        }
    })))
}

pub async fn confirm_import(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(job_id): axum::extract::Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("import:commit")?;

    let mut tx = state.pool.begin().await?;
    let job = sqlx::query("SELECT import_type, status, payload_json FROM import_jobs WHERE id = $1 FOR UPDATE")
        .bind(job_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("IMPORT_NOT_FOUND", "Import job not found."))?;

    let import_type: String = job.try_get("import_type")?;
    let status: String = job.try_get("status")?;
    if status == "CONFIRMED" {
        return Err(AppError::conflict("ALREADY_CONFIRMED", "Import job has already been confirmed."));
    }

    let payload: Value = job.try_get("payload_json")?;
    if import_type == "PAST_DISPATCHES" {
        let receipt = super::past_dispatches::confirm(&mut tx, job_id, payload, auth.user_id, auth.roles.join(",")).await?;
        tx.commit().await?;
        return Ok(Json(json!({"ok":true,"data":receipt})));
    }
    if import_type == "NOTEBOOK_ORDERS" {
        let receipt = crate::routes::notebook_import::confirm_notebook_orders(
            &mut tx,
            job_id,
            payload,
            auth.user_id,
            &auth.roles.join(","),
        )
        .await?;
        sqlx::query("UPDATE import_jobs SET status = 'CONFIRMED', confirmed_at = NOW() WHERE id = $1")
            .bind(job_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        let receipt_summary = receipt.to_string();
        write_audit(
            &state.pool,
            auth.user_id,
            &auth.roles.join(","),
            "NOTEBOOK_IMPORT_CONFIRMED",
            "ImportJob",
            &job_id.to_string(),
            Some(&receipt_summary),
        )
        .await;
        return Ok(Json(json!({ "ok": true, "data": receipt })));
    }
    let rows = payload.as_array().cloned().unwrap_or_default();
    let mut processed = 0i32;

    for row in rows {
        let obj = match row.as_object() {
            Some(o) => o,
            None => continue,
        };
        let customer_name = obj
            .get("customer_name")
            .or_else(|| obj.get("name"))
            .or_else(|| obj.get("customer"))
            .and_then(|v| v.as_str())
            .unwrap_or("Historical Grower")
            .to_string();
        let mobile = obj.get("mobile").or_else(|| obj.get("phone")).and_then(|v| v.as_str()).map(str::to_string);
        let season_label = obj.get("season").and_then(|v| v.as_str()).map(str::to_string);
        let variety_name = obj.get("variety").and_then(|v| v.as_str()).map(str::to_string);
        let quantity: i32 = obj
            .get("quantity")
            .or_else(|| obj.get("plants"))
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(0);
        let total_rupees: i64 = obj
            .get("amount")
            .or_else(|| obj.get("total_inr"))
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(0);

        sqlx::query(
            r#"
            INSERT INTO historical_records (id, import_job_id, season_label, customer_name, mobile, variety_name, quantity, total_amount_paise, raw_row_json, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(job_id)
        .bind(season_label)
        .bind(customer_name)
        .bind(mobile)
        .bind(variety_name)
        .bind(quantity)
        .bind(total_rupees * 100)
        .bind(row)
        .execute(&mut *tx)
        .await?;
        processed += 1;
    }

    sqlx::query("UPDATE import_jobs SET status = 'CONFIRMED', confirmed_at = NOW() WHERE id = $1")
        .bind(job_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "HISTORICAL_IMPORT_CONFIRMED", "ImportJob", &job_id.to_string(), None).await;

    Ok(Json(json!({ "ok": true, "data": { "processedRows": processed } })))
}

pub async fn list_contact_inquiries(
    axum::extract::Query(params): axum::extract::Query<super::past_dispatches::YearFilter>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;
    auth.require_permission("customer:view")?;

    let rows = sqlx::query(
        r#"
        SELECT id, public_reference, full_name, mobile, email, subject, message, status,
               inquiry_category, booking_reference, payment_reference, amount_inr, payment_date,
               admin_reply, replied_by, replied_at, delivery_status,
               assigned_to_id, assigned_to_name, internal_notes, linked_customer_id, linked_booking_id,
               created_at
        FROM contact_inquiries WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM created_at AT TIME ZONE 'Asia/Kolkata')=$1)
        ORDER BY created_at DESC
        LIMIT 200
        "#,
    )
    .bind(params.year)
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
                "email": r.try_get::<Option<String>, _>("email").ok().flatten(),
                "subject": r.try_get::<String, _>("subject").ok(),
                "message": r.try_get::<String, _>("message").ok(),
                "inquiryCategory": r.try_get::<Option<String>, _>("inquiry_category").ok().flatten(),
                "bookingReference": r.try_get::<Option<String>, _>("booking_reference").ok().flatten(),
                "paymentReference": r.try_get::<Option<String>, _>("payment_reference").ok().flatten(),
                "amountInr": r.try_get::<Option<String>, _>("amount_inr").ok().flatten(),
                "paymentDate": r.try_get::<Option<String>, _>("payment_date").ok().flatten(),
                "status": r.try_get::<String, _>("status").ok(),
                "adminReply": r.try_get::<Option<String>, _>("admin_reply").ok().flatten(),
                "repliedBy": r.try_get::<Option<String>, _>("replied_by").ok().flatten(),
                "repliedAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("replied_at").ok().flatten(),
                "deliveryStatus": r.try_get::<Option<String>, _>("delivery_status").ok().flatten(),
                "assignedToId": r.try_get::<Option<String>, _>("assigned_to_id").ok().flatten(),
                "assignedToName": r.try_get::<Option<String>, _>("assigned_to_name").ok().flatten(),
                "internalNotes": r.try_get::<Option<String>, _>("internal_notes").ok().flatten(),
                "linkedCustomerId": r.try_get::<Option<Uuid>, _>("linked_customer_id").ok().flatten(),
                "linkedBookingId": r.try_get::<Option<Uuid>, _>("linked_booking_id").ok().flatten(),
                "createdAt": r.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInquiryStatusReq {
    pub status: Option<String>,
    pub assign_to_me: Option<bool>,
    pub internal_notes: Option<String>,
    pub linked_customer_id: Option<Uuid>,
    pub linked_booking_id: Option<Uuid>,
}

pub async fn update_contact_inquiry_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateInquiryStatusReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;
    auth.require_permission("customer:view")?;

    let status_opt = match req.status.as_deref() {
        Some(s) => match s.trim().to_uppercase().as_str() {
            "NEW" | "IN_PROGRESS" | "RESOLVED" => Some(s.trim().to_uppercase()),
            _ => return Err(AppError::bad_request("INVALID_STATUS", "Status must be NEW, IN_PROGRESS, or RESOLVED.")),
        },
        None => None,
    };

    let (assign_id, assign_name) = if req.assign_to_me.unwrap_or(false) {
        (Some(auth.user_id.to_string()), Some(auth.full_name.clone()))
    } else {
        (None, None)
    };

    sqlx::query(
        r#"
        UPDATE contact_inquiries
        SET status = COALESCE($1, status),
            assigned_to_id = COALESCE($2, assigned_to_id),
            assigned_to_name = COALESCE($3, assigned_to_name),
            internal_notes = COALESCE($4, internal_notes),
            linked_customer_id = COALESCE($5, linked_customer_id),
            linked_booking_id = COALESCE($6, linked_booking_id)
        WHERE id = $7
        "#,
    )
    .bind(&status_opt)
    .bind(&assign_id)
    .bind(&assign_name)
    .bind(req.internal_notes.as_deref().map(str::trim))
    .bind(req.linked_customer_id)
    .bind(req.linked_booking_id)
    .bind(id)
    .execute(&state.pool)
    .await?;

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "INQUIRY_UPDATED", "ContactInquiry", &id.to_string(), status_opt.as_deref()).await;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyInquiryReq {
    pub reply_message: String,
    pub status: Option<String>,
}

pub async fn reply_to_contact_inquiry(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<ReplyInquiryReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;
    auth.require_permission("customer:view")?;

    let reply_msg = req.reply_message.trim();
    if reply_msg.is_empty() || reply_msg.len() > 2000 {
        return Err(AppError::bad_request(
            "INVALID_REPLY",
            "Reply message is required and must be at most 2,000 characters.",
        ));
    }

    let inq = sqlx::query(
        "SELECT public_reference, full_name, mobile, email, subject FROM contact_inquiries WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("INQUIRY_NOT_FOUND", "Contact inquiry not found."))?;

    let public_ref: String = inq.try_get("public_reference")?;
    let full_name: String = inq.try_get("full_name")?;
    let email: Option<String> = inq.try_get("email")?;
    let subject: String = inq.try_get("subject")?;

    let next_status = match req.status.as_deref().unwrap_or("RESOLVED").trim().to_uppercase().as_str() {
        "IN_PROGRESS" => "IN_PROGRESS",
        _ => "RESOLVED",
    };

    // Attempt real email delivery via Resend if RESEND_API_KEY and customer email are configured.
    let mut delivery_status = if email.is_none() {
        "NO_EMAIL_ON_FILE".to_string()
    } else {
        "AWAITING_CONFIGURATION".to_string()
    };

    if let (Some(to_email), Some(resend_key)) = (
        email.as_deref().filter(|s| !s.trim().is_empty()),
        std::env::var("RESEND_API_KEY")
            .ok()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty()),
    ) {
        let from_addr = std::env::var("MAIL_FROM")
            .unwrap_or_else(|_| "Kishtwar Gold Nuts LLP <onboarding@resend.dev>".to_string());
        let client = reqwest::Client::new();
        let resp = client
            .post("https://api.resend.com/emails")
            .bearer_auth(resend_key)
            .json(&json!({
                "from": from_addr,
                "to": [to_email],
                "subject": format!("Re: [{public_ref}] {subject}"),
                "text": format!("Hello {full_name},\n\n{reply_msg}\n\n— Kishtwar Gold Nuts LLP\nReference: {public_ref}")
            }))
            .send()
            .await;
        delivery_status = match resp {
            Ok(r) if r.status().is_success() => "EMAIL_SENT".to_string(),
            _ => "EMAIL_FAILED".to_string(),
        };
    }

    sqlx::query(
        r#"
        UPDATE contact_inquiries
        SET admin_reply = $1,
            replied_by = $2,
            replied_at = NOW(),
            delivery_status = $3,
            status = $4
        WHERE id = $5
        "#,
    )
    .bind(reply_msg)
    .bind(&auth.email)
    .bind(&delivery_status)
    .bind(next_status)
    .bind(id)
    .execute(&state.pool)
    .await?;

    write_audit(
        &state.pool,
        auth.user_id,
        &auth.roles.join(","),
        "INQUIRY_REPLIED",
        "ContactInquiry",
        &id.to_string(),
        Some(&delivery_status),
    )
    .await;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "replied": true,
            "status": next_status,
            "deliveryStatus": delivery_status
        }
    })))
}
