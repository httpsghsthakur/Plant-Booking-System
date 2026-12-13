use hmac::{Hmac, Mac};
use lettre::message::Mailbox;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use rand::rngs::OsRng;
use rand::Rng;
use sha2::Sha256;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::config::AppConfig;
use crate::error::AppError;

type HmacSha256 = Hmac<Sha256>;

/// Generate a uniformly random 6-digit numeric OTP using the OS CSPRNG, preserving leading zeroes.
pub fn generate_6_digit_otp() -> String {
    let val: u32 = OsRng.gen_range(0..1_000_000);
    format!("{val:06}")
}

/// Compute a keyed HMAC-SHA256 binding the 6-digit OTP to its exact purpose, challenge, flow token, email, and subject.
pub fn compute_otp_hmac_hex(
    hmac_secret: &str,
    purpose: &str,
    challenge_id: Uuid,
    flow_token_hash: &str,
    normalized_email: &str,
    subject_id: Uuid,
    code: &str,
) -> Result<String, AppError> {
    let mut mac = HmacSha256::new_from_slice(hmac_secret.as_bytes())
        .map_err(|_| AppError::internal("Invalid OTP HMAC secret configuration."))?;
    let payload = format!(
        "{purpose}|{challenge_id}|{flow_token_hash}|{normalized_email}|{subject_id}|{code}"
    );
    mac.update(payload.as_bytes());
    Ok(hex::encode(mac.finalize().into_bytes()))
}

/// Constant-time comparison of two hex-encoded HMAC digests.
pub fn verify_otp_hmac_ct(expected_hex: &str, candidate_hex: &str) -> bool {
    let Ok(a) = hex::decode(expected_hex) else {
        return false;
    };
    let Ok(b) = hex::decode(candidate_hex) else {
        return false;
    };
    a.len() == 32 && b.len() == 32 && bool::from(a.ct_eq(&b))
}

/// Mask an email address for display without exposing the full local part.
pub fn mask_email(email: &str) -> String {
    let Some((local, domain)) = email.split_once('@') else {
        return "***".to_string();
    };
    let chars: Vec<char> = local.chars().collect();
    let masked_local = match chars.len() {
        0 => "*".to_string(),
        1 => "*".to_string(),
        2 => format!("{}*", chars[0]),
        _ => format!("{}***{}", chars[0], chars[chars.len() - 1]),
    };
    format!("{masked_local}@{domain}")
}

/// Send the 6-digit OTP using authenticated SMTP over TLS (with certificate validation).
/// Never falls back to an external HTTP API or bypasses verification when SMTP fails.
pub async fn send_otp_smtp(
    cfg: &AppConfig,
    recipient_email: &str,
    code: &str,
    purpose: &str,
    lang: &str,
) -> Result<(), AppError> {
    tokio::time::timeout(
        std::time::Duration::from_secs(12),
        deliver(cfg, recipient_email, code, purpose, lang),
    ).await.map_err(|_| {
        tracing::warn!(target: "otp_smtp", "SMTP delivery timeout");
        delivery_error()
    })?
}

fn delivery_error() -> AppError {
    AppError::new(axum::http::StatusCode::SERVICE_UNAVAILABLE, "OTP_DELIVERY_FAILED",
        "Unable to send verification code right now. Please try again shortly.")
}

async fn deliver(
    cfg: &AppConfig,
    recipient_email: &str,
    code: &str,
    purpose: &str,
    lang: &str,
) -> Result<(), AppError> {
    if cfg.smtp_host.trim().is_empty()
        || cfg.smtp_username.trim().is_empty()
        || cfg.smtp_password.is_empty()
        || cfg.smtp_from_email.trim().is_empty()
    {
        tracing::error!(
            target: "otp_smtp",
            "Customer email OTP SMTP transport is not configured (missing host/username/password/from_email)."
        );
        return Err(AppError::new(
            axum::http::StatusCode::SERVICE_UNAVAILABLE, "AWAITING_CONFIGURATION",
            "Verification email is not configured. Please contact support.",
        ));
    }

    let from_mbox: Mailbox = format!("{} <{}>", cfg.smtp_from_name.trim(), cfg.smtp_from_email.trim())
        .parse()
        .map_err(|_| AppError::internal("Invalid SMTP sender configuration."))?;
    let to_mbox: Mailbox = recipient_email
        .parse()
        .map_err(|_| AppError::bad_request("INVALID_EMAIL", "Valid email address is required."))?;

    let is_hi = lang == "hi";
    let (subject, action_label) = match (purpose, is_hi) {
        ("CUSTOMER_REGISTER", true) => (
            "किश्तवाड़ गोल्ड नट्स — ईमेल सत्यापन कोड",
            "अपना ग्राहक खाता पंजीकरण पूरा करने के लिए नीचे दिया गया 6-अंकीय कोड दर्ज करें:",
        ),
        ("CUSTOMER_REGISTER", false) => (
            "Kishtwar Gold Nuts — Email Verification Code",
            "Enter the 6-digit verification code below to complete your customer registration:",
        ),
        (_, true) => (
            "किश्तवाड़ गोल्ड नट्स — लॉगिन सत्यापन कोड",
            "अपने ग्राहक खाते में साइन इन पूरा करने के लिए नीचे दिया गया 6-अंकीय कोड दर्ज करें:",
        ),
        (_, false) => (
            "Kishtwar Gold Nuts — Sign-In Verification Code",
            "Enter the 6-digit verification code below to complete signing in to your customer account:",
        ),
    };

    let body = if is_hi {
        format!(
            "{action_label}\n\nसत्यापन कोड: {code}\n\nयह कोड 5 मिनट में समाप्त हो जाएगा। कृपया इस कोड को किसी के साथ साझा न करें। यदि आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें।\n\n— किश्तवाड़ गोल्ड नट्स एलएलपी"
        )
    } else {
        format!(
            "{action_label}\n\nVerification Code: {code}\n\nThis code expires in 5 minutes and allows at most 5 attempts. Do not share this code with anyone. If you did not request this, you can safely ignore this email.\n\n— Kishtwar Gold Nuts LLP"
        )
    };

    let email_msg = Message::builder()
        .from(from_mbox)
        .to(to_mbox)
        .subject(subject)
        .body(body)
        .map_err(|_| AppError::internal("Failed to build verification email."))?;

    let creds = Credentials::new(cfg.smtp_username.clone(), cfg.smtp_password.clone());
    let host = cfg.smtp_host.trim();
    let tls_params = TlsParameters::new(host.to_string()).map_err(|e| {
        tracing::error!(target: "otp_smtp", error = %e, "Failed to configure TLS parameters");
        delivery_error()
    })?;

    // Prefer IPv4 address if available so containers without IPv6 routing don't fail with ENETUNREACH (os error 101),
    // while still validating the TLS certificate against the original SMTP hostname.
    let connect_host = match tokio::net::lookup_host((host, cfg.smtp_port)).await {
        Ok(addrs) => addrs
            .filter(|a| a.is_ipv4())
            .map(|a| a.ip().to_string())
            .next()
            .unwrap_or_else(|| host.to_string()),
        Err(_) => host.to_string(),
    };

    let tls_cfg = if cfg.smtp_tls_mode.eq_ignore_ascii_case("implicit") || cfg.smtp_port == 465 {
        Tls::Wrapper(tls_params)
    } else {
        Tls::Required(tls_params)
    };

    let mailer = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&connect_host)
        .port(cfg.smtp_port)
        .tls(tls_cfg)
        .credentials(creds)
        .timeout(Some(std::time::Duration::from_secs(8)))
        .build();

    mailer.send(email_msg).await.map_err(|_err| {
        tracing::error!(
            target: "otp_smtp",
            purpose = %purpose,
            smtp_host = %cfg.smtp_host,
            smtp_port = cfg.smtp_port,
            smtp_tls_mode = %cfg.smtp_tls_mode,
            "Authenticated SMTP delivery failed"
        );
        delivery_error()
    })?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_use_exactly_six_ascii_digits() {
        for _ in 0..128 {
            let code = generate_6_digit_otp();
            assert_eq!(code.len(), 6);
            assert!(code.bytes().all(|c| c.is_ascii_digit()));
        }
    }

    #[test]
    fn leading_zero_codes_are_bound_to_the_whole_challenge() {
        let id = Uuid::new_v4();
        let uid = Uuid::new_v4();
        let digest = |secret: &str, purpose: &str, challenge, flow: &str, email: &str, user, code: &str| {
            compute_otp_hmac_hex(secret, purpose, challenge, flow, email, user, code).unwrap()
        };
        let expected = digest("test", "CUSTOMER_LOGIN", id, "flow", "a@example.test", uid, "000123");
        assert!(verify_otp_hmac_ct(&expected, &expected));
        for candidate in [
            digest("other", "CUSTOMER_LOGIN", id, "flow", "a@example.test", uid, "000123"),
            digest("test", "CUSTOMER_REGISTER", id, "flow", "a@example.test", uid, "000123"),
            digest("test", "CUSTOMER_LOGIN", Uuid::new_v4(), "flow", "a@example.test", uid, "000123"),
            digest("test", "CUSTOMER_LOGIN", id, "other", "a@example.test", uid, "000123"),
            digest("test", "CUSTOMER_LOGIN", id, "flow", "b@example.test", uid, "000123"),
            digest("test", "CUSTOMER_LOGIN", id, "flow", "a@example.test", Uuid::new_v4(), "000123"),
            digest("test", "CUSTOMER_LOGIN", id, "flow", "a@example.test", uid, "123"),
        ] {
            assert!(!verify_otp_hmac_ct(&expected, &candidate));
        }
    }

    #[test]
    fn malformed_digests_never_match() {
        for bad in ["", "00", "xyz", &"ff".repeat(33)] {
            assert!(!verify_otp_hmac_ct(bad, bad));
        }
    }
}
