# BACKUP_AND_RECOVERY.md — Data Preservation & Disaster Recovery

## 1. Recovery Objectives (Initial Targets)
- **Recovery Point Objective (RPO)**: 15 minutes (via PostgreSQL WAL archiving / PITR).
- **Recovery Time Objective (RTO)**: 4 hours.
*(These targets must be validated against the chosen production hosting provider and periodic restoration drills.)*

## 2. Backup Scope
1. **PostgreSQL Database**:
   - Automated daily encrypted full snapshots (`pg_dump` / managed snapshots).
   - Continuous WAL archiving for Point-in-Time Recovery (PITR).
2. **Object Storage (S3 / MinIO)**:
   - Bucket versioning enabled for payment proofs and issued PDF documents.
   - Cross-region replication or lifecycle archival for permanent financial evidence.

## 3. Restoration Procedure (PostgreSQL)
1. Provision a clean PostgreSQL target instance.
2. Restore the latest verified base backup / PITR snapshot to the target timestamp.
3. Verify schema & row counts (`bookings`, `payments`, `financial_ledger_entries`, `audit_logs`).
4. Run ledger reconciliation check: confirm `SUM(financial_ledger_entries)` matches verified payment totals.
5. Point `DATABASE_URL` to the restored instance and verify `/api/v1/ready`.

## 4. Verification Schedule
- Perform quarterly restoration drills in a staging environment and log results.
- Alert operations immediately on any automated backup or WAL archiving failure.
