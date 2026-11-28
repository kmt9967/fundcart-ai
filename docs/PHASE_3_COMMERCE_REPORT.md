# Phase 3 commerce report

- Search cache reuse is limited to 15 minutes. Invalid search response shapes fail visibly instead of becoming an empty cached result. USD comparisons require USD prices. The product detail fallback rejects a provider result for a different ID.
- Sandbox direct purchase refreshes the current product. Campaign purchase refreshes its recorded product. Both require the current in-stock USD price and merchant to match the approved terms. A changed price or seller blocks checkout before PayPal order creation.
- Cached detail and historical prices remain useful for discovery. Purchase rechecks use separate uncached requests. Direct and campaign checkout can request a fresh offer and clear the previous confirmation.

[Channel3 API guidance](https://github.com/channel3-ai/skills/blob/main/skills/channel3-api/SKILL.md)

## Campaign quote review

Migration 010 stores immutable original and proposed offer terms plus a separate immutable owner acceptance. New snapshots capture explicit Channel3 variant dimensions and a provider offer identifier when present. The checkout requests the original selected options and compares the response, including seller, price, currency, offer ID, condition and model evidence. Refresh displays the original and current offers. The owner separately confirms the current amount. PayPal creation requires a fresh matching offer and uses the accepted quote as its stable idempotency reference. Capture rejects expired or missing campaign quote approval.

Campaign capture now refreshes the approved offer again and validates the quote's expiry and eligibility inside the database claim. The first capture request is recorded before PayPal I/O. After a timeout, later calls read the original order and the scheduled worker can reconcile its outcome.

Older snapshots without evidence and changed variants display a specific explanation and remain blocked. Recovering a legacy offer with authoritative identity, approving a substitute, and recovering a consumed quote when no provider order is known still require engineering. Hosted Channel3 and PayPal acceptance requires authorized test services.
