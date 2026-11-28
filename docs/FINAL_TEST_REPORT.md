# Integration test report

| Check | Result | Evidence boundary |
| --- | --- | --- |
| Vitest | 337 passed, 3 skipped | Unit, security and embedded PostgreSQL. The native-only overlap and two optional provider tests are excluded by configuration. |
| Native PostgreSQL 18.6 | 11 passed | Independent loopback connections applied migrations 001–013. In addition to prior funding coverage, tests exercise concurrent single capture claims, a scheduled purchase readback, two-staff authorization and replay rejection, and alert deduplication and acknowledgment. |
| Chromium | 16 passed, 5 skipped | Full loopback browser run, including MFA enrollment and negative authorization checks, responsive layouts, wizard, receipt ownership, privacy, image follow-up and simulated dictation. |
| TypeScript and production build | Passed | Combined branch build including staff verification and reconciliation. |
| ESLint | Passed with one pre-existing unused-import warning | Existing `AUTO_HIDE_REPORTS` warning. |
| Dependency audit | Zero findings | npm audit against the project lockfile. |
| Hosted database and payment | Blocked | No authorized isolated Supabase, PayPal Sandbox, webhook or email sink was configured. |
| External financial alerts | Unverified | The local dispatch test checks signed aggregate payloads, stable alert identifiers and failure handling. No authorized incident receiver is configured. |
| Visual acceptance | Incomplete | Phase 2 Stitch captures are retained. Responsive browser regressions pass. Purchase-review captures were refreshed at four widths. Some controls and layouts still differ from Stitch. |

Browser reproduction in PowerShell.

```powershell
npm run build
$env:E2E_PHASE2_FIXTURE = '1'
npm run test:e2e -- --output=test-results/release-verified
```

For native database coverage, create a fresh disposable loopback PostgreSQL database named `fundcart_reservations_test`, set `FUNDCART_RESERVATION_TEST_URL` to that local database connection string, then run `npm test -- tests/security/funding-reservation.test.ts`. The suite creates fixture roles and applies every migration. Keep provider credentials out of this run.

The five browser skips were the direct PayPal Sandbox checkout, authenticated end-to-end contribution and purchase, Sandbox refund, real catalog streaming, and payment smoke test with configured credentials. See the [staging checklist](FINAL_DEPLOYMENT_REPORT.md) and [Phase 2 provider setup](PHASE_2_STITCH.md#isolated-acceptance-commands).
