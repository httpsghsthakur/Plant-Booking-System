# December 14, 2026 security follow-up

This is a local review of the Rust API, React web client, alternate Express middleware, deployment configuration and locked JavaScript dependencies. It includes defensive tests on disposable data. No hosted systems or customer records were accessed.

## Changes and verification

The production build and type checks passed. All 18 Rust tests, 26 unit tests and 16 desktop/mobile browser checks passed. ESLint passed with zero warnings. A separate clean installation with lifecycle scripts disabled succeeded. Full and production-only npm audits reported zero vulnerabilities. npm still printed package deprecation notices, including Recharts 2 and ESLint 9. The Playwright smoke suite uses preview assets and fixtures. Separate database checks used a loopback Rust server. Neither suite tests the hosted deployment.

- The previous startup list missed payment_verification_emails and discarded most row-security setup errors. Schema creation and application of table restrictions now share a transaction. The new coverage test checks all bootstrap tables. Local PostgreSQL tests began with permissive default table grants to two browser roles and verified row security plus absence of direct CRUD grants on 43 tables at creation and after restart.
- Removed hardcoded provider defaults. The web build validates public key type, and the provider clients reject redirects. The build guard was tested with synthetic anon, publishable, service-role and secret examples. The check is a configuration safeguard, not a credential verifier.
- Customer information is no longer cached as a browser profile. Legacy bearer tokens use tab storage. Signing out clears drafts and notifies other tabs. Server tests checked revocation, origin rejection, private cache directives and role-based access.
- Rust request logging uses route patterns and server-generated IDs. Database errors and payment email failures omit raw provider details in the affected logs. The Express middleware also generates IDs and disables API caching.
- Deployment settings restrict container writes and privileges. The Compose files were parsed locally. Docker runtime checks and hosted settings remain unverified. See [the rollout notes](HOSTINGER.md).
- The initial npm scan listed six high and six moderate affected packages. After replacing ExcelJS with read-excel-file and updating deepmerge-ts and effect for Prisma 6.19.3, npm audit reported zero known vulnerabilities. Prisma schema validation and client generation succeeded. CI now fails when npm audit reports findings at low severity or above. Recheck the scoped overrides when upgrading Prisma.
- The alternate Express importer reads the first XLSX sheet or CSV in a worker with a timeout and V8 heap limits. It rejects unsupported files, ambiguous headers and oversized inputs. Files must be no larger than 10 MiB, with at most 50,000 rows of data and 128 columns. Heap limits do not cap all native memory. Keep uploads restricted to authorized staff and enforce deployment resource limits. Spreadsheet regression tests cover valid inputs, invalid archives, unsafe headers, CSV formulas and exact paise conversion.
- Checked the locked Linux x86_64 normal and build dependency tree. The rsa and libsqlite3-sys entries mentioned in the December 13 lockfile review were absent from that graph. The local RustSec version comparison returned one informational maintenance notice for chrono 0.4.46. Track a supported date/time migration separately, including SQLx mappings, India time boundaries and session deadlines. This was a version comparison, not a container scan.
- These dependency results replace the earlier npm findings below. Hosted infrastructure, production data and container runtime settings remain unverified.

# Local application security review · 13 December 2026

## Scope

The deployed architecture in Dockerfile serves the React bundle and Rust API with PostgreSQL. The review covered local source, dependency reports, production builds and selected flows on a disposable PostgreSQL database. No production records, live provider accounts or public hosts were tested. This is an internal review, with no independent penetration test or compliance certification.

## Controls checked and changes

- Enumerated 101 Rust route registrations. Checked handler references to authentication and permission guards and reviewed customer ownership checks on booking, payment, cancellation and private file access. A guard inventory alone cannot prove every authorization decision correct.
- Analytics now requires analytics:view. Payment details, inventory, individual order links and CSV controls depend on the relevant permissions. The separate raw CSV endpoint checks export, customer, booking and payment permissions. It rejects excessive row counts and invalid date ranges. Both CSV paths quote cells and guard against spreadsheet formulas.
- The profile requires customer:view. Order records, proof metadata, refunds, dispatches, reservations and communications have additional permission checks. Profiles use customer IDs and explicit links. An unlinked inquiry is intentionally excluded even if its phone matches. Historical orders remain visible in the profile. Customer directory entries exclude archived customers.
- Staff uploading payment proofs need payment:verify. Private downloads check session, owner or finance permission, and the signed URL. Supabase bearer authentication now requires a confirmed email. Document verification paths are redacted in the Rust timing log. Check reverse proxy logs separately.
- Reviewed origin checks, session handling, OTP secret configuration and container settings. Startup preserves existing stock and prices for retired catalogue entries. The runtime uses a non-root user. Keep database credentials, OTP secrets and private files outside the web bundle.

## Verification

A disposable database contained two customer IDs sharing a mobile number, orders one millisecond apart across midnight IST, line items, receipts, a refund and stock. The selected order had a value of ₹100, ₹60 received and ₹10 refunded. Its balance was ₹50. The second customer's events did not appear. Queries with restricted permissions withheld finance, stock, order rows and the private timeline. Anonymous requests to the new endpoints returned 401. An authenticated administrator loaded all six tabs and opened the profile at 390 and 1380 pixels.

The report uses the current state of orders created during the chosen IST dates. It is not a historical reconstruction of status at the end of the range. Stock is current. Net credits include verified receipts less completed refunds and reversals. Authorized adjustments are excluded. Confirm historical imports and adjustments separately before using figures for accounting.

## Open findings and deployment checks

- npm audit went from 18 affected packages to 12 (6 high, 6 moderate, 0 critical). npm audit fix --dry-run proposed zero changes. The outstanding paths involve ExcelJS and Prisma tooling. See [unzipper](https://github.com/advisories/GHSA-2756-j7rr-9464), [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g), [uuid](https://github.com/advisories/GHSA-w5hq-g745-h8pq), [deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) and [effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw). The Docker runtime omits node_modules. Keep the alternate Express importer away from untrusted workbooks pending a compatible upgrade or replacement. The alternate Express API does not implement the new reporting endpoints.
- A local version comparison against RustSec advisory data flagged chrono as unmaintained and listed rsa and libsqlite3-sys in Cargo.lock. Neither rsa nor libsqlite3-sys appeared in the active local cargo tree. This comparison is preliminary. Run cargo audit against the Linux release graph in CI, track chrono maintenance and scan the built container before rollout.
- Verify actual staff role assignments and MFA in staging. Verify TLS, proxy trust, database backups, private storage access, mail delivery and session revocation using the deployment configuration. Check that external logging excludes signed links and tokens. Test cross-role denial and performance with production-sized datasets before rollout. Large reports and individual timelines currently page rows in the browser after loading the selection.
- The build, type checks, 16 Rust tests, 23 TypeScript tests and 12 desktop/mobile browser smoke tests passed. ESLint reported 12 warnings and no errors.
