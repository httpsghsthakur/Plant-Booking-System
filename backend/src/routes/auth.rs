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
use crate::config::AppConfig;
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
    if state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request(
            "OTP_REQUIRED",
            "Please complete customer registration using email OTP verification.",
        ));
    }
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
    if email.len() > 254 || req.password.len() > 512 || email.is_empty() || req.password.is_empty() {
        return Err(AppError::unauthorized("Invalid email or password."));
    }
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
    let has_staff_role: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.code <> 'CUSTOMER')",
    )
    .bind(user_id)
    .fetch_one(&state.pool)
    .await?;

    if state.config.customer_email_otp_enabled && !is_staff && !has_staff_role {
        return Err(AppError::forbidden(
            "OTP_REQUIRED",
            "Customer sign-in requires email OTP verification.",
        ));
    }
    let full_name: String = row.try_get("full_name")?;
    let preferred_lang: String = row.try_get("preferred_lang")?;

    let raw_session = random_token_hex(32);
    let session_hash = sha256_hex(raw_session.as_bytes());
    let expires_at = Utc::now() + Duration::hours(state.config.session_ttl_hours);

    let require_mfa = crate::config::staff_mfa_required();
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
    crate::auth_sync::registration_committed();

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

// ============================================================================
// Customer Email OTP (Registration & Login — Authenticated SMTP over TLS)
// ============================================================================

const OTP_EXPIRY_SECONDS: i64 = 300;
const OTP_RESEND_COOLDOWN_SECONDS: i64 = 60;
const OTP_MAX_ATTEMPTS: i32 = 5;

fn valid_otp_code(code: &str) -> bool {
    code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit())
}

fn extract_client_ip_hash(headers: &HeaderMap) -> String {
    // Set by the server from the peer or configured trusted reverse proxy.
    let ip = headers.get("x-kgn-peer").and_then(|v| v.to_str().ok()).unwrap_or("unknown");
    sha256_hex(ip.as_bytes())
}

async fn bump_otp_rate_limit<'a>(
    pool: impl sqlx::Executor<'a, Database = sqlx::Postgres>,
    bucket_key: &str,
    window_seconds: i64,
    max_hits: i32,
) -> Result<(), AppError> {
    let hits: i32 = sqlx::query_scalar(
        r#"
        INSERT INTO otp_rate_limits (bucket_key, window_started_at, hit_count)
        VALUES ($1, NOW(), 1)
        ON CONFLICT (bucket_key) DO UPDATE
        SET hit_count = CASE
                WHEN otp_rate_limits.window_started_at < NOW() - ($2::bigint * INTERVAL '1 second') THEN 1
                ELSE otp_rate_limits.hit_count + 1
            END,
            window_started_at = CASE
                WHEN otp_rate_limits.window_started_at < NOW() - ($2::bigint * INTERVAL '1 second') THEN NOW()
                ELSE otp_rate_limits.window_started_at
            END
        RETURNING hit_count
        "#,
    )
    .bind(bucket_key)
    .bind(window_seconds)
    .fetch_one(pool)
    .await?;

    if hits > max_hits {
        return Err(AppError::too_many_requests(
            "Too many verification requests. Please wait before trying again.",
        ));
    }
    Ok(())
}

async fn reserve_send(pool: &sqlx::PgPool, ip: &str, email: &str, flow: &str) -> Result<(), AppError> {
    // A rejected request must not consume the shared delivery quota.
    let mut tx = pool.begin().await?;
    bump_otp_rate_limit(&mut *tx, &format!("otp:send:ip:{ip}"), 900, 10).await?;
    bump_otp_rate_limit(&mut *tx, &format!("otp:send:cd:{flow}:{email}"), OTP_RESEND_COOLDOWN_SECONDS, 1)
        .await.map_err(|err| if err.status == StatusCode::TOO_MANY_REQUESTS {
            AppError::new(err.status, "OTP_COOLDOWN", "Wait 60 seconds before requesting another code.")
        } else { err })?;
    bump_otp_rate_limit(&mut *tx, &format!("otp:send:15m:{email}"), 900, 3).await?;
    bump_otp_rate_limit(&mut *tx, "otp:send:global", 900, 120).await?;
    tx.commit().await?;
    Ok(())
}

// Reserve outside the challenge lock so concurrent resends cannot exhaust the
// connection pool waiting for a second connection. Recheck under FOR UPDATE.
async fn reserve_resend(pool: &sqlx::PgPool, ip: &str, id: Uuid, hash: &str, purpose: &str) -> Result<(), AppError> {
    let row = sqlx::query(
        "SELECT email, flow_token_hash, resend_available_at FROM email_otp_challenges
         WHERE id = $1 AND purpose = $2 AND consumed_at IS NULL AND invalidated_at IS NULL
           AND attempt_count < max_attempts AND expires_at > clock_timestamp()"
    ).bind(id).bind(purpose).fetch_optional(pool).await?
        .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Please restart verification."))?;
    if !crate::otp::verify_otp_hmac_ct(row.try_get("flow_token_hash")?, hash) {
        return Err(AppError::bad_request("INVALID_CHALLENGE", "Please restart verification."));
    }
    if row.try_get::<chrono::DateTime<Utc>, _>("resend_available_at")? > Utc::now() {
        return Err(AppError::new(StatusCode::TOO_MANY_REQUESTS, "OTP_COOLDOWN", "Wait 60 seconds before resending."));
    }
    let email = sha256_hex(row.try_get::<String, _>("email")?.as_bytes());
    let flow = if purpose == "CUSTOMER_REGISTER" { "reg" } else { "login" };
    reserve_send(pool, ip, &email, flow).await
}

async fn get_otp_rate_hits(pool: &mut sqlx::PgConnection, bucket_key: &str, window_seconds: i64) -> Result<i32, AppError> {
    let hits: Option<i32> = sqlx::query_scalar(
        "SELECT hit_count FROM otp_rate_limits WHERE bucket_key = $1 AND window_started_at >= NOW() - ($2::bigint * INTERVAL '1 second')",
    )
    .bind(bucket_key)
    .bind(window_seconds)
    .fetch_optional(pool)
    .await?;
    Ok(hits.unwrap_or(0))
}

async fn purge_expired_otp_records(pool: &sqlx::PgPool) {
    let _ = sqlx::query(
        "DELETE FROM email_otp_challenges WHERE expires_at < NOW() - INTERVAL '1 day'",
    )
    .execute(pool)
    .await;
    let _ = sqlx::query(
        "DELETE FROM pending_customer_signups WHERE expires_at < NOW() OR (consumed_at IS NOT NULL AND created_at < NOW() - INTERVAL '1 day')",
    )
    .execute(pool)
    .await;
    let _ = sqlx::query(
        "DELETE FROM otp_rate_limits WHERE window_started_at < NOW() - INTERVAL '2 hours'",
    )
    .execute(pool)
    .await;
}

async fn issue_rotated_session_cookie(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    state: &AppState,
    req_headers: &HeaderMap,
    user_id: Uuid,
    mfa_verified: bool,
    customer_otp_verified: bool,
) -> Result<HeaderValue, AppError> {
    if let Some(old_raw) = extract_cookie(req_headers, &state.config.session_cookie_name) {
        let old_hash = sha256_hex(old_raw.as_bytes());
        sqlx::query("UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL")
            .bind(&old_hash)
            .execute(&mut **tx)
            .await?;
    }
    let raw_session = random_token_hex(32);
    let session_hash = sha256_hex(raw_session.as_bytes());
    let expires_at = Utc::now() + Duration::hours(state.config.session_ttl_hours);

    sqlx::query(
        "INSERT INTO sessions (id, user_id, token_hash, mfa_verified, expires_at, created_at, customer_otp_verified) VALUES ($1, $2, $3, $4, $5, NOW(), $6)",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(&session_hash)
    .bind(mfa_verified)
    .bind(expires_at)
    .bind(customer_otp_verified)
    .execute(&mut **tx)
    .await?;

    let secure_flag = if state.config.node_env == "production" { "; Secure" } else { "" };
    let cookie_val = format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}{}",
        state.config.session_cookie_name,
        raw_session,
        state.config.session_ttl_hours * 3600,
        secure_flag
    );
    HeaderValue::from_str(&cookie_val).map_err(|_| AppError::internal("Invalid cookie header"))
}

pub async fn otp_config(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "ok": true,
        "data": {
            "enabled": state.config.customer_email_otp_enabled
        }
    }))
}

pub async fn otp_register_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<RegisterReq>,
) -> Result<Json<Value>, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    validate_strong_password(&req.password)?;
    let email = req.email.trim().to_lowercase();
    if email.parse::<lettre::Address>().is_err() || email.len() > 254 {
        return Err(AppError::bad_request("INVALID_EMAIL", "Valid email is required."));
    }
    let full_name = req.full_name.trim();
    let mobile = req.mobile.trim();
    if full_name.is_empty() || full_name.chars().count() > 120 || !(8..=20).contains(&mobile.len()) {
        return Err(AppError::bad_request("INVALID_PROFILE", "Full name and valid mobile number are required."));
    }

    let ip_hash = extract_client_ip_hash(&headers);
    let email_hash = sha256_hex(email.as_bytes());
    reserve_send(&state.pool, &ip_hash, &email_hash, "reg").await?;

    purge_expired_otp_records(&state.pool).await;

    let exists: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM users WHERE LOWER(TRIM(email)) = $1 LIMIT 1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    let challenge_id = Uuid::new_v4();
    let challenge_token = random_token_hex(32);

    if exists.is_some() {
        // Generic response: do not reveal account existence or overwrite existing account.
        return Ok(Json(json!({
            "ok": true,
            "data": {
                "challengeId": challenge_id,
                "challengeToken": challenge_token,
                "maskedEmail": crate::otp::mask_email(&email),
                "expiresInSeconds": OTP_EXPIRY_SECONDS,
                "resendCooldownSeconds": OTP_RESEND_COOLDOWN_SECONDS,
                "message": "If this email is eligible for registration, a 6-digit verification code has been sent."
            }
        })));
    }

    let password_hash = hash_password_argon2id(&req.password).map_err(AppError::internal)?;
    let lang = req.preferred_lang.filter(|v| v == "hi").unwrap_or_else(|| "en".to_string());
    let pending_id = Uuid::new_v4();
    let flow_token_hash = sha256_hex(challenge_token.as_bytes());
    let code = crate::otp::generate_6_digit_otp();
    let otp_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_REGISTER",
        challenge_id,
        &flow_token_hash,
        &email,
        pending_id,
        &code,
    )?;

    let issued = std::time::Instant::now();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'REPLACED' WHERE email = $1 AND purpose = 'CUSTOMER_REGISTER' AND consumed_at IS NULL AND invalidated_at IS NULL",
    )
    .bind(&email)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO pending_customer_signups (id, email, password_hash, full_name, mobile, preferred_lang, expires_at, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW() + INTERVAL '15 minutes', NOW())
        "#,
    )
    .bind(pending_id)
    .bind(&email)
    .bind(&password_hash)
    .bind(full_name)
    .bind(mobile)
    .bind(&lang)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO email_otp_challenges (
            id, purpose, pending_signup_id, email, flow_token_hash, otp_hmac_hex,
            attempt_count, max_attempts, expires_at, resend_available_at, created_at
        )
        VALUES ($1, 'CUSTOMER_REGISTER', $2, $3, $4, $5, 0, $6, NOW() + INTERVAL '5 minutes', NOW() + INTERVAL '60 seconds', NOW())
        "#,
    )
    .bind(challenge_id)
    .bind(pending_id)
    .bind(&email)
    .bind(&flow_token_hash)
    .bind(&otp_hmac)
    .bind(OTP_MAX_ATTEMPTS)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    if let Err(err) = crate::otp::send_otp_smtp(&state.config, &email, &code, "CUSTOMER_REGISTER", &lang).await {
        let _ = sqlx::query(
            "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'SMTP_FAILED' WHERE id = $1",
        )
        .bind(challenge_id)
        .execute(&state.pool)
        .await;
        return Err(err);
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "challengeId": challenge_id,
            "challengeToken": challenge_token,
            "maskedEmail": crate::otp::mask_email(&email),
            "expiresInSeconds": OTP_EXPIRY_SECONDS - issued.elapsed().as_secs() as i64,
            "resendCooldownSeconds": OTP_RESEND_COOLDOWN_SECONDS - issued.elapsed().as_secs() as i64,
            "message": "If this email is eligible for registration, a 6-digit verification code has been sent."
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpVerifyReq {
    pub challenge_id: Uuid,
    pub challenge_token: String,
    pub code: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpResendReq {
    pub challenge_id: Uuid,
    pub challenge_token: String,
}

pub async fn otp_register_verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<OtpVerifyReq>,
) -> Result<impl IntoResponse, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    let clean_code = &req.code;
    if !valid_otp_code(clean_code) {
        return Err(AppError::bad_request("INVALID_OTP", "Enter the 6-digit verification code."));
    }

    let ip_hash = extract_client_ip_hash(&headers);
    bump_otp_rate_limit(&state.pool, &format!("otp:verify:ip:{ip_hash}"), 900, 25).await?;

    let flow_hash = sha256_hex(req.challenge_token.as_bytes());
    let mut tx = state.pool.begin().await?;

    let ch = sqlx::query(
        r#"
        SELECT id, pending_signup_id, email, flow_token_hash, otp_hmac_hex,
               attempt_count, max_attempts, expires_at, consumed_at, invalidated_at
        FROM email_otp_challenges
        WHERE id = $1 AND purpose = 'CUSTOMER_REGISTER'
        FOR UPDATE
        "#,
    )
    .bind(req.challenge_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(ch_row) = ch else {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    };

    let stored_flow_hash: String = ch_row.try_get("flow_token_hash")?;
    let email: String = ch_row.try_get("email")?;
    let pending_id: Option<Uuid> = ch_row.try_get("pending_signup_id")?;
    let stored_hmac: String = ch_row.try_get("otp_hmac_hex")?;
    let attempts: i32 = ch_row.try_get("attempt_count")?;
    let max_attempts: i32 = ch_row.try_get("max_attempts")?;
    let expires_at: chrono::DateTime<Utc> = ch_row.try_get("expires_at")?;
    let consumed_at: Option<chrono::DateTime<Utc>> = ch_row.try_get("consumed_at")?;
    let invalidated_at: Option<chrono::DateTime<Utc>> = ch_row.try_get("invalidated_at")?;

    if !crate::otp::verify_otp_hmac_ct(&stored_flow_hash, &flow_hash)
        || consumed_at.is_some()
        || invalidated_at.is_some()
        || expires_at <= Utc::now()
        || attempts >= max_attempts
    {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let Some(pid) = pending_id else {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    };

    let email_hash = sha256_hex(email.as_bytes());
    let rolling_fails = get_otp_rate_hits(&mut *tx, &format!("otp:fail:15m:{email_hash}"), 900).await?;
    if rolling_fails >= 10 {
        return Err(AppError::too_many_requests("Too many failed verification attempts. Please wait 15 minutes."));
    }

    let candidate_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_REGISTER",
        req.challenge_id,
        &stored_flow_hash,
        &email,
        pid,
        clean_code,
    )?;

    if !crate::otp::verify_otp_hmac_ct(&stored_hmac, &candidate_hmac) {
        let next_attempts = attempts + 1;
        sqlx::query(
            r#"
            UPDATE email_otp_challenges
            SET attempt_count = $1,
                invalidated_at = CASE WHEN $1 >= max_attempts THEN NOW() ELSE invalidated_at END,
                invalidation_reason = CASE WHEN $1 >= max_attempts THEN 'MAX_ATTEMPTS' ELSE invalidation_reason END
            WHERE id = $2
            "#,
        )
        .bind(next_attempts)
        .bind(req.challenge_id)
        .execute(&mut *tx)
        .await?;
        bump_otp_rate_limit(&mut *tx, &format!("otp:fail:15m:{email_hash}"), 900, 100).await?;
        tx.commit().await?;
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let pending = sqlx::query(
        "SELECT email, password_hash, full_name, mobile, preferred_lang, expires_at, consumed_at FROM pending_customer_signups WHERE id = $1 FOR UPDATE",
    )
    .bind(pid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."))?;

    if pending.try_get::<String, _>("email")? != email
        || pending.try_get::<Option<chrono::DateTime<Utc>>, _>("consumed_at")?.is_some()
        || pending.try_get::<chrono::DateTime<Utc>, _>("expires_at")? <= Utc::now()
    {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let existing_user: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM users WHERE LOWER(TRIM(email)) = $1 LIMIT 1",
    )
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;
    if existing_user.is_some() {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let full_name: String = pending.try_get("full_name")?;
    let mobile: String = pending.try_get("mobile")?;
    let password_hash: String = pending.try_get("password_hash")?;
    let preferred_lang: String = pending.try_get("preferred_lang")?;

    sqlx::query("UPDATE email_otp_challenges SET consumed_at = NOW() WHERE id = $1")
        .bind(req.challenge_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE pending_customer_signups SET consumed_at = NOW() WHERE id = $1")
        .bind(pid)
        .execute(&mut *tx)
        .await?;

    let user_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO users (id, email, password_hash, full_name, mobile, email_verified_at, is_staff, is_active, preferred_lang, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW(), false, true, $6, NOW(), NOW())
        "#,
    )
    .bind(user_id)
    .bind(&email)
    .bind(&password_hash)
    .bind(&full_name)
    .bind(&mobile)
    .bind(&preferred_lang)
    .execute(&mut *tx)
    .await?;

    let customer_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO customers (id, public_reference, full_name, email, mobile, category, registration_source, is_archived, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, 'INDIVIDUAL_FARMER'::"CustomerCategory", 'ONLINE_WEB', false, NOW(), NOW())
        "#,
    )
    .bind(customer_id)
    .bind(generate_public_ref("KGN-CUST"))
    .bind(&full_name)
    .bind(&email)
    .bind(&mobile)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO customer_account_links (id, customer_id, user_id, verified_at, linked_by) VALUES ($1, $2, $3, NOW(), 'SELF_REGISTRATION')",
    )
    .bind(Uuid::new_v4())
    .bind(customer_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    let cookie_val = issue_rotated_session_cookie(&mut tx, &state, &headers, user_id, true, true).await?;
    tx.commit().await?;
    crate::auth_sync::registration_committed();

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(SET_COOKIE, cookie_val);

    Ok((
        resp_headers,
        Json(json!({
            "ok": true,
            "data": {
                "user": {
                    "id": user_id,
                    "email": email,
                    "fullName": full_name,
                    "isStaff": false,
                    "preferredLang": preferred_lang
                }
            }
        })),
    ))
}

pub async fn otp_register_resend(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<OtpResendReq>,
) -> Result<Json<Value>, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    let ip_hash = extract_client_ip_hash(&headers);
    let flow_hash = sha256_hex(req.challenge_token.as_bytes());

    reserve_resend(&state.pool, &ip_hash, req.challenge_id, &flow_hash, "CUSTOMER_REGISTER").await?;
    let issued = std::time::Instant::now();
    let mut tx = state.pool.begin().await?;
    let old = sqlx::query(
        r#"SELECT pending_signup_id, email, flow_token_hash, attempt_count, resend_available_at
           FROM email_otp_challenges
           WHERE id = $1 AND purpose = 'CUSTOMER_REGISTER'
             AND consumed_at IS NULL AND invalidated_at IS NULL
             AND attempt_count < max_attempts AND expires_at > clock_timestamp()
           FOR UPDATE"#,
    )
    .bind(req.challenge_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."))?;

    let stored_flow_hash: String = old.try_get("flow_token_hash")?;
    if !crate::otp::verify_otp_hmac_ct(&stored_flow_hash, &flow_hash) {
        return Err(AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."));
    }
    let resend_at: chrono::DateTime<Utc> = old.try_get("resend_available_at")?;
    if resend_at > Utc::now() {
        return Err(AppError::too_many_requests("Please wait for the 60-second cooldown before requesting a new code."));
    }
    let email: String = old.try_get("email")?;
    let pid: Uuid = old
        .try_get::<Option<Uuid>, _>("pending_signup_id")?
        .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."))?;
    let prev_attempts: i32 = old.try_get("attempt_count")?;

    let lang: String = sqlx::query_scalar("SELECT preferred_lang FROM pending_customer_signups WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW()")
        .bind(pid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Please restart registration."))?;

    let new_challenge_id = Uuid::new_v4();
    let new_code = crate::otp::generate_6_digit_otp();
    let otp_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_REGISTER",
        new_challenge_id,
        &stored_flow_hash,
        &email,
        pid,
        &new_code,
    )?;

    sqlx::query(
        "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'RESENT' WHERE id = $1",
    )
    .bind(req.challenge_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO email_otp_challenges (
            id, purpose, pending_signup_id, email, flow_token_hash, otp_hmac_hex,
            attempt_count, max_attempts, expires_at, resend_available_at, created_at
        )
        VALUES ($1, 'CUSTOMER_REGISTER', $2, $3, $4, $5, $6, $7, NOW() + INTERVAL '5 minutes', NOW() + INTERVAL '60 seconds', NOW())
        "#,
    )
    .bind(new_challenge_id)
    .bind(pid)
    .bind(&email)
    .bind(&stored_flow_hash)
    .bind(&otp_hmac)
    .bind(prev_attempts)
    .bind(OTP_MAX_ATTEMPTS)
    .execute(&mut *tx)
    .await?;
    crate::otp::send_otp_smtp(&state.config, &email, &new_code, "CUSTOMER_REGISTER", &lang).await?;
    tx.commit().await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "challengeId": new_challenge_id,
            "challengeToken": req.challenge_token,
            "maskedEmail": crate::otp::mask_email(&email),
            "expiresInSeconds": OTP_EXPIRY_SECONDS - issued.elapsed().as_secs() as i64,
            "resendCooldownSeconds": OTP_RESEND_COOLDOWN_SECONDS - issued.elapsed().as_secs() as i64,
            "message": "A new 6-digit code has been sent. Please use the newest code."
        }
    })))
}

async fn verify_supabase_password(cfg: &AppConfig, email: &str, password: &str) -> bool {
    let Ok(client) = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build() else {
        return false;
    };
    let resp = client
        .post(format!("{}/auth/v1/token?grant_type=password", cfg.supabase_url.trim_end_matches('/')))
        .timeout(std::time::Duration::from_secs(7))
        .header("apikey", &cfg.supabase_anon_key)
        .json(&json!({ "email": email, "password": password }))
        .send()
        .await;
    matches!(resp, Ok(r) if r.status().is_success())
}

fn compute_login_fingerprint(password_hash: &str, email: &str, is_staff: bool, is_active: bool, roles_csv: &str) -> String {
    sha256_hex(format!("{password_hash}|{email}|{is_staff}|{is_active}|{roles_csv}").as_bytes())
}

pub async fn otp_login_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<LoginReq>,
) -> Result<impl IntoResponse, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    let email = req.email.trim().to_lowercase();
    if email.len() > 254 || req.password.len() > 512 || email.is_empty() || req.password.is_empty() {
        return Err(AppError::unauthorized("Invalid email or password."));
    }
    state.throttle.check_locked(&email)?;

    let user_row = sqlx::query(
        r#"
        SELECT u.id, u.email, u.password_hash, u.full_name, u.is_staff, u.is_active, u.preferred_lang,
               EXISTS(
                   SELECT 1 FROM user_roles ur
                   JOIN roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND r.code <> 'CUSTOMER'
               ) AS has_staff_role,
               COALESCE((
                   SELECT string_agg(r.code, ',' ORDER BY r.code)
                   FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id
               ), '') AS roles_csv
        FROM users u
        WHERE LOWER(TRIM(u.email)) = $1
        LIMIT 1
        "#,
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = user_row else {
        let _ = verify_password_argon2id(
            &req.password,
            "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        );
        state.throttle.record_failure(&email);
        return Err(AppError::unauthorized("Invalid email or password."));
    };

    let is_active: bool = row.try_get("is_active")?;
    let stored_email: String = row.try_get("email")?;
    let password_hash: String = row.try_get("password_hash")?;
    let user_id: Uuid = row.try_get("id")?;
    let is_staff: bool = row.try_get("is_staff")?;
    let has_staff_role: bool = row.try_get("has_staff_role")?;
    let full_name: String = row.try_get("full_name")?;
    let preferred_lang: String = row.try_get("preferred_lang")?;
    let roles_csv: String = row.try_get("roles_csv")?;

    let password_ok = if !is_active {
        false
    } else if password_hash == "SUPABASE_AUTH" {
        if state.config.supabase_url.is_empty() {
            return Err(AppError::new(StatusCode::SERVICE_UNAVAILABLE, "AWAITING_CONFIGURATION",
                "Authentication service unavailable. / प्रमाणीकरण सेवा उपलब्ध नहीं है।"));
        }
        // Keep provider-managed password recovery authoritative.
        verify_supabase_password(&state.config, &stored_email, &req.password).await
    } else {
        verify_password_argon2id(&req.password, &password_hash)
    };

    if !password_ok {
        state.throttle.record_failure(&email);
        return Err(AppError::unauthorized("Invalid email or password."));
    }
    state.throttle.clear(&email);

    // Staff / admin accounts NEVER use customer email OTP; keep their existing session & MFA flow unchanged.
    if is_staff || has_staff_role {
        let require_mfa = crate::config::staff_mfa_required();
        let mut tx = state.pool.begin().await?;
        let cookie_val = issue_rotated_session_cookie(&mut tx, &state, &headers, user_id, !require_mfa, false).await?;
        tx.commit().await?;
        let mut resp_headers = HeaderMap::new();
        resp_headers.insert(SET_COOKIE, cookie_val);
        return Ok((
            resp_headers,
            Json(json!({
                "ok": true,
                "data": {
                    "flow": "STAFF_DIRECT",
                    "user": {
                        "id": user_id,
                        "email": stored_email,
                        "fullName": full_name,
                        "isStaff": true,
                        "preferredLang": preferred_lang
                    }
                }
            })),
        ));
    }

    let ip_hash = extract_client_ip_hash(&headers);
    let email_hash = sha256_hex(stored_email.trim().to_lowercase().as_bytes());
    reserve_send(&state.pool, &ip_hash, &email_hash, "login").await?;

    purge_expired_otp_records(&state.pool).await;

    let norm_stored_email = stored_email.trim().to_lowercase();
    let challenge_id = Uuid::new_v4();
    let challenge_token = random_token_hex(32);
    let flow_token_hash = sha256_hex(challenge_token.as_bytes());
    let code = crate::otp::generate_6_digit_otp();
    let otp_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_LOGIN",
        challenge_id,
        &flow_token_hash,
        &norm_stored_email,
        user_id,
        &code,
    )?;
    let fingerprint = compute_login_fingerprint(&password_hash, &norm_stored_email, is_staff, is_active, &roles_csv);

    let issued = std::time::Instant::now();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'REPLACED' WHERE user_id = $1 AND purpose = 'CUSTOMER_LOGIN' AND consumed_at IS NULL AND invalidated_at IS NULL",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO email_otp_challenges (
            id, purpose, user_id, email, flow_token_hash, otp_hmac_hex,
            attempt_count, max_attempts, expires_at, resend_available_at, account_state_fingerprint, created_at
        )
        VALUES ($1, 'CUSTOMER_LOGIN', $2, $3, $4, $5, 0, $6, NOW() + INTERVAL '5 minutes', NOW() + INTERVAL '60 seconds', $7, NOW())
        "#,
    )
    .bind(challenge_id)
    .bind(user_id)
    .bind(&norm_stored_email)
    .bind(&flow_token_hash)
    .bind(&otp_hmac)
    .bind(OTP_MAX_ATTEMPTS)
    .bind(&fingerprint)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    if let Err(err) = crate::otp::send_otp_smtp(&state.config, &norm_stored_email, &code, "CUSTOMER_LOGIN", &preferred_lang).await {
        let _ = sqlx::query(
            "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'SMTP_FAILED' WHERE id = $1",
        )
        .bind(challenge_id)
        .execute(&state.pool)
        .await;
        return Err(err);
    }

    Ok((
        HeaderMap::new(),
        Json(json!({
            "ok": true,
            "data": {
                "flow": "CUSTOMER_OTP",
                "challengeId": challenge_id,
                "challengeToken": challenge_token,
                "maskedEmail": crate::otp::mask_email(&norm_stored_email),
                "expiresInSeconds": OTP_EXPIRY_SECONDS - issued.elapsed().as_secs() as i64,
                "resendCooldownSeconds": OTP_RESEND_COOLDOWN_SECONDS - issued.elapsed().as_secs() as i64
            }
        })),
    ))
}

pub async fn otp_login_verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<OtpVerifyReq>,
) -> Result<impl IntoResponse, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    let clean_code = &req.code;
    if !valid_otp_code(clean_code) {
        return Err(AppError::bad_request("INVALID_OTP", "Enter the 6-digit verification code."));
    }
    let ip_hash = extract_client_ip_hash(&headers);
    bump_otp_rate_limit(&state.pool, &format!("otp:verify:ip:{ip_hash}"), 900, 25).await?;

    let flow_hash = sha256_hex(req.challenge_token.as_bytes());
    let mut tx = state.pool.begin().await?;

    let ch = sqlx::query(
        r#"
        SELECT id, user_id, email, flow_token_hash, otp_hmac_hex,
               attempt_count, max_attempts, expires_at, consumed_at, invalidated_at, account_state_fingerprint
        FROM email_otp_challenges
        WHERE id = $1 AND purpose = 'CUSTOMER_LOGIN'
        FOR UPDATE
        "#,
    )
    .bind(req.challenge_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(ch_row) = ch else {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    };

    let stored_flow_hash: String = ch_row.try_get("flow_token_hash")?;
    let email: String = ch_row.try_get("email")?;
    let user_id: Option<Uuid> = ch_row.try_get("user_id")?;
    let stored_hmac: String = ch_row.try_get("otp_hmac_hex")?;
    let attempts: i32 = ch_row.try_get("attempt_count")?;
    let max_attempts: i32 = ch_row.try_get("max_attempts")?;
    let expires_at: chrono::DateTime<Utc> = ch_row.try_get("expires_at")?;
    let consumed_at: Option<chrono::DateTime<Utc>> = ch_row.try_get("consumed_at")?;
    let invalidated_at: Option<chrono::DateTime<Utc>> = ch_row.try_get("invalidated_at")?;
    let expected_fp: Option<String> = ch_row.try_get("account_state_fingerprint")?;

    if !crate::otp::verify_otp_hmac_ct(&stored_flow_hash, &flow_hash)
        || consumed_at.is_some()
        || invalidated_at.is_some()
        || expires_at <= Utc::now()
        || attempts >= max_attempts
    {
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let uid = user_id.ok_or_else(|| AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."))?;

    // Re-check customer-only eligibility & account fingerprint on verify
    let u_row = sqlx::query(
        r#"
        SELECT u.email, u.password_hash, u.full_name, u.is_staff, u.is_active, u.preferred_lang,
               EXISTS(
                   SELECT 1 FROM user_roles ur
                   JOIN roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND r.code <> 'CUSTOMER'
               ) AS has_staff_role,
               COALESCE((
                   SELECT string_agg(r.code, ',' ORDER BY r.code)
                   FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id
               ), '') AS roles_csv
        FROM users u
        WHERE u.id = $1
        FOR UPDATE
        "#,
    )
    .bind(uid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."))?;

    let is_staff: bool = u_row.try_get("is_staff")?;
    let has_staff_role: bool = u_row.try_get("has_staff_role")?;
    let is_active: bool = u_row.try_get("is_active")?;
    let cur_email: String = u_row.try_get::<String, _>("email")?.trim().to_lowercase();
    let cur_pw_hash: String = u_row.try_get("password_hash")?;
    let roles_csv: String = u_row.try_get("roles_csv")?;
    let full_name: String = u_row.try_get("full_name")?;
    let preferred_lang: String = u_row.try_get("preferred_lang")?;

    let cur_fp = compute_login_fingerprint(&cur_pw_hash, &cur_email, is_staff, is_active, &roles_csv);
    if !is_active || is_staff || has_staff_role || expected_fp.as_deref() != Some(cur_fp.as_str()) {
        sqlx::query(
            "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'ACCOUNT_STATE_CHANGED' WHERE id = $1",
        )
        .bind(req.challenge_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    let email_hash = sha256_hex(email.as_bytes());
    let rolling_fails = get_otp_rate_hits(&mut *tx, &format!("otp:fail:15m:{email_hash}"), 900).await?;
    if rolling_fails >= 10 {
        return Err(AppError::too_many_requests("Too many failed verification attempts. Please wait 15 minutes."));
    }

    let candidate_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_LOGIN",
        req.challenge_id,
        &stored_flow_hash,
        &email,
        uid,
        clean_code,
    )?;

    if !crate::otp::verify_otp_hmac_ct(&stored_hmac, &candidate_hmac) {
        let next_attempts = attempts + 1;
        sqlx::query(
            r#"
            UPDATE email_otp_challenges
            SET attempt_count = $1,
                invalidated_at = CASE WHEN $1 >= max_attempts THEN NOW() ELSE invalidated_at END,
                invalidation_reason = CASE WHEN $1 >= max_attempts THEN 'MAX_ATTEMPTS' ELSE invalidation_reason END
            WHERE id = $2
            "#,
        )
        .bind(next_attempts)
        .bind(req.challenge_id)
        .execute(&mut *tx)
        .await?;
        bump_otp_rate_limit(&mut *tx, &format!("otp:fail:15m:{email_hash}"), 900, 100).await?;
        tx.commit().await?;
        return Err(AppError::bad_request("INVALID_OTP", "Invalid or expired verification code."));
    }

    sqlx::query("UPDATE email_otp_challenges SET consumed_at = NOW() WHERE id = $1")
        .bind(req.challenge_id)
        .execute(&mut *tx)
        .await?;

    let cookie_val = issue_rotated_session_cookie(&mut tx, &state, &headers, uid, true, true).await?;
    tx.commit().await?;

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(SET_COOKIE, cookie_val);

    Ok((
        resp_headers,
        Json(json!({
            "ok": true,
            "data": {
                "user": {
                    "id": uid,
                    "email": cur_email,
                    "fullName": full_name,
                    "isStaff": false,
                    "preferredLang": preferred_lang
                }
            }
        })),
    ))
}

pub async fn otp_login_resend(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<OtpResendReq>,
) -> Result<Json<Value>, AppError> {
    if !state.config.customer_email_otp_enabled {
        return Err(AppError::bad_request("OTP_DISABLED", "Customer email OTP is not enabled."));
    }
    let ip_hash = extract_client_ip_hash(&headers);
    let flow_hash = sha256_hex(req.challenge_token.as_bytes());

    reserve_resend(&state.pool, &ip_hash, req.challenge_id, &flow_hash, "CUSTOMER_LOGIN").await?;
    let issued = std::time::Instant::now();
    let mut tx = state.pool.begin().await?;
    let old = sqlx::query(
        r#"SELECT user_id, email, flow_token_hash, attempt_count, resend_available_at, account_state_fingerprint
           FROM email_otp_challenges
           WHERE id = $1 AND purpose = 'CUSTOMER_LOGIN'
             AND consumed_at IS NULL AND invalidated_at IS NULL
             AND attempt_count < max_attempts AND expires_at > clock_timestamp()
           FOR UPDATE"#,
    )
    .bind(req.challenge_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."))?;

    let stored_flow_hash: String = old.try_get("flow_token_hash")?;
    if !crate::otp::verify_otp_hmac_ct(&stored_flow_hash, &flow_hash) {
        return Err(AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."));
    }
    let resend_at: chrono::DateTime<Utc> = old.try_get("resend_available_at")?;
    if resend_at > Utc::now() {
        return Err(AppError::too_many_requests("Please wait for the 60-second cooldown before requesting a new code."));
    }
    let email: String = old.try_get("email")?;
    let uid: Uuid = old
        .try_get::<Option<Uuid>, _>("user_id")?
        .ok_or_else(|| AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."))?;
    let prev_attempts: i32 = old.try_get("attempt_count")?;
    let fp: Option<String> = old.try_get("account_state_fingerprint")?;

    let u_row = sqlx::query(
        r#"
        SELECT is_staff, is_active, preferred_lang, email, password_hash,
               COALESCE((SELECT string_agg(r.code, ',' ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1), '') AS roles_csv,
               EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.code <> 'CUSTOMER') AS has_staff_role
        FROM users WHERE id = $1
        "#,
    )
    .bind(uid)
    .fetch_one(&mut *tx)
    .await?;
    let current_fp = compute_login_fingerprint(
        u_row.try_get("password_hash")?,
        &u_row.try_get::<String, _>("email")?.trim().to_lowercase(),
        false, true, u_row.try_get("roles_csv")?,
    );
    if fp.as_deref() != Some(current_fp.as_str())
        || !u_row.try_get::<bool, _>("is_active")?
        || u_row.try_get::<bool, _>("is_staff")?
        || u_row.try_get::<bool, _>("has_staff_role")?
    {
        return Err(AppError::bad_request("INVALID_CHALLENGE", "Unable to resend verification code."));
    }
    let lang: String = u_row.try_get("preferred_lang")?;

    let new_challenge_id = Uuid::new_v4();
    let new_code = crate::otp::generate_6_digit_otp();
    let otp_hmac = crate::otp::compute_otp_hmac_hex(
        &state.config.otp_hmac_secret,
        "CUSTOMER_LOGIN",
        new_challenge_id,
        &stored_flow_hash,
        &email,
        uid,
        &new_code,
    )?;

    sqlx::query(
        "UPDATE email_otp_challenges SET invalidated_at = NOW(), invalidation_reason = 'RESENT' WHERE id = $1",
    )
    .bind(req.challenge_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO email_otp_challenges (
            id, purpose, user_id, email, flow_token_hash, otp_hmac_hex,
            attempt_count, max_attempts, expires_at, resend_available_at, account_state_fingerprint, created_at
        )
        VALUES ($1, 'CUSTOMER_LOGIN', $2, $3, $4, $5, $6, $7, NOW() + INTERVAL '5 minutes', NOW() + INTERVAL '60 seconds', $8, NOW())
        "#,
    )
    .bind(new_challenge_id)
    .bind(uid)
    .bind(&email)
    .bind(&stored_flow_hash)
    .bind(&otp_hmac)
    .bind(prev_attempts)
    .bind(OTP_MAX_ATTEMPTS)
    .bind(&fp)
    .execute(&mut *tx)
    .await?;
    crate::otp::send_otp_smtp(&state.config, &email, &new_code, "CUSTOMER_LOGIN", &lang).await?;
    tx.commit().await?;

    Ok(Json(json!({
        "ok": true,
        "data": {
            "challengeId": new_challenge_id,
            "challengeToken": req.challenge_token,
            "maskedEmail": crate::otp::mask_email(&email),
            "expiresInSeconds": OTP_EXPIRY_SECONDS - issued.elapsed().as_secs() as i64,
            "resendCooldownSeconds": OTP_RESEND_COOLDOWN_SECONDS - issued.elapsed().as_secs() as i64,
            "message": "A new 6-digit code has been sent. Please use the newest code."
        }
    })))
}

#[cfg(test)]
mod otp_tests {
    use super::*;

    #[test]
    fn only_six_ascii_digits_are_accepted() {
        assert!(valid_otp_code("000123"));
        for bad in ["", "12345", "1234567", "12345 ", " 123456", "१२३४५६", "12345x"] {
            assert!(!valid_otp_code(bad));
        }
    }

    #[test]
    fn login_state_binds_credentials_and_permissions() {
        let fp = compute_login_fingerprint("pw", "email", false, true, "CUSTOMER");
        for changed in [
            compute_login_fingerprint("new", "email", false, true, "CUSTOMER"),
            compute_login_fingerprint("pw", "new", false, true, "CUSTOMER"),
            compute_login_fingerprint("pw", "email", true, true, "CUSTOMER"),
            compute_login_fingerprint("pw", "email", false, false, "CUSTOMER"),
            compute_login_fingerprint("pw", "email", false, true, "ADMIN"),
        ] {
            assert_ne!(fp, changed);
        }
    }

    #[test]
    fn untrusted_forwarding_headers_are_not_rate_limit_keys() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", HeaderValue::from_static("192.0.2.1"));
        assert_eq!(extract_client_ip_hash(&headers), extract_client_ip_hash(&HeaderMap::new()));
    }
}
