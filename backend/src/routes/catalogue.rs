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

fn compute_availability(
    season_status: Option<&str>,
    price: Option<i64>,
    sellable_qty: i64,
) -> (bool, Option<&'static str>, i64, Option<String>) {
    let valid_price = price.filter(|&p| p > 0);
    match season_status {
        Some("OPEN") => {
            if valid_price.is_none() {
                (false, Some("PRICE_NOT_SET"), 0, None)
            } else if sellable_qty <= 0 {
                (false, Some("SOLD_OUT"), 0, valid_price.map(|p| p.to_string()))
            } else {
                (true, None, sellable_qty, valid_price.map(|p| p.to_string()))
            }
        }
        Some("PAUSED") => (false, Some("SEASON_PAUSED"), 0, valid_price.map(|p| p.to_string())),
        Some("UPCOMING") => (false, Some("SEASON_UPCOMING"), 0, valid_price.map(|p| p.to_string())),
        _ => (false, Some("SEASON_CLOSED"), 0, valid_price.map(|p| p.to_string())),
    }
}

fn map_plant_row(r: &sqlx::postgres::PgRow) -> Value {
    let price: Option<i64> = r.try_get("unit_price_paise").ok().flatten();
    let season_status: Option<String> = r.try_get("season_status").ok().flatten();
    let sellable_qty: i64 = r.try_get::<i64, _>("sellable_qty").unwrap_or(0);
    let ready_qty: i64 = r.try_get::<i64, _>("ready_sellable_qty").unwrap_or(sellable_qty);
    let future_qty: i64 = r.try_get::<i64, _>("bookable_future_qty").unwrap_or(0);
    let (bookable, unbookable_reason, available_qty, price_str) =
        compute_availability(season_status.as_deref(), price, sellable_qty);
    let slug_val: Option<String> = r.try_get("slug").ok();

    json!({
        "id": r.try_get::<uuid::Uuid, _>("id").ok(),
        "slug": slug_val,
        "canonicalSlug": slug_val,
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
        "imageUrl": r.try_get::<Option<String>, _>("image_url").ok().flatten(),
        "currentSeasonId": r.try_get::<Option<uuid::Uuid>, _>("season_id").ok().flatten(),
        "currentSeasonName": r.try_get::<Option<String>, _>("season_name").ok().flatten(),
        "currentSeasonStatus": season_status,
        "unitPricePaise": price_str,
        "availableQty": available_qty,
        "readySellableQty": ready_qty.max(0),
        "bookableFutureQty": future_qty.max(0),
        "bookable": bookable,
        "unbookableReason": unbookable_reason
    })
}

pub async fn list_plants(
    State(state): State<AppState>,
    Query(query): Query<PlantQuery>,
) -> Result<Json<Value>, AppError> {
    let q = query.q.unwrap_or_default().trim().to_string();
    let like = format!("%{q}%");

    let plants_sql = format!(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.name_hi, pv.variety_code, pv.botanical_name,
               pv.category, pv.description, pv.description_hi, pv.plant_age, pv.rootstock_info,
               pv.climatic_conditions, pv.planting_guide, pv.planting_guide_hi,
               pv.min_booking_qty, pv.max_booking_qty, pv.image_url,
               s.id AS season_id, s.name AS season_name, s.status::text AS season_status,
               sp.unit_price_paise,
               COALESCE((
                   SELECT SUM(GREATEST(0, ({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS sellable_qty,
               COALESCE((
                   SELECT SUM(GREATEST(0, ({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS ready_sellable_qty,
               COALESCE((
                   SELECT SUM(GREATEST(0, ib.bookable_future_qty))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS bookable_future_qty
        FROM plant_varieties pv
        LEFT JOIN LATERAL (
            SELECT id, name, status
            FROM seasons
            WHERE is_archived = false
            ORDER BY CASE status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'UPCOMING' THEN 2 ELSE 3 END,
                     booking_opens_at DESC
            LIMIT 1
        ) s ON true
        LEFT JOIN season_prices sp ON sp.plant_variety_id = pv.id AND sp.season_id = s.id AND sp.is_active = true
        WHERE pv.is_active = true
          AND ($1 = '' OR pv.name ILIKE $2 OR pv.name_hi ILIKE $2 OR pv.botanical_name ILIKE $2)
        ORDER BY pv.name ASC
        "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );
    let rows = sqlx::query(&plants_sql)
        .bind(&q)
        .bind(&like)
        .fetch_all(&state.pool)
        .await?;

    let list: Vec<Value> = rows.iter().map(map_plant_row).collect();
    Ok(Json(json!({ "ok": true, "data": list })))
}

pub async fn get_plant_by_slug(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<Value>, AppError> {
    let base_sql = format!(
        r#"
        SELECT pv.id, pv.slug, pv.name, pv.name_hi, pv.variety_code, pv.botanical_name,
               pv.category, pv.description, pv.description_hi, pv.plant_age, pv.rootstock_info,
               pv.climatic_conditions, pv.planting_guide, pv.planting_guide_hi,
               pv.min_booking_qty, pv.max_booking_qty, pv.image_url,
               s.id AS season_id, s.name AS season_name, s.status::text AS season_status,
               sp.unit_price_paise,
               COALESCE((
                   SELECT SUM(GREATEST(0, ({qc}) + ib.bookable_future_qty - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS sellable_qty,
               COALESCE((
                   SELECT SUM(GREATEST(0, ({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS ready_sellable_qty,
               COALESCE((
                   SELECT SUM(GREATEST(0, ib.bookable_future_qty))
                   FROM inventory_balances ib
                   WHERE ib.plant_variety_id = pv.id AND ib.season_id = s.id
               ), 0)::bigint AS bookable_future_qty
        FROM plant_varieties pv
        LEFT JOIN LATERAL (
            SELECT id, name, status
            FROM seasons
            WHERE is_archived = false
            ORDER BY CASE status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'UPCOMING' THEN 2 ELSE 3 END,
                     booking_opens_at DESC
            LIMIT 1
        ) s ON true
        LEFT JOIN season_prices sp ON sp.plant_variety_id = pv.id AND sp.season_id = s.id AND sp.is_active = true
    "#,
        qc = crate::stock::LOT_QC_PASSED_READY_SQL,
        assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
    );

    let direct = sqlx::query(&format!("{base_sql} WHERE pv.slug = $1 AND pv.is_active = true"))
        .bind(&slug)
        .fetch_optional(&state.pool)
        .await?;

    if let Some(r) = direct {
        return Ok(Json(json!({ "ok": true, "data": map_plant_row(&r) })));
    }

    let redirected = sqlx::query(&format!(
        "{base_sql} JOIN plant_variety_slug_redirects r ON r.plant_variety_id = pv.id WHERE r.old_slug = $1 AND pv.is_active = true LIMIT 1"
    ))
    .bind(&slug)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("VARIETY_NOT_FOUND", "Plant variety not found."))?;

    let mut data = map_plant_row(&redirected);
    if let Some(obj) = data.as_object_mut() {
        obj.insert("redirectedFrom".to_string(), json!(slug));
    }
    Ok(Json(json!({ "ok": true, "data": data })))
}

pub async fn get_company(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let profile = sqlx::query(
        "SELECT legal_name, brand_name, email, phone, address, gstin, llpin, logo_url, tagline, tagline_hi, support_phone, support_email, support_hours_ist, grievance_officer_name, grievance_contact FROM company_profiles LIMIT 1",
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
            "gstin": p.try_get::<Option<String>, _>("gstin").ok().flatten(),
            "llpin": p.try_get::<Option<String>, _>("llpin").ok().flatten(),
            "logoUrl": p.try_get::<Option<String>, _>("logo_url").ok().flatten(),
            "tagline": p.try_get::<Option<String>, _>("tagline").ok().flatten(),
            "taglineHi": p.try_get::<Option<String>, _>("tagline_hi").ok().flatten(),
            "supportPhone": p.try_get::<Option<String>, _>("support_phone").ok().flatten(),
            "supportEmail": p.try_get::<Option<String>, _>("support_email").ok().flatten(),
            "supportHoursIst": p.try_get::<Option<String>, _>("support_hours_ist").ok().flatten(),
            "grievanceOfficerName": p.try_get::<Option<String>, _>("grievance_officer_name").ok().flatten(),
            "grievanceContact": p.try_get::<Option<String>, _>("grievance_contact").ok().flatten(),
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
        WHERE status IN ('OPEN', 'PAUSED', 'UPCOMING') AND is_archived = false
        ORDER BY CASE status::text WHEN 'OPEN' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END, booking_opens_at ASC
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertSubReq {
    pub email: String,
    pub plant_variety_id: Option<uuid::Uuid>,
}

pub async fn subscribe_availability_alert(
    State(state): State<AppState>,
    Json(req): Json<AlertSubReq>,
) -> Result<Json<Value>, AppError> {
    let email = req.email.trim().to_lowercase();
    if !email.contains('@') || email.len() < 5 {
        return Err(AppError::bad_request("INVALID_EMAIL", "Please enter a valid email address."));
    }

    sqlx::query(
        r#"
        INSERT INTO availability_alerts (id, email, plant_variety_id, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, true, NOW(), NOW())
        ON CONFLICT (email, plant_variety_id)
        DO UPDATE SET is_active = true, updated_at = NOW()
        "#,
    )
    .bind(uuid::Uuid::new_v4())
    .bind(&email)
    .bind(req.plant_variety_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({ "ok": true, "data": { "subscribed": true, "email": email } })))
}

pub async fn unsubscribe_availability_alert(
    State(state): State<AppState>,
    Json(req): Json<AlertSubReq>,
) -> Result<Json<Value>, AppError> {
    let email = req.email.trim().to_lowercase();
    if email.is_empty() {
        return Err(AppError::bad_request("INVALID_EMAIL", "Email is required."));
    }
    sqlx::query("UPDATE availability_alerts SET is_active = false, updated_at = NOW() WHERE email = $1")
        .bind(&email)
        .execute(&state.pool)
        .await?;
    Ok(Json(json!({ "ok": true, "data": { "unsubscribed": true } })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactInquiryReq {
    pub full_name: String,
    pub mobile: String,
    pub email: Option<String>,
    pub subject: Option<String>,
    pub message: String,
    pub inquiry_category: Option<String>,
    pub booking_reference: Option<String>,
    pub payment_reference: Option<String>,
    pub amount_inr: Option<String>,
    pub payment_date: Option<String>,
}

pub async fn submit_contact_inquiry(
    State(state): State<AppState>,
    Json(req): Json<ContactInquiryReq>,
) -> Result<Json<Value>, AppError> {
    let full_name = req.full_name.trim();
    let mobile = req.mobile.trim();
    let message = req.message.trim();
    if full_name.is_empty() || mobile.is_empty() || message.is_empty() {
        return Err(AppError::bad_request(
            "MISSING_FIELDS",
            "Name, mobile number, and message are required.",
        ));
    }
    if full_name.len() > 120 || mobile.len() > 20 || message.len() > 2000 {
        return Err(AppError::bad_request(
            "FIELD_TOO_LONG",
            "Name (max 120), mobile (max 20), or message (max 2000) exceeds allowed length.",
        ));
    }
    if let Some(em) = req.email.as_deref().map(str::trim) {
        if em.len() > 160 {
            return Err(AppError::bad_request("FIELD_TOO_LONG", "Email exceeds maximum length."));
        }
    }

    // Throttle: max 5 inquiries per normalized mobile number within 15 minutes
    let digits_only: String = mobile.chars().filter(|c| c.is_ascii_digit()).collect();
    let normalized_mobile = if digits_only.len() > 10 {
        digits_only[digits_only.len() - 10..].to_string()
    } else if !digits_only.is_empty() {
        digits_only
    } else {
        mobile.to_lowercase()
    };

    let recent_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM contact_inquiries WHERE regexp_replace(mobile, '[^0-9]', '', 'g') LIKE '%' || $1 AND created_at > NOW() - INTERVAL '15 minutes'",
    )
    .bind(&normalized_mobile)
    .fetch_one(&state.pool)
    .await?;
    if recent_count >= 5 {
        return Err(AppError::conflict(
            "TOO_MANY_REQUESTS",
            "Too many inquiries submitted recently. Please wait 15 minutes before submitting again.",
        ));
    }

    let id = uuid::Uuid::new_v4();
    let suffix = id.to_string().split('-').next().unwrap_or("INQ").to_uppercase();
    let public_ref = format!("KGN-INQ-{suffix}");
    let subject = req
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("General Nursery Inquiry");

    let category = match req.inquiry_category.as_deref() {
        Some("PAYMENT_EXCEPTION" | "UNMATCHED_PAYMENT" | "DAMAGED_PLANTS" | "NON_FULFILMENT") => {
            req.inquiry_category.as_deref().unwrap_or("GENERAL")
        }
        _ => "GENERAL",
    };

    sqlx::query(
        r#"
        INSERT INTO contact_inquiries (
            id, public_reference, full_name, mobile, email, subject, message,
            inquiry_category, booking_reference, payment_reference, amount_inr, payment_date,
            status, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'NEW', NOW())
        "#,
    )
    .bind(id)
    .bind(&public_ref)
    .bind(full_name)
    .bind(mobile)
    .bind(req.email.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(subject)
    .bind(message)
    .bind(category)
    .bind(req.booking_reference.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(req.payment_reference.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(req.amount_inr.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(req.payment_date.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .execute(&state.pool)
    .await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "id": id,
            "publicReference": public_ref,
            "status": "NEW"
        }
    })))
}
