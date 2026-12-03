use axum::{extract::State, http::StatusCode, Json};
use serde_json::{json, Value};
use crate::routes::AppState;

pub async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "status": "healthy",
        "service": "kgnuts-rust-backend"
    }))
}

pub async fn ready(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    match sqlx::query("SELECT 1").execute(&state.pool).await {
        Ok(_) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "status": "ready", "database": "connected" })),
        ),
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "ok": false, "status": "not_ready", "database": "disconnected" })),
        ),
    }
}
