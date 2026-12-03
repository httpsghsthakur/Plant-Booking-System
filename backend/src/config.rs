use std::env;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub node_env: String,
    pub port: u16,
    pub app_url: String,
    pub database_url: String,
    pub auth_secret: String,
    pub session_cookie_name: String,
    pub session_ttl_hours: i64,
    pub max_proof_upload_bytes: usize,
    pub supabase_url: String,
    pub supabase_anon_key: String,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let node_env = env::var("NODE_ENV").unwrap_or_else(|_| "development".to_string());
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(3000);
        let app_url = env::var("APP_URL").unwrap_or_else(|_| "http://localhost:5173".to_string());
        let database_url = env::var("DATABASE_URL").unwrap_or_default();
        let auth_secret = env::var("AUTH_SECRET")
            .unwrap_or_else(|_| "dev-only-secret-change-in-production-32chars".to_string());

        if node_env == "production" && (auth_secret.len() < 32 || auth_secret.contains("dev-only")) {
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
        let supabase_url = env::var("SUPABASE_URL")
            .unwrap_or_else(|_| "https://zpeuogcnxyzpbctsnbff.supabase.co".to_string());
        let supabase_anon_key = env::var("SUPABASE_ANON_KEY").unwrap_or_else(|_| {
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwZXVvZ2NueHl6cGJjdHNuYmZmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMTk3NTAsImV4cCI6MjExMTg5NTc1MH0.SiAMVCsiUSDBFMYw_rRBoS34OuP7KR9Qm8yd7oigK54".to_string()
        });

        Ok(Self {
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
        })
    }
}
