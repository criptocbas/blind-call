# BLIND CALL — Verification & Evidence Report (Phase 2A)

> **Program ID (Solana Devnet):** [`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`](https://solscan.io/account/3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h?cluster=devnet)  
> **Latest Devnet Deploy Tx (sBPFv3, `Flags: 0x3`):** [`s5LCnW7JWy6p5N6dytGv9Unf8KPAVUkoCfh3xdGN4TYCRr6mWcnaXeCBVqTsQXeUTo4S89rR6q9sZ4WPHyEp7cP`](https://solscan.io/tx/s5LCnW7JWy6p5N6dytGv9Unf8KPAVUkoCfh3xdGN4TYCRr6mWcnaXeCBVqTsQXeUTo4S89rR6q9sZ4WPHyEp7cP?cluster=devnet)  
> **Raw Live Devnet SDK E2E Artifact:** [devnet-tee-e2e-report.json](./devnet-tee-e2e-report.json)  
> **Raw Live 10-Hand Browser E2E Artifact:** [browser-e2e-10-hands.json](./browser-e2e-10-hands.json)  
> **Captured Browser Screenshots:** [docs/evidence/screenshots/](./screenshots/)

---

## 1. Locally Simulated Verification — Tier-1 Rust Math & LiteSVM (SBF Binary)

*Scope:* Executed locally in-process via `cargo test` and `litesvm 0.11` against the compiled `target/litesvm/blind_call.so` SBF binary (mocked Solana Clock & mocked `ENYwebB...` Pyth Lazer account layout). Does **not** simulate Intel TDX hardware enclaves or MagicBlock Validator delegation (those are verified live on Devnet in Sections 2 & 3).

- **Reproduce:** `bun run test:math && bun run test:litesvm`
- **Result:** **18 / 18 passed** (`4/4` Rust math unit tests in `0.00s`, `14/14` LiteSVM SBF integration tests in `0.73s`, `0` warnings).

| Test Suite Coverage | Verified Invariants |
| :--- | :--- |
| All 8 Terminal Outcome Codes | `StandardPnlWin`, `FoldWin`, `AutoFoldTimeout`, `GhostPot`, `CounterFlipTrap`, `ExposedGhost` (single & double-liq slot ordering), `DeadReadScan`, `SplitPotTie` |
| `Preparing -> Sealing` Readiness | `join_table` enters `Phase::Preparing` with `phase_ends_at_ms == 0`; `seal_hand` fails with `InvalidPhase` until BOTH seats initialize ER permissions, which starts the full 5s `Sealing` window |
| Deterministic Expiration Pricing | Delayed `showdown` (`>2s` past `phase_ends_at_ms`) locks to the finish-line `last_price_e8` tick captured inside the final 3s (`last_tick_at_ms`) to prevent post-expiry price sniping |
| Exact Leverage Liquidation Boundaries | `50x` (`-1.90%`), `250x` (`-0.38%`), `1000x` (`-0.095%`) — 1 tick before survives, exact boundary silently liquidates |
| Cumulative Flip Math & Stale Scan | Post-Flip `realized_pnl_bps` + `liq_price_e8` headroom exact; `GhostCannotFlip` enforced; `ScanIntel` snapshot stays unchanged after Flip |
| Betting Locks, Call Reservation & Expiry | `5s` Raise lock, `min(rem_a, rem_b)` no-side-pot cap, `Fold` disabled when `pending_raise == 0`, `3s` Scan lock, `remaining >= scan_fee + required_to_call` reservation, consistent `HandExpired` across all gameplay instructions |
| Recovery, Conservation & Idempotency | `cancel_table` 100% refund when unjoined (fails post-join); exact `payout_a + payout_b == deposit_a + deposit_b` & `vault == 0` across all 8 outcomes; double `claim_payout` & `settle_payouts_l1` both rejected (`AlreadySettled`) |
| Strict Oracle Freshness & Mode Separation | Live mode rejects missing/wrong-owner/forged oracle ALWAYS (even at showdown); only genuine `StaleOraclePrice` outage falls back to `last_price_e8`; live mode rejects `turbo_price_e8`; Turbo Replay rejects unauthorized pushes |

---

## 2. Independently Observable Live Verification — Assertion-Driven Devnet + Intel TDX TEE SDK E2E

*Scope:* Executed live on **Solana Devnet** + **MagicBlock Private Ephemeral Rollup (`https://devnet-tee.magicblock.app`, validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`)** on `2026-12-16T03:03:45Z`. Fails hard on any privacy leak, wrong denial reason, wrong outcome, balance conservation error, or missing automatic L1 settlement signature.

- **Reproduce:** `bun run test:devnet-e2e` ([packages/sdk/scripts/devnet-tee-e2e.ts](../../packages/sdk/scripts/devnet-tee-e2e.ts))
- **Intel TDX Attestation (`verifyTeeRpcIntegrity`):** `true`
- **Demo SPL Mint:** [`D5HWjxgjabjewQV8RChYBst2qMTeEf4A9n9ShAu1cAnw`](https://solscan.io/token/D5HWjxgjabjewQV8RChYBst2qMTeEf4A9n9ShAu1cAnw?cluster=devnet)
- **Identities:**
  - Seat A: `authorityA = 95ZGGRz5mNi7ztfkyKUN9tgXYMhHuLcpKVg2s2hmT26N` · `approvedSignerA = FZY6bSGRsZLRtDHbVHT1ucdrYLR9K8v97UJc52TP7BfT`
  - Seat B: `authorityB = ALM6EpC3sgyW6jfBWqvdDgjtZpBMfaADdx82ny42Jrom` · `approvedSignerB = 5RD178mmk7bSDdjWaFrTCMLYubyNsqteSAmGWxVtg6yj`

| Hand | Mode & Readiness | TEE Privacy Isolation (`tee_null_redacted`) | Verified Mechanics & Telemetry | Automatic L1 Settlement Signature (`SettlePayoutsL1`) | Balances (`Vault = 0`) |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **Hand 1** (`B7snhkdn...`) | **LIVE Pyth SOL/USD** (`$55.6251`) · `Preparing -> Sealing` ✅ | ✅ 6/6 (`tee_null_redacted`, 0 infra errors) | **9/9 continuous live Pyth ticks** (`0` failed, `720ms` avg); `Scan` revealed ONLY `side=1`; `Counter-Flip` flipped B to `-1` while `ScanIntelB` stayed `1` & `SeatSecretB` stayed hidden; `Raise`/`Call`/`Showdown` | [`2jV3JMaL...A9mxDuZn`](https://solscan.io/tx/2jV3JMaL3rD6q9otK2DfpsnKALBniL3uVNPC7Su9VkrzXQo1Ht6GXTe9BCfMY1LeydEHMARjsV7heNPpA9mxDuZn?cluster=devnet) (`5.37s`, slot `533561416`) | A: `500 → 525` · B: `500 → 475` ✅ |
| **Hand 2** (`HejnRF3d...`) | **Turbo Replay** (Transient Wick-Recovery) · `Preparing -> Sealing` ✅ | ✅ 6/6 (`tee_null_redacted`, 0 infra errors) | **Transient wick liquidation persistence:** Seat B liquidated on adverse wick (`-10000 bps`), **persisted irreversibly through full price recovery**, stayed **hidden from Player A**; Ghost B raised into recovery pump, A folded → **`GhostPot`** | [`5c7EBAka...11K5vfz`](https://solscan.io/tx/5c7EBAka9iU9SWrCy4LtMaPz79qBuf5TnPKRV4f835Gvn8mVAT3dAd4R8gaTunwZN1iRyBqA4NsXfdQ6m11K5vfz?cluster=devnet) (`3.85s`, slot `533561513`) | A: `525 → 515` · B: `475 → 485` ✅ |

---

## 3. Independently Observable Live Verification — 10 Consecutive Browser Hands (Chromium on Devnet TEE)

*Scope:* Executed live in headless Chromium (`1366×860`) against the compiled production frontend (`apps/web/dist/` via `vite preview`) connected to **Solana Devnet** + **`https://devnet-tee.magicblock.app`** on `2026-12-16T03:24:32Z` against the cryptographically isolated in-browser onchain bot (`BlindCallBot`).

- **Reproduce:** `bun run build:web` → start `bun x vite preview --host 127.0.0.1 --port 4173 --strictPort` → `bun run --cwd apps/web test:browser-e2e` ([apps/web/scripts/browser-e2e-10-hands.mjs](../../apps/web/scripts/browser-e2e-10-hands.mjs))
- **Result:** **10 / 10 consecutive hands passed** in `6m 53s` (`412.9s`) — **0 manual interventions**, **0 wallet popups during gameplay**, **0 uncaught JS errors**, **10 / 10 verified Solscan Devnet L1 settlement links** (all settled via Automatic Magic Actions).
- **Feature Coverage:** `5` Turbo Vol Replay + `5` Live Pyth SOL/USD · `5` Long + `5` Short · all 3 leverages (`50x`, `250x`, `1000x`) · `6` Scans · `5` Flips · `9` Raises · `9` Calls · `1` Fold · `3` Silent Liquidations observed in UI · Proof Drawer verified `Intel TDX Verified ✓` & `DENIED BY ACL ✓`.

| # | Mode | Position | Prep | Total | Actions Executed | Outcome | Verifiable Devnet L1 Settlement TX |
| :-: | :--- | :--- | ---: | ---: | :--- | :--- | :--- |
| 1 | `TURBO VOL REPLAY` | `LONG 1000x` | 10.5s | 52.2s | `SCAN` (`▲ LONG · ??X`), `RAISE`, `CALL` (+Ghost UI) | `exposedGhost` | [`4ZFGZyBt...Tq4jbBHi`](https://solscan.io/tx/4ZFGZyBtGd6c3GUooccAokQqsqLVjhm3KkQ4FiP3ZMHnyFfw9Rncgc9ipmNia69nEtT36ZKQYQfnHoGeTq4jbBHi?cluster=devnet) |
| 2 | `LIVE PYTH SOL/USD` | `SHORT 250x` | 5.9s | 41.8s | `SCAN` (`▲ LONG · ??X`), `FLIP` → `LONG`, `RAISE`, `CALL` | `deadReadScan` | [`5KeWGgS3...pMKtRSHp`](https://solscan.io/tx/5KeWGgS37ePeKgRg3zWFukw6gRvpfoBkAeDxkvyLTPZKaobqdQnvLxeq67NeNS6WJk1GFDnTJ9FHNUmzpMKtRSHp?cluster=devnet) |
| 3 | `TURBO VOL REPLAY` | `SHORT 1000x` | 5.4s | 42.9s | `RAISE`, `CALL` (+Ghost UI) | `exposedGhost` | [`4xkczog6...wa2XphBB`](https://solscan.io/tx/4xkczog6K9pk1s8mYwVtuffN78XCr7YsWTwKjYabVkMhF9da4VKsNzHXUEXtUDas7mE3pbfowPPSXugjwa2XphBB?cluster=devnet) |
| 4 | `LIVE PYTH SOL/USD` | `LONG 50x` | 5.9s | 42.7s | `SCAN` (`▲ LONG · ??X`), `RAISE`, `CALL` | `deadReadScan` (Win) | [`5A4xz7pm...j7jtxkBh`](https://solscan.io/tx/5A4xz7pmeqpcN5idoR7Th8Y5aMmAce4aXwj2ghYPaMTbKV8mLvVyuq9Srag7K4zgaavStZYbgDRyXsNgj7jtxkBh?cluster=devnet) |
| 5 | `TURBO VOL REPLAY` | `LONG 1000x` | 5.9s | 41.6s | `FLIP` → `SHORT`, `RAISE`, `CALL` (+Ghost UI) | `splitPotTie` | [`U4oheNiv...tpLReYQG`](https://solscan.io/tx/U4oheNivWw3YKe2C8vRUuQKaLzLKSCsmtT1n1UPwQgCCv1Ky4a5bZYhAxEBqBnpXWDTFDuGk2zy8aWFtpLReYQG?cluster=devnet) |
| 6 | `LIVE PYTH SOL/USD` | `SHORT 1000x` | 6.4s | 41.7s | `SCAN` (`▲ LONG · ??X`), `FLIP` → `LONG`, `CALL` | `standardPnlWin` (Win) | [`3jXBhRCj...46uge2tRM`](https://solscan.io/tx/3jXBhRCj9HxA7M7tVMfSLyv5iQrZFaTSiBBxSHTNoJiu732Zfcxj8v9ed1uMaCHQm669UHf5DMh3NBx46uge2tRM?cluster=devnet) |
| 7 | `TURBO VOL REPLAY` | `SHORT 250x` | 5.9s | 23.1s | `RAISE`, `FOLD` vs Ghost Bot | **`ghostPot`** | [`3PD9eCiV...LScJ3pGonV`](https://solscan.io/tx/3PD9eCiVGKd8hH4Tr6JBzk4jCeg1T71yTiJngrGLnmwJdyF2Y1avxYmEzZNodHDNfH2dyt28sK5y9QLScJ3pGonV?cluster=devnet) |
| 8 | `LIVE PYTH SOL/USD` | `LONG 250x` | 5.9s | 42.7s | `SCAN` (`▼ SHORT · ??X`), `RAISE`, `CALL` | **`counterFlipTrap`** | [`2Xw4Vn12...ufx6yQ1`](https://solscan.io/tx/2Xw4Vn121ta8TLyRmn24G7KrZDj7DMAvv1S6Vs1eNLzryQita42bcFwJphxisZKbiASurSFB3cykMq47Vufx6yQ1?cluster=devnet) |
| 9 | `TURBO VOL REPLAY` | `LONG 50x` | 6.4s | 41.4s | `FLIP` → `SHORT`, `RAISE`, `CALL` | `standardPnlWin` (Win) | [`4uUVcAMn...gnJzsFkKu`](https://solscan.io/tx/4uUVcAMnidcZab2So2RjDM8eDQJiYGD3Rrd2qVWeLsDtHryV6hDHaFY83cqH6DC99CE7oaXb6JuSVwkgnJzsFkKu?cluster=devnet) |
| 10 | `LIVE PYTH SOL/USD` | `SHORT 50x` | 5.4s | 41.2s | `SCAN` (`▼ SHORT · ??X`), `FLIP` → `LONG`, `RAISE`, `CALL` | **`counterFlipTrap`** | [`WSCFf4xR...yZw19utq`](https://solscan.io/tx/WSCFf4xR6Emr4L6DBM8NJviUeSX9LqYVkw6PvR9Tq61Zo7NBpkJf5c6gvYh4muYamErs8QnffmtT73jyZw19utq?cluster=devnet) |

### Captured Browser Screenshots
- [01-landing.png](./screenshots/01-landing.png) — Direct-into-the-arena Landing overlay (`LIVE PYTH SOL/USD` vs `TURBO VOL REPLAY`)
- [02-sealing.png](./screenshots/02-sealing.png) — 5-second Sealing Clock (`Preparing -> Sealing` ready) with Long/Short & 50x/250x/1000x
- [03-live-hand-turbo.png](./screenshots/03-live-hand-turbo.png) — Live Turbo Replay canvas diving toward `LIQ $55.6532` with revealed `▲ LONG · ??X` Scan intel
- [04-live-hand-pyth.png](./screenshots/04-live-hand-pyth.png) — Live Pyth Lazer SOL/USD chart with live PnL, `FLIPPED` state & measured `323ms` TEE latency
- [05-proof-drawer.png](./screenshots/05-proof-drawer.png) — Technical Proof Drawer showing `Intel TDX Verified ✓`, 4/4 live ACL privacy isolation, `18 confirmed` ticks, Automatic Magic Action L1 receipt (`4.00s`, `Vault: 0`), and real measured action latencies
- [06-showdown-modal.png](./screenshots/06-showdown-modal.png) — Showdown modal with mode switch, Solscan L1 Settlement TX link, and one-click `[ REMATCH ]`
