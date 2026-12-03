use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use axum::http::HeaderMap;
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::crypto::sha256_hex;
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
        if !self.is_staff {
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
                format!("Missing required permission: {permission}"),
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
    let Some(raw_token) = extract_cookie(headers, cookie_name) else {
        return Ok(None);
    };
    let token_hash = sha256_hex(raw_token.as_bytes());

    let row = sqlx::query(
        r#"
        SELECT s.mfa_verified, s.expires_at, s.revoked_at,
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
