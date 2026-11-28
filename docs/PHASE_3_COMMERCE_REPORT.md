# Phase 3 commerce report

- Search cache reuse is limited to 15 minutes. Invalid search response shapes fail visibly instead of becoming an empty cached result. USD comparisons require USD prices. The product detail fallback rejects a provider result for a different ID.
- Sandbox direct purchase refreshes the current product. Campaign purchase refreshes its recorded product. Both require the current in-stock USD price and merchant to match the approved terms. A changed price or seller blocks checkout before PayPal order creation.
- Cached detail and historical prices remain useful for discovery. Purchase rechecks use a separate uncached request. Direct checkout can request a fresh offer and clears its old confirmation. Campaign re-quote and substitution approval UI, per-variant identity, availability lifecycle, and authorized provider acceptance remain open.

[Channel3 API guidance](https://github.com/channel3-ai/skills/blob/main/skills/channel3-api/SKILL.md)

## Campaign quote review

Migration 010 stores immutable original and proposed offer terms plus a separate immutable owner acceptance. New snapshots capture explicit Channel3 variant dimensions and a provider offer identifier when present. The checkout requests the original selected options and compares the response, including seller, price, currency, offer ID, condition and model evidence. Refresh displays the original and current offers. The owner separately confirms the current amount. PayPal creation requires a fresh matching offer and uses the accepted quote as its stable idempotency reference. Capture rejects expired or missing campaign quote approval.

Incomplete dimensions or identifiers, older snapshots without evidence, and replacement variants fail closed. Replacement substitution and resolving a consumed quote after uncertain provider failure still need authorized operational workflows. Hosted Channel3 and PayPal acceptance remain blocked.
