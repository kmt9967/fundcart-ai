# Final deployment report

Production deployments started for this integration: none. The Vercel connector confirmed that the existing fundcart-ai project owns fundcart-ai.vercel.app. That domain is the current application, not verification of this integration branch. No production merge, migration, payment or configuration mutation was performed.

## Preview evidence

Vercel Git integration built application commit `c5cec69ed6e8e45c53e7c8c029c008eeffaa029f` as preview `dpl_FyLqQ2YQkULp51b3xiTo2pwUx3yE` and reported READY. Read-only checks returned HTTP 200 for the homepage, workspace, marketplace and moderation route. The moderation route showed the forbidden view for a guest. The preview displayed Sandbox disclosures.

[Verified preview](https://fundcart-rk859qtgl-teqprotech.vercel.app/)

These checks exercised rendering and guest access. Hosted transactions, provider behavior, migrations and rollback were not exercised.

Vercel metadata also confirms that `dpl_BAbwV5oH4Yp866LQLTpLq9PzJX9y` is the later preview at `e5a3ec78d79698b5a589b8a87f96bf3546d5f633`. That commit only adds deployment documentation to `c5cec69`. Both preview records are READY. The production alias pointed to `dpl_21mkMXbZzfryUkdq2H76uWYAY9dk` at `04a12bddf99ec36c84dea641f9c824a961e987af` during inspection. Neither historical preview contains migrations 008–009.

Vercel reported preview `dpl_4Cda9RRzzJvB6HqxMekC2TZPwYfn` at `a35624fc53308469f9a1acf8de80c90ebb201ea7` as READY. It predates migration 010. The next verified baseline preview, `dpl_49zoaVRKjVRF7ew3HCzhfNmk6XHo`, ran commit `425f3cb73e4d7531e59493f8728892b33c241e5b`. The production alias still resolved to `04a12bddf99ec36c84dea641f9c824a961e987af` during inspection.

## Release prerequisites

- Verified isolated staging database, ordered migration rehearsal through 015 and tested backup recovery. Drain prior-version creation and capture jobs and reconcile unfinished orders before switching over. A rollback requires disabling campaign order creation and capture until attempts started by the newer build have been reconciled.
- Separate test accounts including two staff authenticators, catalog credentials, PayPal Sandbox buyer and merchant, webhook credentials, an approved incident receiver and a test mail sink. See [Phase 2 acceptance setup](PHASE_2_STITCH.md#isolated-acceptance-commands).
- Complete open engineering gates in the [roadmap](MASTER_IMPLEMENTATION_ROADMAP.md) and capture authenticated staging and rollback evidence. Vercel showed only the existing FundCart project. No authorized isolated Supabase or provider credentials were available to the workspace.
- Keep live payments disabled while the [financial launch gates](FUNDRAISING_PRODUCTION_BLOCKERS.md) remain open.
