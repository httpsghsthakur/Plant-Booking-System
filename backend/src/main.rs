mod auth;
mod config;
mod crypto;
mod db_init;
mod dispatch_eligibility;
mod error;
mod financial;
mod otp;
mod payment_emails;
mod routes;
mod state_machines;
mod stock;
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
    mut req: Request<axum::body::Body>,
    next: Next,
) -> Result<Response, AppError> {
    use axum::extract::ConnectInfo;
    use std::net::{IpAddr, SocketAddr};
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|addr| addr.0.ip());
    let hops = state.config.trusted_proxy_hops;
    let forwarded = hops.checked_sub(1).and_then(|index| {
        req.headers().get_all("x-forwarded-for").iter().last()?.to_str().ok()?
            .rsplit(',').nth(index)?.trim().parse::<IpAddr>().ok()
    });
    req.headers_mut().remove("x-kgn-peer");
    if let Some(ip) = forwarded.or(peer) {
        if let Ok(value) = HeaderValue::from_str(&ip.to_string()) {
            req.headers_mut().insert("x-kgn-peer", value);
        }
    }
    let method = req.method();
    if method != Method::GET && method != Method::HEAD && method != Method::OPTIONS {
        if req.headers().get("sec-fetch-site").is_some_and(|site| site == "cross-site") {
            return Err(AppError::forbidden("CSRF_ORIGIN_MISMATCH", "Cross-site request blocked."));
        }
        if let Some(header) = req.headers().get("origin") {
            let origin = header.to_str().map_err(|_| AppError::forbidden("CSRF_ORIGIN_MISMATCH", "Invalid origin."))?;
            if origin != state.config.app_url.trim_end_matches('/') {
                return Err(AppError::forbidden(
                    "CSRF_ORIGIN_MISMATCH",
                    "Cross-origin state-changing request blocked.",
                ));
            }
        }
    }
    Ok(next.run(req).await)
}

async fn request_timing_and_cache_layer(
    req: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let start = std::time::Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let request_id = uuid::Uuid::new_v4().to_string();
    let route = req.extensions().get::<axum::extract::MatchedPath>()
        .map(|p| p.as_str().to_owned()).unwrap_or_else(|| "static".to_owned());

    let mut res = next.run(req).await;
    let dur_ms = start.elapsed().as_secs_f64() * 1000.0;
    let status = res.status().as_u16();

    tracing::info!(
        request_id = %request_id,
        method = %method,
        path = %route,
        status = status,
        dur_ms = format!("{dur_ms:.2}"),
        "http_request"
    );

    let headers = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&format!("app;dur={dur_ms:.2}")) {
        headers.insert(axum::http::header::HeaderName::from_static("server-timing"), v);
    }
    if let Ok(v) = HeaderValue::from_str(&request_id) {
        headers.insert(axum::http::header::HeaderName::from_static("x-request-id"), v);
    }
    if !headers.contains_key(axum::http::header::CACHE_CONTROL) {
        let cc = if path.starts_with("/assets/") {
            "public, max-age=31536000, immutable"
        } else if method == Method::GET && path.starts_with("/api/v1/company") {
            "public, max-age=0, must-revalidate"
        } else if method == Method::GET
            && (path.starts_with("/api/v1/plants")
                || path.starts_with("/api/v1/seasons")
                || path.starts_with("/api/v1/policies/")
                || path.starts_with("/api/v1/i18n/"))
        {
            "public, max-age=30, stale-while-revalidate=30"
        } else if path.starts_with("/api/") {
            "no-store, private"
        } else {
            "no-cache, must-revalidate"
        };
        headers.insert(axum::http::header::CACHE_CONTROL, HeaderValue::from_static(cc));
    }

    res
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
        .min_connections(1)
        .max_connections(10)
        .acquire_timeout(std::time::Duration::from_secs(30))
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

    // Background payment verification email worker (non-blocking retries + stale SENDING recovery)
    let email_pool = pool.clone();
    let email_cfg = config.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(20));
        loop {
            interval.tick().await;
            crate::payment_emails::process_pending_payment_emails(&email_pool, &email_cfg).await;
        }
    });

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

            // Flag bookings where proof was submitted but 24h hold expired before review
            let _ = sqlx::query(
                r#"
                UPDATE bookings
                SET operational_hold_reason = COALESCE(operational_hold_reason, 'HOLD_EXPIRED_UNDER_REVIEW'),
                    updated_at = NOW()
                WHERE booking_status = 'ADVANCE_UNDER_REVIEW'
                  AND reservation_expires_at <= NOW()
                  AND is_archived = false
                "#,
            )
            .execute(&bg_pool)
            .await;

            // Atomically expire unpaid 24h holds (AWAITING_ADVANCE) and release reserved_qty once
            if let Ok(mut tx) = bg_pool.begin().await {
                if let Ok(expired_rows) = sqlx::query(
                    r#"
                    SELECT b.id AS booking_id
                    FROM bookings b
                    WHERE b.booking_status = 'AWAITING_ADVANCE'
                      AND b.reservation_expires_at <= NOW()
                      AND b.is_archived = false
                    FOR UPDATE SKIP LOCKED
                    LIMIT 50
                    "#,
                )
                .fetch_all(&mut *tx)
                .await
                {
                    for row in expired_rows {
                        use sqlx::Row;
                        let Ok(booking_id) = row.try_get::<uuid::Uuid, _>("booking_id") else { continue };
                        let _ = sqlx::query(
                            r#"UPDATE bookings SET booking_status = 'EXPIRED'::"BookingStatus", updated_at = NOW() WHERE id = $1"#,
                        )
                        .bind(booking_id)
                        .execute(&mut *tx)
                        .await;

                        if let Ok(res_rows) = sqlx::query(
                            r#"
                            UPDATE inventory_reservations ir
                            SET status = 'EXPIRED'::"ReservationStatus",
                                released_at = NOW(),
                                updated_at = NOW()
                            FROM booking_items bi
                            WHERE ir.booking_item_id = bi.id
                              AND bi.booking_id = $1
                              AND ir.status = 'ACTIVE'
                            RETURNING ir.inventory_balance_id, ir.quantity
                            "#,
                        )
                        .bind(booking_id)
                        .fetch_all(&mut *tx)
                        .await
                        {
                            for rr in res_rows {
                                if let (Ok(bal_id), Ok(qty)) = (
                                    rr.try_get::<uuid::Uuid, _>("inventory_balance_id"),
                                    rr.try_get::<i32, _>("quantity"),
                                ) {
                                    let _ = sqlx::query(
                                        "UPDATE inventory_balances SET reserved_qty = GREATEST(0, reserved_qty - $1), version = version + 1, updated_at = NOW() WHERE id = $2",
                                    )
                                    .bind(qty)
                                    .bind(bal_id)
                                    .execute(&mut *tx)
                                    .await;
                                }
                            }
                        }
                    }
                    let _ = tx.commit().await;
                }
            }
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
        .route("/auth/otp/config", get(routes::auth::otp_config))
        .route("/auth/otp/register/start", post(routes::auth::otp_register_start))
        .route("/auth/otp/register/verify", post(routes::auth::otp_register_verify))
        .route("/auth/otp/register/resend", post(routes::auth::otp_register_resend))
        .route("/auth/otp/login/start", post(routes::auth::otp_login_start))
        .route("/auth/otp/login/verify", post(routes::auth::otp_login_verify))
        .route("/auth/otp/login/resend", post(routes::auth::otp_login_resend))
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
        .route("/admin/todays-work", get(routes::admin::todays_work))
        .route("/admin/todays-work/:bookingId/request-balance", post(routes::admin::request_single_booking_balance))
        .route("/admin/todays-work/:bookingId/assign-to-me", post(routes::admin::assign_booking_to_me))
        .route("/admin/bookings", get(routes::admin::list_bookings).post(routes::admin_extended::create_manual_booking))
        .route("/admin/bookings/:id", get(routes::admin::get_admin_booking_detail))
        .route("/admin/bookings/:id/delivery-charge", put(routes::admin::set_booking_delivery_charge))
        .route("/admin/bookings/:id/record-payment", post(routes::admin::record_booking_payment))
        .route("/admin/varieties", get(routes::admin_extended::list_varieties).post(routes::admin_extended::create_variety))
        .route("/admin/varieties/:id", put(routes::admin_extended::update_variety_price).delete(routes::admin_extended::delete_variety))
        .route("/admin/payments", get(routes::admin::list_payments))
        .route("/admin/payments/:id/verify", post(routes::admin::verify_payment))
        .route("/admin/payments/:id/clarify", post(routes::admin::request_clarification))
        .route("/admin/payments/:id/reject", post(routes::admin::reject_payment))
        .route("/admin/payments/:id/reverse", post(routes::admin::reverse_payment))
        .route("/admin/seasons", get(routes::admin::list_seasons).post(routes::admin::create_season))
        .route("/admin/seasons/:id/readiness", get(routes::admin::season_launch_readiness))
        .route("/admin/seasons/:id/booking-window", post(routes::admin::transition_season_window))
        .route("/admin/seasons/:id/dispatch-status", post(routes::admin::transition_season_dispatch))
        .route("/admin/seasons/:id/request-final-payment-preview", get(routes::admin::request_final_payment_preview))
        .route("/admin/seasons/:id/request-final-payment", post(routes::admin::request_final_payment))
        .route("/admin/inventory", get(routes::admin::list_inventory))
        .route("/admin/inventory/locations", get(routes::admin::list_nursery_locations))
        .route("/admin/inventory/lots", get(routes::admin::list_inventory_lots).post(routes::admin::receive_inventory_lot))
        .route("/admin/inventory/lots/:id/inspect", post(routes::admin::inspect_inventory_lot))
        .route("/admin/inventory/lots/:id/transfer", post(routes::admin::transfer_inventory_lot))
        .route("/admin/inventory/lots/:id/movements", get(routes::admin::list_lot_movements))
        .route("/admin/inventory/:id", axum::routing::patch(routes::admin::update_inventory_balance))
        .route("/admin/inventory/adjustments", post(routes::admin::adjust_inventory))
        .route("/admin/customers/:id/profile", get(routes::admin::customer_profile))
        .route("/admin/customers", get(routes::admin::list_customers).post(routes::admin_extended::create_customer))
        .route("/admin/refunds", get(routes::admin::list_refunds))
        .route("/admin/refunds/:id/decide", post(routes::admin::decide_refund))
        .route("/admin/refunds/:id/payout", post(routes::admin::record_refund_payout))
        .route("/admin/analytics/varieties", get(routes::admin::analytics_varieties))
        .route("/admin/analytics/summary", get(routes::admin::analytics_summary))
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
        .route("/admin/past-dispatches", get(routes::past_dispatches::list))
        .route("/admin/season-years", get(routes::past_dispatches::years))
        .route("/admin/imports/stage", post(routes::admin_extended::stage_import))
        .route("/admin/imports/:id/confirm", post(routes::admin_extended::confirm_import))
        .route("/admin/dispatch/orders", get(routes::admin::list_dispatch_orders))
        .route("/admin/dispatch/:bookingId/shipments/:dispatchId/tracking", post(routes::admin::update_tracking))
        .route("/admin/dispatch/:bookingId/order", get(routes::admin::get_dispatch_order_detail))
        .route("/admin/dispatch/:bookingId/assign-lot", post(routes::admin::assign_booking_lot))
        .route("/admin/dispatch/:bookingId/pick-list", get(routes::admin::get_dispatch_pick_list))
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
        .layer(middleware::from_fn(request_timing_and_cache_layer))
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
            HeaderValue::from_static("no-referrer"),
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
    axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>()).await.expect("Server error");
}
