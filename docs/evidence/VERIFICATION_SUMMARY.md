# BLIND CALL — Verification & Evidence Report (Phase 2C)

> **Program ID (Solana Devnet):** [`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`](https://solscan.io/account/3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h?cluster=devnet)  
> **Latest Devnet Deploy Tx (Phase 2C, sBPFv3):** [`EQoXNvDZ...4Mcb6et`](https://solscan.io/tx/EQoXNvDZNsUy2yaft2Ta1PeLkeXFuM72H7mYbfbhRrv3aXqDrcsBSUSMA9QTKUsoMGzHSYXWVggUGrHF4Mcb6et?cluster=devnet)  
> **Phase 2C Live Devnet SDK & Controller Artifact:** [phase2c-devnet-verification.json](./phase2c-devnet-verification.json)  
> **Phase 2C Fresh-Browser Staging Onboarding Artifact:** [phase2c-staging-onboarding.json](./phase2c-staging-onboarding.json)  
> **Astra SDK Integration Contract:** [ASTRA_SDK_INTEGRATION_CONTRACT.md](../ASTRA_SDK_INTEGRATION_CONTRACT.md)  
> **Multiplayer PvP Architecture Plan:** [MULTIPLAYER_PVP_PLAN.md](../MULTIPLAYER_PVP_PLAN.md)  
> **Deployment Runbook:** [DEPLOYMENT.md](../DEPLOYMENT.md)  
> **Phase 2B Retained Baseline Artifacts:** [phase2b-browser-e2e.json](./phase2b-browser-e2e.json) · [guided-ghost-pot-hand.mp4](./recordings/guided-ghost-pot-hand.mp4) · [devnet-tee-e2e-report.json](./devnet-tee-e2e-report.json) · [browser-e2e-10-hands.json](./browser-e2e-10-hands.json)

---

## 1. Local Verification Suites — Rust Math, LiteSVM SBF & SDK Unit Tests

- **Reproduce:** `bun run test:math && bun run test:litesvm && bun run test:sdk && bun run build:web`
- **Result:** **30 / 30 passed** (`4/4` Rust math unit tests in `0.00s`, `16/16` LiteSVM SBF integration tests in `3.26s`, `10/10` TypeScript SDK unit tests / `57` assertions in `0.30s`, `0` compiler warnings, clean `tsc -b && vite build`).

| Suite | Coverage & Phase 2C Additions |
| :--- | :--- |
| **Rust Math (`4/4`)** | Exact sub-bps `1000x` precision, all 3 leverage liquidation boundaries (`50x`, `250x`, `1000x`), post-Flip cumulative headroom, irreversible Silent Liquidation. |
| **LiteSVM SBF (`16/16`)** | All 8 terminal `OutcomeCode`s, `Preparing -> Sealing` readiness, exact SPL conservation & double-settle idempotency, strict oracle validation, **Phase 2C `test_15` strict expiration closing-price invariance across `+0s`, `+1s`, `+4s`, `+25s`, and `+60s` stale-oracle delays (both final-3s tick and early-15s tick, Live + Turbo)**, and **Phase 2C `test_16` immediate 2nd-sealer `entry_price_e8`/`liq_price_e8` initialization & near-expiry flip delay-invariance**. |
| **SDK Unit Tests (`10/10`, `57` asserts)** | Exact BigInt fixed-point parity with Rust, `verifyPositionSync` catching stale Phase 2B lag & verifying synchronized Ghost persistence, Guided Ghost 6-beat anti-premature-completion gates, unconstrained competitive `live`/`turbo` preservation, and Crockford Base32 + CRC-8 PvP table code round-trips & reconnect storage. |

---

## 2. Preparation Performance Comparison (Phase 2C vs. Baseline `2bb6659`)

Measured live against **Solana Devnet** + **MagicBlock Intel TDX TEE (`devnet-tee.magicblock.app`)** with identical keypair generation, TDX remote attestation, 6-PDA delegation, and ACL setup.

### SDK / Server Pipeline Breakdown

| Pipeline Stage | Phase 2B Baseline (`2bb6659`) | Phase 2C Optimized | Delta | Optimization Applied |
| :--- | :---: | :---: | :---: | :--- |
| **Session Sponsor (`POST /api/sponsor-session`)** | `5,970 ms` *(5–6 seq L1 txs + 429s)* | **`995 ms`** *(1 atomic L1 tx, 0 429s)* | **`-83.3%`** | Pre-warmed Demo Mint + 10-ix single atomic L1 tx (`sponsorCore.ts`) |
| **Intel TDX Attestation + JWT (`Seat A`)** | `1,107 ms` | **`718 ms`** | **`-35.1%`** | Parallel `verifyTeeRpcIntegrity` + `getAuthToken` (`tee.ts`) |
| **Bootstrap Wall-Clock (`Sponsor \|\| TEE Auth`)** | `5,970 ms` | **`995 ms`** | **`-83.3%`** | Sponsor no longer bottlenecks bootstrap |
| **`create_table` + `join_table` (L1)** | `1,896 ms` *(2 seq L1 txs)* | **`715–991 ms`** *(1 atomic L1 tx)* | **`-48% to -62%`** | Combined single atomic L1 tx (`setupBotHand`) |
| **6-PDA Delegation (3 parallel L1 txs)** | `973 ms` | **`800–1,008 ms`** | ~even *(fewer RPCs)* | Shared single `getLatestBlockhash` across all 3 parallel batches |
| **TEE Sync + `init_seat_permissions` (A & B)** | `2,190 ms` *(350ms poll + 2 seq TEE txs + 250ms sleep)* | **`1,440–1,484 ms`** *(120ms poll + 1 atomic TEE tx + RYOW check)* | **`-33%`** | Combined single TEE tx `init_permissions_AB` + read-your-own-writes poll |
| **Hand 1 Prep (`setupBotHand`)** | `5,171 ms` | **`3,357 ms`** | **`-35.1%`** | Batched L1 + batched TEE + zero blind sleeps |
| **Total Time to First Playable Hand** | **`11,141 ms`** (`11.14s`) | **`4,352 ms`** (`4.35s`) | **`-60.9%`** | **6.79 seconds faster on live Devnet!** |
| **Warm Rematch Prep (Hand 2)** | **`5,323 ms`** (`5.32s`) | **`3,090 ms`** (`3.09s`) | **`-41.9%`** | **2.23 seconds faster per rematch!** |

### Fresh-Browser End-to-End Staging Comparison (Standalone `prodServer.ts`)

| Metric | Phase 2B Baseline (`phase2b-browser-e2e.json`) | Phase 2C Fresh Browser (`phase2c-staging-onboarding.json`) | Delta |
| :--- | :---: | :---: | :---: |
| **Fresh Desktop (`1366×860`) Play Click -> Playable Sealing** | *(not separately split; hand total `27,239 ms`)* | **`5,375 ms`** (`5.38s`, incl. browser WASM DCAP) | — |
| **Fresh Desktop Complete Guided Ghost Hand -> L1 Settled** | `27,239 ms` | **`17,612 ms`** | **`-35.3%`** |
| **Fresh Mobile (`390×844`) Play Click -> Playable Sealing** | — | **`5,362 ms`** (`5.36s`) | — |
| **Fresh Mobile Complete Guided Ghost Hand -> L1 Settled** | — | **`18,096 ms`** | — |
| **Console Errors / Page Errors / Popups / Dialogs / Overflow** | `0 / 0 / 0 / 0 / false` | **`0 / 0 / 0 / 0 / false`** | Preserved |

---

## 3. Live Solana Devnet + Intel TDX TEE Verification (`phase2c-devnet-verification.json`)

Executed `2026-12-16` via `bun run test:phase2c-devnet` against the deployed Phase 2C program (`EQoXNvDZ...`):

1. **6/6 Strict Hardware ACL Isolation After Single-TX `init_permissions_AB`:**
   - `playerAReadsSeatA: true`, `playerAReadsSeatB: false`, `playerBReadsSeatB: true`, `playerBReadsSeatA: false`, `publicReadsSeatA: false`, `publicReadsSeatB: false`.
2. **Coherent Gameplay State Synchronization & Guided Ghost Reliability (`GameplaySessionController`):**
   - Attempted `sealHand(SIDE_LONG, 50)` -> controller enforced `1000x` onchain (`enforced1000xFrom50xRequest: true`).
   - Premature `raise` & `flip` during `adverse_wick` **blocked** (`prematureRaiseBlocked: true`, `prematureFlipBlocked: true`).
   - Premature `raise` during `recovery` (after liquidation, before green rebound) **blocked** (`prematurePostLiqRaiseBlocked: true`).
   - Observed full ordered sequence: `preparing -> seal_1000x -> adverse_wick -> recovery -> bluff_ready -> awaiting_fold -> completed`.
   - Resolved onchain as **`ghostPot`** (`winnerSeat: 0`), `vaultAfter: 0`, exact SPL conservation, `syncChecksPassed: 10`, **`syncDiscrepanciesDetected: 0`**.
   - Devnet RPC-confirmed L1 settlement tx: [`CHLc8zrk...KdDAAdWYa`](https://solscan.io/tx/CHLc8zrk3BhFBgGe4t6p7pjQUf95NJnLgascGMFEMoFtuk9tDAdJbg4gVxkPWoHxyNEt3csRwogSULKdDAAdWYa?cluster=devnet) (slot `533595958`, `err: null`).
3. **Competitive Live Pyth + Delayed Showdown Deterministic Expiration Pricing (`+5s` past expiry):**
   - `guidedGhostNullInCompetitiveMode: true`, `scanSelectiveDisclosureVerified: true`, `23` confirmed live Pyth ticks, `syncChecksPassed: 48`, **`syncDiscrepanciesDetected: 0`**.
   - Pre-expiration locked price: **`$55.91239573`**.
   - Post-expiration live Pyth price at `+5s` delay: `$55.91211823`.
   - Actual settled onchain price: **`$55.91239573`** (`exactPreExpiryPriceMatch: true`!).
   - Devnet RPC-confirmed L1 settlement tx: [`2Rimv1NG...FrjqAB48`](https://solscan.io/tx/2Rimv1NGmH3XioT8L3yyUoCZ5YSkK3pu3tpkkGydcHNNqALzM9bWGW5heuntcwwh9jn5yJn9hXraNt51FrjqAB48?cluster=devnet) (slot `533596108`, `err: null`).

---

## 4. Fresh-Browser Standalone Staging Verification (`phase2c-staging-onboarding.json`)

Executed `2026-12-16` via `PORT=8787 bun run start:staging` + `bun run test:phase2c-staging`:

- `GET /api/health` verified `200 OK`, `runtime: "standalone-staging"`, `programDeployed: true`, `teeReachable: true`, `pythFeedFresh: true` (`$55.9427`), `rpcLatencyMs: 283`, pre-warmed `demoMint: 2WDZcQiS8v622i3mca8GzcKXSwpxYiAA59kHw3jiZydw`, and `X-Content-Type-Options: nosniff` + `X-Frame-Options: DENY`.
- Malformed `POST /api/sponsor-session` payload returned clean `400 Bad Request`.
- **Fresh Desktop (`1366×860`):** `GHOST POT VICTORY` (`+$10 NET PROFIT`), `timeToPlayableHandMs: 5,375ms`, L1 tx [`TX2134h5...6PoKwfsE`](https://solscan.io/tx/TX2134h5aLXszu7RByiDHozbA6wBNdgKJ2tqHcRZjDm6PsCsv7DUPdoANmhdoj3ET6Xq62G8WnNcshx6PoKwfsE?cluster=devnet) (slot `533597257`, `txVersion: 1`, `err: null`).
- **Fresh Mobile (`390×844`):** `GHOST POT VICTORY` (`+$15 NET PROFIT`), `timeToPlayableHandMs: 5,362ms`, L1 tx [`3RtoYh8p...4iuAzFL8`](https://solscan.io/tx/3RtoYh8pPGepybKnivDUVVBVoZUq6JxthMH2xhdKmdioQFzX4ndCkHmeHBzw6u3aMQfSNaoT2U6Z8nzZ4iuAzFL8?cluster=devnet) (slot `533597344`, `txVersion: 1`, `err: null`).

---

## 5. Outstanding Engineering Items & Recommendations

1. **Astra Integration Milestone:** Wire Astra's `creative/ghost` frontend to `GameplaySessionController` using [ASTRA_SDK_INTEGRATION_CONTRACT.md](../ASTRA_SDK_INTEGRATION_CONTRACT.md) to eliminate the remaining legacy `App.tsx` polling loop and enable the Guided Ghost HUD lock cues in production UI.
2. **External Staging Provisioning:** Provision dedicated `SOLANA_DEVNET_RPC` (Helius/QuickNode), funded Devnet-only `DEVNET_SPONSOR_SECRET_JSON`, and pinned `BLIND_CALL_DEMO_MINT` on the target public host (Fly.io/Railway/Vercel). Also top up the local Devnet test keypair (`CbRBA...`, currently `~0.76 SOL`) before running further multi-hand Devnet suites.
3. **Phase 3 Multiplayer PvP Implementation:** Execute the 3-stage plan in [MULTIPLAYER_PVP_PLAN.md](../MULTIPLAYER_PVP_PLAN.md) (`POST /api/sponsor-seat`, `createPvpTable`/`joinAndDelegatePvpTable`/`rehydratePvpTable`, and dual-browser Playwright PvP E2E).
4. **Bundle Splitting (Low Priority):** Vite reports `index-*.js` at `~1.2 MB` (`359 KB` gzipped, mostly `@solana/web3.js` + `@anchor-lang/core` + DCAP WASM). Adding `manualChunks` in `vite.config.ts` during the integration milestone can improve initial landing FCP further.
