# BLIND CALL — Verification & Evidence Report (Phase 2B)

> **Program ID (Solana Devnet):** [`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`](https://solscan.io/account/3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h?cluster=devnet)  
> **Latest Devnet Deploy Tx (sBPFv3, `Flags: 0x3`):** [`s5LCnW7JWy6p5N6dytGv9Unf8KPAVUkoCfh3xdGN4TYCRr6mWcnaXeCBVqTsQXeUTo4S89rR6q9sZ4WPHyEp7cP`](https://solscan.io/tx/s5LCnW7JWy6p5N6dytGv9Unf8KPAVUkoCfh3xdGN4TYCRr6mWcnaXeCBVqTsQXeUTo4S89rR6q9sZ4WPHyEp7cP?cluster=devnet)  
> **Phase 2B Desktop + Mobile + Video Artifact:** [phase2b-browser-e2e.json](./phase2b-browser-e2e.json)  
> **Phase 2B Complete Hand Screen Recording (MP4):** [guided-ghost-pot-hand.mp4](./recordings/guided-ghost-pot-hand.mp4) (`1270×800`, H.264, `32.5s`, `692 KB`)  
> **Phase 2A Live Devnet SDK Artifact:** [devnet-tee-e2e-report.json](./devnet-tee-e2e-report.json)  
> **Phase 2A 10-Hand Browser Regression Artifact:** [browser-e2e-10-hands.json](./browser-e2e-10-hands.json)  
> **Deployment Architecture:** [DEPLOYMENT.md](../DEPLOYMENT.md)

---

## 1. Locally Simulated Verification — Tier-1 Rust Math & LiteSVM (SBF Binary)

*Scope:* Executed locally in-process via `cargo test` and `litesvm 0.11` against the compiled `target/litesvm/blind_call.so` SBF binary (mocked Solana Clock & mocked `ENYwebB...` Pyth Lazer account layout). Does **not** simulate Intel TDX hardware enclaves or MagicBlock Validator delegation (verified live on Devnet in Sections 2–4).

- **Reproduce:** `bun run test:math && bun run test:litesvm`
- **Result:** **19 / 19 passed** (`4/4` Rust math unit tests in `0.00s`, `15/15` LiteSVM SBF integration tests in `1.52s`, `0` warnings).

| Test Suite Coverage | Verified Invariants |
| :--- | :--- |
| All 8 Terminal Outcome Codes | `StandardPnlWin`, `FoldWin`, `AutoFoldTimeout`, `GhostPot`, `CounterFlipTrap`, `ExposedGhost` (single & double-liq slot ordering), `DeadReadScan`, `SplitPotTie` |
| `Preparing -> Sealing` Readiness | `join_table` enters `Phase::Preparing` with `phase_ends_at_ms == 0`; `seal_hand` fails until BOTH seats initialize ER permissions, starting the full 5s `Sealing` window |
| Deterministic Expiration Pricing Across Delays (`test_15`) | Explicitly verifies on-time (`+1s` grace → uses fresh expiry price), moderately delayed (`+4s` → locks finish-line `last_price_e8`), heavily delayed (`+25s` → produces **identical** locked price, PnLs, and payouts), and no-final-tick fallback (`+6s` with stale tick → uses fresh oracle) |
| Exact Leverage Liquidation Boundaries | `50x` (`-1.90%`), `250x` (`-0.38%`), `1000x` (`-0.095%`) — 1 tick before survives, exact boundary silently liquidates |
| Cumulative Flip Math & Stale Scan | Post-Flip `realized_pnl_bps` + `liq_price_e8` headroom exact; `GhostCannotFlip` enforced; `ScanIntel` snapshot stays unchanged after Flip |
| Betting Locks, Call Reservation & Expiry | `5s` Raise lock, `min(rem_a, rem_b)` cap, `Fold` disabled when `pending_raise == 0`, `3s` Scan lock, `remaining >= scan_fee + required_to_call` reservation, consistent `HandExpired` |
| Recovery, Conservation & Idempotency | `cancel_table` 100% refund; exact `payout_a + payout_b == deposit_a + deposit_b` & `vault == 0` across all 8 outcomes; double `claim_payout` & `settle_payouts_l1` rejected (`AlreadySettled`) |
| Strict Oracle Freshness & Mode Separation | Live mode always rejects missing/wrong-owner/forged oracle; only genuine `StaleOraclePrice` outage falls back to `last_price_e8`; live mode rejects `turbo_price_e8`; Turbo Replay rejects unauthorized pushes |

---

## 2. Independently Observable Live Verification — Phase 2B Standalone Staging, Desktop, Mobile & Screen Recording

*Scope:* Executed live on **Solana Devnet** + **MagicBlock Private Ephemeral Rollup (`https://devnet-tee.magicblock.app`)** on `2026-12-16T04:13:28Z` against the **standalone production staging server** (`PORT=8787 bun run start:staging`, serving compiled `apps/web/dist/` + `POST /api/sponsor-session` + `GET /api/health` with **zero Vite dependency**). Every L1 settlement signature was independently fetched and confirmed via Solana Devnet JSON-RPC (`getTransaction` with `maxSupportedTransactionVersion: 1`, verifying `meta.err === null` and `SettlePayoutsL1` program logs).

- **Reproduce:** `bun run build:web` → `PORT=8787 bun run start:staging` → `bun run --cwd apps/web test:phase2b-e2e` ([phase2b-browser-e2e.mjs](../../apps/web/scripts/phase2b-browser-e2e.mjs))
- **Runtime Instrumentation (Explicitly Measured):**
  - **Uncaught page errors:** `0` (desktop) · `0` (mobile)
  - **Browser console errors:** `0` (desktop) · `0` (mobile) *(Phase 2A's 2 console errors resolved by adding `/favicon.svg` and upgrading L1 `getTransaction` to `maxSupportedTransactionVersion: 1`)*
  - **Wallet popups observed (`page.on("popup")`):** `0`
  - **Browser dialogs observed (`page.on("dialog")`):** `0`
  - **Mobile horizontal overflow (`390×844`):** `false` across all states (Landing, Sealing, Live, Showdown)

### Verified Live Hands & Authoritative Market Sampling Telemetry

| Hand & Viewport | Mode | Outcome & Net Chip PnL | Authoritative Ticks (OK / Fail) | Avg / Max Tick Gap & Latency | Visual vs. Auth Δ | Devnet RPC-Verified L1 TX (`txVersion: 1`, `err: null`) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| **Desktop 1** (`1366×860`) 🎬 | `guided_ghost` *(explicitly labeled scripted demo)* | **`GHOST POT VICTORY`** (**`+$15 NET PROFIT`**, Human wins!) | `6 / 0` | `1541ms / 2427ms` · `626ms` tx | `0.00 bps` (Synced) | [`5G5qsH56...DWt6RQMD`](https://solscan.io/tx/5G5qsH56WMbXViyJ4CbWYLDt1k66iUrCkbPdDeK6SEgYK9tYUFDnV6FXSfNGyiMUBaQVpZ3uPL9QXgFzDWt6RQMD?cluster=devnet) (slot `533578154`) |
| **Desktop 2** (`1366×860`) | `live` *(competitive Live Pyth SOL/USD)* | `READ LIKE A BOOK` (`-$60 NET LOSS`) · Scan selective disclosure (`▲ LONG` + `??X LOCKED`) & Flip verified ✅ | **`21 / 0`** | `1308ms / 1577ms` · `425ms` tx | Max `2.19 bps` · Last `0.00 bps` | [`4S978cV5...cbA7nKY`](https://solscan.io/tx/4S978cV5J6M13ef6BjGj6RrMjxRcGg8tuNMp6v9aGgjmdZMoxFns15TMVqnaWv3Tgh9kmNxVRHHGHthPFcbA7nKY?cluster=devnet) (slot `533578373`) |
| **Desktop 3** (`1366×860`) | `turbo` *(competitive unscripted Turbo Replay via Rematch)* | `CAUGHT LIQUIDATED` (`-$45 NET LOSS`) | **`22 / 0`** | `1307ms / 1537ms` · `401ms` tx | `0.00 bps` (Synced) | [`2YXLKaVb...bMjr1k8`](https://solscan.io/tx/2YXLKaVbMo2KATNvn8AabADQUvsejcrcaRtqT7KRp7h2xRuFh1Rhdm2RmnD3xrH4ajUm43B3r2AZyV269bMjr1k8?cluster=devnet) (slot `533578546`) |
| **Mobile 1** (`390×844`) | `guided_ghost` *(explicitly labeled scripted demo)* | **`GHOST POT VICTORY`** (**`+$10 NET PROFIT`**, Human wins!) | Confirmed | Responsive `0px` overflow | `0.00 bps` (Synced) | [`5uuXY3dh...TqjecUW`](https://solscan.io/tx/5uuXY3dhUiHobJnLuVa5pu2xeCazAR63ZUi5SSDdKjGkJ2hwZUx2A9uHUKRrKCeFhRNTGPPag2D3XyU4hTqjecUW?cluster=devnet) (slot `533578648`) |

### Phase 2B Visual Evidence & Screen Recording
- **Complete Hand Video (Desktop Guided Ghost Pot Victory):** [guided-ghost-pot-hand.mp4](./recordings/guided-ghost-pot-hand.mp4)
- **Desktop (`1366×860`):**
  - [01-landing.png](./screenshots/desktop/01-landing.png) · [02-sealing.png](./screenshots/desktop/02-sealing.png) · [03-ghost-liquidated.png](./screenshots/desktop/03-ghost-liquidated.png) · [04-ghost-pot-victory.png](./screenshots/desktop/04-ghost-pot-victory.png) · [05-proof-drawer.png](./screenshots/desktop/05-proof-drawer.png) · [06-live-pyth-scan-reveal.png](./screenshots/desktop/06-live-pyth-scan-reveal.png) · [07-counter-flip-live.png](./screenshots/desktop/07-counter-flip-live.png) · [08-live-showdown.png](./screenshots/desktop/08-live-showdown.png)
- **Mobile (`390×844`):**
  - [01-landing-mobile.png](./screenshots/mobile/01-landing-mobile.png) · [02-sealing-mobile.png](./screenshots/mobile/02-sealing-mobile.png) · [03-live-hand-mobile.png](./screenshots/mobile/03-live-hand-mobile.png) · [04-showdown-mobile.png](./screenshots/mobile/04-showdown-mobile.png)

---

## 3. Baseline Evidence Retained — Assertion-Driven Devnet SDK E2E & Phase 2A 10-Hand Regression

- **Assertion-Driven Devnet SDK E2E ([devnet-tee-e2e-report.json](./devnet-tee-e2e-report.json)):**
  - Verified Intel TDX remote attestation (`true`), `Preparing -> Sealing`, 6/6 hardware ACL isolation (`tee_null_redacted`), 9/9 continuous live Pyth ticks (`0` failed), transient wick liquidation persistence through recovery pump (`GhostPot`), and real L1 Magic Action signatures (`2jV3JMaL...` & `5c7EBAka...`).
- **Phase 2A 10-Consecutive-Hand Browser Regression ([browser-e2e-10-hands.json](./browser-e2e-10-hands.json)):**
  - Completed 10/10 consecutive hands (`5` Turbo Replay + `5` Live Pyth SOL/USD) in `6m 53s` with 10/10 Automatic Magic Action L1 settlements.
  - *Clarification / Correction:* In that baseline 10-hand run, all 3 observed human-player liquidations occurred during Turbo Replay hands (Hands 1, 3, and 5), and Hand 7's `GhostPot` was won by the bot (`Seat B`) when the test script folded to the liquidated bot's raise. Human-player **`GhostPot`** victories are now independently verified and recorded in Section 2 above (Desktop Hand 1 `+$15 NET PROFIT` and Mobile Hand 1 `+$10 NET PROFIT`).
