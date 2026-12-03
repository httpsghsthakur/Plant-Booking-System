use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use chrono::Utc;
use serde::Serialize;
use serde_json::json;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::crypto::sha256_hex;

#[derive(Clone, Serialize)]
pub struct SupportedLanguage {
    pub code: &'static str,
    pub name: &'static str,
    pub native_name: &'static str,
    pub dir: &'static str,
    pub indic_code: &'static str,
}

pub const SUPPORTED_LANGUAGES: &[SupportedLanguage] = &[
    SupportedLanguage { code: "en", name: "English", native_name: "English", dir: "ltr", indic_code: "eng_Latn" },
    SupportedLanguage { code: "hi", name: "Hindi", native_name: "हिन्दी", dir: "ltr", indic_code: "hin_Deva" },
    SupportedLanguage { code: "ur", name: "Urdu", native_name: "اردو", dir: "rtl", indic_code: "urd_Arab" },
    SupportedLanguage { code: "doi", name: "Dogri", native_name: "डोगरी", dir: "ltr", indic_code: "doi_Deva" },
    SupportedLanguage { code: "ks", name: "Kashmiri", native_name: "کٲشُر", dir: "rtl", indic_code: "kas_Arab" },
    SupportedLanguage { code: "pa", name: "Punjabi", native_name: "ਪੰਜਾਬੀ", dir: "ltr", indic_code: "pan_Guru" },
    SupportedLanguage { code: "bn", name: "Bengali", native_name: "বাংলা", dir: "ltr", indic_code: "ben_Beng" },
    SupportedLanguage { code: "mr", name: "Marathi", native_name: "मराठी", dir: "ltr", indic_code: "mar_Deva" },
    SupportedLanguage { code: "gu", name: "Gujarati", native_name: "ગુજરાતી", dir: "ltr", indic_code: "guj_Gujr" },
    SupportedLanguage { code: "ta", name: "Tamil", native_name: "தமிழ்", dir: "ltr", indic_code: "tam_Taml" },
    SupportedLanguage { code: "te", name: "Telugu", native_name: "తెలుగు", dir: "ltr", indic_code: "tel_Telu" },
];

pub fn find_language(code: &str) -> Option<&'static SupportedLanguage> {
    SUPPORTED_LANGUAGES.iter().find(|l| l.code == code)
}

#[derive(Default)]
pub struct TranslationRateLimiter {
    buckets: Mutex<HashMap<String, (u32, i64)>>,
}

impl TranslationRateLimiter {
    pub fn allow(&self, key: &str, max_per_minute: u32) -> bool {
        let now = Utc::now().timestamp();
        let mut guard = self.buckets.lock().expect("translation rate mutex poisoned");
        let (count, window_start) = guard.get(key).copied().unwrap_or((0, now));
        if now - window_start >= 60 {
            guard.insert(key.to_string(), (1, now));
            true
        } else if count < max_per_minute {
            guard.insert(key.to_string(), (count + 1, window_start));
            true
        } else {
            false
        }
    }
}

/// Protects INR amounts (₹70,000), booking/payment refs (KGN-BK-...), and botanical/cultivar names
/// so financial values and business identifiers are never altered by translation.
pub fn protect_tokens(input: &str) -> (String, Vec<String>) {
    let mut protected = Vec::new();
    let mut out = String::with_capacity(input.len());
    let words: Vec<&str> = input.split_inclusive(char::is_whitespace).collect();

    for token in words {
        let trimmed = token.trim();
        let is_protected = trimmed.starts_with('₹')
            || trimmed.starts_with("KGN-")
            || trimmed.contains("Juglans")
            || trimmed.contains("Chandler")
            || trimmed.contains("Franquette");

        if is_protected && !trimmed.is_empty() {
            let idx = protected.len();
            protected.push(trimmed.to_string());
            let trailing_ws = &token[trimmed.len()..];
            out.push_str(&format!("[[P{idx}]]{trailing_ws}"));
        } else {
            out.push_str(token);
        }
    }
    (out, protected)
}

pub fn restore_tokens(translated: &str, tokens: &[String]) -> String {
    let mut out = translated.to_string();
    for (idx, tok) in tokens.iter().enumerate() {
        out = out.replace(&format!("[[P{idx}]]"), tok);
    }
    out
}

pub struct TranslationOutcome {
    pub translated_text: String,
    pub cached: bool,
    pub provider: String,
    pub status: &'static str,
}

pub async fn translate_with_cache(
    pool: &PgPool,
    source_text: &str,
    target_lang: &str,
) -> TranslationOutcome {
    let clean = source_text.trim();
    if clean.is_empty() || target_lang == "en" {
        return TranslationOutcome {
            translated_text: source_text.to_string(),
            cached: true,
            provider: "native".to_string(),
            status: "OK",
        };
    }

    let Some(lang_meta) = find_language(target_lang) else {
        return TranslationOutcome {
            translated_text: source_text.to_string(),
            cached: false,
            provider: "fallback".to_string(),
            status: "UNSUPPORTED_LANGUAGE_FALLBACK",
        };
    };

    let source_hash = sha256_hex(clean.as_bytes());

    // 1. Check permanent Supabase translation_cache first
    if let Ok(Some(row)) = sqlx::query(
        "SELECT translated_text, provider FROM translation_cache WHERE source_hash = $1 AND target_lang = $2",
    )
    .bind(&source_hash)
    .bind(target_lang)
    .fetch_optional(pool)
    .await
    {
        if let Ok(t) = row.try_get::<String, _>("translated_text") {
            let p: String = row.try_get("provider").unwrap_or_else(|_| "cache".to_string());
            return TranslationOutcome {
                translated_text: t,
                cached: true,
                provider: p,
                status: "CACHE_HIT",
            };
        }
    }

    let (masked, tokens) = protect_tokens(clean);

    // 2. Try configured Azure AI Translator (Free F0 tier: 2M chars/month, supports hi/ur/doi/ks/pa)
    if let Ok(azure_key) = std::env::var("AZURE_TRANSLATOR_KEY") {
        if !azure_key.trim().is_empty() {
            let region = std::env::var("AZURE_TRANSLATOR_REGION").unwrap_or_else(|_| "centralindia".to_string());
            if let Some(raw_tr) = call_azure_translator(&azure_key, &region, &masked, target_lang).await {
                let final_text = restore_tokens(&raw_tr, &tokens);
                save_to_cache(pool, &source_hash, clean, target_lang, &final_text, "azure-translator", "nmt-v3").await;
                return TranslationOutcome {
                    translated_text: final_text,
                    cached: false,
                    provider: "azure-translator".to_string(),
                    status: "TRANSLATED",
                };
            }
        }
    }

    // 3. Try configured Hugging Face Authenticated Inference (Dedicated Endpoint or HF Router)
    if let Ok(hf_token) = std::env::var("HF_TOKEN") {
        if !hf_token.trim().is_empty() {
            let endpoint = std::env::var("HF_TRANSLATION_ENDPOINT")
                .unwrap_or_else(|_| "https://router.huggingface.co/v1/chat/completions".to_string());
            let model = std::env::var("HF_TRANSLATION_MODEL")
                .unwrap_or_else(|_| "ai4bharat/indictrans2-en-indic-dist-200M".to_string());

            if let Some(raw_tr) = call_huggingface_api(&hf_token, &endpoint, &model, &masked, lang_meta).await {
                let final_text = restore_tokens(&raw_tr, &tokens);
                save_to_cache(pool, &source_hash, clean, target_lang, &final_text, "huggingface", &model).await;
                return TranslationOutcome {
                    translated_text: final_text,
                    cached: false,
                    provider: "huggingface".to_string(),
                    status: "TRANSLATED",
                };
            }
        }
    }

    // 4. Safe fallback to English when credentials are missing or remote API is unavailable
    TranslationOutcome {
        translated_text: source_text.to_string(),
        cached: false,
        provider: "english-fallback".to_string(),
        status: "AWAITING_CONFIGURATION_OR_UNAVAILABLE",
    }
}

async fn save_to_cache(
    pool: &PgPool,
    source_hash: &str,
    source_text: &str,
    target_lang: &str,
    translated_text: &str,
    provider: &str,
    model: &str,
) {
    let _ = sqlx::query(
        r#"
        INSERT INTO translation_cache (id, source_hash, source_text, target_lang, translated_text, provider, model_or_endpoint, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
        ON CONFLICT (source_hash, target_lang) DO NOTHING
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(source_hash)
    .bind(source_text)
    .bind(target_lang)
    .bind(translated_text)
    .bind(provider)
    .bind(model)
    .execute(pool)
    .await;
}

async fn call_azure_translator(key: &str, region: &str, text: &str, target_lang: &str) -> Option<String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().ok()?;
    let url = format!(
        "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en&to={target_lang}"
    );
    for attempt in 0..2 {
        let resp = client
            .post(&url)
            .header("Ocp-Apim-Subscription-Key", key)
            .header("Ocp-Apim-Subscription-Region", region)
            .json(&json!([{ "Text": text }]))
            .send()
            .await;

        if let Ok(r) = resp {
            if r.status().is_success() {
                if let Ok(v) = r.json::<serde_json::Value>().await {
                    if let Some(t) = v[0]["translations"][0]["text"].as_str() {
                        return Some(t.to_string());
                    }
                }
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
    }
    None
}

async fn call_huggingface_api(
    hf_token: &str,
    endpoint: &str,
    model: &str,
    text: &str,
    lang: &SupportedLanguage,
) -> Option<String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().ok()?;
    let is_chat_router = endpoint.contains("/v1/chat/completions");

    for attempt in 0..2 {
        let req = if is_chat_router {
            client
                .post(endpoint)
                .bearer_auth(hf_token)
                .json(&json!({
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": format!("Translate the user text from English to {} ({}). Preserve placeholders like [[P0]] verbatim. Output only the translation.", lang.name, lang.native_name)
                        },
                        { "role": "user", "content": text }
                    ],
                    "temperature": 0.1
                }))
        } else {
            // Dedicated IndicTrans2 / seq2seq Inference Endpoint payload
            client
                .post(endpoint)
                .bearer_auth(hf_token)
                .json(&json!({
                    "inputs": text,
                    "parameters": {
                        "src_lang": "eng_Latn",
                        "tgt_lang": lang.indic_code
                    }
                }))
        };

        if let Ok(resp) = req.send().await {
            if resp.status().is_success() {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    if let Some(s) = v["choices"][0]["message"]["content"].as_str() {
                        return Some(s.trim().to_string());
                    }
                    if let Some(s) = v[0]["translation_text"].as_str() {
                        return Some(s.trim().to_string());
                    }
                    if let Some(s) = v["translation_text"].as_str() {
                        return Some(s.trim().to_string());
                    }
                }
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protect_and_restore_financial_and_booking_tokens() {
        let input = "Booking KGN-BK-2026-ABC123 total ₹70,000 for Chandler plants.";
        let (masked, tokens) = protect_tokens(input);
        assert!(!masked.contains("₹70,000"));
        assert!(!masked.contains("KGN-BK-2026-ABC123"));
        assert_eq!(restore_tokens(&masked, &tokens), input);
    }

    #[test]
    fn test_rtl_languages_configured() {
        assert_eq!(find_language("ur").unwrap().dir, "rtl");
        assert_eq!(find_language("ks").unwrap().dir, "rtl");
        assert_eq!(find_language("hi").unwrap().dir, "ltr");
        assert_eq!(find_language("doi").unwrap().dir, "ltr");
    }
}
