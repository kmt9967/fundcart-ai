# Integration test report

| Check | Result | Evidence boundary |
| --- | --- | --- |
| Vitest | 342 passed, 3 skipped | Unit, security and embedded PostgreSQL. Includes strict previewed offer identity, PayPal order evidence and independent monitoring. The native-only overlap and two optional provider tests are excluded by configuration. |
| Native PostgreSQL 18.6 | 12 passed | Independent loopback connections applied migrations 001–015. The new suite races six campaign order creation claims and exercises owner consent, self-approval rejection, candidate mismatch, replay, and revoked-offer capture blocking. |
| Chromium | 16 passed, 5 skipped | Full loopback browser run, including pending replacement consent, keyboard confirmation after staff approval, MFA and negative authorization checks, four-width captures, selected Urdu RTL flows, image follow-up and simulated dictation. |
| TypeScript and production build | Passed | Combined branch build including staff verification and reconciliation. |
| ESLint | Passed with one pre-existing unused-import warning | Existing `AUTO_HIDE_REPORTS` warning. |
| Dependency audit | Zero findings | npm audit against the project lockfile. |
| Hosted database and payment | Blocked | No authorized isolated Supabase, PayPal Sandbox, webhook or email sink was configured. |
| External financial alerts | Unverified | The local dispatch test checks signed aggregate payloads, stable alert identifiers and failure handling. No authorized incident receiver is configured. |
| Visual acceptance | Incomplete | Purchase approval was recaptured at four widths. The fixture uses a sticky mobile action within campaign management and a checklist sourced from application state. Exact Stitch parity and comprehensive screen-reader and localization verification remain open. |

Browser reproduction in PowerShell.

```powershell
npm run build
$env:E2E_PHASE2_FIXTURE = '1'
npm run test:e2e -- --output=test-results/offer-final
```

For native database coverage, create a fresh disposable loopback PostgreSQL database named `fundcart_reservations_test`, set `FUNDCART_RESERVATION_TEST_URL` to that local database connection string, then run `npm test -- tests/security/funding-reservation.test.ts`. The suite creates fixture roles and applies every migration. Keep provider credentials out of this run.

The five browser skips were the direct PayPal Sandbox checkout, authenticated end-to-end contribution and purchase, Sandbox refund, real catalog streaming, and payment smoke test with configured credentials. See the [staging checklist](FINAL_DEPLOYMENT_REPORT.md) and [Phase 2 provider setup](PHASE_2_STITCH.md#isolated-acceptance-commands).
