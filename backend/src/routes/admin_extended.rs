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
               pv.min_booking_qty, pv.max_booking_qty, pv.is_active,
               (SELECT sp.unit_price_paise FROM season_prices sp JOIN seasons s ON s.id = sp.season_id
                WHERE sp.plant_variety_id = pv.id AND sp.is_active = true AND s.status = 'OPEN' LIMIT 1) AS active_price_paise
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
            planting_guide, planting_guide_hi, min_booking_qty, max_booking_qty, is_active, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, true, NOW(), NOW())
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
    .execute(&mut *tx)
    .await?;

    // Set fixed price & initial inventory for the current OPEN season if one exists
    if let Some(season_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM seasons WHERE status = 'OPEN' AND is_archived = false ORDER BY booking_opens_at DESC LIMIT 1",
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
    pub is_active: Option<bool>,
}

pub async fn update_variety_price(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(variety_id): Path<Uuid>,
    Json(req): Json<UpdateVarietyPriceReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("inventory:manage")?;

    if let Some(active) = req.is_active {
        sqlx::query("UPDATE plant_varieties SET is_active = $1, updated_at = NOW() WHERE id = $2")
            .bind(active)
            .bind(variety_id)
            .execute(&state.pool)
            .await?;
    }

    if let Some(season_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM seasons WHERE status = 'OPEN' AND is_archived = false ORDER BY booking_opens_at DESC LIMIT 1",
    )
    .fetch_optional(&state.pool)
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
        .execute(&state.pool)
        .await?;
    }

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "VARIETY_PRICE_UPDATED", "PlantVariety", &variety_id.to_string(), None).await;
    Ok(Json(json!({ "ok": true, "data": { "updated": true } })))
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

    let bal_row = sqlx::query(
        r#"
        SELECT id, quality_approved_qty, bookable_future_qty, safety_buffer_qty, reserved_qty, allocated_qty
        FROM inventory_balances
        WHERE season_id = $1 AND plant_variety_id = $2
        FOR UPDATE
        LIMIT 1
        "#,
    )
    .bind(req.season_id)
    .bind(req.plant_variety_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::conflict("INVENTORY_NOT_FOUND", "No inventory balance found."))?;

    let bal_id: Uuid = bal_row.try_get("id")?;
    let avail = bal_row.try_get::<i32, _>("quality_approved_qty")?
        + bal_row.try_get::<i32, _>("bookable_future_qty")?
        - bal_row.try_get::<i32, _>("safety_buffer_qty")?
        - bal_row.try_get::<i32, _>("reserved_qty")?
        - bal_row.try_get::<i32, _>("allocated_qty")?;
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
            policy_version_id, delivery_preference, delivery_address_snapshot, remarks,
            reservation_expires_at, created_by, created_at, updated_at, version
        )
        VALUES ($1, $2, $3, $4, $5::"BookingSource", 'AWAITING_ADVANCE', 'UNPAID', 'NOT_STARTED', 'INR', $6, $7, $8, $9, $10::"DeliveryPreference", '{}'::jsonb, $11, $12, $13, NOW(), NOW(), 1)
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

    let cid = Uuid::new_v4();
    let pub_ref = generate_public_ref("KGN-CUST");
    sqlx::query(
        r#"INSERT INTO customers (id, public_reference, full_name, email, mobile, category, registration_source, is_archived, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'INDIVIDUAL_FARMER'::"CustomerCategory", 'ADMIN_MANUAL', false, NOW(), NOW())"#,
    )
    .bind(cid)
    .bind(&pub_ref)
    .bind(req.full_name.trim())
    .bind(&req.email)
    .bind(req.mobile.trim())
    .execute(&state.pool)
    .await?;

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "CUSTOMER_CREATED", "Customer", &cid.to_string(), None).await;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": { "id": cid, "publicReference": pub_ref } }))))
}

// ============================================================================
// NOTIFICATIONS, LANGUAGE MANAGEMENT, TEAM & PAYMENT ACCOUNT SETTINGS
// ============================================================================

pub async fn list_notifications(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("dashboard:view")?;
    let rows = sqlx::query("SELECT id, recipient_id, event_key, channel, language, title, body, status, created_at FROM notifications ORDER BY created_at DESC LIMIT 100")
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

pub async fn upsert_payment_account(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PaymentAccountReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM payment_accounts WHERE is_active = true LIMIT 1")
        .fetch_optional(&state.pool)
        .await?;

    if let Some(id) = existing {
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
        .execute(&state.pool)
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
        .execute(&state.pool)
        .await?;
    }

    write_audit(&state.pool, auth.user_id, &auth.roles.join(","), "PAYMENT_ACCOUNT_UPDATED", "PaymentAccount", "PRIMARY", None).await;
    Ok(Json(json!({ "ok": true, "data": { "saved": true } })))
}
