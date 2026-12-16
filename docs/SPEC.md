# BLIND CALL — Canonical Single-Source-of-Truth Specification (v1.0)

> **Status:** LOCKED CANONICAL SPEC — All Rust programs, TypeScript SDK code, LiteSVM tests, and React/Canvas UI MUST strictly follow this document.  
> **Brand:** **`BLIND CALL`** — *30-Second Margin Bluff on Solana* (*Play the chart. Bluff the margin.*)  
> **Hackathon:** MagicBlock Solana Blitz v11 (*Play the Market: Entertainment Finance*)  
> **Companion Docs:** [PROJECT_STRUCTURE_AND_STACK.md](./PROJECT_STRUCTURE_AND_STACK.md) (monorepo layout & pre-flight commands) · [02-brand-identity.md](../brand/02-brand-identity.md) (CSS tokens, audio, SVGs) · [03-copy-and-viral-kit.md](../brand/03-copy-and-viral-kit.md) (UI microcopy & viral CT cards)

---

## 1. Locked Versions, Endpoints & On-Chain Constants

| Component | Exact Value | Notes |
| :--- | :--- | :--- |
| **Rust MagicBlock SDK** | `ephemeral-rollups-sdk = "0.18"` | **Pin `0.18.x`** (`devnet-tee` runs Validator `1.1.1`). Features: `["anchor", "access-control", "crank"]` for Anchor 1.x, or `["anchor-compat", "access-control", "crank"]` for Anchor 0.32.1. Never mix `anchor` + `anchor-compat`. |
| **TS MagicBlock SDK** | `@magicblock-labs/ephemeral-rollups-sdk@0.18` | **Pin `0.18.x`** (do NOT install `@latest` / `0.20.x`). |
| **Solana JS SDK** | `@solana/web3.js@^1.98.4` | 100% v1 across Anchor, Wallet Adapter, SPL Token, and MagicBlock SDK. Do NOT mix `@solana/kit`. |
| **Devnet TEE RPC / WS** | `https://devnet-tee.magicblock.app?token={token}` | `wss://devnet-tee.magicblock.app?token={token}` |
| **Devnet TEE Validator** | `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` | Delegation target for all delegated gameplay PDAs |
| **Delegation Program** | `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh` | Base-layer delegation program |
| **Permission Program** | `ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1` | ER-native `Create/Update/CloseEphemeralPermissionCpi` (NOT deprecated `CreateGroup`) |
| **Pyth Lazer Oracle** | `PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd` | SOL/USD PDA: `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu` (`["price_feed", "pyth-lazer", "6"]`). Read `i64` LE at byte 73, hardcoded `-8` expo. |

---

## 2. Canonical PDA & Account Map (Zero Mixed-Account Errors)

Every delegated PDA MUST be pre-created on Solana L1 before delegation. `TableVault` NEVER leaves L1.

| Account | PDA Seeds | Layer During Hand | Privacy / ACL | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **`Table`** | `[b"table", &table_id.to_le_bytes()]` | Delegated to `MTEW...` | Public in ER | Pot, stacks, timers, raise state, scan alert timestamps, final settlement fields |
| **`TableVaultAuth`** | `[b"vault_auth", table.key().as_ref()]` | **L1 ONLY** | Public L1 | Authority PDA signing SPL transfers out of `TableVault` |
| **`TableVault`** | `[b"vault", table.key().as_ref()]` | **L1 ONLY** | Public L1 | Standard SPL Token Account holding full escrowed stacks (`deposit_a + deposit_b`) |
| **`SeatSecret`** (×2) | `[b"seat_secret", table.key().as_ref(), &[seat_idx]]` | Delegated to `MTEW...` | **Private PER** (`[approved_signer]`) | Hidden `side`, `leverage`, `entry_price_e8`, `liq_price_e8`, `liquidated` (Ghost State). Pre-funded on L1 for ER permission rent. |
| **`ScanIntel`** (×2) | `[b"scan_intel", table.key().as_ref(), &[target_idx]]` | Delegated to `MTEW...` | **Private PER** → updated to `[target, scanner]` on Scan | Selective disclosure: holds *only* `revealed_side` + `scanned_at_ms`. Never leaks leverage, liq price, or Ghost status! |
| **`PriceFeed`** | `[b"price_feed", table.key().as_ref()]` | Delegated to `MTEW...` | Public in ER | Live SOL/USD tick state (`price_e8`, `publish_time_ms`, `is_turbo_replay`) updated every 50–200ms inside TEE |
| **`EphemeralPermission`** (×4) | `[b"permission", target_pda.key().as_ref()]` under `ACLseo...` | **Created on ER** | Managed via CPI | Created on ER via `CreateEphemeralPermissionCpi` for `SeatSecret[0..2]` and `ScanIntel[0..2]` |

---

## 3. Canonical Rust Account Structs

```rust
pub const LEVERAGE_SAFE: u16 = 50;      // -1.90% move to Silent Liquidation
pub const LEVERAGE_SPICY: u16 = 250;    // -0.38% move to Silent Liquidation
pub const LEVERAGE_DEGEN: u16 = 1000;   // -0.095% move to Silent Liquidation

pub const LIQ_THRESHOLD_BPS: i64 = -9_500;       // -95.00% maintenance margin
pub const SEAL_WINDOW_MS: i64 = 5_000;           // 5s pre-flop seal window
pub const HAND_DURATION_MS: i64 = 30_000;        // 30s live hand (Street1 15s + River 15s)
pub const STREET2_OFFSET_MS: i64 = 15_000;       // Street2 / River begins at 0:15 remaining
pub const RAISE_LOCK_REMAINING_MS: i64 = 5_000;  // No new Raise in final 5s
pub const SCAN_LOCK_REMAINING_MS: i64 = 3_000;   // No Scan in final 3s
pub const COUNTER_FLIP_WINDOW_MS: i64 = 3_000;   // 3s Counter-Flip Trap window after Scan

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Phase {
    WaitingForPlayerB,
    Sealing,
    Street1,
    Street2,
    Settling,
    Settled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum OutcomeCode {
    None,
    StandardPnlWin,
    FoldWin,
    AutoFoldTimeout,
    GhostPot,          // Liquidated (-100%) player forced opponent to fold!
    CounterFlipTrap,   // Scanned player flipped within 3s and won!
    ExposedGhost,      // Opponent exposed as liquidated ghost at 00:00 showdown!
    DeadReadScan,      // Scanner scanned, opponent didn't counter-flip, scanner won at showdown!
    SplitPotTie,       // Exact PnL tie at showdown
}

#[account]
#[derive(InitSpace)]
pub struct Table {
    pub table_id: u64,
    pub mint: Pubkey,
    pub authority_a: Pubkey,          // Real L1 wallet (ONLY destination for L1 payouts!)
    pub authority_b: Pubkey,          // Real L1 wallet (ONLY destination for L1 payouts!)
    pub approved_signer_a: Pubkey,    // Ephemeral burner signing 14ms ER txs + TEE JWT
    pub approved_signer_b: Pubkey,    // Ephemeral burner (or In-Browser Bot Keypair)

    // === FULL-STACK L1 ESCROW SOLVENCY ===
    // Hard Invariant: remaining_stack_a + remaining_stack_b + pot == deposit_a + deposit_b
    pub deposit_a: u64,               // Full stack escrowed on L1 (e.g., 100 demo USDC)
    pub deposit_b: u64,               // Full stack escrowed on L1 (e.g., 100 demo USDC)
    pub ante: u64,                    // Initial blind posted per player (e.g., 10 demo USDC)
    pub scan_fee: u64,                // Cost of TEE Scan added to pot (default: 5 demo USDC = 25% of opening pot)
    pub remaining_stack_a: u64,       // Available for Raises & Scan fees
    pub remaining_stack_b: u64,       // Available for Raises & Scan fees
    pub committed_a: u64,             // Total A put into pot this hand
    pub committed_b: u64,             // Total B put into pot this hand
    pub pot: u64,                     // Total SPL in active pot

    // === BETTING & CLOCK STATE ===
    pub pending_raise: u64,           // Uncalled raise amount (0 if none)
    pub raiser_seat: u8,              // 255 = none, 0 = A, 1 = B
    pub phase: Phase,
    pub hand_started_at_ms: i64,
    pub phase_ends_at_ms: i64,        // Sealing end OR 00:00 Showdown timestamp
    pub start_price_e8: i64,
    pub last_price_e8: i64,
    pub is_turbo_replay: bool,        // false = Live Pyth SOL/USD (default); true = Turbo Vol Replay

    // === SCAN & COUNTER-FLIP PUBLIC TELEMETRY ===
    pub a_scanned_b_at_ms: i64,       // >0 triggers B's 3s Counter-Flip alarm
    pub b_scanned_a_at_ms: i64,       // >0 triggers A's 3s Counter-Flip alarm
    pub a_sealed: bool,
    pub b_sealed: bool,

    // === SETTLEMENT TRUTH (Committed to L1 -> Consumed by SettlePayoutsL1) ===
    pub winner_seat: u8,              // 0 = A, 1 = B, 2 = SplitTie, 255 = unresolved
    pub payout_a: u64,                // Exact SPL returned to authority_a on L1
    pub payout_b: u64,                // Exact SPL returned to authority_b on L1
    pub outcome_code: OutcomeCode,
    pub revealed_side_a: i8,          // Populated ONLY at Showdown/Reveal (0 if mucked on fold)
    pub revealed_lev_a: u16,
    pub revealed_pnl_bps_a: i64,
    pub revealed_liq_a: bool,
    pub revealed_side_b: i8,
    pub revealed_lev_b: u16,
    pub revealed_pnl_bps_b: i64,
    pub revealed_liq_b: bool,
    pub settled: bool,                // Idempotency lock on L1 payout
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SeatSecret {
    pub table: Pubkey,
    pub seat_idx: u8,                 // 0 = A, 1 = B
    pub authority: Pubkey,
    pub approved_signer: Pubkey,
    pub sealed: bool,
    pub side: i8,                     // +1 = LONG, -1 = SHORT (HIDDEN in TEE)
    pub leverage: u16,                // 50 | 250 | 1000 (HIDDEN in TEE)
    pub entry_price_e8: i64,
    pub liq_price_e8: i64,
    pub realized_pnl_bps: i64,        // Crystallized PnL if player used Flip Sides
    pub marked_pnl_bps: i64,          // Current total PnL in bps (10_000 = +100%)
    pub flip_used: bool,              // Max 1x per hand
    pub counter_flipped: bool,        // True if flipped within 3s of being Scanned
    pub liquidated: bool,             // SILENT IN-TEE LIQUIDATION (Ghost State — NEVER leaks to Table!)
    pub liquidated_at_ms: i64,        // Tie-breaker if both players silently liquidate
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ScanIntel {
    pub table: Pubkey,
    pub target_seat_idx: u8,
    pub scanned: bool,
    pub revealed_side: i8,            // +1 = LONG, -1 = SHORT (snapshot at scan time!)
    pub scanned_at_ms: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct PriceFeed {
    pub table: Pubkey,
    pub price_e8: i64,                // SOL/USD * 1e8 (e.g., 184_50000000)
    pub publish_time_ms: i64,
    pub is_turbo_replay: bool,
    pub bump: u8,
}
```

---

## 4. Exact Deterministic Game Rules & Math Invariants

### A. Solvency & Betting Rules (Zero Side Pots, Zero Insolvent Raises)
1. **Escrow on L1:** Player A deposits `deposit_a` (e.g., `100_000_000` = `$100` 6-dec USDC) into `TableVault`; Player B deposits `deposit_b = deposit_a`.
2. **Ante Posting:** At `Sealing` start: `remaining_stack = deposit - ante`, `committed = ante`, `pot = 2 * ante`.
3. **Raise Validation (`player_action::Raise(amount)`):**
   - Requires `phase ∈ {Street1, Street2}` and `pending_raise == 0` (no raise-over-raise complexity in v1—respond with Call or Fold first).
   - **Anti-Griefing Raise Lock:** Requires `phase_ends_at_ms - now_ms >= 5_000` (no new raises in final 5 seconds!).
   - **No-Side-Pot Cap:** Requires `amount > 0 && amount <= remaining_stack_self && amount <= remaining_stack_opponent`.
   - Debits `remaining_stack_self -= amount`, `committed_self += amount`, `pot += amount`, sets `pending_raise = amount`, `raiser_seat = self_idx`.
4. **Call (`player_action::Call`):**
   - Requires `pending_raise > 0 && raiser_seat != self_idx`.
   - Debits `remaining_stack_self -= pending_raise`, `committed_self += pending_raise`, `pot += pending_raise`, resets `pending_raise = 0`, `raiser_seat = 255`.
5. **Fold (`player_action::Fold`):**
   - **Only enabled when facing an active raise** (`pending_raise > 0 && raiser_seat != self_idx`) — checking is strictly dominant when nothing is owed (UI hides/disables `FOLD` unless `pending_raise > 0`).
   - Opponent immediately wins `pot`:
     - `payout_winner = remaining_stack_winner + pot`
     - `payout_loser = remaining_stack_loser`
   - **Ghost Pot Detection:** If winner's `SeatSecret.liquidated == true`, sets `outcome_code = OutcomeCode::GhostPot` and reveals winner's liquidated stats on `Table` for the Showdown Card! (Loser's folded hand stays mucked.)
6. **Unanswered Raise at `00:00` → Auto-Fold:**
   - When `now_ms >= phase_ends_at_ms` and `pending_raise > 0`: the non-raising player had ≥5 full seconds to act and timed out → treated identically to Fold (`outcome_code = AutoFoldTimeout`, or `GhostPot` if raiser was liquidated!).
7. **Scan (`scan_opponent`):**
   - Allowed once per player per hand (`scanned_at_ms == 0`), requires `phase ∈ {Street1, Street2}`, `phase_ends_at_ms - now_ms >= 3_000` (guarantees full 3s Counter-Flip window!).
   - **Call-Solvency Reservation (CRITICAL):** Reserve `required_to_call = if pending_raise > 0 && raiser_seat != self_idx { pending_raise } else { 0 }`, and strictly require `remaining_stack_self >= scan_fee + required_to_call` so scanning can NEVER render an outstanding raise uncallable!
   - Default `scan_fee = 5` demo USDC (25% of opening `20` pot) to encourage active espionage & Counter-Flip mind games.
   - Debits `remaining_stack_self -= scan_fee`, `committed_self += scan_fee`, `pot += scan_fee`.
   - Copies **only** `target_seat.side` into `ScanIntel.revealed_side` + `scanned_at_ms = now_ms`.
   - Calls **`UpdateEphemeralPermissionCpi`** on `ScanIntel` adding `scanner_approved_signer` to `members` (keeping `SeatSecret` strictly locked to `target`!).
   - Writes `a_scanned_b_at_ms` / `b_scanned_a_at_ms = now_ms` on `Table` → triggers target's red 3-second Counter-Flip heartbeat!
8. **Flip Sides (`flip_sides`):**
   - Allowed once per hand (`!seat.flip_used && !seat.liquidated`), anytime in `Street1`/`Street2`.
   - Crystallizes current leg PnL into `seat.realized_pnl_bps`, sets `seat.side = -seat.side`, `seat.entry_price_e8 = current_price_e8`, recomputes `seat.liq_price_e8` using remaining margin headroom `(9_500 + realized_pnl_bps)`, sets `seat.flip_used = true`.
   - If `scanned_at_ms > 0 && now_ms - scanned_at_ms <= 3_000`: sets `seat.counter_flipped = true`! *(Note: `ScanIntel.revealed_side` is NOT updated—the opponent's paid intel is now stale/trapped!)*
9. **Fair Shared Entry Price & Lifecycle Recovery:**
   - **Shared `start_price_e8`:** Both players lock entry at `table.start_price_e8` when `Street1` starts (after both seal or 5s seal timeout), eliminating any timing advantage from sealing earlier/later.
   - **Unjoined Table Recovery (`cancel_table` on L1):** While `phase == WaitingForPlayerB`, `authority_a` may cancel and reclaim 100% of `deposit_a` from `TableVault`.
   - **Stale Feed / Disconnect Safety:** `showdown` is 100% permissionless once `now_ms >= phase_ends_at_ms`; if `PriceFeed` stalls mid-hand, `showdown` resolves safely using `table.last_price_e8` (or `SplitPotTie` if `start_price_e8 == 0`) so funds are never frozen.

### B. Fixed-Point `i128` Leverage & Silent Liquidation Math (Zero Truncation Loss!)
```rust
/// Multiply numerator terms BEFORE dividing by `entry_price_e8` so sub-basis-point moves
/// at 1000x leverage (e.g. -0.095% = -9_500 bps) never suffer premature integer truncation!
pub fn compute_leg_pnl_bps(
    entry_price_e8: i64,
    current_price_e8: i64,
    side: i8,
    leverage: u16,
) -> Result<i64> {
    require!(entry_price_e8 > 0, ErrorCode::InvalidPrice);
    let delta: i128 = (current_price_e8 as i128)
        .checked_sub(entry_price_e8 as i128)
        .ok_or(ErrorCode::MathOverflow)?;
    let numerator: i128 = delta
        .checked_mul(10_000)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_mul(side as i128)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_mul(leverage as i128)
        .ok_or(ErrorCode::MathOverflow)?;
    let pnl_bps: i128 = numerator
        .checked_div(entry_price_e8 as i128)
        .ok_or(ErrorCode::MathOverflow)?;
    Ok(pnl_bps.clamp(i64::MIN as i128, i64::MAX as i128) as i64)
}

/// Exact liquidation price given cumulative `realized_pnl_bps` headroom:
/// Liquidates when `realized_pnl_bps + leg_pnl_bps <= -9_500`.
pub fn compute_liq_price_e8(
    entry_price_e8: i64,
    side: i8,
    leverage: u16,
    realized_pnl_bps: i64,
) -> Result<i64> {
    require!(entry_price_e8 > 0 && leverage > 0, ErrorCode::InvalidPrice);
    // Remaining bps loss allowed on this leg before hitting -9_500 total:
    let headroom_bps: i128 = (9_500i128).saturating_add(realized_pnl_bps as i128).max(0);
    let denom: i128 = 10_000i128 * (leverage as i128);
    let delta_price: i128 = (entry_price_e8 as i128)
        .checked_mul(headroom_bps)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_div(denom)
        .ok_or(ErrorCode::MathOverflow)?;
    let liq = if side > 0 {
        (entry_price_e8 as i128).saturating_sub(delta_price)
    } else {
        (entry_price_e8 as i128).saturating_add(delta_price)
    };
    Ok(liq.max(1) as i64)
}
```
- **Liquidation Check (`mark_seat`):**
  - If `seat.liquidated` is already `true`, return immediately (irreversible Ghost State).
  - `total_pnl = seat.realized_pnl_bps.saturating_add(leg_pnl_bps)`.
  - If `total_pnl <= -9_500`:
    - `seat.liquidated = true`
    - `seat.marked_pnl_bps = -10_000`
    - `seat.liquidated_at_ms = now_ms`
  - Else: `seat.marked_pnl_bps = total_pnl`.

### C. Showdown Resolution (`00:00` with `pending_raise == 0`)
1. Mark both seats at final `price_e8`.
2. Reveal both `SeatSecret` summaries into `Table.revealed_*` fields.
3. Determine winner:
   - **One Ghost, One Alive:** Alive seat wins (`outcome_code = ExposedGhost`).
   - **Both Ghosts:** Seat with strictly later `liquidated_at_ms` wins (`ExposedGhost`); if identical timestamp, split pot 50/50 (`SplitPotTie`).
   - **Both Alive:** Higher `marked_pnl_bps` wins (`CounterFlipTrap` if winner `counter_flipped`, else `DeadReadScan` if winner scanned opponent who didn't counter-flip, else `StandardPnlWin`). Exact PnL tie → split pot 50/50 (`payout_a = rem_a + pot/2`, `payout_b = rem_b + (pot - pot/2)`).
4. **Conservation Assertion (Always Checked Before Commit):**
   `require_eq!(payout_a + payout_b, table.deposit_a + table.deposit_b, ErrorCode::SolvencyViolation);`

---

## 5. Complete Instruction Set (L1 → PER → L1 Magic Actions)

| # | Instruction | Layer | Signer | Action |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `mint_demo_chips` | L1 | User | Devnet-only faucet minting 500 demo USDC so lone judges play in 1 click |
| 2 | `create_table` | L1 | `authority_a` | Creates `Table`, `TableVault`, `SeatSecret[0]`, `ScanIntel[0]`, `PriceFeed` (pre-funding ER permission rent lamports); transfers `deposit_a` SPL to `TableVault` |
| 2b | `cancel_table` | L1 | `authority_a` | While `phase == WaitingForPlayerB`, returns 100% of `deposit_a` from `TableVault` to `authority_a` and closes table |
| 3 | `join_and_delegate` | L1 | `authority_b` *(or `authority_a` for Bot mode!)* | Creates `SeatSecret[1]`, `ScanIntel[1]`; transfers `deposit_b` SPL to `TableVault`; sets `phase = Sealing`, posts antes, delegates `Table`, `SeatSecret[0..2]`, `ScanIntel[0..2]`, `PriceFeed` to `MTEW...` |
| 4 | `init_permissions` | ER (TEE) | Either `approved_signer` | Idempotently invokes `CreateEphemeralPermissionCpi` on `SeatSecret[0..2]` and `ScanIntel[0..2]` (`is_private = true`, `members = [owner_approved_signer]`) |
| 5 | `seal_hand` | ER (TEE) | `approved_signer` | Validates `side ∈ {-1, 1}`, `leverage ∈ {50, 250, 1000}`; writes `SeatSecret`; transitions to `Street1` (30s countdown) when both sealed (or 5s seal timeout auto-seals default `LONG 250x`) |
| 6 | `push_price_and_tick` | ER (TEE) | Permissionless / Hydra | Updates `PriceFeed.price_e8` (from live Pyth SOL/USD or Turbo Replay), updates `Table.last_price_e8`, runs `mark_seat` on both `SeatSecret`s (Silent Liquidations!), advances `Street1 → Street2` at 15s |
| 7 | `player_action` | ER (TEE) | `approved_signer` | Executes `Raise(amt)` / `Call` / `Check` / `Fold`. On `Fold`, immediately settles & calls `MagicIntentBundleBuilder` |
| 8 | `scan_opponent` | ER (TEE) | `approved_signer` | Debits `scan_fee`, writes `ScanIntel`, invokes `UpdateEphemeralPermissionCpi`, sets `*_scanned_*_at_ms` for 3s Counter-Flip alert |
| 9 | `flip_sides` | ER (TEE) | `approved_signer` | 1x per hand directional flip + checks 3s Counter-Flip Trap window |
| 10 | `showdown` | ER (TEE) | Permissionless / Hydra | Requires `now_ms >= phase_ends_at_ms`; resolves winner/payouts, checks solvency invariant, calls `table.exit(&crate::ID)?`, invokes `CloseEphemeralPermissionCpi` on permission PDAs, and runs `MagicIntentBundleBuilder::commit_and_undelegate` + `add_post_commit_actions([SettlePayoutsL1])` |
| 11 | `settle_payouts_l1` | L1 (`#[action]`) | Magic Action | Includes the **3 auto-injected trailing accounts** (`source_program`, `escrow_auth`, `escrow`). Idempotently transfers `payout_a → authority_a_ata` & `payout_b → authority_b_ata` from `TableVault`, sets `table.settled = true` |
| 12 | `claim_payout` | L1 | Permissionless | Identical idempotent L1 settlement fallback in case a Magic Action ever drops |

> **Bot-Mode Optimization:** In `create_table_with_bot` (or `join_and_delegate` single-tx bundle), Player A's single wallet confirmation can fund both human & bot demo stacks on Devnet and delegate all PDAs in **1 click**—giving judges the 5-second zero-friction entry!

---

## 6. Frontend & In-Browser Bot Contracts

- **TEE Auth Boot:**
  ```ts
  await verifyTeeRpcIntegrity("https://devnet-tee.magicblock.app"); // throws on fail!
  const { token } = await getAuthToken(
    "https://devnet-tee.magicblock.app",
    burner.publicKey,
    async (msg) => nacl.sign.detached(msg, burner.secretKey)
  );
  ```
- **Live Oracle Mode Toggle:**
  - **Default:** `● LIVE PYTH SOL/USD` (streams real Pyth Hermes / MagicBlock SOL/USD ticks into `PriceFeed` PDA on `devnet-tee`).
  - **Optional Demo Toggle:** `⚡ TURBO VOL REPLAY` (replays real recorded high-volatility SOL/USD candle sequences through the exact same `PriceFeed` PDA so judges can reliably experience a Silent In-TEE Liquidation & Ghost Pot even during a flat market minute).
- **In-Browser Bot Personality:** Runs its own `Keypair`, its own `getAuthToken`, and its own `teeConnection`. Never reads human's `SeatSecret` from React memory—reads strictly from its own TEE connection! Scripted to occasionally **Scan** at `0:18` (letting the judge feel the crimson 3s Counter-Flip heartbeat!) and occasionally fold to aggressive raises (letting a Ghost judge pull off a **Ghost Pot**!).
- **Mandatory `● TDX ENCLAVE` Proof Drawer:** Live side-by-side readout proving (1) Public Solana Devnet RPC read of opponent `SeatSecret` = encrypted/denied, (2) Attested Intel TDX read of your `SeatSecret` = decrypted, (3) live `XXms | $0 Gas` action log, and (4) clickable Solscan L1 `SettlePayoutsL1` link.

---

## 7. Mandatory LiteSVM & E2E Test Gate Checklist

1. **Tier 1 (`tests/litesvm` — `cargo test`):**
   - Solvency conservation (`payout_a + payout_b == deposit_a + deposit_b`) across ALL 8 outcome codes.
   - `50x / 250x / 1000x` exact `i128` PnL (specifically verifying `-0.095%` at `1000x` yields `-9_500 bps` liquidation, NOT `-9_000`) + exact post-Flip `liq_price_e8`.
   - Raise cap rejects `amount > min(rem_a, rem_b)` and rejects raises at `remaining_ms < 5_000`.
   - Fold rejected when `pending_raise == 0`; allowed when facing an opponent's raise.
   - Scan rejects at `remaining_ms < 3_000` and rejects if `rem < scan_fee + required_to_call`.
   - `cancel_table` cleanly refunds `deposit_a` when unjoined and fails once Player B joins.
   - Unanswered raise at `00:00` forces `AutoFoldTimeout` (or `GhostPot` if raiser liquidated!).
   - Ghost player cannot `flip_sides`, CAN `raise`, and loses at `00:00` showdown (`ExposedGhost`).
   - `flip_sides` within `3_000ms` of scan sets `counter_flipped = true` and yields `CounterFlipTrap`.
   - `settle_payouts_l1` / `claim_payout` double-claim fails cleanly (idempotency).
2. **Tier 2 (`mb-test-validator` + `ephemeral-validator@1.1.1`):** Full delegation → `CreateEphemeralPermissionCpi` → `UpdateEphemeralPermissionCpi` → `MagicIntentBundleBuilder` + L1 `#[action]` payout.
3. **Tier 3 (Live Devnet + `devnet-tee.magicblock.app`):** Verified by **Day 2–3** with real `verifyTeeRpcIntegrity`, real `getAuthToken`, real denied public-RPC read, and Solscan L1 settlement tx!
