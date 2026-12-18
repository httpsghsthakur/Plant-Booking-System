# Hostinger Business Web App

Use the **Node.js Web App** deployment for a Business plan. The ZIP contains the React build, a Node HTTP server, and a Linux x86-64 Node-API module built from the same Rust application as the standalone server. Node owns the only listener. The module calls the router in memory. This preserves OTP, bookings, reports, imports and the PostgreSQL schema. No Docker, Python interpreter, Java runtime, local PostgreSQL server or Rust compiler is needed on Hostinger.

Hostinger documents [Node.js Web Apps](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) and [managed runtime limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/). Custom native add-on support is unconfirmed. Test first on a temporary domain with a staging copy of the database. The build check loads the compiled module before starting the application. An unsupported CPU, glibc mismatch or a restriction on loading native libraries will fail that check. Ask support to confirm Linux x86-64 Node-API support if this happens.

## Connect GitHub

1. Choose **Node.js Web App → Import Git repository** and connect [Plant-Booking-System](https://github.com/httpsghsthakur/Plant-Booking-System) through the GitHub integration. Select branch **main** and [Root directory](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/) **hosting**. Keep the repository connected for later updates. The repository root also starts this packaged API via server.js or npm start. Prefer hosting for its smaller install. Avoid dist/server/index.js and start:express on this database. Those use a separate Prisma schema that expects plant_images.
2. For a manual upload, use **hosting/hostinger-business.zip** with root **.** instead. For either option, select Node.js **22**, npm, build **npm run build**, entry **server.js**, start **npm start**. The server uses the platform port. Keep the app in server mode and leave any static output setting empty.
3. Enter the variables below in the app settings, then redeploy. Never place a .env file, a database dump, or private uploads in the ZIP.
4. Open **/api/v1/health**, **/api/v1/ready** and **/api/v1/auth/otp/config** on the temporary site. Confirm the startup log says **Booking API ready on Node.js** and **/api/v1/plants** returns a successful JSON response. Check readiness, OTP policy, a real email login, staff sign-in, a linked customer profile, and a private proof download. Restart once and verify the file remains available. Confirm your provider allows outbound PostgreSQL and authenticated SMTP. A successful build does not verify either network connection.
5. Back up PostgreSQL and existing uploads before cutover. Startup initializes the Rust schema and resumes scheduled work. Stop the old application before pointing the new one at the live database. Retain a rollback copy of the old app and data. Never run the Express Prisma migrations against the Rust database.

## Checking a GitHub deployment

Open **/api/v1/live**. Its build ID matches the listener log and identifies the packaged Node bridge. HTTP 200 here only confirms that Node can answer. Use **/api/v1/ready** to check database access. During initialization the app returns 503 for booking requests.

- **starting** means the application is initializing. **ready** means initialization finished.
- **database_unavailable** retries after 5, 15, 30 and then every 60 seconds. Check the database is running and the connection string is correct. On an IPv4-only host use the [Supabase session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) from Connect on port 5432 with the pooler username.
- **configuration_required** means check the environment variables listed in the startup log. DATABASE_URL and SUPABASE_ANON_KEY take precedence over the aliases SUPABASE_DB_URL and SUPABASE_PUBLISHABLE_KEY.
- **storage_unavailable** means check write access to the private directory. **schema_unavailable** means review database logs and permissions before restarting.
- **module_unavailable** or **assets_unavailable** means check the runtime and extracted package. If Hostinger returns its own HTML error instead of JSON, check the selected commit, build log, entry file and process log first.

## App settings

| Variable | Value |
| --- | --- |
| NODE_ENV | production |
| APP_URL | Exact public HTTPS origin, e.g. https://booking.example.org |
| DATABASE_URL | Existing external PostgreSQL connection string with the provider's required TLS options. [Hostinger's database support](https://www.hostinger.com/support/which-databases-and-data-tools-are-supported-at-hostinger/) covers plan restrictions. |
| PRIVATE_STORAGE_DIR | Optional. Leave blank to use the domain’s .kgnuts/private_storage folder beside hbuilds and public_html. Relative names such as private_storage resolve under .kgnuts. Outside a recognized Hostinger layout, the default is ~/.kgnuts/<hostname>/private_storage. To reuse existing files, keep the original absolute path or copy them into the new folder. Verify access and persistence before accepting payments. |
| AUTH_SECRET, OTP_HMAC_SECRET | Preserve the two distinct, random secrets of at least 32 characters each. |
| CUSTOMER_EMAIL_OTP_ENABLED | Set true for email OTP. Explicitly choose the existing policy. |
| SMTP_HOST, SMTP_PORT, SMTP_TLS_MODE | Mail provider host and port. Use implicit for port 465 or starttls for 587 according to the provider. |
| SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM_EMAIL | Authenticated mailbox, provider password and permitted sender. |
| REQUIRE_STAFF_MFA, PAYMENT_VERIFICATION_EMAIL_ENABLED | Preserve existing policies. |
| TRUSTED_PROXY_HOPS | Use the verified proxy count for the deployment. Leave at 0 until confirmed. |
| SUPABASE_URL, SUPABASE_ANON_KEY | If using Supabase sign-in or recovery, supply the project HTTPS URL and its **public** publishable or anonymous key. These values become public client configuration. Never use a service-role key. |

## Show registered customers in Supabase Authentication

Set **SUPABASE_SECRET_KEY** to a server-only secret from the same project's **Settings → API Keys** in the Hostinger Node.js environment, then redeploy. The legacy SUPABASE_SERVICE_ROLE_KEY is a fallback. Never put either key in Git, a VITE variable, SUPABASE_ANON_KEY or a browser. Leave the OTP, SMTP and password settings unchanged.

The server derives the Auth endpoint from the direct Supabase database hostname or the standard pooler username (postgres.PROJECT_REF). If SUPABASE_URL is set, it must match. The database connection needs read access to auth.users. Missing credentials or a project mismatch leave sync in AWAITING_CONFIGURATION. Website OTP registration remains available.

At startup, after verification and every two minutes while running, the worker checks for missing active, verified customer accounts in batches of 25. It skips staff, pending signups, disabled accounts and unrelated Auth records. It creates confirmed email accounts via the [Auth Admin API](https://supabase.com/docs/reference/javascript/auth-admin-createuser) with the customer name, contact mobile and local account ID. Supabase assigns a separate UUID. Passwords, hashes, sessions and OTPs stay in the booking system. Registration stores the phone in public.users.mobile and public.customers.mobile. Authentication → Users → user metadata shows it as mobile. The worker fills missing mobile metadata only when the app-created account ID and email both match. Existing mobile values are preserved. Email verification does not enable phone login or verify ownership of this number. Disable the local account before deleting an Auth record to prevent recreation.

Check **Authentication → Users** for an existing verified customer after deployment. Keep CUSTOMER_EMAIL_OTP_ENABLED=true to require the website OTP. A Supabase session alone cannot sign in to the website in this mode.

Managed apps can restart. Reservation expiry and mail retries run while the process is active and resume on startup. If uninterrupted background processing is required, use the VPS setup below. Requests are limited to 15 MiB and buffered responses to 32 MiB in this package.

## Rebuild

On Linux x86-64 with Node.js 22 and stable Rust, run `npm ci`, `node --test hosting/server.test.cjs` and `npm run package:hostinger`. Use a clean environment with VITE_API_BASE_URL, VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY unset. The deployment uses same-origin API calls. Alternatively run **Package Hostinger Business** from GitHub Actions and extract the upload ZIP from the workflow artifact. Rebuild after code changes. Commit the refreshed **hosting/hostinger-business.zip** alongside the source on **main**. Hostinger starts the packaged build without compiling Rust. If using the workflow artifact, copy its inner hostinger-business.zip into hosting before committing. Uploading a ZIP does not enable automatic Git deployments.

---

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
