# FundCart engineering roadmap

The integration branch starts at Phase 2 commit 1f370e8. It preserves draft PR #1 and draft PR #2 and keeps production main separate. The Vercel project owns fundcart-ai.vercel.app. Existing production and preview deployments are outside the acceptance evidence for this branch.

| Phase | Implemented and verified locally | Engineering work remaining | Hosted or external gate |
| --- | --- | --- | --- |
| 1 | Existing deterministic shopping ranking, authorization, privacy and moderation remain in the stack. The local suite covers the intent catalog and payment security regressions. | Provider-backed intent quality and operational hardening remain open. | Isolated catalog, AI and account setup for acceptance. |
| 2 | 15 screen families with earlier reference comparisons. Local isolated-browser ownership, named history, snapshot display and bundle journeys. | Exact Stitch parity and refreshed acceptance of affected voice surfaces remain open. See the [screen matrix](PHASE_2_STITCH.md#current-status). | Hosted account isolation, external checkout and email. |
| 3 | Channel3 search and detail retrieval with same-variant quote review. Campaign purchase refreshes the exact offer immediately before capture. | Explicit substitution approval, legacy snapshot recovery, and operational recovery for an accepted quote without a known PayPal order remain open. | Authorized catalog credentials and a seeded commerce integration fixture. |
| 4 | Atomic reservations and settlement, durable single capture claims, staff TOTP on moderation and reconciliation, two-person approval for scheduled provider readback, and a signed financial alert queue. | Hosted MFA and recovery drill, broader financial approval policies, independent missed-schedule detection, and staffed alert response remain open. | Isolated database, PayPal Sandbox, webhook, alert receiver and receipt sink. Real-money gates are separate. |
| 5 | Local-only dictation, signed-in photo-to-search suggestions and owner-scoped opt-in preferences (migration 009). | Repeated photo focus keeps a resized image in page memory until cleared. Provider retention review and physical microphone testing remain open. | Compatible browser, microphone permission and installed device language recognition. Authorized visual model credentials and provider retention review for photo acceptance. |

## Release decision

The integration branch requires a rehearsal of migrations 001–013 in isolated staging, backup recovery and a rollback drill before promotion. Main auto-deploys. The existing [financial launch gates](FUNDRAISING_PRODUCTION_BLOCKERS.md) remain open.
