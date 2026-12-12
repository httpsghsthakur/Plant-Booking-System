use lettre::message::Mailbox;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::error::AppError;

pub struct EnqueuePaymentEmailInput {
    pub payment_id: Uuid,
    pub booking_id: Uuid,
    pub public_reference: String,
    pub just_credited_paise: i64,
    pub net_verified_paise: i64,
    pub total_paise: i64,
    pub required_advance_paise: i64,
    pub delivery_preference: String,
    pub delivery_charge_status: String,
    pub delivery_charge_paise: Option<i64>,
    pub has_active_invoice: bool,
}

fn format_inr(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let abs = paise.abs();
    let rupees = abs / 100;
    let rem = abs % 100;
    if rem == 0 {
        format!("{sign}₹{rupees}")
    } else {
        format!("{sign}₹{rupees}.{rem:02}")
    }
}

/// Enqueue at most one payment verification email job inside the payment verification transaction.
/// Uses `dedupe_key = pay-email:{payment_id}:{booking_id}` so double-clicks, replays, or retries
/// never create a second email job.
pub async fn enqueue_payment_verification_email_tx(
    tx: &mut Transaction<'_, Postgres>,
    cfg: &AppConfig,
    input: &EnqueuePaymentEmailInput,
) -> Result<bool, AppError> {
    if !cfg.payment_verification_email_enabled || input.just_credited_paise <= 0 {
        return Ok(false);
    }

    let cust_row = sqlx::query(
        r#"
        SELECT u.email AS verified_user_email,
               u.email_verified_at,
               COALESCE(u.preferred_lang, c.preferred_lang, 'en') AS lang
        FROM bookings b
        JOIN customers c ON c.id = b.customer_id
        LEFT JOIN customer_account_links cal ON cal.customer_id = c.id
        LEFT JOIN users u ON u.id = cal.user_id
        WHERE b.id = $1
        ORDER BY u.email_verified_at DESC NULLS LAST, cal.verified_at DESC NULLS LAST
        LIMIT 1
        "#,
    )
    .bind(input.booking_id)
    .fetch_optional(&mut **tx)
    .await?;

    let (verified_email, lang): (Option<String>, String) = match cust_row {
        Some(r) => {
            let verified_at: Option<chrono::DateTime<chrono::Utc>> =
                r.try_get("email_verified_at").ok().flatten();
            let u_email: Option<String> = r
                .try_get::<Option<String>, _>("verified_user_email")
                .ok()
                .flatten()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| s.contains('@'));
            let lang = r
                .try_get::<String, _>("lang")
                .unwrap_or_else(|_| "en".to_string());
            if verified_at.is_some() {
                (u_email, lang)
            } else {
                (None, lang)
            }
        }
        None => (None, "en".to_string()),
    };

    let delivery_quote_pending = input.delivery_preference == "TRANSPORTER_DELIVERY"
        && (input.delivery_charge_status != "QUOTED" || input.delivery_charge_paise.is_none());
    let outstanding_paise = (input.total_paise - input.net_verified_paise).max(0);
    let is_fully_paid =
        !delivery_quote_pending && input.total_paise > 0 && input.net_verified_paise >= input.total_paise;
    let prev_verified_paise = (input.net_verified_paise - input.just_credited_paise).max(0);
    let reached_10_now = input.required_advance_paise > 0
        && input.net_verified_paise >= input.required_advance_paise
        && prev_verified_paise < input.required_advance_paise;
    let below_10 =
        input.required_advance_paise > 0 && input.net_verified_paise < input.required_advance_paise;

    let app_base = cfg.app_url.trim_end_matches('/');
    let order_url = format!("{app_base}/account?booking={}", input.public_reference);
    let invoice_url = format!("{order_url}#documents");
    let is_hi = lang == "hi";

    let (email_kind, subject, body_text) = if is_fully_paid {
        let subj = if is_hi {
            format!("पूर्ण भुगतान प्राप्त — बुकिंग {}", input.public_reference)
        } else {
            format!("Paid in full — Booking {}", input.public_reference)
        };
        let invoice_line = if input.has_active_invoice {
            if is_hi {
                format!("\nस्थायी चालान (Invoice) देखें: {invoice_url}")
            } else {
                format!("\nView your permanent invoice: {invoice_url}")
            }
        } else {
            String::new()
        };
        let body = if is_hi {
            format!(
                "नमस्ते,\n\nबुकिंग {} के लिए आपका पूर्ण भुगतान सत्यापित हो गया है।\n\nअभी जमा राशि: {}\nकुल सत्यापित राशि: {}\nकुल ऑर्डर राशि: {}\nशेष देय राशि: ₹0\n\nनोट: पौधों की तैयारी और डिस्पैच की पुष्टि अलग से की जाएगी।\nअपना ऑर्डर देखें: {order_url}{invoice_line}\n\n— किश्तवाड़ गोल्ड नट्स एलएलपी",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
                format_inr(input.total_paise),
            )
        } else {
            format!(
                "Hello,\n\nPaid in full for booking {}.\n\nAmount just credited: {}\nTotal verified: {}\nOrder total: {}\nBalance due: ₹0\n\nNote: Plant readiness and dispatch updates are tracked separately on your order.\nView your order: {order_url}{invoice_line}\n\n— Kishtwar Gold Nuts LLP",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
                format_inr(input.total_paise),
            )
        };
        ("PAID_IN_FULL", subj, body)
    } else if below_10 {
        let more_needed = (input.required_advance_paise - input.net_verified_paise).max(0);
        let subj = if is_hi {
            format!("भुगतान प्राप्त — बुकिंग {}", input.public_reference)
        } else {
            format!("Payment received — Booking {}", input.public_reference)
        };
        let body = if is_hi {
            format!(
                "नमस्ते,\n\nबुकिंग {} के लिए {} का भुगतान सत्यापित किया गया है।\n\nअभी जमा राशि: {}\nकुल सत्यापित राशि: {}\n10% अग्रिम पूरा करने के लिए शेष: {}\n\nजब तक 10% अग्रिम सत्यापित नहीं हो जाता, आपकी बुकिंग अपुष्ट (unconfirmed) रहेगी।\nअपना ऑर्डर देखें: {order_url}\n\n— किश्तवाड़ गोल्ड नट्स एलएलपी",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
                format_inr(more_needed),
            )
        } else {
            format!(
                "Hello,\n\nPayment received for booking {}.\n\nAmount just credited: {}\nTotal verified so far: {}\nMore needed to confirm (10% advance): {}\n\nYour booking remains unconfirmed until the 10% advance is verified.\nView your order: {order_url}\n\n— Kishtwar Gold Nuts LLP",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
                format_inr(more_needed),
            )
        };
        ("BELOW_10_PAYMENT_RECEIVED", subj, body)
    } else if reached_10_now {
        let subj = if is_hi {
            format!("बुकिंग पक्की हुई — {}", input.public_reference)
        } else {
            format!("Booking confirmed — {}", input.public_reference)
        };
        let balance_line = if delivery_quote_pending {
            if is_hi {
                format!(
                    "शेष पौधों की राशि: {}\nडिलीवरी शुल्क: लंबित (Delivery charge pending — अंतिम कुल राशि में डिलीवरी शुल्क बाद में जोड़ा जाएगा)",
                    format_inr(outstanding_paise)
                )
            } else {
                format!(
                    "Remaining plant balance: {}\nDelivery charge pending (final total will include delivery once quoted)",
                    format_inr(outstanding_paise)
                )
            }
        } else if is_hi {
            format!("शेष देय राशि: {}", format_inr(outstanding_paise))
        } else {
            format!("Balance still due: {}", format_inr(outstanding_paise))
        };
        let body = if is_hi {
            format!(
                "नमस्ते,\n\nआपका 10% अग्रिम सत्यापित हो गया है और बुकिंग {} पक्की हो गई है।\n\nअभी जमा राशि: {}\nकुल सत्यापित राशि: {}\n{balance_line}\n\nअपना ऑर्डर देखें: {order_url}\n\n— किश्तवाड़ गोल्ड नट्स एलएलपी",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
            )
        } else {
            format!(
                "Hello,\n\nBooking confirmed for {}.\n\nAmount just credited: {}\nTotal verified: {}\n{balance_line}\n\nView your order: {order_url}\n\n— Kishtwar Gold Nuts LLP",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
            )
        };
        ("ADVANCE_CONFIRMED", subj, body)
    } else {
        let subj = if is_hi {
            format!("भुगतान प्राप्त — बुकिंग {}", input.public_reference)
        } else {
            format!("Payment received — Booking {}", input.public_reference)
        };
        let balance_line = if delivery_quote_pending {
            if is_hi {
                format!(
                    "शेष पौधों की राशि: {}\nडिलीवरी शुल्क: लंबित (Delivery charge pending)",
                    format_inr(outstanding_paise)
                )
            } else {
                format!(
                    "Remaining plant balance: {}\nDelivery charge pending",
                    format_inr(outstanding_paise)
                )
            }
        } else if is_hi {
            format!("अद्यतन शेष राशि: {}", format_inr(outstanding_paise))
        } else {
            format!("Updated balance due: {}", format_inr(outstanding_paise))
        };
        let body = if is_hi {
            format!(
                "नमस्ते,\n\nबुकिंग {} के लिए {} का भुगतान सत्यापित किया गया है।\n\nअभी जमा राशि: {}\nकुल सत्यापित राशि: {}\n{balance_line}\n\nअपना ऑर्डर देखें: {order_url}\n\n— किश्तवाड़ गोल्ड नट्स एलएलपी",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
            )
        } else {
            format!(
                "Hello,\n\nPayment received for booking {}.\n\nAmount just credited: {}\nTotal verified: {}\n{balance_line}\n\nView your order: {order_url}\n\n— Kishtwar Gold Nuts LLP",
                input.public_reference,
                format_inr(input.just_credited_paise),
                format_inr(input.net_verified_paise),
            )
        };
        ("PARTIAL_PAYMENT_RECEIVED", subj, body)
    };

    let dedupe_key = format!("pay-email:{}:{}", input.payment_id, input.booking_id);
    let initial_status = if verified_email.is_some() {
        "QUEUED"
    } else {
        "NO_VERIFIED_EMAIL"
    };
    let last_err = if verified_email.is_none() {
        Some("Customer account has no verified email address; email not sent.")
    } else {
        None
    };

    let res = sqlx::query(
        r#"
        INSERT INTO payment_verification_emails (
            id, dedupe_key, payment_id, booking_id, recipient_email,
            email_kind, subject, body_text, status, last_error, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
        ON CONFLICT (dedupe_key) DO NOTHING
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(&dedupe_key)
    .bind(input.payment_id)
    .bind(input.booking_id)
    .bind(&verified_email)
    .bind(email_kind)
    .bind(&subject)
    .bind(&body_text)
    .bind(initial_status)
    .bind(last_err)
    .execute(&mut **tx)
    .await?;

    Ok(res.rows_affected() > 0 && verified_email.is_some())
}

enum SendOutcome {
    Accepted,
    TransientFailure(String),
    UncertainDelivery(String),
}

async fn send_via_smtp(cfg: &AppConfig, to_email: &str, subject: &str, body: &str) -> SendOutcome {
    if cfg.smtp_host.trim().is_empty()
        || cfg.smtp_username.trim().is_empty()
        || cfg.smtp_password.is_empty()
        || cfg.smtp_from_email.trim().is_empty()
    {
        return SendOutcome::TransientFailure("SMTP credentials not configured".to_string());
    }

    let from_mbox: Mailbox = match format!("{} <{}>", cfg.smtp_from_name.trim(), cfg.smtp_from_email.trim()).parse() {
        Ok(m) => m,
        Err(_) => return SendOutcome::TransientFailure("Invalid SMTP sender address".to_string()),
    };
    let to_mbox: Mailbox = match to_email.parse() {
        Ok(m) => m,
        Err(_) => return SendOutcome::TransientFailure("Invalid recipient email address".to_string()),
    };

    let msg = match Message::builder().from(from_mbox).to(to_mbox).subject(subject).body(body.to_string()) {
        Ok(m) => m,
        Err(_) => return SendOutcome::TransientFailure("Failed to construct email message".to_string()),
    };

    let creds = Credentials::new(cfg.smtp_username.clone(), cfg.smtp_password.clone());
    let host = cfg.smtp_host.trim();
    let tls_params = match TlsParameters::new(host.to_string()) {
        Ok(p) => p,
        Err(e) => return SendOutcome::TransientFailure(format!("SMTP TLS config error: {e}")),
    };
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

    match mailer.send(msg).await {
        Ok(_) => SendOutcome::Accepted,
        Err(e) => {
            let msg_str = e.to_string();
            let lower = msg_str.to_lowercase();
            // If a timeout or connection reset occurred after socket write, Gmail might have accepted it;
            // flag for staff review rather than blindly resending a duplicate email.
            if lower.contains("timed out") || lower.contains("unexpected eof") || lower.contains("connection reset") {
                SendOutcome::UncertainDelivery(format!("Ambiguous SMTP outcome: {msg_str}"))
            } else {
                SendOutcome::TransientFailure(msg_str)
            }
        }
    }
}

/// Process queued payment verification emails asynchronously without blocking HTTP handlers.
pub async fn process_pending_payment_emails(pool: &PgPool, cfg: &AppConfig) {
    if !cfg.payment_verification_email_enabled {
        return;
    }

    // Any row stuck in SENDING for > 2 minutes (e.g. after worker crash/restart) is flagged NEEDS_REVIEW
    // rather than blindly re-sent.
    let _ = sqlx::query(
        r#"
        UPDATE payment_verification_emails
        SET status = 'NEEDS_REVIEW',
            last_error = 'Worker restarted during SMTP send — verify Gmail Sent folder before resending.',
            updated_at = NOW()
        WHERE status = 'SENDING' AND updated_at < NOW() - INTERVAL '2 minutes'
        "#,
    )
    .execute(pool)
    .await;

    let due_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id FROM payment_verification_emails
        WHERE status = 'QUEUED' AND (next_retry_at IS NULL OR next_retry_at <= NOW())
        ORDER BY created_at ASC
        LIMIT 10
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    for job_id in due_ids {
        let claimed = sqlx::query(
            r#"
            UPDATE payment_verification_emails
            SET status = 'SENDING', attempts = attempts + 1, updated_at = NOW()
            WHERE id = $1 AND status = 'QUEUED'
            RETURNING recipient_email, subject, body_text, attempts
            "#,
        )
        .bind(job_id)
        .fetch_optional(pool)
        .await;

        let Ok(Some(row)) = claimed else {
            continue;
        };

        let to_email: Option<String> = row.try_get("recipient_email").ok().flatten();
        let subject: String = row.try_get("subject").unwrap_or_default();
        let body_text: String = row.try_get("body_text").unwrap_or_default();
        let attempts: i32 = row.try_get("attempts").unwrap_or(1);

        let Some(recipient) = to_email else {
            let _ = sqlx::query(
                "UPDATE payment_verification_emails SET status = 'NO_VERIFIED_EMAIL', updated_at = NOW() WHERE id = $1",
            )
            .bind(job_id)
            .execute(pool)
            .await;
            continue;
        };

        match send_via_smtp(cfg, &recipient, &subject, &body_text).await {
            SendOutcome::Accepted => {
                let _ = sqlx::query(
                    "UPDATE payment_verification_emails SET status = 'ACCEPTED_BY_GMAIL', sent_at = NOW(), last_error = NULL, updated_at = NOW() WHERE id = $1",
                )
                .bind(job_id)
                .execute(pool)
                .await;
            }
            SendOutcome::UncertainDelivery(err_msg) => {
                tracing::warn!(target: "payment_email", job_id = %job_id, error = %err_msg, "Uncertain Gmail delivery outcome");
                let _ = sqlx::query(
                    "UPDATE payment_verification_emails SET status = 'NEEDS_REVIEW', last_error = $1, updated_at = NOW() WHERE id = $2",
                )
                .bind(&err_msg)
                .bind(job_id)
                .execute(pool)
                .await;
            }
            SendOutcome::TransientFailure(err_msg) => {
                tracing::error!(target: "payment_email", job_id = %job_id, attempt = attempts, error = %err_msg, "SMTP delivery failed");
                if attempts < 3 {
                    let delay_secs = i64::from(attempts) * 30;
                    let _ = sqlx::query(
                        "UPDATE payment_verification_emails SET status = 'QUEUED', last_error = $1, next_retry_at = NOW() + ($2 * INTERVAL '1 second'), updated_at = NOW() WHERE id = $3",
                    )
                    .bind(&err_msg)
                    .bind(delay_secs)
                    .bind(job_id)
                    .execute(pool)
                    .await;
                } else {
                    let _ = sqlx::query(
                        "UPDATE payment_verification_emails SET status = 'FAILED', last_error = $1, updated_at = NOW() WHERE id = $2",
                    )
                    .bind(&err_msg)
                    .bind(job_id)
                    .execute(pool)
                    .await;
                }
            }
        }
    }
}
