# Customer email verification

The customer registration and sign-in flows use the Rust service under `backend/`. Entering the password starts sign-in. Verification creates a new HttpOnly session. Staff authentication remains separate. The Express development service does not implement customer email OTP and rejects password entry when configured for that mode.

## Deployment

1. Configure the **API service** in the hosting dashboard. Existing services may need manual updates even if the Blueprint has changed. Do not put credentials in the frontend, repository, logs or chat.
2. Use a separate staging database and a provider-approved sender. Test registration and sign-in on staging before enabling the production flag. The database user must be able to run the startup schema changes, including the new `sessions.customer_otp_verified` column and row-level security on OTP tables. Earlier customer sessions require a fresh sign-in once enabled.
3. Serve the frontend and API on one HTTPS origin. The Render template uses the existing `/api/*` rewrite. Remove any previous cross-site `VITE_API_BASE_URL` in the web service and rebuild. Confirm that the proxy forwards POST bodies, Set-Cookie and Cookie. If the host cannot proxy these headers, use a same-origin reverse proxy. Set `APP_URL` to the exact browser origin. Check that direct traffic to the API cannot supply trusted forwarding headers.
4. Validate the following settings. Restart the Rust API after changes and check `GET /api/v1/auth/otp/config` returns `data.enabled=true`. This flag reports policy only. It does not prove mail delivery.

| API variable | Required value |
| --- | --- |
| NODE_ENV | production |
| CUSTOMER_EMAIL_OTP_ENABLED | true |
| OTP_HMAC_SECRET | Independent random secret with at least 32 characters. Generate 32 random bytes or more in a secret manager. Keep stable across instances and restarts. |
| AUTH_SECRET | Separate application secret |
| SMTP_HOST | Hostname from your mail provider, without a protocol or port |
| SMTP_PORT | 587 for required STARTTLS or 465 for implicit TLS, as supported by the provider |
| SMTP_USERNAME | Authenticated SMTP username. SMTP_USER is also accepted when SMTP_USERNAME is absent. |
| SMTP_PASSWORD | Provider-issued SMTP credential. SMTP_PASS is accepted when SMTP_PASSWORD is absent. |
| SMTP_FROM_EMAIL | Verified sender address only |
| TRUSTED_PROXY_HOPS | 0 for direct access. Set to the actual number of trusted forwarding proxies. The Blueprint assumes one. Check this on staging to avoid grouping all customers under one limit. |

[Render's free web service restrictions](https://render.com/docs/free) include outbound ports 25, 465 and 587. Use a service and provider that support the selected authenticated TLS port. The sender uses certificate validation with no plaintext fallback.

## Verification checklist

- Start a new registration with a controlled mailbox. Confirm an email actually arrives and that no account session exists before verification. Verify once and reload the account page. Log out and sign in again with a fresh code. Check the protected booking redirect.
- Verify English and Hindi email content. Verify a leading-zero code retains all six digits. Codes expire in five minutes. Wait 60 seconds before a resend. Only the newest successfully issued challenge should work. The five-attempt budget continues across resends.
- Each 15-minute window allows three sends per email across registration and login, ten per client IP and 120 overall. There are 25 verification requests per IP and a ten-failure email threshold. Failed delivery can use send quota. After expiry or lockout start again, subject to those limits.
- Confirm password-only customer access, old cookies and standalone Supabase access tokens do not establish an OTP session. Test staff login separately, including staff MFA where required. Provider-managed accounts retain their existing Supabase password verification. Local OTP registrations store an Argon2 password hash. The existing Supabase recovery page does not reset local passwords.
- A missing mail configuration returns HTTP 503 with `AWAITING_CONFIGURATION`. A transport failure returns `OTP_DELIVERY_FAILED`. On a failed resend the earlier code remains valid only within its existing expiry and attempt limits. Check credentials, verified sender, TLS mode and outbound access. Never log verification codes, flow tokens or cookies.
- If delivery fails after rollout, restore the last working email configuration while keeping OTP required. Disabling the policy switches authentication methods and is not a transparent recovery procedure.

Run `cargo test --locked --manifest-path backend/Cargo.toml` for Rust unit tests. Run `npm run typecheck`, `npm test`, `npm run build` and `npm run test:e2e` for the application suite. Browser smoke tests include a failed policy request. A controlled mailbox is required to verify the production delivery path.
