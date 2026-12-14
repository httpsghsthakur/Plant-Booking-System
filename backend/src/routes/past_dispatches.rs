use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

use crate::{auth::require_auth, error::AppError, routes::AppState};

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct YearFilter {
    pub year: Option<i32>,
    pub customer_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize)]
struct Line {
    row_number: usize,
    season: String,
    year: i32,
    reference: String,
    line: i32,
    customer_name: String,
    mobile: String,
    customer_reference: String,
    variety: String,
    quantity: i32,
    amount_paise: String,
    notes: String,
}

fn season_year(text: &str) -> Option<i32> {
    let clean = text.replace(['–', '—', '/'], "-").replace(' ', "");
    let (start, end) = clean.split_once('-').unwrap_or((&clean, ""));
    let year = start.parse::<i32>().ok()?;
    if !(1900..=9998).contains(&year) || start.len() != 4 {
        return None;
    }
    if clean.contains('-')
        && end != (year + 1).to_string()
        && end != format!("{:02}", (year + 1) % 100)
    {
        return None;
    }
    Some(year)
}

fn parse(bytes: &[u8]) -> Result<(Vec<Line>, Vec<Value>), AppError> {
    if bytes.len() > 2 * 1024 * 1024 {
        return Err(AppError::bad_request(
            "FILE_LIMIT",
            "Use a CSV of at most 2 MiB.",
        ));
    }
    let mut csv = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(bytes);
    let headers = csv
        .headers()
        .map_err(|_| AppError::bad_request("CSV_HEADER", "Invalid UTF-8 CSV header."))?
        .iter()
        .map(str::to_ascii_lowercase)
        .collect::<Vec<_>>();
    let required = [
        "season",
        "notebook_order_ref",
        "customer_name",
        "variety",
        "quantity",
        "amount_inr",
    ];
    if required.iter().any(|k| !headers.iter().any(|h| h == k))
        || headers.iter().collect::<HashSet<_>>().len() != headers.len()
        || headers.iter().any(|h| {
            !required.contains(&h.as_str())
                && !["mobile", "notes", "customer_reference"].contains(&h.as_str())
        })
    {
        return Err(AppError::bad_request(
            "CSV_HEADER",
            "Use the past dispatch template. Do not include extra or duplicate columns.",
        ));
    }
    let mut lines = Vec::new();
    let mut errors = Vec::new();
    let mut groups = HashMap::new();
    let mut varieties = HashSet::new();
    for (i, record) in csv.records().enumerate() {
        if i >= 5000 {
            return Err(AppError::bad_request(
                "ROW_LIMIT",
                "Split the CSV into batches of 5,000 lines or fewer.",
            ));
        }
        let parse_line = || -> Result<Line, &'static str> {
            let record = record.map_err(|_| "Invalid UTF-8 or column count.")?;
            let get = |field: &str| {
                headers
                    .iter()
                    .position(|h| h == field)
                    .and_then(|n| record.get(n))
                    .unwrap_or("")
                    .trim()
            };
            if required.iter().any(|k| get(k).is_empty()) {
                return Err("Fill every required column.");
            }
            if record.iter().any(|v| v.len() > 512 || v.contains('\0')) {
                return Err("Invalid or excessively long field.");
            }
            let year =
                season_year(get("season")).ok_or("Use a season such as 2024–25 or 2024-2025.")?;
            let reference = get("notebook_order_ref").to_uppercase();
            if reference.len() > 80 {
                return Err("Use a shorter notebook reference.");
            }
            let quantity = get("quantity")
                .parse::<i32>()
                .ok()
                .filter(|q| *q > 0)
                .ok_or("Quantity must be a positive whole number.")?;
            let amount = get("amount_inr");
            if !amount.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                || !amount.bytes().any(|b| b.is_ascii_digit())
            {
                return Err("Enter line value in rupees without separators.");
            }
            let paise = super::notebook_import::parse_inr_to_paise(amount)
                .map_err(|_| "Invalid rupee value. Use at most two decimal places.")?;
            let key = (year, reference.clone());
            let identity = (
                get("customer_name").to_owned(),
                get("mobile").to_owned(),
                get("customer_reference").to_owned(),
            );
            let (existing, count) = groups.entry(key.clone()).or_insert((identity.clone(), 0));
            if *existing != identity {
                return Err("Conflicting customer details for one notebook reference.");
            }
            if !varieties.insert((key, get("variety").to_lowercase())) {
                return Err("Duplicate variety for this order. Combine its quantity and value.");
            }
            *count += 1;
            Ok(Line {
                row_number: i + 2,
                season: get("season").to_owned(),
                year,
                reference,
                line: *count,
                customer_name: identity.0,
                mobile: identity.1,
                customer_reference: identity.2,
                variety: get("variety").to_owned(),
                quantity,
                amount_paise: paise.to_string(),
                notes: get("notes").to_owned(),
            })
        };
        match parse_line() {
            Ok(line) => lines.push(line),
            Err(message) => errors.push(json!({"field":"CSV","rowNumber":i+2,"message":message})),
        }
    }
    if lines.is_empty() && errors.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_FILE",
            "Add at least one order.",
        ));
    }
    Ok((lines, errors))
}

pub async fn stage(
    pool: &PgPool,
    filename: &str,
    bytes: &[u8],
    user: Uuid,
) -> Result<Value, AppError> {
    let (lines, mut errors) = parse(bytes)?;
    let payload = json!(lines);
    let conflicts:Vec<(i64,String)>=sqlx::query_as(
        "SELECT n, CASE WHEN h.id IS NOT NULL THEN 'This season and notebook reference are already archived.'
          ELSE 'Customer reference not found. Copy the CRM ID or leave it blank.' END
         FROM jsonb_array_elements($1) WITH ORDINALITY AS t(v,n)
         LEFT JOIN historical_records h ON h.season_year=(v->>'year')::int AND h.notebook_ref=v->>'reference' AND h.line_no=1
         LEFT JOIN customers c ON c.public_reference=v->>'customer_reference' AND NOT c.is_archived
         WHERE h.id IS NOT NULL OR (v->>'customer_reference'<>'' AND c.id IS NULL)")
        .bind(&payload).fetch_all(pool).await?;
    for (n, message) in conflicts {
        errors.push(json!({"field":"reference","rowNumber":lines[(n-1) as usize].row_number,"message":message}));
    }
    let id = Uuid::new_v4();
    let total = lines.len() + errors.iter().filter(|e| e["field"] == "CSV").count();
    let valid = total - errors.len();
    if errors.is_empty() {
        sqlx::query("INSERT INTO import_jobs(id,import_type,filename,total_rows,valid_rows,payload_json,created_by)
            VALUES ($1,'PAST_DISPATCHES',$2,$3,$3,$4,$5)")
            .bind(id).bind(filename).bind(total as i32).bind(&payload).bind(user).execute(pool).await?;
    }
    Ok(
        json!({"id":id,"importType":"PAST_DISPATCHES","totalRows":total,"errorRows":errors.len(),
        "validRows":valid,"errors":errors,"pastPreview":payload}),
    )
}

pub async fn confirm(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
    payload: Value,
    user: Uuid,
    roles: String,
) -> Result<Value, AppError> {
    let total = payload.as_array().map(Vec::len).unwrap_or(0);
    let written=sqlx::query(
        "INSERT INTO historical_records(id,import_job_id,season_label,season_year,notebook_ref,line_no,
          customer_id,customer_name,mobile,variety_name,quantity,total_amount_paise,raw_row_json,fulfilment_status)
         SELECT gen_random_uuid(),$1,v->>'season',(v->>'year')::int,v->>'reference',(v->>'line')::int,
          c.id,v->>'customer_name',NULLIF(v->>'mobile',''),v->>'variety',(v->>'quantity')::int,
          (v->>'amount_paise')::bigint,v,'DISPATCHED'
         FROM jsonb_array_elements($2) t(v)
         LEFT JOIN customers c ON c.public_reference=v->>'customer_reference' AND NOT c.is_archived
         WHERE v->>'customer_reference'='' OR c.id IS NOT NULL
         ORDER BY (v->>'year')::int,v->>'reference',(v->>'line')::int
         ON CONFLICT (season_year,notebook_ref,line_no) DO NOTHING")
        .bind(id).bind(payload).execute(&mut **tx).await?.rows_affected();
    if written == 0 || written != total as u64 {
        return Err(AppError::conflict(
            "IMPORT_CHANGED",
            "Duplicate order or changed customer link. No records were saved. Validate again.",
        ));
    }
    sqlx::query("UPDATE import_jobs SET status='CONFIRMED',confirmed_at=now() WHERE id=$1")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_logs(id,actor_id,actor_role,action,entity_type,entity_id,new_values)
        VALUES(gen_random_uuid(),$1,$2,'PAST_DISPATCHES_IMPORTED','ImportJob',$3,$4)",
    )
    .bind(user.to_string())
    .bind(roles)
    .bind(id.to_string())
    .bind(json!({"lines":written}))
    .execute(&mut **tx)
    .await?;
    Ok(json!({"processedRows":written,"importType":"PAST_DISPATCHES"}))
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<YearFilter>,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    let personal = auth.has_permission("customer:view")
        || auth.has_permission("booking:view")
        || auth.has_permission("import:preview");
    let finance = auth.has_permission("payment:view")
        || auth.has_permission("payment:verify")
        || auth.has_permission("import:preview");
    if params.customer_id.is_some() {
        auth.require_permission("customer:view")?;
        auth.require_permission("booking:view")?;
    }
    if !personal
        && !auth.has_permission("dispatch:view")
        && !auth.has_permission("analytics:view")
        && !auth.has_permission("dashboard:view")
    {
        return Err(AppError::forbidden("FORBIDDEN", "Access denied."));
    }
    let rows:Vec<Value>=sqlx::query_scalar(
        "SELECT jsonb_build_object(
          'year',season_year,'season',season_label,'reference',CASE WHEN $3 THEN notebook_ref END,
          'line',line_no,'customer_name',CASE WHEN $3 THEN customer_name END,
          'customer_reference',CASE WHEN $3 THEN raw_row_json->>'customer_reference' END,
          'mobile',CASE WHEN $3 THEN mobile END,'notes',CASE WHEN $3 THEN raw_row_json->>'notes' END,
          'variety',variety_name,'quantity',quantity,'amount_paise',CASE WHEN $4 THEN total_amount_paise::text END,
          'status',fulfilment_status)
         FROM historical_records WHERE fulfilment_status='DISPATCHED'
          AND ($1::int IS NULL OR season_year=$1) AND ($2::uuid IS NULL OR customer_id=$2)
         ORDER BY season_year DESC,notebook_ref,line_no")
        .bind(params.year).bind(params.customer_id).bind(personal).bind(finance).fetch_all(&state.pool).await?;
    Ok(Json(
        json!({"ok":true,"data":{"rows":rows,"personal":personal,"finance":finance,"canExport":auth.has_permission("reports:export")}}),
    ))
}

pub async fn years(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let auth = require_auth(&state.pool, &headers, &state.config.session_cookie_name).await?;
    if ![
        "dispatch:view",
        "dashboard:view",
        "booking:view",
        "customer:view",
        "analytics:view",
        "inventory:view",
        "settings:manage",
        "payment:view",
        "payment:verify",
        "refund:view",
        "import:preview",
        "audit:view",
    ]
    .iter()
    .any(|p| auth.has_permission(p))
    {
        return Err(AppError::forbidden("FORBIDDEN", "Access denied."));
    }
    let years: Vec<i32> = sqlx::query_scalar(
        "SELECT DISTINCT y FROM (
        SELECT substring(financial_year from '[0-9]{4}')::int y FROM seasons
        UNION SELECT season_year FROM historical_records
        UNION SELECT EXTRACT(YEAR FROM now() AT TIME ZONE 'Asia/Kolkata')::int
        ) years WHERE y IS NOT NULL ORDER BY y DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(json!({"ok":true,"data":years})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn season_and_money() {
        for label in ["2024–25", "2024-2025", "2024 / 25", "2024"] {
            assert_eq!(season_year(label), Some(2024));
        }
        for label in ["", "2024-26", "2024-", "24"] {
            assert_eq!(season_year(label), None);
        }
        let file="season,notebook_order_ref,customer_name,variety,quantity,amount_inr\n2024–25,A1,\"Singh, A\",Walnut,2,199.05\n2024-25,a1,\"Singh, A\",Apple,1,123.40\n";
        let (rows, errors) = parse(file.as_bytes()).unwrap();
        assert!(errors.is_empty());
        assert_eq!(rows[0].amount_paise, "19905");
        assert_eq!(rows[1].line, 2);
    }

    #[test]
    fn bad_rows_never_form_a_partial_order() {
        let file="season,notebook_order_ref,customer_name,variety,quantity,amount_inr\n2024-25,A1,Test,Apple,2,20\n2024-25,A1,Test,apple,1,2\n2024-25,A1,Other,Pear,1,2\n2024-25,A2,Test,Pear,0,1\n2024-25,A3,Test,Pear,1,1.001";
        let (_, errors) = parse(file.as_bytes()).unwrap();
        assert_eq!(errors.len(), 4);
    }
}
