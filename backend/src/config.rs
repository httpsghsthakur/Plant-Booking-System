use std::env;

#[derive(Clone)]
pub struct AppConfig {
    pub node_env: String,
    pub port: u16,
    pub trusted_proxy_hops: usize,
    pub app_url: String,
    pub database_url: String,
    pub auth_secret: String,
    pub session_cookie_name: String,
    pub session_ttl_hours: i64,
    pub max_proof_upload_bytes: usize,
    pub supabase_url: String,
    pub supabase_anon_key: String,
    pub customer_email_otp_enabled: bool,
    pub payment_verification_email_enabled: bool,
    pub otp_hmac_secret: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_username: String,
    pub smtp_password: String,
    pub smtp_from_email: String,
    pub smtp_from_name: String,
    pub smtp_tls_mode: String,
}

pub fn customer_otp_enabled() -> Result<bool, String> {
    match env::var("CUSTOMER_EMAIL_OTP_ENABLED") {
        Err(env::VarError::NotPresent) => Ok(false),
        Ok(s) if s.trim().eq_ignore_ascii_case("true") || s.trim() == "1" => Ok(true),
        Ok(s) if s.trim().eq_ignore_ascii_case("false") || s.trim() == "0" => Ok(false),
        _ => Err("CUSTOMER_EMAIL_OTP_ENABLED must be true or false".into()),
    }
}

pub fn provider_settings() -> Result<(String, String), String> {
    let url = env::var("SUPABASE_URL").unwrap_or_default();
    let key = env::var("SUPABASE_ANON_KEY").unwrap_or_default();
    let url = url.trim().trim_end_matches('/');
    if url.is_empty() && key.trim().is_empty() {
        return Ok((String::new(), String::new()));
    }
    let origin = reqwest::Url::parse(url).map_err(|_| "Invalid SUPABASE_URL")?;
    if origin.scheme() != "https" || origin.origin().ascii_serialization() != url ||
        key.trim().is_empty() || key.starts_with("sb_secret_") {
        return Err("Configure an HTTPS Supabase origin and a public anon key together.".into());
    }
    Ok((url.to_owned(), key.trim().to_owned()))
}

pub fn staff_mfa_required() -> bool {
    // Misconfigured values must never silently disable an enabled MFA requirement.
    match env::var("REQUIRE_STAFF_MFA") {
        Err(env::VarError::NotPresent) => false,
        Ok(v) if v.trim().eq_ignore_ascii_case("false") || v.trim() == "0" => false,
        _ => true,
    }
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let node_env = env::var("NODE_ENV").unwrap_or_else(|_| "development".to_string());
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(3000);
        let app_url = env::var("APP_URL").unwrap_or_else(|_| "http://localhost:5173".to_string());
        let app_url = app_url.trim().trim_end_matches('/').to_owned();
        let database_url = env::var("DATABASE_URL").unwrap_or_default();
        let auth_secret = env::var("AUTH_SECRET")
            .unwrap_or_else(|_| "dev-only-secret-change-in-production-32chars".to_string());

        if node_env == "production" && (auth_secret.len() < 32 || auth_secret.contains("dev-only") || auth_secret.starts_with("replace-with-")) {
            return Err("FATAL: AUTH_SECRET must be >= 32 chars and non-default in production".to_string());
        }

        let session_cookie_name =
            env::var("SESSION_COOKIE_NAME").unwrap_or_else(|_| "kgn_session".to_string());
        let session_ttl_hours = env::var("SESSION_TTL_HOURS")
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(168);
        let max_proof_upload_bytes = env::var("MAX_PROOF_UPLOAD_BYTES")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(10 * 1024 * 1024);
        let (supabase_url, supabase_anon_key) = provider_settings()?;
        let customer_email_otp_enabled = customer_otp_enabled()?;
        let payment_verification_email_enabled = matches!(
            env::var("PAYMENT_VERIFICATION_EMAIL_ENABLED").ok().as_deref(),
            Some("true" | "1" | "TRUE")
        );
        let otp_hmac_secret = env::var("OTP_HMAC_SECRET")
            .unwrap_or_else(|_| "dev-only-otp-hmac-secret-change-in-prod-32c".to_string());
        let smtp_host = env::var("SMTP_HOST").unwrap_or_default();
        let smtp_port = env::var("SMTP_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(587);
        let smtp_username = env::var("SMTP_USERNAME").or_else(|_| env::var("SMTP_USER")).unwrap_or_default();
        let smtp_password = env::var("SMTP_PASSWORD").or_else(|_| env::var("SMTP_PASS")).unwrap_or_default();
        let smtp_from_email = env::var("SMTP_FROM_EMAIL").unwrap_or_default();
        let smtp_from_name = env::var("SMTP_FROM_NAME")
            .unwrap_or_else(|_| "Kishtwar Gold Nuts LLP".to_string());
        let smtp_tls_mode = env::var("SMTP_TLS_MODE")
            .unwrap_or_else(|_| if smtp_port == 465 { "implicit".to_string() } else { "starttls".to_string() });

        if customer_email_otp_enabled {
            if otp_hmac_secret.trim().len() < 32 || otp_hmac_secret == auth_secret || otp_hmac_secret.contains("dev-only") {
                return Err("FATAL: OTP_HMAC_SECRET must be >= 32 chars and independent from AUTH_SECRET when OTP is enabled".to_string());
            }
            if !smtp_password.is_empty() && otp_hmac_secret == smtp_password {
                return Err("FATAL: OTP_HMAC_SECRET must be separate from SMTP_PASSWORD".to_string());
            }
        }

        Ok(Self {
            trusted_proxy_hops: env::var("TRUSTED_PROXY_HOPS").unwrap_or_else(|_| "0".into()).parse().map_err(|_| "Invalid TRUSTED_PROXY_HOPS")?,
            node_env,
            port,
            app_url,
            database_url,
            auth_secret,
            session_cookie_name,
            session_ttl_hours,
            max_proof_upload_bytes,
            supabase_url,
            supabase_anon_key,
            customer_email_otp_enabled,
            payment_verification_email_enabled,
            otp_hmac_secret,
            smtp_host,
            smtp_port,
            smtp_username,
            smtp_password,
            smtp_from_email,
            smtp_from_name,
            smtp_tls_mode,
        })
    }
}
