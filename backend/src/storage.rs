use std::path::PathBuf;
use crate::crypto::{random_token_hex, sha256_hex, sign_hmac_hex, verify_hmac_hex};
use crate::error::AppError;

fn private_root() -> PathBuf {
    std::env::var_os("PRIVATE_STORAGE_DIR").filter(|p| !p.is_empty())
        .map(PathBuf::from).unwrap_or_else(|| PathBuf::from("private_storage"))
}

/// Strict allowlist for storage object keys: prevents any `..`, null bytes, or arbitrary paths.
pub fn assert_safe_object_key(object_key: &str) -> Result<(), AppError> {
    let parts: Vec<&str> = object_key.split('/').collect();
    if parts.len() != 3 {
        return Err(AppError::forbidden("INVALID_OBJECT_KEY", "Invalid storage object key."));
    }
    let folder = parts[0];
    let date = parts[1];
    let file = parts[2];

    if !matches!(folder, "proofs" | "documents" | "imports") {
        return Err(AppError::forbidden("INVALID_OBJECT_KEY", "Invalid storage folder."));
    }
    if date.len() != 10
        || !date
            .chars()
            .enumerate()
            .all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() })
    {
        return Err(AppError::forbidden("INVALID_OBJECT_KEY", "Invalid storage date segment."));
    }
    let Some((stem, ext)) = file.split_once('.') else {
        return Err(AppError::forbidden("INVALID_OBJECT_KEY", "Missing file extension."));
    };
    if stem.len() != 32
        || !stem.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
        || ext.is_empty()
        || ext.len() > 8
        || !ext.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Err(AppError::forbidden("INVALID_OBJECT_KEY", "Invalid filename segment."));
    }
    Ok(())
}

pub fn validate_upload_bytes(content_type: &str, bytes: &[u8], max_bytes: usize) -> Result<(), AppError> {
    if bytes.is_empty() || bytes.len() > max_bytes {
        return Err(AppError::bad_request(
            "FILE_TOO_LARGE",
            format!("File size must be between 1 byte and {max_bytes} bytes."),
        ));
    }
    let valid_magic = match content_type {
        "image/jpeg" => bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF,
        "image/png" => bytes.len() >= 4 && bytes[0..4] == [0x89, 0x50, 0x4E, 0x47],
        "image/webp" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "application/pdf" => bytes.len() >= 4 && &bytes[0..4] == b"%PDF",
        _ => {
            return Err(AppError::bad_request(
                "INVALID_FILE_TYPE",
                "Only JPG, PNG, WEBP, or PDF files are allowed.",
            ))
        }
    };

    if !valid_magic {
        return Err(AppError::bad_request(
            "FILE_SIGNATURE_MISMATCH",
            "File content does not match its declared MIME type.",
        ));
    }
    Ok(())
}

pub fn generate_private_object_key(folder: &str, ext: &str) -> String {
    let safe_ext: String = ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect::<String>()
        .to_lowercase();
    let final_ext = if safe_ext.is_empty() { "bin" } else { &safe_ext };
    let date = chrono::Utc::now().format("%Y-%m-%d");
    let token = random_token_hex(16);
    format!("{folder}/{date}/{token}.{final_ext}")
}

pub async fn store_private_local(object_key: &str, bytes: &[u8]) -> Result<String, AppError> {
    assert_safe_object_key(object_key)?;
    let full_path = private_root().join(object_key);
    if let Some(parent) = full_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|_| AppError::internal("Failed to create private storage directory."))?;
    }
    tokio::fs::write(&full_path, bytes)
        .await
        .map_err(|_| AppError::internal("Failed to store private file."))?;
    Ok(sha256_hex(bytes))
}

pub async fn read_private_local(object_key: &str) -> Result<Vec<u8>, AppError> {
    assert_safe_object_key(object_key)?;
    let full_path = private_root().join(object_key);
    tokio::fs::read(&full_path)
        .await
        .map_err(|_| AppError::not_found("FILE_NOT_FOUND", "Stored object not found."))
}

pub fn create_signed_download_url(secret: &str, object_key: &str, ttl_secs: i64) -> Result<String, AppError> {
    assert_safe_object_key(object_key)?;
    let exp = chrono::Utc::now().timestamp() + ttl_secs;
    let payload = format!("{object_key}:{exp}");
    let sig = sign_hmac_hex(secret, &payload);
    Ok(format!("/api/v1/files/download?key={object_key}&exp={exp}&sig={sig}"))
}

pub fn verify_signed_download_params(
    secret: &str,
    object_key: &str,
    exp: i64,
    sig: &str,
) -> Result<(), AppError> {
    assert_safe_object_key(object_key)?;
    if exp < chrono::Utc::now().timestamp() {
        return Err(AppError::forbidden("SIGNED_URL_EXPIRED", "Download link has expired."));
    }
    let payload = format!("{object_key}:{exp}");
    if !verify_hmac_hex(secret, &payload, sig) {
        return Err(AppError::forbidden("INVALID_SIGNATURE", "Invalid download signature."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_path_traversal_and_magic_bytes() {
        assert!(assert_safe_object_key("../../etc/passwd").is_err());
        assert!(assert_safe_object_key("proofs/2026-12-04/0123456789abcdef0123456789abcdef.png").is_ok());

        let fake_exe = b"MZ90000000";
        assert!(validate_upload_bytes("image/png", fake_exe, 10_000_000).is_err());
        let png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        assert!(validate_upload_bytes("image/png", &png, 10_000_000).is_ok());
    }
}
