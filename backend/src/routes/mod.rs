pub mod admin;
pub mod auth;
pub mod bookings;
pub mod catalogue;
pub mod health;

use std::sync::Arc;
use sqlx::PgPool;
use crate::auth::LoginThrottle;
use crate::config::AppConfig;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: AppConfig,
    pub throttle: Arc<LoginThrottle>,
}
