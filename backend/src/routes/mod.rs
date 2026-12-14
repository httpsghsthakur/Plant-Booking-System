pub mod past_dispatches;
pub mod admin;
pub mod admin_extended;
pub mod auth;
pub mod bookings;
pub mod catalogue;
pub mod health;
pub mod notebook_import;
pub mod translation;

use std::sync::Arc;
use sqlx::PgPool;
use crate::auth::LoginThrottle;
use crate::config::AppConfig;
use crate::translation::TranslationRateLimiter;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: AppConfig,
    pub throttle: Arc<LoginThrottle>,
    pub translation_limiter: Arc<TranslationRateLimiter>,
}
