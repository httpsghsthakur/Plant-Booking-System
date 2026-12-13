# Plant booking frontend

## Scope and release decision

The existing React 19, Vite, React Router and Tailwind application remains in place. The OTP and speed update adds a verified-session flag, database indexes and OTP table access controls at Rust startup. Review [OTP deployment settings](OTP_SETUP.md) before deploying. The static site in render.yaml targets the Rust service in backend/. The separate Express and Prisma service under server/ supports local testing with a different API surface. Passing the local suite does not approve a production rollout.

## Files and workflows

| Area | Main files | Change |
| --- | --- | --- |
| Layout and identity | src/index.css, src/components/CustomerLayout.tsx, AdminLayout.tsx, Modal.tsx, LanguageSwitcher.tsx | Local typography, responsive navigation, mobile access to all admin sections, keyboard focus and shared surfaces |
| Routes and data | src/App.tsx, src/components/RouteInfo.tsx, Feedback.tsx, src/context/AuthContext.tsx, src/lib/api.ts | Metadata, offline notice, server session validation, access failures, Indian currency grouping and endpoint compatibility |
| Public pages | src/pages/customer/HomePage.tsx, CataloguePages.tsx, PublicInfoPages.tsx, AuthPages.tsx, src/components/Plants.tsx | Season, alerts, search, sorting, filtering, gallery, pricing, quantity handoff, support and account entry |
| Payments and accounts | src/pages/customer/BookingCheckoutPage.tsx, BookingPaymentPage.tsx, AccountPages.tsx, src/components/BookingProgress.tsx, UpiPaymentDetailsCard.tsx, src/lib/amount.ts | Selection, details and review, tab-local quantity draft, payment summary, proof retry, status history and deadline |
| Administration | src/pages/admin/AdminDashboardPage.tsx, AdminBookingsPage.tsx, AdminPaymentsPage.tsx, AdminOperationsPages.tsx, src/components/ImportPreview.tsx | Inventory metrics, queue search, booking list controls, proof review, local CSV sample and server validation |
| Other fixes | src/pages/admin/AdminDispatchOrderPage.tsx, AdminVarietiesPage.tsx, server/src/modules/documents/document.service.ts | Safe first-lot access, load error reporting and Express receipt currency rendering |
| Verification | tests/unit/amount.test.ts, tests/e2e/booking-lifecycle.spec.ts, playwright.config.ts, scripts/inspect-ui.mjs | Integer money parsing, navigation, language persistence, access gates and public screenshot collection |

## Photography and copy

No business photos were in the repository. The orchard and three botanical images in public/ are AI-generated illustrations, labelled on screen. The studies represent walnuts generally. They are not photographs of individual varieties. Replace orchard.webp and orchard-small.webp with approved 5:2 images, update the caption, and populate catalogue imageUrl or images with approved photographs. Provide translated variety fields, contact details and company data. Configure the payment destination before booking opens. Development screenshots include demo users, prices, contacts, dates and test references. Never use them as business evidence.

## Local verification

Use Node 22 or 24 and npm. Run from the repository root.

```sh
npm ci
npm run db:generate
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright uses the built client on port 5286 unless APP_URL is set. Set CHROME_CHANNEL to chrome to use installed Chrome. Public screenshots can be repeated with node scripts/inspect-ui.mjs against the built client. Supply QA_API with the local API origin and QA_PLANT with a real detail path. The default API is localhost port 3000. Set the test API's allowed app origin to http://127.0.0.1:5188. Use an isolated development database only.

## Deployment

1. Configure the existing Rust service with the approved PostgreSQL database, authentication and storage settings. Verify its health and readiness in staging. Keep all private keys server-side. Never run the development seed against a live database.
2. Leave VITE_API_BASE_URL unset for the same-origin /api proxy used by OTP. Confirm the production app origin, session cookies, and allowed API origins agree. Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY explicitly for the approved public auth project if the existing Supabase login path is used. Only public browser configuration belongs in VITE variables.
3. Set the production hostname in public/robots.txt and public/sitemap.xml if it differs from the Render hostname. Build with npm ci followed by npm run build:web. Publish dist/client. Route /api/* to the backend before rewriting SPA routes to /index.html. Serve over HTTPS. Cache hashed assets immutably, revalidate index.html and avoid shared caching of private responses.
4. Verify OTP delivery, customer and staff login, protected redirects, stock locks, proof storage, rejection, verification, receipt access, cancellation, refunds, readiness and dispatch on Rust staging. Exercise the notebook template with known staging data. Check English and Hindi, keyboard and mobile layouts. Keep the previous static release available for rollback.

## Limits before sign-off

- The initial redesign tests used the repository's Express API with a fresh PostgreSQL database, development seed and local storage. The browser authenticated through that service's real password endpoint. A subsequent Rust run exercised customer OTP with a local TLS test mailbox. Hosted SMTP, Supabase, external messaging and S3 remain unverified.
- The Express service lacks Rust endpoints for lots, nursery locations, varieties administration, dispatch orders, analytics summary and notebook imports. Some administration screenshots show these unavailable states. Advanced saved filters are Rust-specific. The Rust booking list is limited to 100 matches. Sorting and pagination operate on the loaded rows. Refine server search to find older records.
- The customer detail response does not always include an explicit dispatch permission or refund state. The UI reports available records and separates readiness from authorisation. Historical proof uploads and verification timestamps depend on the API. Expiry is based on the server deadline and browser clock. A full 24-hour expiry sweep was not observed.
- The CSV preview flags exact repeats in its first 50 rows. The backend determines the committed rows. These are separate from notebook order grouping and duplicate rules. Express historical import and Rust historical import use different columns, so the sample includes both sets.
- English and Hindi are available for the redesigned customer flows. Some inherited customer messages, admin controls, provider errors and product content still need translation and review. Express PDF receipts use INR with standard Helvetica. Non-Latin PDF text still requires a suitable embedded font.
- No production Lighthouse or real-user Web Vitals, WCAG certification, or numeric design score is claimed. Inspect public share previews with the target crawler because page metadata is client rendered. Recheck every privileged action and the remaining permission combinations on staging.

## Verification on 13 December 2026

- Production build, TypeScript and git diff whitespace checks passed. ESLint reported 13 warnings and zero errors. All 21 unit tests across six files passed. All eight desktop and mobile Chromium smoke tests passed against Vite preview. These cover public pages and unauthenticated redirects. Backend connection warnings during that separate preview run were expected.
- With an isolated Express and PostgreSQL instance, registration and password sessions were exercised through the API. The browser flow reserved 25 plants, submitted a test PDF and completed manual advance verification. A separate historical CSV run processed one row. An initial receipt failure exposed a Helvetica encoding error for the rupee symbol after payment processing. The Express PDF now uses INR and the fresh run succeeded. No live payments were made.
- The public inspection script reported no page-width overflow at 320, 375, 390, 430, 768, 1024, 1280, 1440 or 1920 pixels. [Compare 33 desktop and mobile screenshot pairs](screenshots/README.md).
- One unthrottled desktop Chromium home page observation recorded LCP of 3.296 seconds and a sum of non-input layout shifts of 0.096. LCP exceeded 2.5 seconds. This is a local diagnostic. Measure again on staging with mobile throttling and collect INP separately. Vite reported 42.81 kB gzip for the entry JavaScript and 83.85 kB gzip for the React vendor chunk, excluding other assets.

## Mobile navigation and loading update

- The bottom tabs in src/components/MobileNav.tsx remain mounted while customer or admin route code loads. Pages use the phone safe area, and checkout controls sit above the tabs. The web manifest now includes 192 px and 512 px application icons.
- src/lib/navigation.ts starts public reads and likely route downloads early. src/lib/api.ts shares matching pending reads, keeps public snapshots in memory, and excludes authenticated results from the cache. Booking totals and payment instructions use live requests. The account page no longer waits for season metadata to render the booking list.
- backend/src/routes/admin.rs reads 21 dashboard counters in one PostgreSQL statement. The dashboard still has separate requests for other widgets and authorization. The startup indexes in backend/src/db_init.rs should be scheduled with care on large databases because initial creation can block writes.
- In one local Chromium run at 390 px, the homepage LCP was 2.54 seconds. Tapping Plants to seeing the search field took 60 ms. One catalogue request served both views. The isolated Rust database had no stock, so this measures navigation performance only. The catalogue had no horizontal overflow at 320, 375, 390, 430, 768 and 1280 px. See [mobile screenshots](screenshots/README.md).
- Local TLS SMTP and PostgreSQL tests covered successful registration and login, session persistence, invalid codes, replay rejection, concurrent verification, resends, limits, simulated expiry and a refused delivery. The isolated test binary trusted a temporary local CA and listened on loopback. The production build has no such trust override. Verify provider delivery, deployed proxy headers, large-catalogue performance and real Android keyboard behavior on staging.
