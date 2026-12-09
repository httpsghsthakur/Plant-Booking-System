use axum::{
    extract::State,
    http::{header::SET_COOKIE, HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::{extract_cookie, resolve_session_from_headers};
use crate::crypto::{generate_public_ref, hash_password_argon2id, random_token_hex, sha256_hex, verify_password_argon2id};
use crate::error::AppError;
use crate::routes::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterReq {
    pub email: String,
    pub password: String,
    pub full_name: String,
    pub mobile: String,
    pub preferred_lang: Option<String>,
}

fn validate_strong_password(password: &str) -> Result<(), AppError> {
    let ok = password.len() >= 8
        && password.len() <= 128
        && password.chars().any(|c| c.is_ascii_uppercase())
        && password.chars().any(|c| c.is_ascii_lowercase())
        && password.chars().any(|c| c.is_ascii_digit());
    if !ok {
        return Err(AppError::bad_request(
            "WEAK_PASSWORD",
            "Password must be 8–128 chars with uppercase, lowercase, and a digit.",
        ));
    }
    Ok(())
}

pub async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterReq>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    validate_strong_password(&req.password)?;
    let email = req.email.trim().to_lowercase();
    if !email.contains('@') {
        return Err(AppError::bad_request("INVALID_EMAIL", "Valid email is required."));
    }

    let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await?;
    if exists.is_some() {
        return Err(AppError::conflict("EMAIL_EXISTS", "An account with this email already exists."));
    }

    let password_hash = hash_password_argon2id(&req.password).map_err(AppError::internal)?;
    let raw_token = random_token_hex(32);
    let token_hash = sha256_hex(raw_token.as_bytes());
    let expires_at = Utc::now() + Duration::hours(24);
    let lang = req.preferred_lang.unwrap_or_else(|| "en".to_string());

    let mut tx = state.pool.begin().await?;
    let user_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO users (id, email, password_hash, full_name, mobile, is_staff, is_active, preferred_lang, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, false, true, $6, NOW(), NOW())
        RETURNING id
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(&email)
    .bind(&password_hash)
    .bind(req.full_name.trim())
    .bind(req.mobile.trim())
    .bind(&lang)
    .fetch_one(&mut *tx)
    .await?;

    let customer_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO customers (id, public_reference, full_name, email, mobile, category, registration_source, is_archived, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, 'INDIVIDUAL_FARMER'::"CustomerCategory", 'ONLINE_WEB', false, NOW(), NOW())
        RETURNING id
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(generate_public_ref("KGN-CUST"))
    .bind(req.full_name.trim())
    .bind(&email)
    .bind(req.mobile.trim())
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO customer_account_links (id, customer_id, user_id, verified_at, linked_by)
        VALUES ($1, $2, $3, NOW(), 'SELF_REGISTRATION')
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(customer_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
        VALUES ($1, $2, $3, $4, NOW())
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(&token_hash)
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let mut data = json!({
        "userId": user_id,
        "customerId": customer_id,
        "email": email
    });
    if state.config.node_env != "production" {
        data["devVerificationToken"] = json!(raw_token);
    }

    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "data": data }))))
}

#[derive(Deserialize)]
pub struct LoginReq {
    pub email: String,
    pub password: String,
}

pub async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginReq>,
) -> Result<impl IntoResponse, AppError> {
    let email = req.email.trim().to_lowercase();
    state.throttle.check_locked(&email)?;

    let user_row = sqlx::query(
        r#"
        SELECT id, email, password_hash, full_name, is_staff, is_active, email_verified_at, preferred_lang
        FROM users
        WHERE email = $1
        "#,
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = user_row else {
        // Constant-time dummy Argon2id check prevents timing-based account enumeration
        let _ = verify_password_argon2id(
            &req.password,
            "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        );
        state.throttle.record_failure(&email);
        return Err(AppError::unauthorized("Invalid email or password."));
    };

    let is_active: bool = row.try_get("is_active")?;
    let password_hash: String = row.try_get("password_hash")?;
    if !is_active || !verify_password_argon2id(&req.password, &password_hash) {
        state.throttle.record_failure(&email);
        return Err(AppError::unauthorized("Invalid email or password."));
    }

    state.throttle.clear(&email);
    let user_id: Uuid = row.try_get("id")?;
    let is_staff: bool = row.try_get("is_staff")?;
    let full_name: String = row.try_get("full_name")?;
    let preferred_lang: String = row.try_get("preferred_lang")?;

    let raw_session = random_token_hex(32);
    let session_hash = sha256_hex(raw_session.as_bytes());
    let expires_at = Utc::now() + Duration::hours(state.config.session_ttl_hours);

    let require_mfa = std::env::var("REQUIRE_STAFF_MFA").as_deref() == Ok("true");
    let session_mfa_verified = !(is_staff && require_mfa);

    sqlx::query(
        r#"
        INSERT INTO sessions (id, user_id, token_hash, mfa_verified, expires_at, created_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(&session_hash)
    .bind(session_mfa_verified)
    .bind(expires_at)
    .execute(&state.pool)
    .await?;

    let secure_flag = if state.config.node_env == "production" { "; Secure" } else { "" };
    let cookie_val = format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}{}",
        state.config.session_cookie_name,
        raw_session,
        state.config.session_ttl_hours * 3600,
        secure_flag
    );

    let mut headers = HeaderMap::new();
    headers.insert(
        SET_COOKIE,
        HeaderValue::from_str(&cookie_val).map_err(|_| AppError::internal("Invalid cookie header"))?,
    );

    Ok((
        headers,
        Json(json!({
            "ok": true,
            "data": {
                "user": {
                    "id": user_id,
                    "email": email,
                    "fullName": full_name,
                    "isStaff": is_staff,
                    "preferredLang": preferred_lang
                }
            }
        })),
    ))
}

pub async fn logout(State(state): State<AppState>, req_headers: HeaderMap) -> Result<impl IntoResponse, AppError> {
    if let Some(raw_token) = extract_cookie(&req_headers, &state.config.session_cookie_name) {
        let token_hash = sha256_hex(raw_token.as_bytes());
        sqlx::query("UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL")
            .bind(&token_hash)
            .execute(&state.pool)
            .await?;
    }

    let cookie_val = format!(
        "{}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        state.config.session_cookie_name
    );
    let mut headers = HeaderMap::new();
    headers.insert(
        SET_COOKIE,
        HeaderValue::from_str(&cookie_val).map_err(|_| AppError::internal("Invalid cookie header"))?,
    );
    Ok((headers, Json(json!({ "ok": true, "data": { "loggedOut": true } }))))
}

#[derive(Deserialize)]
pub struct VerifyEmailReq {
    pub token: String,
}

pub async fn verify_email(
    State(state): State<AppState>,
    Json(req): Json<VerifyEmailReq>,
) -> Result<Json<Value>, AppError> {
    let token_hash = sha256_hex(req.token.as_bytes());
    let row = sqlx::query(
        "SELECT id, user_id, expires_at, used_at FROM email_verification_tokens WHERE token_hash = $1",
    )
    .bind(&token_hash)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::bad_request("INVALID_OR_EXPIRED_TOKEN", "Invalid verification token."))?;

    let used_at: Option<chrono::DateTime<Utc>> = row.try_get("used_at")?;
    let expires_at: chrono::DateTime<Utc> = row.try_get("expires_at")?;
    if used_at.is_some() || expires_at < Utc::now() {
        return Err(AppError::bad_request("INVALID_OR_EXPIRED_TOKEN", "Verification token expired or used."));
    }

    let token_id: Uuid = row.try_get("id")?;
    let user_id: Uuid = row.try_get("user_id")?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1")
        .bind(token_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE users SET email_verified_at = NOW() WHERE id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(Json(json!({ "ok": true, "data": { "verified": true } })))
}

pub async fn get_profile(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = crate::auth::require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;

    let user_row = sqlx::query(
        "SELECT id, email, full_name, mobile, preferred_lang, email_verified_at, created_at FROM users WHERE id = $1",
    )
    .bind(auth.user_id)
    .fetch_one(&state.pool)
    .await?;

    let customer_json = if let Some(cid) = auth.customer_id {
        let crow = sqlx::query(
            r#"
            SELECT id, public_reference, full_name, email, mobile, whatsapp, category::text AS category,
                   address_line, village, tehsil, district, state, pincode
            FROM customers WHERE id = $1
            "#,
        )
        .bind(cid)
        .fetch_optional(&state.pool)
        .await?;

        crow.map(|c| {
            json!({
                "id": c.try_get::<Uuid, _>("id").ok(),
                "publicReference": c.try_get::<String, _>("public_reference").ok(),
                "fullName": c.try_get::<String, _>("full_name").ok(),
                "email": c.try_get::<Option<String>, _>("email").ok().flatten(),
                "mobile": c.try_get::<String, _>("mobile").ok(),
                "whatsapp": c.try_get::<Option<String>, _>("whatsapp").ok().flatten(),
                "category": c.try_get::<String, _>("category").ok(),
                "addressLine": c.try_get::<Option<String>, _>("address_line").ok().flatten(),
                "village": c.try_get::<Option<String>, _>("village").ok().flatten(),
                "tehsil": c.try_get::<Option<String>, _>("tehsil").ok().flatten(),
                "district": c.try_get::<Option<String>, _>("district").ok().flatten(),
                "state": c.try_get::<Option<String>, _>("state").ok().flatten(),
                "pincode": c.try_get::<Option<String>, _>("pincode").ok().flatten(),
            })
        })
    } else {
        None
    };

    Ok(Json(json!({
        "ok": true,
        "data": {
            "userId": auth.user_id,
            "email": user_row.try_get::<String, _>("email").ok(),
            "fullName": user_row.try_get::<String, _>("full_name").ok(),
            "mobile": user_row.try_get::<Option<String>, _>("mobile").ok().flatten(),
            "preferredLang": user_row.try_get::<String, _>("preferred_lang").unwrap_or_else(|_| "en".to_string()),
            "emailVerified": user_row.try_get::<Option<chrono::DateTime<Utc>>, _>("email_verified_at").ok().flatten().is_some(),
            "createdAt": user_row.try_get::<chrono::DateTime<Utc>, _>("created_at").ok(),
            "isStaff": auth.is_staff,
            "roles": auth.roles,
            "customer": customer_json
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfileReq {
    pub full_name: String,
    pub mobile: String,
    pub whatsapp: Option<String>,
    pub preferred_lang: Option<String>,
    pub address_line: Option<String>,
    pub village: Option<String>,
    pub tehsil: Option<String>,
    pub district: Option<String>,
    pub state: Option<String>,
    pub pincode: Option<String>,
}

pub async fn update_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<UpdateProfileReq>,
) -> Result<Json<Value>, AppError> {
    let auth = crate::auth::require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;

    let full_name = req.full_name.trim();
    let mobile = req.mobile.trim();
    if full_name.is_empty() || mobile.is_empty() {
        return Err(AppError::bad_request("INVALID_PROFILE", "Full name and mobile number are required."));
    }
    let lang = req.preferred_lang.unwrap_or_else(|| "en".to_string());

    let mut tx = state.pool.begin().await?;
    sqlx::query("UPDATE users SET full_name = $1, mobile = $2, preferred_lang = $3, updated_at = NOW() WHERE id = $4")
        .bind(full_name)
        .bind(mobile)
        .bind(&lang)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;

    if let Some(cid) = auth.customer_id {
        sqlx::query(
            r#"
            UPDATE customers
            SET full_name = $1,
                mobile = $2,
                whatsapp = $3,
                address_line = $4,
                village = $5,
                tehsil = $6,
                district = $7,
                state = $8,
                pincode = $9,
                updated_at = NOW()
            WHERE id = $10
            "#,
        )
        .bind(full_name)
        .bind(mobile)
        .bind(req.whatsapp.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.address_line.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.village.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.tehsil.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.district.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.state.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(req.pincode.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(cid)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "data": { "updated": true, "fullName": full_name, "preferredLang": lang } })))
}

pub async fn session(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>, AppError> {
    let auth = resolve_session_from_headers(&state.pool, &headers, &state.config.session_cookie_name).await?;
    match auth {
        None => Ok(Json(json!({ "ok": true, "data": { "authenticated": false, "user": null } }))),
        Some(ctx) => Ok(Json(json!({
            "ok": true,
            "data": {
                "authenticated": true,
                "user": {
                    "userId": ctx.user_id,
                    "email": ctx.email,
                    "fullName": ctx.full_name,
                    "isStaff": ctx.is_staff,
                    "roles": ctx.roles,
                    "permissions": ctx.permissions.into_iter().collect::<Vec<_>>(),
                    "customerId": ctx.customer_id,
                    "preferredLang": ctx.preferred_lang
                }
            }
        }))),
    }
}
