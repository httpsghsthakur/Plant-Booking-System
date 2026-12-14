# Hostinger VPS migration

This setup assumes a Linux VPS with Docker Compose, an existing PostgreSQL database, and ports 80 and 443 available to Caddy. The Rust application serves both React and the API on one HTTPS origin. See [Hostinger's Docker Manager guide](https://www.hostinger.com/support/hostinger-vps-how-to-manage-your-docker-projects/). A static frontend upload or a Node-only deployment does not run this Rust backend.

## Before cutover

1. Confirm the database and authentication project currently used by the running service. Take a restorable database backup and rehearse on a separate copy. Rust applies schema changes, indexes, policy publication and reconciliation at startup. The existing catalogue rule keeps WAL-CHANDLER and WAL-LOCAL inactive. Do not run Prisma migrations or development seeds against this database.
2. **Export existing private uploads before retiring the old service.** The database contains references to files. Copy the contents of the old application's private_storage directory to the new private_uploads volume, preserving relative paths. Confirm the files are readable and the volume writable by UID and GID 10001. A new volume starts empty. If original files are missing, recover them from backups before switching over.
3. Use a staging hostname and staging credentials first. Set DNS to the VPS, including checking IPv6 records. If another proxy already occupies 80 or 443, integrate with it instead of starting a second listener. The supplied file assumes Caddy is the only proxy.
4. Create a private file named .env.hostinger on the VPS outside version control, readable only by its owner. Set the following entries using the hosting secret manager or a private editor. Quote values containing special characters as needed. Never put server secrets in frontend build arguments.

| Setting | Value |
| --- | --- |
| PUBLIC_HOST | Bare hostname such as booking.example.org, without a scheme, path or port |
| DATABASE_URL | Existing PostgreSQL connection string with the provider's TLS settings |
| AUTH_SECRET, OTP_HMAC_SECRET | Preserve the existing separate random secrets. Each must be at least 32 characters. |
| SUPABASE_URL, SUPABASE_ANON_KEY | Approved project URL and public anonymous key. Never use a service-role key. |
| SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM_EMAIL | Verified provider settings. Port 465 uses implicit TLS. Other ports default to required STARTTLS. Confirm actual outbound access from this VPS. |
| REQUIRE_STAFF_MFA | Preserve the current true or false value and verify an administrator can sign in. |
| PAYMENT_VERIFICATION_EMAIL_ENABLED | Preserve the current setting if enabled. Defaults to false. |
| SESSION_COOKIE_NAME, SESSION_TTL_HOURS | Optional overrides to match current settings |

## Stage and verify

Use the repository root on the VPS. The separate development docker-compose.yml contains local credentials and must stay off production.

```sh
docker compose --env-file .env.hostinger -f compose.hostinger.yml config --quiet
docker compose --env-file .env.hostinger -f compose.hostinger.yml build app
docker compose --env-file .env.hostinger -f compose.hostinger.yml create app
```

Restore the uploads into the named volume before starting the app. Avoid running two backends against the same production database during the switch because both start background tasks. Pause writes, take the final backup, stop the old workers, and finish the file transfer. Keep the old deployment available for rollback.

```sh
docker compose --env-file .env.hostinger -f compose.hostinger.yml up -d
docker compose --env-file .env.hostinger -f compose.hostinger.yml ps
```

Check /api/v1/health and /api/v1/ready for HTTP 200. Verify /plants, a direct refresh of /account/bookings, the public hostname in /sitemap.xml, and access to an existing private proof as an authorized user. Test email delivery with a controlled mailbox, a fresh login, logout and staff access. Check [OTP setup](OTP_SETUP.md) for delivery troubleshooting. Rehearse booking and payment writes only on the isolated copy.

If checks fail, stop the new application before restarting the previous instance. Reconcile any new writes and uploads first. Keep volumes and backups. Do not remove volumes during rollback.

## Security changes for the December 14 release

- Confirm the backend database role owns the application tables or has equivalent migration privileges. Startup applies row security and removes direct table privileges from PUBLIC, anon and authenticated for the 43 application tables. Client access should go through the Rust API. Review any separate reporting clients that previously relied on these grants. Test startup on a restored copy before switching production.
- Set SUPABASE_URL and SUPABASE_ANON_KEY for the approved project. The old fallback project is removed. Use an HTTPS origin and an anon or publishable key. These public values also go into the web build. Never pass a service-role or secret key as a build argument. Rebuild after changing these settings. Confirm provider-based sign-in and recovery with a controlled account. Local OTP users and provider-managed accounts are separate flows.
- Both Compose files run the application with a read-only root filesystem, dropped Linux capabilities and no privilege escalation. Verify the private uploads volume is writable by UID 10001 and inaccessible via static URLs. Verify a new upload, authenticated retrieval and persistence across a restart.
- Sign out in one tab and verify that private screens disappear in another. Previously persisted provider tokens are removed on the next visit. A browser tab using provider authentication may require a fresh sign-in. Confirm the configured staff MFA flow with a test administrator before rollout.
- Check hosted database policies and inherited role grants separately. The local test does not inspect production grants, custom views, database functions, backups or storage buckets. Keep production logs at an appropriate level and exclude private URL parameters at each proxy. A rollback to older code does not restore removed database grants.
