mod auth;
mod config;
mod crypto;
mod db_init;
mod error;
mod financial;
mod routes;
mod state_machines;
mod storage;
mod translation;

use std::str::FromStr;
use std::sync::Arc;
use axum::{
    extract::State,
    http::{HeaderValue, Method, Request},
    middleware::{self, Next},
    response::Response,
    routing::{get, post, put},
    Router,
};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower_http::cors::CorsLayer;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

use crate::auth::LoginThrottle;
use crate::config::AppConfig;
use crate::error::AppError;
use crate::routes::AppState;
use crate::translation::TranslationRateLimiter;

async fn csrf_origin_guard(
    State(state): State<AppState>,
    req: Request<axum::body::Body>,
    next: Next,
) -> Result<Response, AppError> {
    let method = req.method();
    if method != Method::GET && method != Method::HEAD && method != Method::OPTIONS {
        if let Some(origin) = req.headers().get("origin").and_then(|v| v.to_str().ok()) {
            if !state.config.app_url.starts_with(origin) && origin != state.config.app_url {
                return Err(AppError::forbidden(
                    "CSRF_ORIGIN_MISMATCH",
                    "Cross-origin state-changing request blocked.",
                ));
            }
        }
    }
    Ok(next.run(req).await)
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .json()
        .init();

    let config = AppConfig::from_env().expect("Invalid configuration");
    let connect_opts = PgConnectOptions::from_str(&config.database_url)
        .expect("Invalid DATABASE_URL")
        .statement_cache_capacity(0);

    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect_with(connect_opts)
        .await
        .expect("Failed to connect to PostgreSQL");

    db_init::ensure_schema(&pool)
        .await
        .expect("Failed to initialize database schema");

    let state = AppState {
        pool: pool.clone(),
        config: config.clone(),
        throttle: Arc::new(LoginThrottle::default()),
        translation_limiter: Arc::new(TranslationRateLimiter::default()),
    };

    // Background reservation expiry & scheduled season transition task
    let bg_pool = pool.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(300));
        loop {
            interval.tick().await;
            let _ = sqlx::query(
                r#"
                UPDATE seasons
                SET status = 'OPEN', updated_at = NOW()
                WHERE status = 'UPCOMING' AND auto_open_booking = true
                  AND booking_opens_at <= NOW() AND booking_closes_at > NOW() AND is_archived = false
                "#,
            )
            .execute(&bg_pool)
            .await;

            let _ = sqlx::query(
                r#"
                UPDATE seasons
                SET status = 'CLOSED', updated_at = NOW()
                WHERE status = 'OPEN' AND auto_close_booking = true
                  AND booking_closes_at <= NOW() AND is_archived = false
                "#,
            )
            .execute(&bg_pool)
            .await;
        }
    });

    let origin_header: HeaderValue = config
        .app_url
        .parse()
        .unwrap_or_else(|_| HeaderValue::from_static("http://localhost:5173"));

    let cors = CorsLayer::new()
        .allow_origin(origin_header)
        .allow_credentials(true)
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
            axum::http::HeaderName::from_static("idempotency-key"),
        ])
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE]);

    let api_v1 = Router::new()
        .route("/health", get(routes::health::health))
        .route("/ready", get(routes::health::ready))
        .route("/auth/register", post(routes::auth::register))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/auth/verify-email", post(routes::auth::verify_email))
        .route("/auth/session", get(routes::auth::session))
        .route("/account/profile", get(routes::auth::get_profile).put(routes::auth::update_profile))
        .route("/plants", get(routes::catalogue::list_plants))
        .route("/plants/:slug", get(routes::catalogue::get_plant_by_slug))
        .route("/seasons", get(routes::catalogue::list_seasons))
        .route("/company", get(routes::catalogue::get_company))
        .route("/policies/current", get(routes::catalogue::get_current_policy))
        .route("/verify-document/:token", get(routes::catalogue::verify_document))
        .route("/alerts/subscribe", post(routes::catalogue::subscribe_availability_alert))
        .route("/alerts/unsubscribe", post(routes::catalogue::unsubscribe_availability_alert))
        .route("/contact", post(routes::catalogue::submit_contact_inquiry))
        .route("/i18n/languages", get(routes::translation::list_languages))
        .route("/i18n/dictionary/:lang", get(routes::translation::get_dictionary))
        .route("/translate", post(routes::translation::translate_texts))
        .route("/admin/i18n/generate-dictionary", post(routes::translation::admin_generate_dictionary))
        .route("/bookings", get(routes::bookings::list_my_bookings).post(routes::bookings::create_booking))
        .route("/bookings/:id", get(routes::bookings::get_booking_detail))
        .route("/bookings/:id/payment-summary", get(routes::bookings::get_payment_summary))
        .route("/bookings/:id/payments", post(routes::bookings::submit_payment))
        .route("/bookings/:id/cancellation-request", post(routes::bookings::request_cancellation))
        .route("/payments/:id/proofs/upload", post(routes::bookings::upload_proof))
        .route("/payments/:id/proofs/:proofId/url", get(routes::bookings::get_proof_url))
        .route("/files/download", get(routes::bookings::download_signed_file))
        .route("/admin/dashboard", get(routes::admin::dashboard))
        .route("/admin/bookings", get(routes::admin::list_bookings).post(routes::admin_extended::create_manual_booking))
        .route("/admin/varieties", get(routes::admin_extended::list_varieties).post(routes::admin_extended::create_variety))
        .route("/admin/varieties/:id", put(routes::admin_extended::update_variety_price).delete(routes::admin_extended::delete_variety))
        .route("/admin/payments", get(routes::admin::list_payments))
        .route("/admin/payments/:id/verify", post(routes::admin::verify_payment))
        .route("/admin/payments/:id/reject", post(routes::admin::reject_payment))
        .route("/admin/payments/:id/reverse", post(routes::admin::reverse_payment))
        .route("/admin/seasons", get(routes::admin::list_seasons).post(routes::admin::create_season))
        .route("/admin/seasons/:id/booking-window", post(routes::admin::transition_season_window))
        .route("/admin/seasons/:id/dispatch-status", post(routes::admin::transition_season_dispatch))
        .route("/admin/seasons/:id/request-final-payment", post(routes::admin::request_final_payment))
        .route("/admin/inventory", get(routes::admin::list_inventory))
        .route("/admin/inventory/:id", axum::routing::patch(routes::admin::update_inventory_balance))
        .route("/admin/inventory/adjustments", post(routes::admin::adjust_inventory))
        .route("/admin/customers", get(routes::admin::list_customers).post(routes::admin_extended::create_customer))
        .route("/admin/refunds", get(routes::admin::list_refunds))
        .route("/admin/refunds/:id/decide", post(routes::admin::decide_refund))
        .route("/admin/analytics/varieties", get(routes::admin::analytics_varieties))
        .route("/admin/notifications", get(routes::admin_extended::list_notifications))
        .route("/admin/notifications/broadcast", post(routes::admin_extended::send_broadcast_notification))
        .route("/admin/inquiries", get(routes::admin_extended::list_contact_inquiries))
        .route("/admin/inquiries/:id", axum::routing::patch(routes::admin_extended::update_contact_inquiry_status))
        .route("/admin/inquiries/:id/reply", post(routes::admin_extended::reply_to_contact_inquiry))
        .route("/admin/team", get(routes::admin_extended::list_team))
        .route("/admin/team/role", post(routes::admin_extended::assign_team_role))
        .route("/admin/i18n/translations", get(routes::admin_extended::list_translation_overrides).put(routes::admin_extended::update_translation_override))
        .route("/admin/audit-logs", get(routes::admin::list_audit_logs))
        .route("/admin/settings/company", put(routes::admin::update_company_settings))
        .route("/admin/settings/payment-account", put(routes::admin_extended::upsert_payment_account))
        .route("/admin/reports/export", get(routes::admin::export_reports_csv))
        .route("/admin/imports/stage", post(routes::admin_extended::stage_import))
        .route("/admin/imports/:id/confirm", post(routes::admin_extended::confirm_import))
        .route("/admin/dispatch/:bookingId/ready", post(routes::admin::mark_plants_ready))
        .route("/admin/dispatch", post(routes::admin::create_dispatch))
        .layer(middleware::from_fn_with_state(state.clone(), csrf_origin_guard));

    let mut app = Router::new()
        .nest("/api/v1", api_v1)
        .with_state(state);

    if std::path::Path::new("dist/client/index.html").exists() {
        let spa = ServeDir::new("dist/client").fallback(ServeFile::new("dist/client/index.html"));
        app = app.fallback_service(spa);
    }

    let app = app
        .layer(tower_http::compression::CompressionLayer::new())
        .layer(RequestBodyLimitLayer::new(15 * 1024 * 1024))
        .layer(cors)
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::X_FRAME_OPTIONS,
            HeaderValue::from_static("DENY"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::REFERRER_POLICY,
            HeaderValue::from_static("strict-origin-when-cross-origin"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            axum::http::header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
            ),
        ));

    let addr = format!("0.0.0.0:{}", config.port);
    tracing::info!(%addr, "Kishtwar Gold Nuts LLP Rust/Axum API listening");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("Failed to bind port");
    axum::serve(listener, app).await.expect("Server error");
}
