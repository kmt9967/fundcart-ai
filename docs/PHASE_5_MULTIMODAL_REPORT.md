# Phase 5 multimodal report

The workspace adds optional browser dictation to starting and refining a shopping request. FundCart requests on-device processing and copies recognized text into the existing editable field. Users submit through the same validated request flow. Typing stays available when recognition fails or is missing. FundCart sends no audio to its backend. The document permissions policy allows the same origin to request microphone permission. Browser permission still applies.

English, Urdu, Spanish and French UI copy is present. The Chromium test supplies a simulated browser recognizer and verifies that dictating does not submit a request. Physical microphone and language-pack availability need real-device acceptance. Signed-in users can request Gemini search suggestions using a JPEG, PNG or WebP file. The browser resizes and re-encodes the image to JPEG. The endpoint requires an account, applies shared limits, bounds the body, checks JPEG markers, and does not store the image. Provider processing and retention remain subject to the configured Gemini account. The suggestion is editable and never submits a catalog request automatically. The browser test mocks the suggestion response and separately tests real endpoint authorization and content-type rejection.

Migration 009 adds owner-scoped settings for opt-in status, currency, budget, brands and categories. The user may save, load, opt out, delete or explicitly add their settings to the editable request. Settings are never inserted into a request automatically. The integration re-runs the loopback image and dictation coverage. Real Gemini analysis, catalog matching from a real image result, provider retention and physical microphone/language checks remain open.

[Web Speech specification](https://wicg.github.io/speech-api/)

## Photo follow-up

The workspace can request another suggestion from the same resized photo with a short visible-detail prompt. The photo remains in page memory until cleared, replaced or the page is closed. Each request requires explicit user interaction. Private or blocked focus text is rejected. The result remains an editable catalog-search suggestion. Staging Gemini and physical microphone acceptance remain open.

Google's published Gemini API terms distinguish paid and unpaid data handling. Unpaid requests can be used for product improvement and human review. The paid terms exclude that use for image requests and allow limited safety and legal logging. FundCart's configured account, billing classification, and provider-side retention remain unverified. [Gemini API terms](https://ai.google.dev/gemini-api/terms)
