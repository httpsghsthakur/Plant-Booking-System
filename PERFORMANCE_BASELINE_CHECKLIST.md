# Performance Baseline, Idle-Wake & Release Evidence Template

**Rule:** Deliver measured staging evidence, not "optimized" claims. Do not cut over if any hard gate fails.

## Environment & Build Header

| Field | Value |
| --- | --- |
| **Staging URL** | |
| **Build / Git SHA** | |
| **Frontend Host** | |
| **Backend / DB Host & Region** | |
| **Public Test Device & Network** | _e.g. Android over India 4G/5G mobile data_ |
| **Admin Test Browser & Network** | _e.g. Brave on nursery Wi-Fi_ |
| **Storefront Initial JS (gzip/br)** | _Target: ≤100 KB compressed_ |
| **Above-the-fold Images (mobile)** | _Target: ≤250 KB total_ |

---

## 1. Warm Route & API Percentiles (≥30 Runs Each)

| Test | Target | Before (p50 / p75 / p95) | After (p50 / p75 / p95) | Pass / Fail |
| --- | --- | --- | --- | --- |
| **First public visit (Home / Catalogue / Product)** | LCP ≤2.5 s at p75 (fresh cache; real product cards usable) | | | |
| **Repeat storefront clicks** | ≤300 ms at p75, ≤700 ms at p95 | | | |
| **Signed-in admin repeat navigation** | ≤300 ms shell/heading at p75; ≤1 s usable rows at p95 | | | |
| **Warm public read APIs (`/plants`, `/seasons`)** | ≤300 ms at p75, ≤600 ms at p95 (`Server-Timing: app;dur=...`) | | | |
| **Field Web Vitals (when traffic suffices)** | INP ≤200 ms, CLS ≤0.1, LCP ≤2.5 s at p75 | | | |

---

## 2. Dedicated Idle Trials (No Synthetic Keep-Alive Pings)

| Trial | Idle Duration | Catalogue Usable (Target ≤3 s) | Checkout Quote Safe & Usable (Target ≤3 s) | Blank Screen / 502/504? | Pass / Fail |
| --- | --- | --- | --- | --- | --- |
| Idle Trial 1 | ≥20 min | | | | |
| Idle Trial 2 | ≥20 min | | | | |
| Idle Trial 3 | ≥20 min | | | | |
| Extended Idle Trial | ≥2 hours | | | | |

---

## 3. Cache & Business Regression Checks

- [ ] `/assets/*` returns `Cache-Control: public, max-age=31536000, immutable`
- [ ] HTML / SPA routes return `Cache-Control: no-cache, must-revalidate`
- [ ] Public `/api/v1/plants`, `/seasons`, `/company` return `public, max-age=30, stale-while-revalidate=30`
- [ ] Private `/api/v1/bookings*`, `/admin*`, `/auth*`, `/account*` return `no-store, private`
- [ ] Logout + sign-in with another dummy account shows zero cross-account cached state
- [ ] Price change & season pause on staging immediately reflect in live checkout validation (checkout never trusts catalogue cache)
- [ ] Re-verified manual advance, partial & reversed credit, full payment, plant readiness, and single-submit handover

---

## 4. Hosting Decision & Rollback Target

- **Hosting Decision:** _Document why the chosen edge + always-ready API + DB region passed all idle and warm gates._
- **Rollback Target:** _Document previous release tag/deployment URL and DB reconciliation procedure if new bookings must be paused._
