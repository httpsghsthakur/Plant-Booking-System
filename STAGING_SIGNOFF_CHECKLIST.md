# Staging Sign-Off & Launch Blocker Checklist

**Current Decision:** Public bookings remain **CLOSED / PAUSED** until all launch blockers below are executed against isolated staging with dummy data and recorded as **PASS**.

## Test Run Log Header

| Field | Value |
| --- | --- |
| **Date** | _YYYY-MM-DD_ |
| **Build / Commit** | _git SHA_ |
| **Staging URL / DB** | _isolated staging_ |
| **Tester(s)** | _names & roles_ |

---

## 1. Launch Blockers (Must All Pass)

| # | Check | Pass Condition | Expected Result | Actual Result | Pass / Fail |
| --- | --- | --- | --- | --- | --- |
| 1 | **Manual payment review** | QR/UPI/bank receipt creates a review item only. Permitted staff matches account credit & acknowledges amount. Below 10% verified stays unconfirmed; ≥10% confirms. Customer, ledger, and dashboard show same net credit. |  |  |  |
| 2 | **Payment exceptions** | Two reviewers or double-click on one transfer creates only one credit. Rejection gives a reason without credit. Reversing a verified advance recalculates status (`Payment reversed / needs review`) & balance (`₹0` credited) everywhere. Late credit cannot reserve stock already allocated elsewhere. |  |  |  |
| 3 | **Stock and holds** | Two users competing for the last 10 plants cannot both reserve them. A 24-hour expired unpaid hold (`AWAITING_ADVANCE`) releases `reserved_qty` once. Physical, QC-approved, reserved, and allocated counts reconcile. Future inventory has its own label (`Bookable for Later`) and is not shown as ready today. |  |  |  |
| 4 | **Release and handover** | Missing full payment, missing ready/QC plants, or missing dispatch/pickup authorization each block release. When all 3 pass, record exact lot and quantity; repeated submit creates one handover and deducts inventory once. |  |  |  |
| 5 | **Cancellations and refunds** | Approval changes request status to `APPROVED`, not `Paid out`. Only recording actual payout sets `COMPLETED` (`Paid out`). Original payment, payout reference, and reason remain traceable. |  |  |  |
| 6 | **Staff access and privacy** | Separate test accounts for booking, payments, and dispatch. Only designated role can verify or reverse money. Staff MFA enforced. Payment account changes require fresh auth and write masked audit record. Proofs are hidden from unrelated customers/staff. |  |  |  |
| 7 | **Backups and recovery** | Restore DB and a sample payment-proof file into staging from an independent backup. Verify booking totals, payment ledger, stock, and links. Record RPO (data loss), RTO (time to recover), and authorized restorer. |  |  |  |
| 8 | **Hosting and responsiveness** | Cold-start checkout on Android over mobile data: catalogue usable within 3s, no blank wake-up screen, repeat admin navigation within 1s. Slow/failed save shows clear status and safe retry. |  |  |  |

---

## 2. One Nursery Shift Rehearsal

1. **Start of day**: Dashboard shows expiring holds, proofs to verify, balances due, QC pending, and pickups ready; each tile opens the exact filtered queue.
2. **Taking a phone order**: Staff selects `Select customer` (none preselected) or adds a new customer, sees available stock, price, 10% advance, and IST hold expiry before `Reserve & Create`.
3. **Preparing orders**: Inventory staff receives/inspects lots; booking/dispatch staff assigns lot from a location and marks QC ready; dispatch prints one pick list with variety, lot ID, and quantity; handover record uses the same values.
4. **End of day**: Reconcile verified UPI/bank credits, reversals, and refunds against the ledger; review held/dispatched quantities against lot movements; follow up on unresolved items by owner.

---

## 3. Release Sequence

1. **Staging**: Isolated DB, dummy accounts, test notification channel, all checks above recorded as PASS.
2. **Staff rehearsal**: One worker takes a phone order, another verifies payment and prepares pickup using only the site; fix any workflow friction/blockers.
3. **Limited opening**: Open a small stock allocation first; reconcile money and stock at end of day 1. Pause immediately if balances disagree, a gate is bypassed, inventory goes negative, or recovery fails.
4. **Storefront polish**: Verify real nursery photos, consistent variety names/canonical URLs, clear EN/HI wording, and mobile layout (`catalogue → advance instructions → proof upload → booking status`) with Paid, Ready, and Dispatched kept separate.
