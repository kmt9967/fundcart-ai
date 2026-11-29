# FundCart engineering roadmap

The integration branch starts at Phase 2 commit 1f370e8. It preserves draft PR #1 and draft PR #2 and keeps production main separate. The Vercel project owns fundcart-ai.vercel.app. Existing production and preview deployments are outside the acceptance evidence for this branch.

| Phase | Implemented and verified locally | Engineering work remaining | Hosted or external gate |
| --- | --- | --- | --- |
| 1 | Existing deterministic shopping ranking, authorization, privacy and moderation remain in the stack. The local suite covers the intent catalog and payment security regressions. | Provider-backed intent quality and operational hardening remain open. | Isolated catalog, AI and account setup for acceptance. |
| 2 | 15 screen families with earlier reference comparisons. Local isolated-browser ownership, named history, snapshot display and bundle journeys. | Exact Stitch parity and refreshed acceptance of affected voice surfaces remain open. See the [screen matrix](PHASE_2_STITCH.md#current-status). | Hosted account isolation, external checkout and email. |
| 3 | Explicit supported replacement review, legacy recovery when exact historical identity can be verified, and guarded recovery for new campaign purchase orders with missing PayPal IDs. | Replacement across different models needs campaign-specific suitability evidence. Older unidentified attempts, direct purchases and contribution order creation lack a durable recovery route. | Authorized catalog credentials, independently enrolled staff and PayPal Sandbox merchant evidence. |
| 4 | Atomic reservations, durable captures, staff TOTP, two-person readback, substitution and order-link decisions, and authenticated health checks for missed runs and alert delivery. | Policies for manual corrections and sensitive administrative changes, independent monitor wiring, incident response and MFA recovery drills. | Isolated database, PayPal Sandbox, webhook, incident monitor, approved alert receiver and receipt sink. Real-money gates are separate. |
| 5 | Local-only dictation, signed-in photo-to-search suggestions and owner-scoped opt-in preferences (migration 009). | Repeated photo focus keeps a resized image in page memory until cleared. Provider retention review and physical microphone testing remain open. | Compatible browser, microphone permission and installed device language recognition. Authorized visual model credentials and provider retention review for photo acceptance. |

## Release decision

The integration branch requires a rehearsal of migrations 001–015 in isolated staging, backup recovery and a rollback drill before promotion. Main auto-deploys. The existing [financial launch gates](FUNDRAISING_PRODUCTION_BLOCKERS.md) remain open.
