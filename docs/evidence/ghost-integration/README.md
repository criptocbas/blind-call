# Ghost on Phase 2C

Local production staging, 16 December 2026. The integration branch starts at merge `f0b4a57` with parents `92fa939` and `6eabd4f` and base `2bb6659`. The game used Solana Devnet and the MagicBlock private executor. No public deployment, program change, SDK change or branch push.

[Watch two real hands with game audio](desktop.mp4) · [Downloaded Ghost Pot PNG](receipt.png) · [First settlement on Solscan](https://solscan.io/tx/4QTA3T8HTXMxH5Fm7DLReoNNV9ieToFQyWHfXJ6mQLxfEpaouvRPRjenzM6QwmhfMQZeJLNevay6T3MwrfUpcNyV?cluster=devnet)

The movie covers the opening Guided Ghost and Turbo hands of the first desktop run. Chromium recorded the canvas and UI. A MediaRecorder captured the application's Web Audio bus, including rests. The AAC track is aligned to the opening deal, with no added sound. The player chose Live Pyth for a rematch before saving the guided receipt. Its +15 chips match the change from 2,000 to 2,015, and the PNG retains the scripted disclosure and transaction reference.

| Moment | Desktop 1440×900 | Mobile 390×844 |
| --- | --- | --- |
| Landing | [Desktop](desktop-landing.webp) | [Mobile](mobile-landing.webp) |
| Locked seal | [Desktop](desktop-seal.webp) | [Mobile](mobile-seal.webp) |
| Wick | [Desktop](desktop-ghost.webp) | [Mobile](mobile-ghost.webp) |
| Recovery | [Desktop](desktop-bluff.webp) | [Mobile](mobile-bluff.webp) |
| Ghost Pot | [Desktop](desktop-result-0.webp) | [Mobile](mobile-result-0.webp) |
| Scan | [Desktop](desktop-turbo-scan.webp) | [Mobile](mobile-live-scan.webp) |
| Counter-Flip | [Desktop](desktop-live-flip.webp) | [Mobile](mobile-live-flip.webp) |
| Competitive result | [Desktop](desktop-result-2.webp) | [Mobile](mobile-result-2.webp) |

## First integrated browser runs

The [desktop log](desktop.json) and [touch-emulated mobile log](mobile.json) cover five guided victories, three Live Pyth and two Turbo hands. Each session sponsored once. Eight warm rematches succeeded. All five guided hands went through all six stages. No page exceptions, dialogs or popups were observed. One mobile console error was counted without its text. The localhost server received SIGTERM during the mobile session. Its cause and any connection to the console error remain unconfirmed. The already funded game continued to settle.

The [desktop L1 checks](desktop-l1.json) and [mobile L1 checks](mobile-l1.json) independently queried each receipt's Devnet transaction, verified successful SettlePayoutsL1 logs, and compared pre/post SPL token balances with controller proofs. All ten cleared automatically. Both seats together retained 4,000 demo chips with zero remaining in each table vault. Net equals payout A minus deposit A, checked against the running wallet balance. No live fallback was needed.

| Metric | Desktop | Touch emulation |
| --- | ---: | ---: |
| Load through visible Play | 397 ms | 425 ms |
| Play to enabled Seal | 5,940 ms | 6,024 ms |
| Warm preparation range | 3,867–4,369 ms | 3,857–5,887 ms |
| Active animation frame samples | 4,512 | 7,208 |
| Per-hand p95 frame interval | 16.8–33.4 ms | 16.7–16.8 ms |
| Frames over 50 ms | 4 | 0 |
| SDK sync passes / discrepancies | 128 / 0 | 196 / 1 |
| Rendered frame mismatches | 0 | 0 |

Timings include Playwright actionability waits. The desktop run had video capture enabled. Frame samples check displayed price against the canvas input, presence of entry and liquidation, and agreement between Ghost PnL, liquidation state and the side-specific boundary. The SDK checks exact fixed-point PnL. The visual-only Pyth stream is disabled. The canvas redraws at commit and only keeps animating while the scale converges.

An initial 5 px desktop overshoot during the poster entrance set a sticky overflow flag across that session. Constraining the artwork to the room removed it in a production landing recheck at both widths. Reduced-motion mobile landing had zero active animations. The first runs accumulated 0.367 and 0.615 respectively in raw layout-shift scores across multiple hand transitions. These are whole-session sums excluding recent input, not windowed CLS. Inserting the Ghost and Scan prompts still resizes the chart. Physical mobile hardware and screen reader navigation were not tested.

## Counter-Flip measurement

The SDK samples detection at atomic fetch. The UI adds the first animation frame with a visible banner and the first frame with Flip enabled. Usable time is the interval from that actionable frame to the earlier of the SDK window deadline and hand expiry. This is a browser estimate. Solana Clock records whole seconds multiplied by 1,000. The program accepts a difference of up to and including three seconds. A transaction can qualify beyond the nominal browser deadline. Only the confirmed seat determines classification. Local measurements below are in milliseconds. Inputs are automated, with a requested 240 ms pause, not human reaction measurements.

| Hand | Chain stamp to detection | Detection to banner | Usable estimate | Actionable to submit | Submit to confirm | Classification |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| desktop 2 turbo | 1289 | 17 | 1694 | 1855 | 180 | trapped |
| desktop 3 live | 1044 | 12 | 1944 | 2388 | 160 | trapped |
| mobile 3 live | 1392 | 23 | 1585 | 349 | 571 | trapped |
| mobile 4 turbo | 1665 | 15 | 1320 | 368 | 344 | trapped |
| mobile 6 live | 907 | 22 | 2071 | 366 | 330 | trapped |

The first desktop Flip button scaled continuously during the alarm, delaying Playwright's stable-target check. The heartbeat now animates a decorative outline so the actual button stays stationary. Subsequent mobile inputs reached submission in 349–368 ms from the first enabled frame. Guided scans after liquidation have no actionable window. A confirmed Counter-Flip can still lose a hand.

## Retest and open items for Neon

* **Standard session capacity.** Desktop hand five failed during setup with transaction simulation error 0x1 after four automatic payouts. Both token accounts still had ample demo chips. Investigate SOL headroom, intermediate rent and transaction logs before promising five hands per standard session. No exact cause was established. The browser returned to the lobby.
* **Live Pyth position mismatch.** Mobile hand six recorded one SDK discrepancy, despite zero displayed mismatches. Inspect the opponent Flip path in `flip_sides.rs`. It can change the table mark while writing only the flipping seat. This is a hypothesis. The initial run did not retain the offending slot. The frontend now preserves the last rejected reason and slot alongside telemetry, excludes rejected points from subsequent rolling history, and colors the post-Flip line by cumulative marked PnL.
* **Stalled Live hand.** A further [desktop run](retest.json) on frontend `e6a1391` settled Guided and Turbo with zero overflow and zero sync discrepancies across 68 passing checks. [Both transactions verified](retest-l1.json). The Turbo alarm gave 2,492 ms estimated remaining, 274 ms to submission and 331 ms to confirmation. The third hand [remained on Street 1 at zero](live-timeout.webp) with Scan 99 seconds old. The harness timed out and closed that browser. No settlement was confirmed for this hand. The controller never exposed a settlement retry. Inspect stalled TEE reads, slot progression, tick submission and swallowed poll errors. The later health check reported reachable TEE and fresh Pyth, with the one-session cap reached. The frontend now indicates delayed updates and locks stale inputs. It leaves the controller in charge of recovery. This final guard was checked locally only.
* One failed tick was counted in each of the first mobile and retest guided hands. Both continued through recovery to victory. No proof of an entirely clean ten-hand rerun. The read-only sponsor check went from 20.30145099 to approximately 18.8384 Devnet SOL across one standard and two extended sessions, including mint preparation. Only localhost staging was used.

## Local checks and reproduction

All 4 Rust math, 16 LiteSVM and 14 SDK tests passed, including 106 SDK assertions. Two frontend history tests passed with seven assertions. Production TypeScript and Vite build passed. Main JS 1,223,258 bytes (367,361 gzip), secondary JS 1,733 (883 gzip), CSS 61,217 (13,210 gzip). Vite warns about the large main chunk. The optional native bigint binding used its JS fallback. Initial Play readiness remained under 450 ms on localhost. No throttled network benchmark was performed.

The isolated suite intercepts the development App module and blocks external traffic. A fake atomic client supplies the real controller. Selected outcomes and time are staged. Fixture assertions cover 1440×900, 1280×720, 390×844 and 360×740, guided locks, disabled actions before recovery, boundary crossing, Scan privacy, hidden folds, fractional splits, mode changes before download, 44 px dock and receipt targets, delayed controls and a simulated settlement timeout followed by a double click that calls reconciliation once. Recovery testing did not spend Devnet resources.

Run from repository root with Chromium, Playwright Core and its FFmpeg installed. Set PLAYWRIGHT_CORE to the absolute module path if required. The second terminal runs the fixtures while Vite serves localhost.

```sh
bun run test:math
bun run test:litesvm
bun run test:sdk
bun test apps/web/scripts/handFrames.test.ts
bun run build:web
bun run --cwd apps/web dev --host 127.0.0.1
# Separate terminal
REVIEW_DIR=/tmp/ghost-fixture node apps/web/scripts/creative-review.cjs
```

Each live invocation spends one sponsored Devnet session. Check capacity before use. The extended profile supports longer runs. Use a fresh output directory and keep this server local. The live harness writes raw video and Web Audio separately on desktop. The verification script reads the saved links and queries Devnet without signing.

```sh
HOST=127.0.0.1 PORT=18789 SPONSOR_FUNDING_PROFILE=extended bun run start:staging
# Separate terminal, choose a run
REVIEW_DIR=/tmp/desktop node apps/web/scripts/ghost-live.cjs --devnet --full
REVIEW_DIR=/tmp/mobile node apps/web/scripts/ghost-live.cjs --devnet --mobile
node apps/web/scripts/ghost-verify.mjs /tmp/desktop/hands.json /tmp/mobile/hands.json
```

Browser records preserve the original results, including failures. Each entry's shift and overflow fields accumulate across its browsing session. The saved screenshots and video predate the final guard and chart-label changes. The original creative and engineering worktrees and main retain their original Git heads. During dependency installation, Bun truncated shared hard-linked cache files. Matching files were restored from a fresh isolated frozen-lockfile install and compared against the integration dependencies. Both original Git worktrees checked clean.
