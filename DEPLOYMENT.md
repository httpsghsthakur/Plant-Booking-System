# DEPLOYMENT.md — Local & Production Deployment Guide

## 1. Local Development (Docker Compose)
The `docker-compose.yml` provisions:
- `postgres`: PostgreSQL 16 (`localhost:5432`)
- `redis`: Redis 7 (`localhost:6379`)
- `minio`: S3-compatible object storage (`localhost:9000`, Console `localhost:9001`)
- `mailpit`: Local SMTP + webmail (`localhost:1025`, UI `localhost:8025`)
- `app`: Next.js application (`localhost:3000`)
- `worker`: BullMQ background worker

Start infrastructure:
```bash
docker compose up -d postgres redis minio mailpit
cp .env.example .env
npm install
npx prisma migrate deploy
npm run db:seed
npm run dev
npm run worker:dev
```

## 2. Production Architecture
- **Web App**: Containerized Next.js (`Dockerfile`) behind HTTPS reverse proxy / managed container host.
- **Worker**: Dedicated container running `npm run worker:start` (`workers/worker.ts`).
- **Database**: Managed PostgreSQL 16 with SSL, connection pooling, and Point-in-Time Recovery (PITR).
- **Cache/Queue**: Managed Redis with persistence (`AOF`) for BullMQ jobs.
- **Storage**: AWS S3 private bucket with Block Public Access, server-side encryption (SSE-S3/KMS), and versioning enabled.
- **Email**: AWS SES (verified domain, DKIM/SPF) or configured SMTP relay.

## 3. Health & Readiness Endpoints
- `GET /api/v1/health` — Liveness check.
- `GET /api/v1/ready` — Readiness check (verifies PostgreSQL connectivity).

## 4. Safe Migration & Rollback Strategy
- Always run `npx prisma migrate deploy` before shifting traffic to a new release.
- Prefer additive, backward-compatible migrations.
- Rollbacks revert the application container tag while preserving database state; destructive down-migrations are never run automatically in production.
