use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use std::collections::HashMap;

use crate::auth::require_auth;
use crate::error::AppError;
use crate::routes::AppState;
use crate::translation::{find_language, translate_with_cache, SUPPORTED_LANGUAGES};

pub async fn list_languages() -> Json<Value> {
    Json(json!({
        "ok": true,
        "data": SUPPORTED_LANGUAGES
    }))
}

pub async fn get_dictionary(
    State(state): State<AppState>,
    Path(lang): Path<String>,
) -> Result<Json<Value>, AppError> {
    let meta = find_language(&lang).ok_or_else(|| AppError::bad_request("UNSUPPORTED_LANGUAGE", "Unsupported language code."))?;

    let rows = sqlx::query(
        "SELECT source_text, translated_text FROM translation_cache WHERE target_lang = $1",
    )
    .bind(&lang)
    .fetch_all(&state.pool)
    .await?;

    let mut entries = HashMap::new();
    for r in rows {
        if let (Ok(src), Ok(tr)) = (r.try_get::<String, _>("source_text"), r.try_get::<String, _>("translated_text")) {
            entries.insert(src, tr);
        }
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "lang": meta.code,
            "dir": meta.dir,
            "entries": entries
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateBatchReq {
    pub target_lang: String,
    pub texts: Vec<String>,
}

pub async fn translate_texts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<TranslateBatchReq>,
) -> Result<Json<Value>, AppError> {
    if req.texts.len() > 50 {
        return Err(AppError::bad_request("TOO_MANY_TEXTS", "Maximum 50 texts per batch."));
    }
    let ip_key = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("global");

    if !state.translation_limiter.allow(ip_key, 60) {
        return Err(AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "TRANSLATION_RATE_LIMITED",
            "Too many translation requests. Please try again in a minute.",
        ));
    }

    let mut results = Vec::with_capacity(req.texts.len());
    for text in &req.texts {
        let out = translate_with_cache(&state.pool, text, &req.target_lang).await;
        results.push(json!({
            "source": text,
            "translated": out.translated_text,
            "cached": out.cached,
            "provider": out.provider,
            "status": out.status,
        }));
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "targetLang": req.target_lang,
            "items": results
        }
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateDictReq {
    pub target_lang: String,
    pub texts: Vec<String>,
}

pub async fn admin_generate_dictionary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<GenerateDictReq>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    auth.require_permission("settings:manage")?;

    if req.texts.len() > 200 {
        return Err(AppError::bad_request("TOO_MANY_TEXTS", "Maximum 200 dictionary keys per batch."));
    }

    let mut translated_count = 0_usize;
    let mut cached_count = 0_usize;
    for text in &req.texts {
        let out = translate_with_cache(&state.pool, text, &req.target_lang).await;
        if out.cached {
            cached_count += 1;
        } else if out.status == "TRANSLATED" {
            translated_count += 1;
        }
    }

    Ok(Json(json!({
        "ok": true,
        "data": {
            "targetLang": req.target_lang,
            "translatedCount": translated_count,
            "cachedCount": cached_count
        }
    })))
}
