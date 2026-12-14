use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;

use crate::crypto::{generate_public_ref, normalize_transaction_reference, sha256_hex};
use crate::error::AppError;
use crate::financial::calculate_booking_totals;
use crate::financial::BookingLineInput;

const MAX_CSV_BYTES: usize = 2 * 1024 * 1024;
const MAX_CSV_ROWS: usize = 1000;
const UNKNOWN_NOTEBOOK_POLICY_ID: &str = "00000000-0000-0000-0000-000000000000";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookItemSpec {
    pub row_number: i32,
    pub line_ref: String,
    pub variety_sku: String,
    pub variety_id: Uuid,
    pub variety_name: String,
    pub quantity: i32,
    pub unit_price_paise: i64,
    pub line_total_paise: i64,
    pub lot_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookPaymentSpec {
    pub row_number: i32,
    pub payment_ref: String,
    pub payment_date: String,
    pub amount_paise: i64,
    pub payment_method: String,
    pub transaction_reference: String,
    pub normalized_reference: String,
    pub receiving_account_id: Option<Uuid>,
    pub receiving_account_label: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookOrderSpec {
    pub notebook_order_ref: String,
    pub original_order_date_ist: String,
    pub original_order_ts: chrono::DateTime<chrono::Utc>,
    pub season_code: String,
    pub season_id: Uuid,
    pub season_name: String,
    pub season_status: String,
    pub customer_name: String,
    pub email: Option<String>,
    pub mobile: String,
    pub delivery_preference: String,
    pub delivery_address: String,
    pub pincode: String,
    pub promised_date: Option<String>,
    pub notes: Option<String>,
    pub agreed_total_paise: Option<i64>,
    pub computed_total_paise: i64,
    pub required_advance_paise: i64,
    pub reported_payment_paise: i64,
    pub customer_action: String, // LINK_VERIFIED_ACCOUNT | CREATE_UNCLAIMED | CREATE_STAFF_MANAGED | IDENTITY_CONFLICT
    pub linked_customer_id: Option<Uuid>,
    pub linked_user_id: Option<Uuid>,
    pub stock_effect: String, // RESERVE_ACTIVE | HOLD_EXPIRED_REVIEW | INSUFFICIENT_STOCK_REVIEW
    pub expected_booking_status: String,
    pub duplicate_status: String, // NEW | DUPLICATE_SKIP | CONFLICT_ERROR
    pub payload_hash: String,
    pub items: Vec<NotebookItemSpec>,
    pub payments: Vec<NotebookPaymentSpec>,
}

fn parse_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            if in_quotes && chars.peek() == Some(&'"') {
                cur.push('"');
                chars.next();
            } else {
                in_quotes = !in_quotes;
            }
        } else if c == ',' && !in_quotes {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    out.push(cur.trim().to_string());
    out
}

pub(super) fn parse_inr_to_paise(raw: &str) -> Result<i64, String> {
    let s = raw.trim().replace(',', "");
    if s.is_empty() {
        return Err("Amount is empty.".to_string());
    }
    if s.starts_with('-') {
        return Err("Amount cannot be negative.".to_string());
    }
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() > 2 {
        return Err(format!("Invalid INR amount '{raw}'."));
    }
    let whole: i64 = if parts[0].is_empty() {
        0
    } else {
        parts[0].parse::<i64>().map_err(|_| format!("Invalid INR amount '{raw}'."))?
    };
    let frac: i64 = if parts.len() == 2 {
        let f = parts[1];
        if f.len() > 2 {
            return Err(format!("More than 2 decimal places in '{raw}'."));
        }
        let padded = format!("{f:0<2}");
        padded.parse::<i64>().map_err(|_| format!("Invalid decimals in '{raw}'."))?
    } else {
        0
    };
    whole
        .checked_mul(100)
        .and_then(|v| v.checked_add(frac))
        .ok_or_else(|| "Amount overflow.".to_string())
}

fn parse_ist_datetime(raw: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let ist_offset = chrono::FixedOffset::east_opt(5 * 3600 + 1800)?;
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&chrono::Utc));
    }
    if let Ok(ndt) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M") {
        return ndt.and_local_timezone(ist_offset).single().map(|d| d.with_timezone(&chrono::Utc));
    }
    if let Ok(nd) = chrono::NaiveDate::parse_from_str(&s[..10.min(s.len())], "%Y-%m-%d") {
        return nd
            .and_hms_opt(12, 0, 0)
            .and_then(|ndt| ndt.and_local_timezone(ist_offset).single())
            .map(|d| d.with_timezone(&chrono::Utc));
    }
    None
}

pub async fn stage_notebook_orders(
    pool: &sqlx::PgPool,
    filename: &str,
    bytes: &[u8],
    created_by: Uuid,
) -> Result<Value, AppError> {
    if bytes.len() > MAX_CSV_BYTES {
        return Err(AppError::bad_request(
            "FILE_TOO_LARGE",
            "CSV file exceeds 2 MB limit for notebook import.",
        ));
    }
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let header_line = lines
        .next()
        .ok_or_else(|| AppError::bad_request("EMPTY_FILE", "Uploaded CSV file is empty."))?;
    let headers_vec: Vec<String> = parse_csv_line(header_line)
        .into_iter()
        .map(|h| h.trim_start_matches('\u{feff}').to_lowercase())
        .collect();

    let forbidden = ["password", "otp", "upi_pin", "pin", "cvv", "card_number", "bank_statement", "full_account_number"];
    for h in &headers_vec {
        if forbidden.contains(&h.as_str()) {
            return Err(AppError::bad_request(
                "FORBIDDEN_CSV_COLUMN",
                format!("Forbidden sensitive column '{h}' cannot be included in notebook imports."),
            ));
        }
    }

    #[derive(Default)]
    struct RawGroup {
        order_rows: Vec<(i32, HashMap<String, String>)>,
        item_rows: Vec<(i32, HashMap<String, String>)>,
        payment_rows: Vec<(i32, HashMap<String, String>)>,
    }

    let mut groups: BTreeMap<String, RawGroup> = BTreeMap::new();
    let mut errors: Vec<Value> = Vec::new();
    let mut total_rows = 0_i32;

    for (idx, line) in lines.enumerate() {
        total_rows += 1;
        if total_rows as usize > MAX_CSV_ROWS {
            return Err(AppError::bad_request(
                "TOO_MANY_ROWS",
                format!("CSV exceeds maximum {MAX_CSV_ROWS} rows per batch."),
            ));
        }
        let row_num = (idx + 2) as i32;
        let cols = parse_csv_line(line);
        let mut map = HashMap::new();
        for (i, h) in headers_vec.iter().enumerate() {
            map.insert(h.clone(), cols.get(i).cloned().unwrap_or_default());
        }

        let row_type = map.get("row_type").map(|s| s.trim().to_uppercase()).unwrap_or_default();
        let order_ref = map
            .get("notebook_order_ref")
            .map(|s| s.trim().to_string())
            .unwrap_or_default();

        if order_ref.is_empty() {
            errors.push(json!({
                "rowNumber": row_num,
                "orderRef": "",
                "field": "notebook_order_ref",
                "message": "Missing permanent NotebookOrderRef."
            }));
            continue;
        }

        let g = groups.entry(order_ref).or_default();
        match row_type.as_str() {
            "ORDER" => g.order_rows.push((row_num, map)),
            "ITEM" => g.item_rows.push((row_num, map)),
            "PAYMENT" => g.payment_rows.push((row_num, map)),
            _ => {
                errors.push(json!({
                    "rowNumber": row_num,
                    "orderRef": map.get("notebook_order_ref").cloned().unwrap_or_default(),
                    "field": "row_type",
                    "message": format!("Invalid row_type '{row_type}'. Must be ORDER, ITEM, or PAYMENT.")
                }));
            }
        }
    }

    // Lookup maps for validation
    let season_rows = sqlx::query("SELECT id, code, name, status::text FROM seasons WHERE is_archived = false")
        .fetch_all(pool)
        .await?;
    let mut seasons_by_code: HashMap<String, (Uuid, String, String)> = HashMap::new();
    for r in season_rows {
        let id: Uuid = r.try_get("id")?;
        let code: String = r.try_get("code")?;
        let name: String = r.try_get("name")?;
        let st: String = r.try_get("status")?;
        seasons_by_code.insert(code.to_uppercase(), (id, name, st));
    }

    let variety_rows = sqlx::query("SELECT id, variety_code, slug, name FROM plant_varieties WHERE is_active = true")
        .fetch_all(pool)
        .await?;
    let mut varieties_by_sku: HashMap<String, (Uuid, String)> = HashMap::new();
    for r in variety_rows {
        let id: Uuid = r.try_get("id")?;
        let code: String = r.try_get("variety_code")?;
        let slug: String = r.try_get("slug")?;
        let name: String = r.try_get("name")?;
        varieties_by_sku.insert(code.to_uppercase(), (id, name.clone()));
        varieties_by_sku.insert(slug.to_lowercase(), (id, name));
    }

    let acct_rows = sqlx::query("SELECT id, label FROM payment_accounts WHERE is_active = true")
        .fetch_all(pool)
        .await?;
    let mut accounts_by_label: HashMap<String, (Uuid, String)> = HashMap::new();
    for r in acct_rows {
        let id: Uuid = r.try_get("id")?;
        let label: String = r.try_get("label")?;
        accounts_by_label.insert(label.to_lowercase(), (id, label));
    }

    let mut seen_batch_utrs: HashSet<String> = HashSet::new();
    let mut valid_orders: Vec<NotebookOrderSpec> = Vec::new();
    let mut duplicate_skips = 0_i32;
    let mut total_reported_paise = 0_i64;
    let now = chrono::Utc::now();

    for (order_ref, grp) in groups {
        let mut order_has_err = false;
        if grp.order_rows.len() != 1 {
            errors.push(json!({
                "rowNumber": grp.order_rows.first().map(|x| x.0).unwrap_or(0),
                "orderRef": order_ref,
                "field": "row_type",
                "message": format!("Expected exactly 1 ORDER row for {order_ref}, found {}.", grp.order_rows.len())
            }));
            continue;
        }
        if grp.item_rows.is_empty() {
            errors.push(json!({
                "rowNumber": grp.order_rows[0].0,
                "orderRef": order_ref,
                "field": "ITEM",
                "message": format!("Order {order_ref} has no ITEM rows.")
            }));
            continue;
        }

        let (ord_row_num, ord_map) = &grp.order_rows[0];
        let date_str = ord_map.get("original_order_date_ist").map(|s| s.trim()).unwrap_or("");
        let ord_ts = match parse_ist_datetime(date_str) {
            Some(dt) => dt,
            None => {
                errors.push(json!({
                    "rowNumber": ord_row_num,
                    "orderRef": order_ref,
                    "field": "original_order_date_ist",
                    "message": format!("Invalid OriginalOrderDateIST '{date_str}'. Use YYYY-MM-DD or YYYY-MM-DD HH:MM.")
                }));
                order_has_err = true;
                now
            }
        };

        let season_code = ord_map.get("season_code").map(|s| s.trim().to_uppercase()).unwrap_or_default();
        let (season_id, season_name, season_status) = match seasons_by_code.get(&season_code) {
            Some(s) => s.clone(),
            None => {
                errors.push(json!({
                    "rowNumber": ord_row_num,
                    "orderRef": order_ref,
                    "field": "season_code",
                    "message": format!("Unknown season_code '{season_code}'.")
                }));
                order_has_err = true;
                (Uuid::nil(), season_code.clone(), "UNKNOWN".to_string())
            }
        };

        let customer_name = ord_map.get("customer_name").map(|s| s.trim().to_string()).unwrap_or_default();
        let mobile = ord_map.get("mobile").map(|s| s.trim().to_string()).unwrap_or_default();
        let email = ord_map
            .get("email")
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        if customer_name.is_empty() || mobile.is_empty() {
            errors.push(json!({
                "rowNumber": ord_row_num,
                "orderRef": order_ref,
                "field": "customer_name/mobile",
                "message": "Customer name and mobile are required on ORDER row."
            }));
            order_has_err = true;
        }

        let deliv_raw = ord_map
            .get("delivery_preference")
            .map(|s| s.trim().to_uppercase())
            .unwrap_or_else(|| "TRANSPORTER_DELIVERY".to_string());
        let delivery_preference = match deliv_raw.as_str() {
            "SELF_PICKUP" | "PICKUP" => "SELF_PICKUP".to_string(),
            "TRANSPORTER_DELIVERY" | "DELIVERY" | "" => "TRANSPORTER_DELIVERY".to_string(),
            _ => {
                errors.push(json!({
                    "rowNumber": ord_row_num,
                    "orderRef": order_ref,
                    "field": "delivery_preference",
                    "message": format!("Invalid delivery_preference '{deliv_raw}'. Use SELF_PICKUP or TRANSPORTER_DELIVERY.")
                }));
                order_has_err = true;
                "TRANSPORTER_DELIVERY".to_string()
            }
        };
        let delivery_address = ord_map.get("delivery_address").map(|s| s.trim().to_string()).unwrap_or_default();
        let pincode = ord_map.get("pincode").map(|s| s.trim().to_string()).unwrap_or_default();
        if delivery_preference == "TRANSPORTER_DELIVERY" && (delivery_address.is_empty() || pincode.is_empty()) {
            errors.push(json!({
                "rowNumber": ord_row_num,
                "orderRef": order_ref,
                "field": "delivery_address/pincode",
                "message": "Delivery address and pincode are required for transporter delivery."
            }));
            order_has_err = true;
        }

        let agreed_total_paise = match ord_map.get("agreed_total_inr").map(|s| s.trim()).filter(|s| !s.is_empty()) {
            Some(s) => match parse_inr_to_paise(s) {
                Ok(p) => Some(p),
                Err(msg) => {
                    errors.push(json!({ "rowNumber": ord_row_num, "orderRef": order_ref, "field": "agreed_total_inr", "message": msg }));
                    order_has_err = true;
                    None
                }
            },
            None => None,
        };

        // Parse ITEMS
        let mut seen_line_refs = HashSet::new();
        let mut parsed_items: Vec<NotebookItemSpec> = Vec::new();
        let mut line_inputs: Vec<BookingLineInput> = Vec::new();

        for (ir_num, im) in &grp.item_rows {
            let line_ref = im.get("line_ref").map(|s| s.trim().to_string()).unwrap_or_default();
            if line_ref.is_empty() || !seen_line_refs.insert(line_ref.clone()) {
                errors.push(json!({
                    "rowNumber": ir_num,
                    "orderRef": order_ref,
                    "field": "line_ref",
                    "message": format!("Missing or duplicate LineRef '{line_ref}' on order {order_ref}.")
                }));
                order_has_err = true;
            }
            let sku_raw = im.get("variety_sku").map(|s| s.trim()).unwrap_or("");
            let (vid, vname) = match varieties_by_sku
                .get(&sku_raw.to_uppercase())
                .or_else(|| varieties_by_sku.get(&sku_raw.to_lowercase()))
            {
                Some(v) => v.clone(),
                None => {
                    errors.push(json!({
                        "rowNumber": ir_num,
                        "orderRef": order_ref,
                        "field": "variety_sku",
                        "message": format!("Unknown VarietySKU '{sku_raw}'.")
                    }));
                    order_has_err = true;
                    (Uuid::nil(), sku_raw.to_string())
                }
            };
            let qty: i32 = im.get("quantity").and_then(|s| s.trim().parse::<i32>().ok()).unwrap_or(0);
            if qty <= 0 {
                errors.push(json!({
                    "rowNumber": ir_num,
                    "orderRef": order_ref,
                    "field": "quantity",
                    "message": "Quantity must be a positive integer."
                }));
                order_has_err = true;
            }
            let unit_paise = match parse_inr_to_paise(im.get("unit_price_inr").map(|s| s.as_str()).unwrap_or("")) {
                Ok(p) if p > 0 => p,
                Ok(_) => {
                    errors.push(json!({ "rowNumber": ir_num, "orderRef": order_ref, "field": "unit_price_inr", "message": "Unit price must be positive." }));
                    order_has_err = true;
                    0
                }
                Err(msg) => {
                    errors.push(json!({ "rowNumber": ir_num, "orderRef": order_ref, "field": "unit_price_inr", "message": msg }));
                    order_has_err = true;
                    0
                }
            };
            let line_total = (qty.max(0) as i64).saturating_mul(unit_paise);
            line_inputs.push(BookingLineInput {
                quantity: qty.max(1),
                unit_price_paise: unit_paise.max(0),
            });
            parsed_items.push(NotebookItemSpec {
                row_number: *ir_num,
                line_ref,
                variety_sku: sku_raw.to_string(),
                variety_id: vid,
                variety_name: vname,
                quantity: qty,
                unit_price_paise: unit_paise,
                line_total_paise: line_total,
                lot_code: im.get("lot_code").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            });
        }

        let (computed_total_paise, required_advance_paise) = if !line_inputs.is_empty() {
            match calculate_booking_totals(&line_inputs, 0, 0, 0) {
                Ok(t) => (t.total_paise, t.required_advance_paise),
                Err(_) => (0, 0),
            }
        } else {
            (0, 0)
        };

        if let Some(agreed) = agreed_total_paise {
            if agreed != computed_total_paise {
                errors.push(json!({
                    "rowNumber": ord_row_num,
                    "orderRef": order_ref,
                    "field": "agreed_total_inr",
                    "message": format!(
                        "Agreed total (₹{:.2}) mismatches sum of item lines (₹{:.2}). Blocking silent repricing.",
                        agreed as f64 / 100.0,
                        computed_total_paise as f64 / 100.0
                    )
                }));
                order_has_err = true;
            }
        }

        // Parse PAYMENTS
        let mut seen_pay_refs = HashSet::new();
        let mut parsed_payments: Vec<NotebookPaymentSpec> = Vec::new();
        let mut order_reported_paise = 0_i64;

        for (pr_num, pm) in &grp.payment_rows {
            let pay_ref = pm.get("payment_ref").map(|s| s.trim().to_string()).unwrap_or_default();
            if pay_ref.is_empty() || !seen_pay_refs.insert(pay_ref.clone()) {
                errors.push(json!({
                    "rowNumber": pr_num,
                    "orderRef": order_ref,
                    "field": "payment_ref",
                    "message": format!("Missing or duplicate PaymentRef '{pay_ref}' on order {order_ref}.")
                }));
                order_has_err = true;
            }
            let pdate = pm.get("payment_date").map(|s| s.trim().to_string()).unwrap_or_default();
            if parse_ist_datetime(&pdate).is_none() {
                errors.push(json!({
                    "rowNumber": pr_num,
                    "orderRef": order_ref,
                    "field": "payment_date",
                    "message": format!("Invalid payment_date '{pdate}'. Use YYYY-MM-DD.")
                }));
                order_has_err = true;
            }
            let amt_paise = match parse_inr_to_paise(pm.get("amount_inr").map(|s| s.as_str()).unwrap_or("")) {
                Ok(p) if p > 0 => p,
                Ok(_) => {
                    errors.push(json!({ "rowNumber": pr_num, "orderRef": order_ref, "field": "amount_inr", "message": "Payment amount must be positive." }));
                    order_has_err = true;
                    0
                }
                Err(msg) => {
                    errors.push(json!({ "rowNumber": pr_num, "orderRef": order_ref, "field": "amount_inr", "message": msg }));
                    order_has_err = true;
                    0
                }
            };
            let method_raw = pm.get("payment_method").map(|s| s.trim().to_uppercase()).unwrap_or_default();
            let method = match method_raw.as_str() {
                "UPI" => "UPI".to_string(),
                "BANK_TRANSFER" | "NEFT" | "RTGS" | "IMPS" => "BANK_TRANSFER".to_string(),
                "CASH" | "CASH_AT_NURSERY" => "CASH_AT_NURSERY".to_string(),
                _ => {
                    errors.push(json!({
                        "rowNumber": pr_num,
                        "orderRef": order_ref,
                        "field": "payment_method",
                        "message": format!("Invalid payment_method '{method_raw}'. Use UPI, BANK_TRANSFER, or CASH_AT_NURSERY.")
                    }));
                    order_has_err = true;
                    "UPI".to_string()
                }
            };
            let tx_ref = pm.get("transaction_reference").map(|s| s.trim().to_string()).unwrap_or_default();
            let norm_ref = normalize_transaction_reference(&tx_ref);
            if norm_ref.len() < 4 {
                errors.push(json!({
                    "rowNumber": pr_num,
                    "orderRef": order_ref,
                    "field": "transaction_reference",
                    "message": "Valid UTR / bank reference / cash receipt number (min 4 chars) is required."
                }));
                order_has_err = true;
            } else if !seen_batch_utrs.insert(norm_ref.clone()) {
                errors.push(json!({
                    "rowNumber": pr_num,
                    "orderRef": order_ref,
                    "field": "transaction_reference",
                    "message": format!("Duplicate transaction reference '{tx_ref}' within this CSV batch.")
                }));
                order_has_err = true;
            } else {
                let exists_utr: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM payments WHERE normalized_transaction_reference = $1 AND status != 'REJECTED')",
                )
                .bind(&norm_ref)
                .fetch_one(pool)
                .await?;
                if exists_utr {
                    errors.push(json!({
                        "rowNumber": pr_num,
                        "orderRef": order_ref,
                        "field": "transaction_reference",
                        "message": format!("Transaction reference '{tx_ref}' already exists in Payments ledger.")
                    }));
                    order_has_err = true;
                }
            }

            let alias = pm.get("receiving_account_alias").map(|s| s.trim()).filter(|s| !s.is_empty());
            let (acct_id, acct_label) = match alias {
                Some(al) => match accounts_by_label.get(&al.to_lowercase()) {
                    Some((aid, alabel)) => (Some(*aid), Some(alabel.clone())),
                    None => {
                        errors.push(json!({
                            "rowNumber": pr_num,
                            "orderRef": order_ref,
                            "field": "receiving_account_alias",
                            "message": format!("Unknown receiving_account_alias '{al}'. Configure the account in Admin Settings first.")
                        }));
                        order_has_err = true;
                        (None, None)
                    }
                },
                None => (None, None),
            };

            order_reported_paise += amt_paise;
            parsed_payments.push(NotebookPaymentSpec {
                row_number: *pr_num,
                payment_ref: pay_ref,
                payment_date: pdate,
                amount_paise: amt_paise,
                payment_method: method,
                transaction_reference: tx_ref,
                normalized_reference: norm_ref,
                receiving_account_id: acct_id,
                receiving_account_label: acct_label,
                note: pm.get("payment_note").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            });
        }

        // Canonical payload hash for idempotency & changed-duplicate detection
        let hash_input = format!(
            "{order_ref}|{date_str}|{season_code}|{customer_name}|{mobile}|{}|{computed_total_paise}|{}|{}",
            email.as_deref().unwrap_or(""),
            parsed_items.iter().map(|i| format!("{}:{}:{}:{}", i.line_ref, i.variety_sku, i.quantity, i.unit_price_paise)).collect::<Vec<_>>().join(";"),
            parsed_payments.iter().map(|p| format!("{}:{}:{}:{}", p.payment_ref, p.payment_date, p.amount_paise, p.normalized_reference)).collect::<Vec<_>>().join(";")
        );
        let payload_hash = sha256_hex(hash_input.as_bytes());

        let existing_booking = sqlx::query(
            "SELECT id, notebook_payload_hash FROM bookings WHERE external_reference = $1 LIMIT 1",
        )
        .bind(&order_ref)
        .fetch_optional(pool)
        .await?;

        let duplicate_status = if let Some(eb) = existing_booking {
            let old_hash: Option<String> = eb.try_get("notebook_payload_hash").ok().flatten();
            if old_hash.as_deref() == Some(payload_hash.as_str()) {
                duplicate_skips += 1;
                "DUPLICATE_SKIP".to_string()
            } else {
                errors.push(json!({
                    "rowNumber": ord_row_num,
                    "orderRef": order_ref,
                    "field": "notebook_order_ref",
                    "message": format!("Conflict: NotebookOrderRef '{order_ref}' already exists with different contents. Held for manual review (will not overwrite).")
                }));
                order_has_err = true;
                "CONFLICT_ERROR".to_string()
            }
        } else {
            "NEW".to_string()
        };

        // Customer account linking check (verified email only; never merge by name/phone)
        let (customer_action, linked_customer_id, linked_user_id) = if let Some(em) = &email {
            let user_row = sqlx::query(
                "SELECT id, email_verified_at FROM users WHERE LOWER(email) = $1 LIMIT 1",
            )
            .bind(em)
            .fetch_optional(pool)
            .await?;
            if let Some(ur) = user_row {
                let uid: Uuid = ur.try_get("id")?;
                let verified_at: Option<chrono::DateTime<chrono::Utc>> = ur.try_get("email_verified_at")?;
                if verified_at.is_some() {
                    let link_row = sqlx::query(
                        "SELECT c.id, c.mobile FROM customer_account_links cal JOIN customers c ON c.id = cal.customer_id WHERE cal.user_id = $1 LIMIT 1",
                    )
                    .bind(uid)
                    .fetch_optional(pool)
                    .await?;
                    if let Some(lr) = link_row {
                        let cid: Uuid = lr.try_get("id")?;
                        let cmob: String = lr.try_get("mobile")?;
                        if !cmob.trim().is_empty() && cmob.trim() != mobile.trim() {
                            errors.push(json!({
                                "rowNumber": ord_row_num,
                                "orderRef": order_ref,
                                "field": "email/mobile",
                                "message": format!("Identity conflict: verified email '{em}' belongs to a customer with different mobile ({cmob}). Held for manual review.")
                            }));
                            order_has_err = true;
                            ("IDENTITY_CONFLICT".to_string(), Some(cid), Some(uid))
                        } else {
                            ("LINK_VERIFIED_ACCOUNT".to_string(), Some(cid), Some(uid))
                        }
                    } else {
                        ("LINK_VERIFIED_ACCOUNT".to_string(), None, Some(uid))
                    }
                } else {
                    ("CREATE_UNCLAIMED".to_string(), None, None)
                }
            } else {
                ("CREATE_UNCLAIMED".to_string(), None, None)
            }
        } else {
            ("CREATE_STAFF_MANAGED".to_string(), None, None)
        };

        // Stock & hold preview (never restart historical 24h hold)
        let is_expired_hold = ord_ts + chrono::Duration::hours(24) <= now;
        let mut stock_ok = !season_id.is_nil();
        if stock_ok {
            for it in &parsed_items {
                if it.variety_id.is_nil() {
                    stock_ok = false;
                    break;
                }
                let avail_sql = format!(
                    "SELECT COALESCE(SUM(GREATEST(0, ({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned})))), 0)::bigint FROM inventory_balances ib WHERE ib.season_id = $1 AND ib.plant_variety_id = $2",
                    qc = crate::stock::LOT_QC_PASSED_READY_SQL,
                    assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
                );
                let avail: i64 = sqlx::query_scalar(&avail_sql)
                    .bind(season_id)
                    .bind(it.variety_id)
                    .fetch_one(pool)
                    .await?;
                if avail < it.quantity as i64 {
                    stock_ok = false;
                    break;
                }
            }
        }
        let stock_effect = if is_expired_hold {
            "HOLD_EXPIRED_REVIEW".to_string()
        } else if stock_ok {
            "RESERVE_ACTIVE".to_string()
        } else {
            "INSUFFICIENT_STOCK_REVIEW".to_string()
        };

        if !order_has_err {
            total_reported_paise += order_reported_paise;
            valid_orders.push(NotebookOrderSpec {
                notebook_order_ref: order_ref,
                original_order_date_ist: date_str.to_string(),
                original_order_ts: ord_ts,
                season_code,
                season_id,
                season_name,
                season_status,
                customer_name,
                email,
                mobile,
                delivery_preference,
                delivery_address,
                pincode,
                promised_date: ord_map.get("promised_date").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                notes: ord_map.get("notes").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                agreed_total_paise,
                computed_total_paise,
                required_advance_paise,
                reported_payment_paise: order_reported_paise,
                customer_action,
                linked_customer_id,
                linked_user_id,
                stock_effect,
                expected_booking_status: "AWAITING_ADVANCE (Pending Payment Verification)".to_string(),
                duplicate_status,
                payload_hash,
                items: parsed_items,
                payments: parsed_payments,
            });
        }
    }

    let valid_count = valid_orders.iter().filter(|o| o.duplicate_status == "NEW").count() as i32;
    let error_count = errors.len() as i32;
    let job_id = Uuid::new_v4();
    let payload_val = serde_json::to_value(&valid_orders).unwrap_or_else(|_| Value::Array(vec![]));

    sqlx::query(
        r#"
        INSERT INTO import_jobs (id, import_type, filename, status, total_rows, valid_rows, error_rows, payload_json, errors_json, created_by, created_at)
        VALUES ($1, 'NOTEBOOK_ORDERS', $2, 'STAGED', $3, $4, $5, $6, $7, $8, NOW())
        "#,
    )
    .bind(job_id)
    .bind(filename)
    .bind(total_rows)
    .bind(valid_count)
    .bind(error_count)
    .bind(payload_val)
    .bind(Value::Array(errors.clone()))
    .bind(created_by)
    .execute(pool)
    .await?;

    Ok(json!({
        "id": job_id,
        "importType": "NOTEBOOK_ORDERS",
        "totalRows": total_rows,
        "validRows": valid_count,
        "errorRows": error_count,
        "duplicateSkips": duplicate_skips,
        "totalReportedPaise": total_reported_paise.to_string(),
        "ordersPreview": valid_orders,
        "errors": errors
    }))
}

pub async fn confirm_notebook_orders(
    tx: &mut Transaction<'_, Postgres>,
    job_id: Uuid,
    payload: Value,
    actor_id: Uuid,
    actor_roles: &str,
) -> Result<Value, AppError> {
    let orders: Vec<NotebookOrderSpec> = serde_json::from_value(payload).unwrap_or_default();
    let now = chrono::Utc::now();

    let mut imported_orders = 0_i32;
    let mut skipped_duplicates = 0_i32;
    let mut needs_review_count = 0_i32;
    let mut reported_payments_count = 0_i32;
    let mut commit_notes: Vec<Value> = Vec::new();

    for ord in orders {
        if ord.duplicate_status == "DUPLICATE_SKIP" {
            skipped_duplicates += 1;
            continue;
        }
        // Re-check idempotency & conflicts inside transaction
        if let Some(eb) = sqlx::query("SELECT id, notebook_payload_hash FROM bookings WHERE external_reference = $1 FOR UPDATE")
            .bind(&ord.notebook_order_ref)
            .fetch_optional(&mut **tx)
            .await?
        {
            let old_hash: Option<String> = eb.try_get("notebook_payload_hash").ok().flatten();
            if old_hash.as_deref() == Some(ord.payload_hash.as_str()) {
                skipped_duplicates += 1;
                continue;
            } else {
                return Err(AppError::conflict(
                    "NOTEBOOK_ORDER_CONFLICT",
                    format!("Conflict detected at commit for '{}': order already exists with different data.", ord.notebook_order_ref),
                ));
            }
        }

        // Resolve or create Customer record (never create login or mark email verified)
        let customer_id = if let Some(cid) = ord.linked_customer_id {
            cid
        } else {
            let cid = Uuid::new_v4();
            let claim_status = if ord.email.is_some() {
                "UNCLAIMED"
            } else {
                "NO_EMAIL_STAFF_MANAGED"
            };
            sqlx::query(
                r#"
                INSERT INTO customers (
                    id, public_reference, full_name, email, mobile, category,
                    registration_source, account_claim_status, created_at, updated_at
                )
                VALUES ($1, $2, $3, $4, $5, 'INDIVIDUAL_FARMER', 'NOTEBOOK_IMPORT', $6, NOW(), NOW())
                "#,
            )
            .bind(cid)
            .bind(generate_public_ref("KGN-CUST"))
            .bind(&ord.customer_name)
            .bind(&ord.email)
            .bind(&ord.mobile)
            .bind(claim_status)
            .execute(&mut **tx)
            .await?;

            if let Some(uid) = ord.linked_user_id {
                sqlx::query(
                    "INSERT INTO customer_account_links (id, customer_id, user_id, linked_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
                )
                .bind(Uuid::new_v4())
                .bind(cid)
                .bind(uid)
                .bind(format!("NOTEBOOK_IMPORT:{actor_id}"))
                .execute(&mut **tx)
                .await?;
            }
            cid
        };

        // Revalidate stock & hold atomically with FOR UPDATE
        let is_expired_hold = ord.original_order_ts + chrono::Duration::hours(24) <= now;
        let mut can_reserve_stock = !is_expired_hold;
        let mut locked_balances: Vec<(Uuid, i32)> = Vec::new();

        if can_reserve_stock {
            for it in &ord.items {
                let bal_sql = format!(
                    r#"
                    SELECT ib.id
                    FROM inventory_balances ib
                    WHERE ib.season_id = $1 AND ib.plant_variety_id = $2
                      AND (({qc}) - ib.safety_buffer_qty - ib.reserved_qty - GREATEST(0, ib.allocated_qty - ({assigned}))) >= $3
                    ORDER BY ({qc}) DESC
                    LIMIT 1
                    FOR UPDATE
                    "#,
                    qc = crate::stock::LOT_QC_PASSED_READY_SQL,
                    assigned = crate::stock::LOT_ASSIGNED_OPEN_SQL,
                );
                let bal = sqlx::query(&bal_sql)
                    .bind(ord.season_id)
                    .bind(it.variety_id)
                    .bind(it.quantity)
                    .fetch_optional(&mut **tx)
                    .await?;

                if let Some(b) = bal {
                    locked_balances.push((b.try_get::<Uuid, _>("id")?, it.quantity));
                } else {
                    can_reserve_stock = false;
                    break;
                }
            }
        }

        let hold_reason: Option<&str> = if is_expired_hold {
            needs_review_count += 1;
            Some("NOTEBOOK_HISTORICAL_HOLD_EXPIRED_REVIEW")
        } else if !can_reserve_stock {
            needs_review_count += 1;
            Some("NOTEBOOK_INSUFFICIENT_STOCK_REVIEW")
        } else {
            None
        };

        let booking_id = Uuid::new_v4();
        let booking_ref = generate_public_ref("KGN-BK");
        let res_expires = ord.original_order_ts + chrono::Duration::hours(24);
        let addr_json = json!({
            "addressLine": ord.delivery_address,
            "pincode": ord.pincode,
            "promisedDate": ord.promised_date,
            "notebookOrderRef": ord.notebook_order_ref,
        });

        sqlx::query(
            r#"
            INSERT INTO bookings (
                id, public_reference, external_reference, customer_id, season_id,
                booking_source, booking_status, payment_status, fulfilment_status,
                subtotal_paise, tax_paise, additional_charges_paise, adjustment_paise,
                total_paise, required_advance_paise, policy_version_id,
                delivery_preference, delivery_address_snapshot, remarks,
                is_historical, operational_hold_reason, reservation_expires_at,
                notebook_payload_hash, imported_by, imported_at,
                created_by, created_at, updated_at
            )
            VALUES (
                $1, $2, $3, $4, $5,
                'OFFLINE'::"BookingSource", 'AWAITING_ADVANCE'::"BookingStatus", 'UNPAID'::"PaymentStatus", 'NOT_STARTED'::"FulfilmentStatus",
                $6, 0, 0, 0,
                $6, $7, $8::uuid,
                $9::"DeliveryPreference", $10, $11,
                $12, $13, $14,
                $15, $16, NOW(),
                $16, $17, NOW()
            )
            "#,
        )
        .bind(booking_id)
        .bind(&booking_ref)
        .bind(&ord.notebook_order_ref)
        .bind(customer_id)
        .bind(ord.season_id)
        .bind(ord.computed_total_paise)
        .bind(ord.required_advance_paise)
        .bind(UNKNOWN_NOTEBOOK_POLICY_ID)
        .bind(&ord.delivery_preference)
        .bind(addr_json)
        .bind(&ord.notes)
        .bind(is_expired_hold)
        .bind(hold_reason)
        .bind(res_expires)
        .bind(&ord.payload_hash)
        .bind(actor_id.to_string())
        .bind(ord.original_order_ts)
        .execute(&mut **tx)
        .await?;

        for it in &ord.items {
            sqlx::query(
                r#"
                INSERT INTO booking_items (id, booking_id, plant_variety_id, variety_name_snapshot, quantity, unit_price_paise, line_total_paise, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(booking_id)
            .bind(it.variety_id)
            .bind(&it.variety_name)
            .bind(it.quantity)
            .bind(it.unit_price_paise)
            .bind(it.line_total_paise)
            .bind(ord.original_order_ts)
            .execute(&mut **tx)
            .await?;
        }

        if can_reserve_stock {
            for (bal_id, qty) in locked_balances {
                sqlx::query("UPDATE inventory_balances SET reserved_qty = reserved_qty + $1, version = version + 1, updated_at = NOW() WHERE id = $2")
                    .bind(qty)
                    .bind(bal_id)
                    .execute(&mut **tx)
                    .await?;
                sqlx::query(
                    "INSERT INTO inventory_reservations (id, booking_id, inventory_balance_id, quantity, status, expires_at, created_at, updated_at) VALUES ($1, $2, $3, $4, 'ACTIVE', $5, NOW(), NOW())",
                )
                .bind(Uuid::new_v4())
                .bind(booking_id)
                .bind(bal_id)
                .bind(qty)
                .bind(res_expires)
                .execute(&mut **tx)
                .await?;
            }
        }

        // Insert reported payments (status = SUBMITTED — NEVER auto-verified!)
        for pm in &ord.payments {
            let ext_pay_ref = format!("{}:{}", ord.notebook_order_ref, pm.payment_ref);
            let pay_ts = parse_ist_datetime(&pm.payment_date).unwrap_or(ord.original_order_ts);
            let pay_id = Uuid::new_v4();
            sqlx::query(
                r#"
                INSERT INTO payments (
                    id, public_reference, external_payment_ref, customer_id, payment_method,
                    claimed_amount_paise, currency, transaction_reference, normalized_transaction_reference,
                    payment_date, status, submitted_by, verification_notes,
                    receiving_account_id, receiving_account_label, created_at, updated_at
                )
                VALUES ($1, $2, $3, $4, $5::"PaymentMethod", $6, 'INR', $7, $8, $9, 'SUBMITTED', $10, $11, $12, $13, NOW(), NOW())
                "#,
            )
            .bind(pay_id)
            .bind(generate_public_ref("KGN-PAY"))
            .bind(&ext_pay_ref)
            .bind(customer_id)
            .bind(&pm.payment_method)
            .bind(pm.amount_paise)
            .bind(&pm.transaction_reference)
            .bind(&pm.normalized_reference)
            .bind(pay_ts)
            .bind(format!("NOTEBOOK_IMPORT:{actor_id}"))
            .bind(pm.note.as_deref().unwrap_or("Reported from paper notebook — pending bank/UPI verification"))
            .bind(pm.receiving_account_id)
            .bind(&pm.receiving_account_label)
            .execute(&mut **tx)
            .await?;

            sqlx::query(
                "INSERT INTO payment_allocations (id, payment_id, booking_id, allocated_paise, created_at) VALUES ($1, $2, $3, $4, NOW())",
            )
            .bind(Uuid::new_v4())
            .bind(pay_id)
            .bind(booking_id)
            .bind(pm.amount_paise)
            .execute(&mut **tx)
            .await?;

            reported_payments_count += 1;
        }

        sqlx::query(
            "INSERT INTO booking_status_events (id, booking_id, machine, previous_status, new_status, actor_id, reason, created_at) VALUES ($1, $2, 'BOOKING', 'NONE', 'AWAITING_ADVANCE', $3, $4, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(booking_id)
        .bind(actor_id.to_string())
        .bind(format!("Imported from notebook ref {}", ord.notebook_order_ref))
        .execute(&mut **tx)
        .await?;

        sqlx::query(
            "INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_values, created_at) VALUES ($1, $2, $3, 'NOTEBOOK_ORDER_IMPORTED', 'BOOKING', $4, $5, NOW())",
        )
        .bind(Uuid::new_v4())
        .bind(actor_id.to_string())
        .bind(actor_roles)
        .bind(booking_id.to_string())
        .bind(json!({
            "importJobId": job_id,
            "notebookOrderRef": ord.notebook_order_ref,
            "bookingRef": booking_ref,
            "totalPaise": ord.computed_total_paise,
            "reportedPayments": ord.payments.len(),
            "holdReason": hold_reason,
        }))
        .execute(&mut **tx)
        .await?;

        imported_orders += 1;
        commit_notes.push(json!({
            "notebookOrderRef": ord.notebook_order_ref,
            "bookingRef": booking_ref,
            "holdReason": hold_reason,
            "reportedPayments": ord.payments.len(),
        }));
    }

    Ok(json!({
        "processedRows": imported_orders,
        "importedOrders": imported_orders,
        "skippedDuplicates": skipped_duplicates,
        "needsReviewCount": needs_review_count,
        "reportedPaymentsCount": reported_payments_count,
        "orders": commit_notes
    }))
}
