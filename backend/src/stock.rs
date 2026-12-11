use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;

use crate::error::AppError;

/// SQL subquery returning remaining `available_qty` in `QC_PASSED` + `READY_NOW` lots
/// for an `inventory_balances` row aliased as `ib`.
pub const LOT_QC_PASSED_READY_SQL: &str = r#"COALESCE((
    SELECT SUM(il.available_qty)::int
    FROM inventory_lots il
    WHERE il.season_id = ib.season_id
      AND il.plant_variety_id = ib.plant_variety_id
      AND il.nursery_location_id = ib.nursery_location_id
      AND il.qc_status = 'QC_PASSED'
      AND il.readiness_type = 'READY_NOW'
      AND il.available_qty > 0
), 0)"#;

/// SQL subquery returning remaining `available_qty` in `PENDING_QC` lots
/// for an `inventory_balances` row aliased as `ib`.
pub const LOT_PENDING_QC_SQL: &str = r#"COALESCE((
    SELECT SUM(il.available_qty)::int
    FROM inventory_lots il
    WHERE il.season_id = ib.season_id
      AND il.plant_variety_id = ib.plant_variety_id
      AND il.nursery_location_id = ib.nursery_location_id
      AND il.qc_status = 'PENDING_QC'
      AND il.available_qty > 0
), 0)"#;

/// SQL subquery returning open (not yet dispatched/cancelled/expired) lot-assigned quantities
/// already deducted from `QC_PASSED` + `READY_NOW` lots for `ib`.
/// Used so `allocated_qty` on `ib` is never double-deducted after lot assignment.
pub const LOT_ASSIGNED_OPEN_SQL: &str = r#"COALESCE((
    SELECT SUM(bla.quantity)::int
    FROM booking_lot_allocations bla
    JOIN inventory_lots il ON il.id = bla.lot_id
    JOIN bookings b ON b.id = bla.booking_id
    WHERE il.season_id = ib.season_id
      AND il.plant_variety_id = ib.plant_variety_id
      AND il.nursery_location_id = ib.nursery_location_id
      AND il.qc_status = 'QC_PASSED'
      AND il.readiness_type = 'READY_NOW'
      AND b.is_archived = false
      AND b.booking_status::text NOT IN ('CANCELLED', 'EXPIRED', 'COMPLETED')
      AND b.fulfilment_status::text NOT IN ('DISPATCHED', 'DELIVERED', 'PICKED_UP', 'COMPLETED')
), 0)"#;

pub struct LotStockMetrics {
    pub lot_qc_passed_ready_qty: i32,
    pub lot_pending_qc_qty: i32,
    pub lot_assigned_open_qty: i32,
    pub effective_qc_approved_qty: i32,
}

/// Compute lot-backed QC-approved, pending-QC, and open-assigned quantities
/// for a single `(season_id, plant_variety_id, nursery_location_id)` scope inside a transaction.
pub async fn compute_lot_stock_metrics_tx(
    tx: &mut Transaction<'_, Postgres>,
    season_id: Uuid,
    plant_variety_id: Uuid,
    nursery_location_id: Uuid,
) -> Result<LotStockMetrics, AppError> {
    let row = sqlx::query(
        r#"
        SELECT
            COALESCE((
                SELECT SUM(il.available_qty)::int
                FROM inventory_lots il
                WHERE il.season_id = $1 AND il.plant_variety_id = $2 AND il.nursery_location_id = $3
                  AND il.qc_status = 'QC_PASSED' AND il.readiness_type = 'READY_NOW' AND il.available_qty > 0
            ), 0) AS qc_passed_ready,
            COALESCE((
                SELECT SUM(il.available_qty)::int
                FROM inventory_lots il
                WHERE il.season_id = $1 AND il.plant_variety_id = $2 AND il.nursery_location_id = $3
                  AND il.qc_status = 'PENDING_QC' AND il.available_qty > 0
            ), 0) AS pending_qc,
            COALESCE((
                SELECT SUM(bla.quantity)::int
                FROM booking_lot_allocations bla
                JOIN inventory_lots il ON il.id = bla.lot_id
                JOIN bookings b ON b.id = bla.booking_id
                WHERE il.season_id = $1 AND il.plant_variety_id = $2 AND il.nursery_location_id = $3
                  AND il.qc_status = 'QC_PASSED' AND il.readiness_type = 'READY_NOW'
                  AND b.is_archived = false
                  AND b.booking_status::text NOT IN ('CANCELLED', 'EXPIRED', 'COMPLETED')
                  AND b.fulfilment_status::text NOT IN ('DISPATCHED', 'DELIVERED', 'PICKED_UP', 'COMPLETED')
            ), 0) AS assigned_open
        "#,
    )
    .bind(season_id)
    .bind(plant_variety_id)
    .bind(nursery_location_id)
    .fetch_one(&mut **tx)
    .await?;

    let lot_qc_passed_ready_qty: i32 = row.try_get("qc_passed_ready")?;
    let lot_pending_qc_qty: i32 = row.try_get("pending_qc")?;
    let lot_assigned_open_qty: i32 = row.try_get("assigned_open")?;
    let effective_qc_approved_qty = lot_qc_passed_ready_qty + lot_assigned_open_qty;

    Ok(LotStockMetrics {
        lot_qc_passed_ready_qty,
        lot_pending_qc_qty,
        lot_assigned_open_qty,
        effective_qc_approved_qty,
    })
}

/// Synchronize `inventory_balances.quality_approved_qty` from actual `QC_PASSED` + `READY_NOW` lots
/// so persisted balance rows never overstate QC-approved stock.
pub async fn sync_balance_qc_from_lots_tx(
    tx: &mut Transaction<'_, Postgres>,
    season_id: Uuid,
    plant_variety_id: Uuid,
    nursery_location_id: Uuid,
) -> Result<LotStockMetrics, AppError> {
    let metrics = compute_lot_stock_metrics_tx(tx, season_id, plant_variety_id, nursery_location_id).await?;
    sqlx::query(
        r#"
        UPDATE inventory_balances
        SET quality_approved_qty = $1,
            version = version + 1,
            updated_at = NOW()
        WHERE season_id = $2
          AND plant_variety_id = $3
          AND nursery_location_id = $4
          AND quality_approved_qty <> $1
        "#,
    )
    .bind(metrics.effective_qc_approved_qty)
    .bind(season_id)
    .bind(plant_variety_id)
    .bind(nursery_location_id)
    .execute(&mut **tx)
    .await?;

    Ok(metrics)
}

/// Compute ready-now sellable stock for a single balance row given its lot metrics.
pub fn compute_ready_sellable_qty(
    lot_qc_passed_ready_qty: i32,
    lot_assigned_open_qty: i32,
    safety_buffer_qty: i32,
    reserved_qty: i32,
    allocated_qty: i32,
) -> i32 {
    let unassigned_allocated = (allocated_qty - lot_assigned_open_qty).max(0);
    (lot_qc_passed_ready_qty - safety_buffer_qty - reserved_qty - unassigned_allocated).max(0)
}
