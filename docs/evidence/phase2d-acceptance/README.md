# Independent Phase 2D acceptance

**Approve promotion of Phase 2D.** No new onboarding blocker was established. Retain a focused mobile check for bluff availability after resume. This recommendation covers the extended profile and does not clear the known standard funding limit. [Reproduction](REPRODUCE.md)

Reviewed clean checkpoint `d9be4309e42865afc147d9539c5cfa8eac35cde9` on `integration/phase-2d-acceptance`. Changes here are browser tests and evidence only. No Phase 2E code, deployment or branch integration. The port placeholder was unresolved so all servers used loopback 19284 sequentially.

## Local evidence

[Suite output](local.txt) covers 4 Rust math tests, 17 LiteSVM tests against a fresh v0 SBF build, 25 SDK tests with 221 assertions and 2 frontend history tests with 7 assertions. All 48 passed. Production TypeScript and Vite build passed with a large JS chunk warning (375.61 kB gzip). The bigint dependency used its JS fallback in tests.

Both Vite suites passed at 1440×900, 1280×720, 390×844 and 360×740. Onboarding uses the real lesson before switching to injected presentation fixtures. Those fixtures cover navigation, ordinary hidden folds and settlement retry UI. They cannot establish chain state.

The separate production test served dist without a backend. [Desktop](desktop.json) and [mobile](mobile.json) each made 12 GET requests including Google Fonts. Zero sponsorship, API, RPC, WebSocket or transaction requests, zero gameplay controllers observed with a table. The request guard records and blocks disallowed traffic. The lesson needs no gameplay network access but loads external fonts.

All three lobby buttons selected independently. Starting practice after Live selected, we played LONG on desktop and SHORT on mobile, toggled 1000× → 50× → 1000×, checked +60% versus +3% and the corresponding price movement, then completed the core lesson. Mobile also completed the optional Scan path. Completion selected Guided Ghost and waited for a separate Play action. [Desktop risk](desktop-risk.webp) · [Mobile optional lesson](mobile-optional.webp)

## Standalone Devnet runs

Chromium with touch support, desktop 1440×900 and phone viewport 390×844. Live mobile steps used taps in the same browser context to retain the funded session. No physical phone or wallet extension. The frame observer reads committed React state and the controller mode, checks chart data attributes and PnL text against each visible position, and records market sequence changes. It does not inspect canvas pixels or prove every intermediate chain tick rendered.

[Guided browser data](guided.json) · [Guided L1 proof](guided.json.proof.json) · [Bluff](live-bluff.webp) · [Away](live-away.webp) · [Missed result](live-failure.webp)

The first hand followed all six scripted stages. On the mobile rematch we opened help, stayed, left with the clock running, verified Play was absent, and resumed. The SDK recorded bluff_ready and completed without awaiting_fold. The harness timed out awaiting an enabled button after resume. The receipt was already visible with the final-five-seconds instruction. This leaves the duration of the actionable mobile window unverified. The revised test waits for the closed window on an intentional miss. We did not repeat the guided spend. For this row only, the verifier found the settlement from the vault history and checked the terminal snapshot instead of a saved browser receipt link. The first browser had closed, so the competitive sequence used a second session.

[Competitive browser data](competitive.json) · [Competitive L1 proof](competitive.json.proof.json) · [Phone Scan](fold-scan.webp) · [Fold](fold-receipt.webp) · [Live Scan](compete-scan.webp) · [Counter-Flip](compete-receipt.webp) · [Outage](delayed.webp) · [Recovery](recover-receipt.webp) · [Lobby](return.webp)

| Entry | SDK mode | Ready in seconds | Outcome | Net chips | A / B after | Devnet slot |
|---|---|---:|---|---:|---|---:|
| Play after lesson | guided_ghost | 12.913 | GhostPot | +15 | 2015 / 1985 | [533945753](https://solscan.io/tx/46MksYcqa9q2nzPpSVywXfjiaH7xHBw6KFrmARRHZzQmzeiwrcTz1rajzK6EzPseUzR7CCE62KNqRCv76s2muTuQ?cluster=devnet) |
| Rematch | guided_ghost | 5.855 | ExposedGhost | -10 | 2005 / 1995 | [533945968](https://solscan.io/tx/4tYfCgsmD3BFvWtgi6SVTWLE39EMzabM1bKKo9Z4AjAHgGT1d3MMuFtfni62mDARUxHkxw9YsuiQfrLyYWwgvkpd?cluster=devnet) |
| Play after lesson | turbo | 36.576 | GhostPot | -15 | 1985 / 2015 | [533946553](https://solscan.io/tx/33Mt766yTW3KTzS5TMd3WRujL65c6PhyZw8YK3gb77GQc21jERw5wASfTo2NKwwd5b7RBZ4XWxjQY4JgWgMVM37?cluster=devnet) |
| Rematch | live | 26.925 | CounterFlipTrap | +30 | 2015 / 1985 | [533946871](https://solscan.io/tx/Sqsx2ss5r5kQAtTDnycLCGQ3438AtV3H1Tf5WFwfaZq7go9jRJrXsZMEMPXRxshjZeYSn8jhr7FeKfaGn1JFZ3T?cluster=devnet) |
| Lobby after Live | turbo | 19.895 | StandardPnlWin | +10 | 2025 / 1975 | [533947156](https://solscan.io/tx/4fQtzQDjr3ve1D66tQhPZPaJtPwHZ39wspCWguMY8vkdbPCJivNx3Sh6yeZcrey3HgNoj6okPR3VVcGs7q5fiteu?cluster=devnet) |

Ready measures Play or Rematch to enabled Seal, including network time. The 5.855 s value is from the runner log before the timeout. The long competitive waits deserve follow-up. These five observations cannot isolate the cause. Each session funded once, reused the same token accounts across distinct tables and began at 2,000 chips per seat. The competitive session retained its balance after returning to the lobby, starting Turbo and finally returning again.

All five confirmed transactions had one SettlePayoutsL1 instruction each. The verifier derived table and vault addresses, decoded program-owned accounts, checked mode flags and disclosure, and compared deposits, payouts and token movements. Proof arrays show seat A, seat B and vault in millionths. All totals stayed at 4,000 chips with zero left in the vault. The four saved receipt links reported magic_action. The missed hand settled without manual intervention. Sponsor debits were 0.75117315 SOL each including 5,000 lamports fee per funding transaction, **1.50234630 Devnet SOL** total. Health readings went from 14.1255 to 12.6231 SOL. This measures sponsor outflow including transfers and rent, not fees alone.

* Guided and Turbo used replay. The live table had replay off and 19 sequence observations from $55.47369799 to $55.43368107. These are game samples, with repeated prices, not independent validation of the upstream oracle. Both competitive Scans disclosed direction with leverage masked. The mobile Turbo fold hid the player and revealed the winning Ghost. L1 sides were [0, 1], reversing the first Guided fold [1, 0].
* The Live Counter-Flip was classified trapped. Scan detection was 852 ms after the second-resolution chain timestamp. The browser reported notification and actionable state 5 ms later, an estimated 2,143 ms usable window, automated submission after 188 ms and confirmation another 639 ms later. The local intervals have finer precision than the chain timestamp.
* The browser injected 67 TEE 503 responses over 21.435 s through expiry. The UI showed delayed settlement with no enabled dock actions. After restoring access the recovery click succeeded and a single receipt appeared. This tested reconciliation with automatic settlement, not a failed L1 payout.
* Zero unexpected console errors, popups, dialogs or uncaught page errors. The 67 expected console errors matched the injected count. Across 7,764 sampled live frames we recorded zero mismatches and one receipt mount per table. No horizontal document overflow was observed at tested production sizes.

## Existing Phase 2E issues

Standard session exhaustion remains outside this extended-profile run. Preparation timings above do not measure the short initial sealing window. Chart scaling is separate from price agreement. Transitional guidance can still conflict, and normal viewport checks do not clear desktop zoom overflow. None of these assigned issues is treated as fixed. The missed mobile actionability observation warrants a timed replay before claiming a reliable post-resume bluff window. The test cannot distinguish a late rebound from a control that never enabled.
