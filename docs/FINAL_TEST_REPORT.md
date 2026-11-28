# Integration test report

| Check | Result | Evidence boundary |
| --- | --- | --- |
| Vitest | 328 passed, 3 skipped | Unit, security, and embedded PostgreSQL in one run. The extra skip is the native-only transaction overlap check. |
| Native PostgreSQL 18.6 | 6 passed | Independent loopback connections applied migrations 001–009. Covered ten concurrent orders per case, deliberate overlap, timeout, duplicate and late capture, refund, audit rollback, and preference constraints. The initial native run passed assertions but its teardown hit a Windows temporary-directory lock. A second run passed and shut down cleanly. |
| Chromium | 15 passed, 2 skipped | Loopback fixture. Covers ownership, four widths, wizard, receipts and persistence. Voice is simulated; the image UI uses a mocked Gemini response. The image endpoint rejects anonymous callers and unsupported content types. |
| TypeScript and production build | Passed | Combined branch build with the image route. |
| ESLint | Passed with one pre-existing unused-import warning | Retried after Playwright recreated its output folder. |
| Dependency audit | Zero findings | npm audit against the project lockfile. |
| Hosted database and payment | Blocked | No authorized isolated Supabase, PayPal Sandbox, webhook or email sink was configured. |
| Visual acceptance | Incomplete | Phase 2 Stitch captures are retained. Responsive browser regressions pass. The new voice/photo controls still need Stitch acceptance. |

Browser reproduction in PowerShell.

```powershell
npm run build
$env:E2E_PHASE2_FIXTURE = '1'
npm run test:e2e -- tests/e2e/phase-two.spec.ts tests/e2e/smoke.spec.ts
```

For native database coverage, create a fresh disposable loopback PostgreSQL database named `fundcart_reservations_test`, set `FUNDCART_RESERVATION_TEST_URL` to that local database connection string, then run `npm test -- tests/security/funding-reservation.test.ts`. The suite creates fixture roles and applies every migration. Keep provider credentials out of this run.

The browser fixture skips the real catalog streaming test and the configured-payment smoke test. See the [staging checklist](FINAL_DEPLOYMENT_REPORT.md) and [Phase 2 provider setup](PHASE_2_STITCH.md#isolated-acceptance-commands).
