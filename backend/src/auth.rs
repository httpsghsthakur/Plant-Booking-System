use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use axum::http::HeaderMap;
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::crypto::{generate_public_ref, sha256_hex};
use crate::error::AppError;

#[derive(Clone, Debug)]
pub struct AuthContext {
    pub user_id: Uuid,
    pub email: String,
    pub full_name: String,
    pub is_staff: bool,
    pub roles: Vec<String>,
    pub permissions: HashSet<String>,
    pub customer_id: Option<Uuid>,
    pub mfa_verified: bool,
    pub preferred_lang: String,
}

impl AuthContext {
    pub fn has_permission(&self, permission: &str) -> bool {
        if !self.is_staff || !self.mfa_verified {
            return false;
        }
        if self.roles.iter().any(|r| r == "SUPER_ADMIN") {
            return true;
        }
        self.permissions.contains(permission)
    }

    pub fn require_permission(&self, permission: &str) -> Result<(), AppError> {
        if !self.has_permission(permission) {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                format!("Missing required permission or MFA verification: {permission}"),
            ));
        }
        Ok(())
    }

    pub fn require_customer_owner(&self, resource_customer_id: Uuid) -> Result<(), AppError> {
        if self.is_staff && self.has_permission("booking:view") {
            return Ok(());
        }
        match self.customer_id {
            Some(cid) if cid == resource_customer_id => Ok(()),
            _ => Err(AppError::forbidden(
                "FORBIDDEN",
                "You do not have permission to access this resource.",
            )),
        }
    }

    /// Narrower access check for private payment proofs: only booking owner or designated finance staff.
    pub fn require_payment_proof_viewer(&self, resource_customer_id: Uuid) -> Result<(), AppError> {
        if self.has_permission("payment:verify") || self.has_permission("payment:view") {
            return Ok(());
        }
        match self.customer_id {
            Some(cid) if cid == resource_customer_id => Ok(()),
            _ => Err(AppError::forbidden(
                "FORBIDDEN",
                "Only the booking owner or authorized finance staff may access payment proofs.",
            )),
        }
    }
}

pub fn extract_cookie(headers: &HeaderMap, cookie_name: &str) -> Option<String> {
    let raw = headers.get("cookie")?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim() == cookie_name {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

pub async fn resolve_session_from_headers(
    pool: &PgPool,
    headers: &HeaderMap,
    cookie_name: &str,
) -> Result<Option<AuthContext>, AppError> {
    // Customer OTP sessions must originate from a verified challenge. A provider
    // bearer alone cannot establish an app session or provision a shadow account.
    let otp_required = crate::config::customer_otp_enabled().map_err(AppError::internal)?;
    if let Some(bearer) = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .filter(|_| !otp_required)
    {
        if let Some(ctx) = resolve_supabase_bearer(pool, bearer.trim()).await? {
            return Ok(Some(ctx));
        }
    }

    let Some(raw_token) = extract_cookie(headers, cookie_name) else {
        return Ok(None);
    };
    let token_hash = sha256_hex(raw_token.as_bytes());

    let row = sqlx::query(
        r#"
        SELECT s.customer_otp_verified, s.mfa_verified, s.expires_at, s.revoked_at,
               u.id AS user_id, u.email, u.full_name, u.is_staff, u.is_active, u.preferred_lang
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        "#,
    )
    .bind(&token_hash)
    .fetch_optional(pool)
    .await?;

    let Some(r) = row else {
        return Ok(None);
    };

    let revoked_at: Option<DateTime<Utc>> = r.try_get("revoked_at")?;
    let expires_at: DateTime<Utc> = r.try_get("expires_at")?;
    let is_active: bool = r.try_get("is_active")?;

    if revoked_at.is_some() || expires_at < Utc::now() || !is_active {
        return Ok(None);
    }

    let user_id: Uuid = r.try_get("user_id")?;
    let is_staff: bool = r.try_get("is_staff")?;

    let role_rows = sqlx::query(
        r#"
        SELECT r.code AS role_code, p.code AS perm_code
        FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        LEFT JOIN role_permissions rp ON rp.role_id = r.id
        LEFT JOIN permissions p ON p.id = rp.permission_id
        WHERE ur.user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let mut roles = Vec::new();
    let mut permissions = HashSet::new();
    for rr in role_rows {
        let rc: String = rr.try_get("role_code")?;
        if !roles.contains(&rc) {
            roles.push(rc);
        }
        if let Ok(Some(pc)) = rr.try_get::<Option<String>, _>("perm_code") {
            permissions.insert(pc);
        }
    }

    let staff = is_staff || roles.iter().any(|role| role != "CUSTOMER");
    if otp_required && !staff && !r.try_get::<bool, _>("customer_otp_verified")? {
        return Ok(None);
    }

    let cust_row = sqlx::query(
        r#"
        SELECT customer_id
        FROM customer_account_links
        WHERE user_id = $1
        ORDER BY verified_at DESC
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let customer_id: Option<Uuid> = match cust_row {
        Some(cr) => Some(cr.try_get("customer_id")?),
        None => None,
    };

    Ok(Some(AuthContext {
        user_id,
        email: r.try_get("email")?,
        full_name: r.try_get("full_name")?,
        is_staff,
        roles,
        permissions,
        customer_id,
        mfa_verified: r.try_get("mfa_verified")?,
        preferred_lang: r.try_get("preferred_lang")?,
    }))
}

async fn resolve_supabase_bearer(pool: &PgPool, token: &str) -> Result<Option<AuthContext>, AppError> {
    if token.is_empty() {
        return Ok(None);
    }
    let supabase_url = std::env::var("SUPABASE_URL")
        .unwrap_or_else(|_| "https://zpeuogcnxyzpbctsnbff.supabase.co".to_string());
    let supabase_anon_key = std::env::var("SUPABASE_ANON_KEY").unwrap_or_else(|_| {
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwZXVvZ2NueHl6cGJjdHNuYmZmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMTk3NTAsImV4cCI6MjExMTg5NTc1MH0.SiAMVCsiUSDBFMYw_rRBoS34OuP7KR9Qm8yd7oigK54".to_string()
    });

    let client = reqwest::Client::new();
    let resp = client
        .get(format!("{}/auth/v1/user", supabase_url.trim_end_matches('/')))
        .header("apikey", &supabase_anon_key)
        .header("Authorization", format!("Bearer {token}"))
        .send()
        .await
        .map_err(|_| AppError::internal("Failed to reach Supabase Auth."))?;

    if !resp.status().is_success() {
        return Ok(None);
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| AppError::unauthorized("Invalid Supabase user response."))?;

    let email = body["email"].as_str().unwrap_or("").trim().to_lowercase();
    let supa_id_str = body["id"].as_str().unwrap_or("");
    let Ok(supa_uid) = Uuid::parse_str(supa_id_str) else {
        return Ok(None);
    };
    if email.is_empty() || body["email_confirmed_at"].as_str().is_none_or(str::is_empty) {
        return Ok(None);
    }

    let meta_name = body["user_metadata"]["full_name"]
        .as_str()
        .unwrap_or_else(|| email.split('@').next().unwrap_or("Customer"));
    let meta_mobile = body["user_metadata"]["mobile"].as_str().unwrap_or("0000000000");

    // Ensure local shadow user & customer link exist for relational FKs & RBAC
    let existing = sqlx::query("SELECT id, full_name, is_staff, is_active, preferred_lang FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(pool)
        .await?;

    let (user_id, full_name, is_staff, is_active, preferred_lang) = if let Some(r) = existing {
        (
            r.try_get::<Uuid, _>("id")?,
            r.try_get::<String, _>("full_name")?,
            r.try_get::<bool, _>("is_staff")?,
            r.try_get::<bool, _>("is_active")?,
            r.try_get::<String, _>("preferred_lang")?,
        )
    } else {
        let mut tx = pool.begin().await?;
        sqlx::query(
            r#"
            INSERT INTO users (id, email, password_hash, full_name, mobile, email_verified_at, is_staff, is_active, preferred_lang, created_at, updated_at)
            VALUES ($1, $2, 'SUPABASE_AUTH', $3, $4, NOW(), false, true, 'en', NOW(), NOW())
            ON CONFLICT (email) DO NOTHING
            "#,
        )
        .bind(supa_uid)
        .bind(&email)
        .bind(meta_name)
        .bind(meta_mobile)
        .execute(&mut *tx)
        .await?;

        let cid = Uuid::new_v4();
        sqlx::query(
            r#"
            INSERT INTO customers (id, public_reference, full_name, email, mobile, category, registration_source, is_archived, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, 'INDIVIDUAL_FARMER'::"CustomerCategory", 'SUPABASE_AUTH', false, NOW(), NOW())
            "#,
        )
        .bind(cid)
        .bind(generate_public_ref("KGN-CUST"))
        .bind(meta_name)
        .bind(&email)
        .bind(meta_mobile)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO customer_account_links (id, customer_id, user_id, verified_at, linked_by) VALUES ($1, $2, $3, NOW(), 'SUPABASE_AUTH') ON CONFLICT DO NOTHING",
        )
        .bind(Uuid::new_v4())
        .bind(cid)
        .bind(supa_uid)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        (supa_uid, meta_name.to_string(), false, true, "en".to_string())
    };

    if !is_active {
        return Ok(None);
    }

    let role_rows = sqlx::query(
        r#"
        SELECT r.code AS role_code, p.code AS perm_code
        FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        LEFT JOIN role_permissions rp ON rp.role_id = r.id
        LEFT JOIN permissions p ON p.id = rp.permission_id
        WHERE ur.user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let mut roles = Vec::new();
    let mut permissions = HashSet::new();
    for rr in role_rows {
        let rc: String = rr.try_get("role_code")?;
        if !roles.contains(&rc) {
            roles.push(rc);
        }
        if let Ok(Some(pc)) = rr.try_get::<Option<String>, _>("perm_code") {
            permissions.insert(pc);
        }
    }

    let cust_row = sqlx::query(
        "SELECT customer_id FROM customer_account_links WHERE user_id = $1 ORDER BY verified_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    let customer_id: Option<Uuid> = match cust_row {
        Some(cr) => Some(cr.try_get("customer_id")?),
        None => None,
    };

    let require_mfa = std::env::var("REQUIRE_STAFF_MFA").as_deref() == Ok("true");
    let has_verified_aal2 = body
        .get("aal")
        .and_then(|v| v.as_str())
        .map(|s| s == "aal2")
        .unwrap_or(false);
    let mfa_verified = !(is_staff && require_mfa && !has_verified_aal2);

    Ok(Some(AuthContext {
        user_id,
        email,
        full_name,
        is_staff,
        roles,
        permissions,
        customer_id,
        mfa_verified,
        preferred_lang,
    }))
}

pub async fn require_auth(
    pool: &PgPool,
    headers: &HeaderMap,
    cookie_name: &str,
) -> Result<AuthContext, AppError> {
    resolve_session_from_headers(pool, headers, cookie_name)
        .await?
        .ok_or_else(|| AppError::unauthorized("Authentication is required."))
}

/// Thread-safe in-memory brute-force tracker (5 failures -> 15m lock).
#[derive(Default)]
pub struct LoginThrottle {
    attempts: Mutex<HashMap<String, (u32, i64)>>,
}

impl LoginThrottle {
    pub fn check_locked(&self, email: &str) -> Result<(), AppError> {
        let now = Utc::now().timestamp();
        let guard = self.attempts.lock().expect("throttle mutex poisoned");
        if let Some((_count, locked_until)) = guard.get(email) {
            if *locked_until > now {
                return Err(AppError::new(
                    axum::http::StatusCode::TOO_MANY_REQUESTS,
                    "ACCOUNT_TEMP_LOCKED",
                    "Too many failed login attempts. Try again in 15 minutes.",
                ));
            }
        }
        Ok(())
    }

    pub fn record_failure(&self, email: &str) {
        let now = Utc::now().timestamp();
        let mut guard = self.attempts.lock().expect("throttle mutex poisoned");
        let (prev_count, prev_lock) = guard.get(email).copied().unwrap_or((0, 0));
        let count = if prev_lock <= now { prev_count + 1 } else { 1 };
        let locked_until = if count >= 5 { now + 15 * 60 } else { 0 };
        guard.insert(email.to_string(), (count, locked_until));
    }

    pub fn clear(&self, email: &str) {
        let mut guard = self.attempts.lock().expect("throttle mutex poisoned");
        guard.remove(email);
    }
}
