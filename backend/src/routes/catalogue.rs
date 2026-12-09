use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;

use crate::error::AppError;
use crate::routes::AppState;

#[derive(Deserialize)]
pub struct PlantQuery {
    pub q: Option<String>,
}

pub async fn list_plants(
    State(state): State<AppState>,
    Query(query): Query<PlantQuery>,
) -> Result<Json<Value>, AppError> {
    let q = query.q.unwrap_or_default().trim().to_string();
    let like = format!("%{q}%");

    let rows = sqlx::query(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.name_hi, pv.variety_code, pv.botanical_name,
               pv.category, pv.description, pv.description_hi, pv.plant_age, pv.rootstock_info,
               pv.climatic_conditions, pv.planting_guide, pv.planting_guide_hi,
               pv.min_booking_qty, pv.max_booking_qty,
               s.id AS season_id, s.name AS season_name,
               sp.unit_price_paise,
               COALESCE((
                   SELECT SUM(GREATEST(0, ib.quality_approved_qty + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - ib.allocated_qty))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS available_qty
        FROM plant_varieties pv
        LEFT JOIN seasons s ON s.status = 'OPEN' AND s.is_archived = false
        LEFT JOIN season_prices sp ON sp.plant_variety_id = pv.id AND sp.season_id = s.id AND sp.is_active = true
        WHERE pv.is_active = true
          AND ($1 = '' OR pv.name ILIKE $2 OR pv.name_hi ILIKE $2 OR pv.botanical_name ILIKE $2)
        ORDER BY pv.name ASC
        "#,
    )
    .bind(&q)
    .bind(&like)
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let price: Option<i64> = r.try_get("unit_price_paise").ok().flatten();
            json!({
                "id": r.try_get::<uuid::Uuid, _>("id").ok(),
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
                "minBookingQty": r.try_get::<i32, _>("min_booking_qty").ok(),
                "maxBookingQty": r.try_get::<i32, _>("max_booking_qty").ok(),
                "currentSeasonId": r.try_get::<Option<uuid::Uuid>, _>("season_id").ok().flatten(),
                "currentSeasonName": r.try_get::<Option<String>, _>("season_name").ok().flatten(),
                "unitPricePaise": price.map(|p| p.to_string()),
                "availableQty": r.try_get::<i64, _>("available_qty").unwrap_or(0)
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn get_plant_by_slug(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<Value>, AppError> {
    let r = sqlx::query(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.name_hi, pv.variety_code, pv.botanical_name,
               pv.category, pv.description, pv.description_hi, pv.plant_age, pv.rootstock_info,
               pv.climatic_conditions, pv.planting_guide, pv.planting_guide_hi,
               pv.min_booking_qty, pv.max_booking_qty,
               s.id AS season_id, s.name AS season_name,
               sp.unit_price_paise,
               COALESCE((
                   SELECT SUM(GREATEST(0, ib.quality_approved_qty + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - ib.allocated_qty))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS available_qty
        FROM plant_varieties pv
        LEFT JOIN seasons s ON s.status = 'OPEN' AND s.is_archived = false
        LEFT JOIN season_prices sp ON sp.plant_variety_id = pv.id AND sp.season_id = s.id AND sp.is_active = true
        WHERE pv.slug = $1 AND pv.is_active = true
        "#,
    )
    .bind(&slug)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("VARIETY_NOT_FOUND", "Plant variety not found."))?;

    let price: Option<i64> = r.try_get("unit_price_paise").ok().flatten();
    Ok(Json(json!({
        "ok": true,
        "data": {
            "id": r.try_get::<uuid::Uuid, _>("id")?,
            "slug": r.try_get::<String, _>("slug")?,
            "name": r.try_get::<String, _>("name")?,
            "nameHi": r.try_get::<String, _>("name_hi")?,
            "varietyCode": r.try_get::<String, _>("variety_code")?,
            "botanicalName": r.try_get::<String, _>("botanical_name")?,
            "category": r.try_get::<String, _>("category")?,
            "description": r.try_get::<String, _>("description")?,
            "descriptionHi": r.try_get::<String, _>("description_hi")?,
            "plantAge": r.try_get::<String, _>("plant_age")?,
            "rootstockInfo": r.try_get::<String, _>("rootstock_info")?,
            "climaticConditions": r.try_get::<String, _>("climatic_conditions")?,
            "plantingGuide": r.try_get::<String, _>("planting_guide")?,
            "plantingGuideHi": r.try_get::<String, _>("planting_guide_hi")?,
            "minBookingQty": r.try_get::<i32, _>("min_booking_qty")?,
            "maxBookingQty": r.try_get::<i32, _>("max_booking_qty")?,
            "currentSeasonId": r.try_get::<Option<uuid::Uuid>, _>("season_id").ok().flatten(),
            "currentSeasonName": r.try_get::<Option<String>, _>("season_name").ok().flatten(),
            "unitPricePaise": price.map(|p| p.to_string()),
            "availableQty": r.try_get::<i64, _>("available_qty").unwrap_or(0)
        }
    })))
}

pub async fn get_company(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let profile = sqlx::query(
        "SELECT legal_name, brand_name, email, phone, address FROM company_profiles LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?;

    let accounts = sqlx::query(
        "SELECT id, label, upi_id, bank_name, account_name, account_number, ifsc_code FROM payment_accounts WHERE is_active = true",
    )
    .fetch_all(&state.pool)
    .await?;

    let profile_json = profile.map(|p| {
        json!({
            "legalName": p.try_get::<String, _>("legal_name").ok(),
            "brandName": p.try_get::<String, _>("brand_name").ok(),
            "email": p.try_get::<String, _>("email").ok(),
            "phone": p.try_get::<String, _>("phone").ok(),
            "address": p.try_get::<String, _>("address").ok(),
        })
    });

    let accounts_json: Vec<Value> = accounts
        .into_iter()
        .map(|a| {
            json!({
                "id": a.try_get::<uuid::Uuid, _>("id").ok(),
                "label": a.try_get::<String, _>("label").ok(),
                "upiId": a.try_get::<Option<String>, _>("upi_id").ok().flatten(),
                "bankName": a.try_get::<Option<String>, _>("bank_name").ok().flatten(),
                "accountName": a.try_get::<Option<String>, _>("account_name").ok().flatten(),
                "accountNumber": a.try_get::<Option<String>, _>("account_number").ok().flatten(),
                "ifscCode": a.try_get::<Option<String>, _>("ifsc_code").ok().flatten(),
            })
        })
        .collect();

    Ok(Json(json!({
        "ok": true,
        "data": { "profile": profile_json, "paymentAccounts": accounts_json }
    })))
}

pub async fn get_current_policy(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let p = sqlx::query(
        "SELECT version_code, title, title_hi, content_en, content_hi FROM policy_versions WHERE is_current = true ORDER BY published_at DESC LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?;

    let data = p.map(|r| {
        json!({
            "versionCode": r.try_get::<String, _>("version_code").ok(),
            "title": r.try_get::<String, _>("title").ok(),
            "titleHi": r.try_get::<String, _>("title_hi").ok(),
            "contentEn": r.try_get::<String, _>("content_en").ok(),
            "contentHi": r.try_get::<String, _>("content_hi").ok(),
        })
    });

    Ok(Json(json!({ "ok": true, "data": data })))
}

pub async fn list_seasons(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT id, code, name, name_hi, financial_year, status::text, dispatch_status::text,
               booking_opens_at, booking_closes_at, final_payment_opens_at, final_payment_deadline,
               expected_dispatch_start, expected_dispatch_end, public_announcement_en, public_announcement_hi
        FROM seasons
        WHERE status IN ('OPEN', 'UPCOMING') AND is_archived = false
        ORDER BY booking_opens_at ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.try_get::<uuid::Uuid, _>("id").ok(),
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
                "publicAnnouncementEn": r.try_get::<Option<String>, _>("public_announcement_en").ok().flatten(),
                "publicAnnouncementHi": r.try_get::<Option<String>, _>("public_announcement_hi").ok().flatten(),
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn verify_document(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<Value>, AppError> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err(AppError::bad_request("INVALID_TOKEN", "Verification token is required."));
    }

    if let Some(d) = sqlx::query(
        r#"
        SELECT d.dispatch_number, d.created_at, b.public_reference
        FROM dispatches d
        JOIN bookings b ON b.id = d.booking_id
        WHERE d.dispatch_number = $1 OR d.id::text = $1
        LIMIT 1
        "#,
    )
    .bind(trimmed)
    .fetch_optional(&state.pool)
    .await?
    {
        return Ok(Json(json!({
            "ok": true,
            "data": {
                "documentNumber": d.try_get::<String, _>("dispatch_number").ok(),
                "documentType": "DISPATCH_NOTE",
                "issuedAt": d.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                "version": 1,
                "bookingReference": d.try_get::<String, _>("public_reference").ok(),
            }
        })));
    }

    if let Some(b) = sqlx::query(
        "SELECT public_reference, created_at FROM bookings WHERE public_reference = $1 OR id::text = $1 LIMIT 1",
    )
    .bind(trimmed)
    .fetch_optional(&state.pool)
    .await?
    {
        return Ok(Json(json!({
            "ok": true,
            "data": {
                "documentNumber": b.try_get::<String, _>("public_reference").ok(),
                "documentType": "BOOKING_CONFIRMATION",
                "issuedAt": b.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at").ok(),
                "version": 1,
                "bookingReference": b.try_get::<String, _>("public_reference").ok(),
            }
        })));
    }

    Err(AppError::not_found("DOCUMENT_NOT_FOUND", "No issued booking or dispatch document matches this verification token."))
}
