# Production readiness checklist

**Decision: NO-GO for real-money fundraising or a production payment rollout.**

- [x] Active scope remains PayPal Sandbox with no new live payment path.
- [x] Local negative tests cover selected capture ownership, approval, webhook retry, privacy and data boundaries.
- [x] Migrations 001–013 apply in disposable local PostgreSQL. Tests cover fresh quote acceptance, single capture claims, dual readback approval and alert acknowledgment.
- [ ] Apply migrations 001–013 in an isolated staging Supabase project, verify service role permissions, and exercise signed PayPal Sandbox checkout, captures, multiple partial refunds and reversals.
- [ ] Run hosted concurrent Sandbox capture and reconciliation with migration 008. Rehearse draining old workers, resolving previous pending orders and handling quarantined captures.
- [ ] Exercise hosted staff TOTP enrollment, verification, expiry and recovery with separate staff accounts. Complete substitution approval, legacy offer recovery and escalation for checkout creation without a known provider order.
- [ ] Complete provider, legal, custody, settlement, jurisdiction and merchant requirements in [production blockers](FUNDRAISING_PRODUCTION_BLOCKERS.md).
- [ ] Verify desktop, mobile, Urdu RTL, and screen-reader behavior for the complete fundraising and moderation journeys on approved Stitch screens.
- [ ] Connect the approved incident receiver, monitor missed scheduled runs independently, and exercise alert delivery, acknowledgment, incident escalation and rollback with operations and security.
- [ ] Verify backups and authorization for any production migration. Deploy the website only after staging and the integration release gates pass. Payment configuration changes retain separate authorization requirements.
