# Phase 4 security report

Payment mode remains PayPal Sandbox. Migration 008 adds a private reservation ledger keyed by local payment order UUID. The browser capture path and approved-order webhook reserve against verified totals and held capacity before calling PayPal. The database locks the campaign and commits the hold before provider I/O. Disabled overfunding enforces the goal as the ceiling. Existing explicit campaign overfunding policy still applies.

Reconciliation settles verified captures in the same transaction as the contribution insert, order update, reservation transition, goal status and audit event. Same-capture deliveries are idempotent. Declined, failed, denied or voided orders release their reservation when the provider state is verified. Wall-clock expiry blocks another capture attempt and retains capacity under uncertainty. Delayed completion with a retained hold can settle. A conflicting capture ID, mismatched amount or currency, or unreserved capture creates a deduplicated review event and does not credit the campaign. Existing migration 006 reconciles verified refunds and reversals.

The authenticated keepalive cron claims bounded batches and only polls provider state. It cannot initiate capture. The repository's configured cron runs daily. Confirm webhook delivery and set a suitable reconciliation interval in the authorized environment. Alert on aged holds and REVIEW_REQUIRED orders, inspect by order and capture IDs, and reconcile with PayPal using the existing [incident runbook](INCIDENT_RESPONSE_RUNBOOK.md). Retain reservations while provider state remains uncertain. Do not clear or alter credits manually to recover capacity.

## Database and rollout

The native PostgreSQL suite uses a disposable loopback database and independent connections. It covers ten competing orders, same-account competition, a transaction blocked on the campaign lock, repeated or out-of-order reconciliation, timeout with late capture, partial and full refunds, cancellation, audit rollback and access grants. The browser authorization suite separately checks ownership before provider contact. Provider replay, process termination during a real capture, and hosted acceptance remain open.

Rehearse migrating 001–009 in isolated staging. Before a production update, drain old-version in-flight capture workers and review pre-migration unfinished orders. New code requires migration 008. Any pre-migration capture with no settled contribution and no reservation goes to review. Restore or operate with capture disabled if rolling back the app to an older build that lacks the reservation guard. Staff MFA, dual approval, financial operational sign-off and externally authorized tests remain open.

[PayPal order states](https://developer.paypal.com/api/orders/v2/definitions/order_status/)

## Operational alerts and approvals

The authenticated reconciliation job now emits security alerts for expired holds, failed polls, failed discrepancy counts and REVIEW_REQUIRED orders. Alert details use aggregate counts. Provider capture and reservation semantics remain unchanged. Migration 010 limits campaign quote acceptance to the funded owner, current snapshot and expiry. Only one accepted quote per campaign is allowed. Production alert routing, staff MFA, dual-control overrides, and manual recovery controls remain open. There is no override that releases an uncertain hold.
