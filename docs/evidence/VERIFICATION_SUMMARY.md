# BLIND CALL — Verification & Evidence Report

> **Program ID (Solana Devnet):** `3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`  
> **Latest Devnet Deploy Tx (sBPFv3, `Flags: 0x3`):** [`2y2dnFXTvy18rEXSZfa1ZTk6MowAYoNtW9ppdAXeSKsGTjuD3BYrXuNNcmAu7H9AnAe6s7PYzYx34taeW8YsrPM2`](https://solscan.io/tx/2y2dnFXTvy18rEXSZfa1ZTk6MowAYoNtW9ppdAXeSKsGTjuD3BYrXuNNcmAu7H9AnAe6s7PYzYx34taeW8YsrPM2?cluster=devnet)  
> **Raw Live Devnet JSON Artifact:** [devnet-tee-e2e-report.json](./devnet-tee-e2e-report.json)

---

## 1. Locally Simulated Verification — Tier-1 LiteSVM (SBF Binary)

*Scope:* Executed locally in-process via `litesvm 0.11` against the compiled `blind_call.so` SBF binary (mocked Solana Clock & mocked `ENYwebB...` Pyth Lazer account layout). Does **not** simulate Intel TDX hardware enclaves or MagicBlock Validator delegation (those are verified independently on Devnet in Section 2).

- **Reproduce:** `bun run test:math && bun run test:litesvm`
- **Result:** **17 / 17 passed** (`4/4` Rust math unit tests in `0.00s`, `13/13` LiteSVM SBF integration tests in `0.69s`, `0` warnings).

| Test Suite Coverage | Verified Invariants |
| :--- | :--- |
| All 8 Terminal Outcome Codes | `StandardPnlWin`, `FoldWin`, `AutoFoldTimeout`, `GhostPot`, `CounterFlipTrap`, `ExposedGhost` (single & double-liq slot ordering), `DeadReadScan`, `SplitPotTie` |
| Exact Leverage Liquidation Boundaries | `50x` (`-1.90%`), `250x` (`-0.38%`), `1000x` (`-0.095%`) — 1 tick before survives, exact boundary silently liquidates |
| Cumulative Flip Math & Stale Scan | Post-Flip `realized_pnl_bps` + `liq_price_e8` headroom exact; `GhostCannotFlip` enforced; `ScanIntel` snapshot stays unchanged after Flip |
| Shared Entry & Auto-Seal | Unsealed seat auto-seals `LONG 250x` after 5s; both seats lock identical `table.start_price_e8` |
| Betting Locks, Call Reservation & Expiry | `5s` Raise lock, `min(rem_a, rem_b)` no-side-pot cap, `Fold` disabled when `pending_raise == 0`, `3s` Scan lock, `remaining >= scan_fee + required_to_call` reservation, consistent `HandExpired` across all gameplay instructions |
| Recovery, Conservation & Idempotency | `cancel_table` 100% refund when unjoined (fails post-join); exact `payout_a + payout_b == deposit_a + deposit_b` & `vault == 0` across all 8 outcomes; double `claim_payout` & `settle_payouts_l1` both rejected (`AlreadySettled`) |
| Oracle Freshness & Mode Separation | Live mode rejects missing/wrong-owner/stale (`>30s`) oracle AND rejects `turbo_price_e8`; expired `showdown` survives oracle outage via `last_price_e8`; Turbo Replay rejects unauthorized stranger pushes |

---

## 2. Independently Observable Live Verification — Solana Devnet + MagicBlock Intel TDX TEE

*Scope:* Executed live on **Solana Devnet** + **MagicBlock Private Ephemeral Rollup (`https://devnet-tee.magicblock.app`, validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`)** on `2026-12-16T02:35:32Z` with two independent wallets, real Devnet SPL tokens, real Intel TDX remote attestation, real `EphemeralPermission` ACLs, real live Pyth Lazer SOL/USD (`ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu`), and automatic post-undelegate Magic Action settlement (`SettlePayoutsL1`).

- **Reproduce:** `bun run test:devnet-e2e` ([packages/sdk/scripts/devnet-tee-e2e.ts](../../packages/sdk/scripts/devnet-tee-e2e.ts))
- **Intel TDX Attestation (`verifyTeeRpcIntegrity`):** `true`
- **Demo SPL Mint:** [`2qRuUQYCwP5x2EUXUf21GYzfYEK7Vq2MBywZZsqxVqjN`](https://solscan.io/token/2qRuUQYCwP5x2EUXUf21GYzfYEK7Vq2MBywZZsqxVqjN?cluster=devnet)
- **Player A:** `authorityA = Hx7E7pbNZo8jAdurVrssviYhUVbFMKGDuSs4SPdr3AGY` · `approvedSignerA = 2UrZHhc53qy1WKLATFd7eHvkjKhSaY3mmSqJNPQHPW7x`
- **Player B:** `authorityB = HvD22fsuXfTxbGmrDeSnxU8nTj45JqS3eFBcHnjXzBDU` · `approvedSignerB = 2J1BE11tsKBFr1X4YXmDe8MxsiatMH9xVQMidi3GRPUk`
- **L1 Funding & Magic Action Escrow Top-Up:**
  - Funding TX: [`Hb23RTdM32SVgBNEeGkPmAqCw5BdCGTWqbrtPGwNQqG7yxWt27VKcofZN5EtKU5iCLKiv5isNWng8Ld7W5TYCZ1`](https://solscan.io/tx/Hb23RTdM32SVgBNEeGkPmAqCw5BdCGTWqbrtPGwNQqG7yxWt27VKcofZN5EtKU5iCLKiv5isNWng8Ld7W5TYCZ1?cluster=devnet)
  - Magic Action Escrow Top-Up TX: [`3gSShBdMxWyaKs7qmHFT1rpUVtjb3Y4AV4ZPZYXCthHraQUnP6MqZy8Y2ZQSQ5nduhzPKq5tWe3N8xk1aNKRCYRC`](https://solscan.io/tx/3gSShBdMxWyaKs7qmHFT1rpUVtjb3Y4AV4ZPZYXCthHraQUnP6MqZy8Y2ZQSQ5nduhzPKq5tWe3N8xk1aNKRCYRC?cluster=devnet)

### Consecutive Live Hands Summary (3 / 3 Automatically Settled via L1 Magic Actions)

| Hand | Mode & Live Pyth Anchor | TEE Isolation (6/6) | Verified Mechanics | Outcome & L1 Settlement | Balances Before → After (`Vault = 0`) |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **Hand 1** (`8gTeSG9F...`) | **LIVE Pyth SOL/USD** (`$55.189002`) | ✅ A→A, B→B, ❌ cross/public | `Scan` revealed ONLY `side=1` on `ScanIntelB` (`SeatSecretB` stayed denied to A & `ScanIntelB` denied to public); `Counter-Flip` flipped B to `-1` (`counterFlipped=true`) while `ScanIntelB` stayed `1`; live `Raise`/`Call`/`Showdown` | `StandardPnlWin` (Seat A) · **Automatic `magic_action`** | A: `500 → 525` · B: `500 → 475` ✅ |
| **Hand 2** (`6m55sAjJ...`) | **Turbo Replay** (Wick-Recovery) | ✅ A→A, B→B, ❌ cross/public | Silent Liquidation visible **ONLY to B** (`liquidated=true`, `-10000 bps`, hidden from A); Ghost B raised `+50` into recovery pump; A folded | **`GhostPot`** (Seat B) · **Automatic `magic_action`** | A: `525 → 515` · B: `475 → 485` ✅ |
| **Hand 3** (`7vqe8jXc...`) | **LIVE Pyth SOL/USD** (`$55.326602`) | ✅ A→A, B→B, ❌ cross/public | Second consecutive live Pyth 30s hand confirming clean multi-hand repeatability | `StandardPnlWin` (Seat A) · **Automatic `magic_action`** | A: `515 → 525` · B: `485 → 475` ✅ |

### Representative Independently Verifiable Devnet L1 & TEE Signatures
- **Hand 1 `create_table` (L1):** [`9DmjR688...`](https://solscan.io/tx/9DmjR6882g7yYofawG42EULqo7arrLCVNyzbXXgiAn9TK4bLgTskzxRnH5w4GJECQVKzbV7zAcurGZHrePXdfWV?cluster=devnet) · `tablePda`: [`8gTeSG9FH3rEdzhXr3YUvRfRFBXc3kzc9NLvWcBpJwZz`](https://solscan.io/account/8gTeSG9FH3rEdzhXr3YUvRfRFBXc3kzc9NLvWcBpJwZz?cluster=devnet)
- **Hand 1 `scan_opponent` (TEE, 238ms):** `4cK44GTPod4XeAMQ2QX9NzxAKGHpy8VTTXRb67DA2km4snqNqcW5eA2tjxM3zRPPEvp1j5nZM5uqaSYsJTL1a2q2`
- **Hand 1 `counter_flip` (TEE, 325ms):** `mSA9DoCD2MW8Shge2zKf3PojR5q3wK3XB4x2Cf3XWbwcNBm9paSFxNRuoWX4hjA55vbu69xe5FA7M5sWKKm3fQb`
- **Hand 2 `fold_A_ghost_pot` (TEE, 752ms):** `2LeQGE7m8y1hK8iXiionmRk6ZhrYkESWiq68ijRnP3Hx8ebJBpGbN4ZgshWdC1j2uGBE99u6qtWVHT5gbUxze1ev` · `tablePda`: [`6m55sAjJgD9apEXrvLh5gjeBM1AQ1TjFeg59f92mZQZr`](https://solscan.io/account/6m55sAjJgD9apEXrvLh5gjeBM1AQ1TjFeg59f92mZQZr?cluster=devnet)
- **Hand 3 `create_table` (L1):** [`4GwUeKLg...`](https://solscan.io/tx/4GwUeKLgGRM2upAwEXhWUTe79bgCuu7igeGHhD7WWZhbstSuG1PgUccVMKDPy9fwK4RhvpQJ8cityRrocRMRoVsF?cluster=devnet) · `tablePda`: [`7vqe8jXcJN1wWav7KKn7XUJBFAvoYEnwuV2gtLR4NVA1`](https://solscan.io/account/7vqe8jXcJN1wWav7KKn7XUJBFAvoYEnwuV2gtLR4NVA1?cluster=devnet)
