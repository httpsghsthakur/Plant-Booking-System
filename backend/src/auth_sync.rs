//! Mirror completed customer registrations without making OTP depend on Supabase Auth.
use reqwest::{Client, Url};
use sqlx::PgPool;
use std::{env, time::Duration};
use tokio::sync::Notify;
use uuid::Uuid;

static SIGNUP: Notify = Notify::const_new();

pub fn registration_committed() {
    SIGNUP.notify_one();
}

// Resolve the target from the trusted database connection, never request headers.
// Reject mismatches before sending customer records or credentials.
fn project_origin(database: &str, configured: &str) -> Option<String> {
    let url = Url::parse(database).ok()?;
    let host = url.host_str()?;
    let project = if host.ends_with(".pooler.supabase.com") {
        url.username().strip_prefix("postgres.")?
    } else {
        host.strip_prefix("db.")?.strip_suffix(".supabase.co")?
    };
    if project.is_empty() || !project.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let origin = format!("https://{project}.supabase.co");
    (configured.is_empty() || configured == origin).then_some(origin)
}

pub fn start(pool: PgPool, database: &str, configured: &str) {
    let key = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"]
        .iter()
        .filter_map(|name| env::var(name).ok())
        .map(|value| value.trim().to_owned())
        .find(|value| !value.is_empty());
    let (Some(key), Some(origin)) = (key, project_origin(database, configured)) else {
        tracing::warn!(
            status = "AWAITING_CONFIGURATION",
            "Supabase Auth sync needs a server key and matching Supabase database URL"
        );
        return;
    };
    let Ok(client) = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
    else {
        tracing::warn!("Supabase Auth sync client unavailable");
        return;
    };
    tokio::spawn(async move {
        let endpoint = format!("{origin}/auth/v1/admin/users");
        let mut cursor = None;
        loop {
            // Committed database rows are the backlog, including after an idle restart.
            let rows = sqlx::query_as::<_, (Uuid, String, String, Option<String>, Option<Uuid>)>(
                r#"SELECT u.id, u.email, u.full_name, NULLIF(trim(u.mobile), ''), a.id
                   FROM public.users u
                   LEFT JOIN auth.users a ON lower(a.email) = lower(u.email)
                       OR a.raw_app_meta_data->>'kgn_customer_account' = u.id::text
                   WHERE u.is_active AND NOT u.is_staff AND u.email_verified_at IS NOT NULL
                     AND u.password_hash <> 'SUPABASE_AUTH'
                     AND ($1::uuid IS NULL OR u.id > $1)
                     AND (a.id IS NULL OR (
                         a.raw_app_meta_data->>'kgn_customer_account' = u.id::text
                         AND lower(a.email) = lower(u.email)
                         AND a.deleted_at IS NULL
                         AND NULLIF(trim(u.mobile), '') IS NOT NULL
                         AND NULLIF(trim(a.raw_user_meta_data->>'mobile'), '') IS NULL
                     ))
                   ORDER BY u.id LIMIT 25"#,
            )
            .bind(cursor)
            .fetch_all(&pool)
            .await;
            let Ok(rows) = rows else {
                tracing::warn!("Supabase Auth sync cannot read public.users and auth.users");
                tokio::time::sleep(Duration::from_secs(120)).await;
                continue;
            };
            let full = rows.len() == 25;
            let mut backoff = false;
            let mut synced = 0;
            for (id, email, name, mobile, auth_id) in rows {
                cursor = Some(id);
                // Email OTP verifies only email. Never claim an SMS login identity.
                let (builder, payload) = if let Some(auth_id) = auth_id {
                    (
                        client.put(format!("{endpoint}/{auth_id}")),
                        serde_json::json!({"user_metadata": {"mobile": mobile}}),
                    )
                } else {
                    let mut metadata = serde_json::json!({"full_name": name});
                    if let Some(number) = mobile {
                        metadata["mobile"] = number.into();
                    }
                    (
                        client.post(&endpoint),
                        serde_json::json!({
                            "email": email,
                            "email_confirm": true,
                            "user_metadata": metadata,
                            "app_metadata": { "kgn_customer_account": id }
                        }),
                    )
                };
                let mut request = builder.header("apikey", &key);
                if !key.starts_with("sb_secret_") {
                    request = request.bearer_auth(&key);
                }
                let result = request.json(&payload).send().await;
                match result {
                    Ok(response) if response.status().is_success() => synced += 1,
                    Ok(response) => {
                        let status = response.status().as_u16();
                        tracing::warn!(status, "Supabase Auth sync declined a request");
                        backoff = !matches!(status, 400 | 409 | 422);
                    }
                    Err(_) => {
                        tracing::warn!("Supabase Auth sync request failed");
                        backoff = true;
                    }
                }
                if backoff {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            if synced > 0 {
                tracing::info!(synced, "Supabase Auth customer sync completed");
            }
            if backoff {
                cursor = None;
                tokio::time::sleep(Duration::from_secs(120)).await;
            } else if !full {
                cursor = None;
                tokio::select! {
                    _ = SIGNUP.notified() => {},
                    _ = tokio::time::sleep(Duration::from_secs(120)) => {},
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::project_origin;
    #[test]
    fn only_same_project_is_allowed() {
        let direct = "postgres://postgres@db.abc.supabase.co/postgres";
        let pooled = "postgres://postgres.abc@aws-0-region.pooler.supabase.com:5432/postgres";
        let origin = "https://abc.supabase.co";
        assert_eq!(project_origin(direct, "").as_deref(), Some(origin));
        assert_eq!(project_origin(pooled, origin).as_deref(), Some(origin));
        assert!(project_origin(pooled, "https://xyz.supabase.co").is_none());
        assert!(project_origin(
            "postgres://postgres@db.abc.supabase.co.example.org/db",
            origin
        )
        .is_none());
    }
}
