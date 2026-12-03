# TESTING.md — Testing Strategy & Execution

## Test Suites
1. **Unit Tests (`tests/unit/`)**:
   - Integer-paise financial math (`financial-math.test.ts`)
   - Booking, payment, fulfilment, reservation, and refund state machines (`state-machines.test.ts`)
   - RBAC permission checks (`permissions.test.ts`)
   - Dispatch eligibility invariants (`dispatch-eligibility.test.ts`)
   - CSV/XLSX import validation & formula-injection sanitization (`import-validation.test.ts`)
2. **Security Tests (`tests/security/`)**:
   - Anti-IDOR, unauthorized admin access, price manipulation, premature dispatch bypass attempts, malicious upload rejection.
3. **Concurrency Tests (`tests/concurrency/`)**:
   - Simultaneous last-stock booking race prevention, idempotent payment verification, reservation expiry vs payment submission.
4. **Integration & E2E Tests (`tests/integration/`, `tests/e2e/`)**:
   - Full Playwright customer-to-dispatch lifecycle in English and Hindi across mobile and desktop viewports.

## Commands
```bash
npm run test            # Run Vitest unit, security, and concurrency tests
npm run test:watch      # Watch mode
npm run test:e2e        # Run Playwright E2E suite (requires running app + DB)
npm run typecheck       # TypeScript strict check
npm run lint            # ESLint check
npm run build           # Production Next.js build
```
