# BLIND CALL — Verified Late-2026 Project Structure & Tech Stack Blueprint

> Synthesized from 3 parallel primary-source research passes across `docs.magicblock.gg`, `github.com/magicblock-labs/ephemeral-rollups-sdk`, `github.com/magicblock-labs/magicblock-examples`, `Abhist17/teexas`, Anchor releases (`0.32.1` / `1.2.x`), and local machine inspection.

---

## 0. Local Machine Pre-Flight (Fix First — 5 Minutes)

Inspection of this Linux machine (`rustc 1.100.0`, `solana-cli 4.2.2` Agave, `bun 1.3.10`, `node v26.13.1`) revealed two exact blockers to fix before scaffolding:

1. **Install decoupled `cargo-build-sbf`** (Agave v4.x no longer bundles it in `/usr/bin/solana`):
   ```bash
   cargo install cargo-build-sbf --force --locked
   ```
2. **Repair broken `~/.cargo/bin/anchor` symlink** (currently points to nonexistent `~/.avm/bin/avm`; `~/.cargo/bin/avm` and `~/.cargo/bin/anchor-0.32.1.bak` exist):
   ```bash
   # Option A (Recommended — Anchor 1.x native Agave v4 + LiteSVM):
   avm install latest && avm use latest
   # Option B (Safe zero-friction fallback — Anchor 0.32.1):
   avm install 0.32.1 && avm use 0.32.1
   ```
3. **Install MagicBlock's official AI coding skill & local ER validator:**
   ```bash
   bunx skills add https://github.com/magicblock-labs/magicblock-dev-skill
   bun add -g @magicblock-labs/ephemeral-validator@1.1.1
   ```

---

## 1. Seven Critical 2026 MagicBlock Gotchas (Avoid 3 Days of Debugging)

| # | The Trap (Outdated Blogs / Defaults) | The Verified Late-2026 Fix |
| :--- | :--- | :--- |
| **1** | Installing `ephemeral-rollups-sdk@latest` (`0.20.x`) breaks `devnet-tee` (which runs **Validator `1.1.1`**, not v2.0) | **Pin `0.18.x`** in BOTH `Cargo.toml` (`version = "0.18"`) AND `package.json` (`@magicblock-labs/ephemeral-rollups-sdk@0.18`). `0.18.x` works on v1.1.1 *and* v2.0! |
| **2** | `CreatePermissionCpiBuilder` / `CreateGroup` / L1 Permissions are **DEPRECATED** and fail to compile | Enable `features = ["access-control"]` on `ephemeral-rollups-sdk = "0.18"` and use **`CreateEphemeralPermissionCpi` / `UpdateEphemeralPermissionCpi` / `CloseEphemeralPermissionCpi`** directly on the ER. Pre-fund delegated PDAs on L1 so they self-pay permission rent on ER. |
| **3** | `UpdateEphemeralPermissionCpi` reveals an **entire PDA** (risks leaking leverage/entry/liq when opponent only paid to Scan direction) | **Selective Disclosure PDA Split:** Keep full hidden position in `SeatSecret` (`members: [owner_burner]`) and write *only* the scanned direction into a dedicated **`ScanIntel` PDA** (`members: [owner_burner, scanner_burner]`). |
| **4** | Public Pyth Lazer SOL/USD PDA (`ENYwebB...`) is delegated to `devnet-eu` (`MEug...`), **not** `devnet-tee` (`MTEW...`), so `devnet-tee` may read a stale L1 copy | Verify `ENYwebB...` live ticks on `devnet-tee` in Hour 1. If stale, delegate our own lightweight `PriceFeed` PDA to **`MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`** fed gaslessly at 50ms from Pyth Hermes SSE (`hermes.pyth.network/v2/updates/price/stream`)—and if reading `ENYwebB...`, skip `pyth-solana-receiver-sdk` and read `i64` LE at **byte offset 73** with hardcoded `-8` exponent (the account's expo field reads `+8`!). |
| **5** | `ScheduleTaskArgs` / `MAGIC_PROGRAM_ID` cranks & `commit_and_undelegate_accounts` are **DEPRECATED** | Use **`MagicIntentBundleBuilder`** for commits/Magic Actions, and **Hydra Cranks** (`features = ["crank"]`, `require_hydra_crank`) or permissionless clock-verified ticks. |
| **6** | Magic Action `#[action]` handlers fail silently/misalign if missing trailing accounts, and are **non-atomic** with L1 commit | Always call `state.exit(&crate::ID)?` before `MagicIntentBundleBuilder`, include the **3 auto-injected trailing accounts** (`source_program`, `escrow_auth`, `escrow`) in `SettlePayoutsL1`, make settlement **idempotent**, AND expose a fallback `claim_payout` L1 ix. |
| **7** | `verifyTeeRpcIntegrity()` returns `void` (throws on fail), and `getAuthToken()` returns `{ token, expiresAt }` (not a string!) | Always `try { await verifyTeeRpcIntegrity(url); } catch ...` and extract `{ token }` before building `?token=${token}` (both `https://` AND `wss://`). |

---

## 2. Finalized Technology Stack (Zero Dependency Conflicts)

### On-Chain Program: **Anchor (Rust)**
- **Why Anchor over Pinocchio:** `#[ephemeral]`, `#[delegate]`, `#[action]` macros + Anchor IDL/TS client codegen save 2–3 days on a complex poker + leverage + PER state machine.
- **Anchor Version Choice:**
  - **Primary (`1.2.2` / `1.0.2`):** Native Agave v4.2.2 fit, `anchor-litesvm = "0.4"`, `ephemeral-rollups-sdk = { version = "0.18", features = ["anchor", "access-control", "crank"] }`, TS client `@anchor-lang/core`.
  - **Instant 60-Second Fallback (`0.32.1`):** If any crate conflict appears in our Day-1 compile test, use `anchor-lang = "0.32.1"` + `ephemeral-rollups-sdk = { version = "0.18", features = ["anchor-compat", "access-control", "crank"] }` + `@coral-xyz/anchor`. *(Never enable both `anchor` and `anchor-compat` simultaneously!)*
- **Zero-Popup Gameplay Auth — Ephemeral Burner `approved_signer` (SKIP external `session-keys` crate!):**
  - Store `approved_signer: Pubkey` on each `Seat` PDA during the single L1 Join/Buy-in transaction (same pattern as *Fast.Poker*).
  - Add `approved_signer` as the `Member` in `EphemeralPermission`.
  - **Huge win:** Zero external crate mismatches, AND `approved_signer` silently signs BOTH 14ms ER gameplay txs AND the `getAuthToken` TEE JWT challenge via `nacl.sign.detached(msg, burner.secretKey)`—**100% zero wallet popups** after sitting down!
  - L1 vault payouts **always** go strictly to `seat.authority` (the real user wallet), never the burner.
- **Real SPL Custody — Standard L1 SPL Vault PDA + Magic Actions (SKIP Ephemeral SPL `eATA`):**
  - Buy-in locks Devnet USDC once on L1 into `TableVault`; all raises/pot accounting inside the 30-second hand are pure `u64`/`i128` TEE accounting; payout happens once via `commit_and_undelegate` + Magic Action `SettlePayoutsL1` (plus idempotent `claim_payout` fallback).
  - Multi-hand reuse: keep `Table` + `SeatSecret` PDAs delegated across consecutive hands using `commit_accounts` (zero 2-second L1 re-delegation lag between hands!), and call `commit_and_undelegate` + Magic Action on cash-out or single-hand demo settlement.

### Frontend & Shared SDK: **Bun + Vite + React 19 + Tailwind CSS v4 + `@solana/web3.js` v1**
- **100% `@solana/web3.js` v1 (`^1.98.4`)** — Do **NOT** mix `@solana/kit` (Anchor TS client + `@magicblock-labs/ephemeral-rollups-sdk@0.18` + wallet-adapter all speak `@solana/web3.js` v1 cleanly).
- **Vite + React 19 + Tailwind v4 (`@tailwindcss/vite`) + `vite-plugin-node-polyfills`** — Zero SSR friction with Intel TDX DCAP QVL WASM, `Buffer`, and WebSockets; sub-50ms HMR; instant static deploy to Cloudflare Pages / Vercel.
- **60fps Auto-Zoomed Live Chart:** Custom **2D HTML5 `<canvas>` + `useRef` ring buffer + `requestAnimationFrame` lerp** (avoids React tick re-renders and avoids `lightweight-charts`'s integer-second timestamp collision at 50ms ticks!).
- **Lone-Judge Onchain Bot:** **In-Browser Bot Controller** holding its own ephemeral Devnet `Keypair`, its own `getAuthToken` JWT, its own `teeConnection`, and its own private `SeatSecret` PDA on `devnet-tee`—zero backend servers to deploy or crash, 100% isolated per judge, 100% real cryptographic TEE gameplay!

---

## 3. Recommended Monorepo Directory Structure

```text
blind-call/
├── Anchor.toml                         # Program IDs + localnet/devnet cluster config
├── Cargo.toml                          # Rust workspace: ["programs/*", "tests/litesvm"]
├── package.json                        # Bun workspaces: ["packages/*", "apps/*"]
├── bun.lock
├── brand/                              # Locked BLIND CALL naming, CSS tokens, microcopy & CT card kit
│   ├── 01-naming-options.md
│   ├── 02-brand-identity.md
│   └── 03-copy-and-viral-kit.md
├── docs/
│   ├── ARCHITECTURE.md                 # Game state machine, PDA schemas & 7-day plan
│   └── PROJECT_STRUCTURE_AND_STACK.md  # This blueprint
├── programs/
│   └── blind-call/
│       ├── Cargo.toml                  # anchor-lang, anchor-spl, ephemeral-rollups-sdk = "0.18"
│       └── src/
│           ├── lib.rs                  # #[ephemeral] ABOVE #[program]
│           ├── constants.rs            # Program IDs (DELeGG..., ACLseo..., MTEW..., PriCems...)
│           ├── errors.rs
│           ├── state/
│           │   ├── table.rs            # Tier 2: Public Table PDA (pot, phase, timers, winner)
│           │   ├── seat_secret.rs      # Tier 3: Private SeatSecret PDA (side, lev, entry, liq, ghost)
│           │   ├── scan_intel.rs       # Selective disclosure PDA revealed on SCAN
│           │   └── price_feed.rs       # Fallback TEE-delegated SOL/USD PriceFeed PDA
│           ├── utils/
│           │   ├── math.rs             # Checked i128 bps PnL & Silent Liquidation math
│           │   └── oracle.rs           # Zero-dep byte-73 reader + PriceFeed fallback
│           └── instructions/
│               ├── create_and_join.rs  # L1: init Table/Seats/Vault, pre-fund ER rent, delegate to TEE
│               ├── init_permissions.rs # ER: CreateEphemeralPermissionCpi (private SeatSecrets)
│               ├── seal_hand.rs        # ER: lock hidden LONG/SHORT + 10x/50x/100x
│               ├── player_action.rs    # ER: Raise / Call / Check / Fold (via approved_signer)
│               ├── scan_opponent.rs    # ER: write ScanIntel + UpdateEphemeralPermissionCpi + 3s trap flag
│               ├── flip_sides.rs       # ER: 14ms reverse + Counter-Flip Trap detection
│               ├── tick_and_liq.rs     # ER: permissionless / Hydra tick + Silent Ghost Liquidation
│               ├── showdown.rs         # ER: resolve winner + MagicIntentBundleBuilder commit_and_undelegate
│               └── settle_l1.rs        # L1 #[action] SettlePayoutsL1 (+ 3 trailing accounts) & claim_payout
├── tests/
│   ├── litesvm/                        # Tier 1 (ms): Rust anchor-litesvm unit & math edge-case suite
│   └── integration/                    # Tier 2 & 3 (s): Bun E2E tests (mb-test-validator + devnet-tee)
├── packages/
│   └── sdk/                            # "@blind-call/sdk" shared by BOTH apps/web AND tests/integration
│       ├── package.json
│       └── src/
│           ├── idl/                    # Synced Anchor IDL + TS types
│           ├── constants.ts            # Devnet endpoints, validator pubkeys, SOL/USD feed ID
│           ├── pdas.ts                 # Table, SeatSecret, ScanIntel, Permission, Vault PDAs
│           ├── tee.ts                  # verifyTeeRpcIntegrity, getAuthToken, dual L1/TEE connections
│           ├── burner.ts               # Ephemeral approved_signer Keypair + nacl.sign.detached
│           ├── bot.ts                  # In-browser real Onchain Bot Keypair strategy engine
│           └── client.ts               # High-level BlindCallClient (L1 + TEE + optimistic helpers)
└── apps/
    └── web/                            # Vite + React 19 + Tailwind CSS v4 SPA ("Backroom Terminal")
        ├── package.json                # depends on "@blind-call/sdk": "workspace:*"
        ├── vite.config.ts              # react + @tailwindcss/vite + vite-plugin-node-polyfills
        └── src/
            ├── index.css               # @import "tailwindcss"; + brand/02-brand-identity.md tokens
            ├── audio/soundEngine.ts    # 8 procedural WebAudio cues (chip slam, scan laser, heartbeat)
            ├── hooks/                  # useBlindCallTable, useLiveSolPrice, useBotOpponent
            └── components/
                ├── PokerFelt.tsx       # Midnight baize table + opponent/player cards
                ├── LiveChartCanvas.tsx # 60fps 2D Canvas + useRef ring buffer + liq/entry laser lines
                ├── ActionDock.tsx      # Zero-popup Raise/Call/Fold/Flip/Scan + 3s Counter-Flip ring
                ├── TeeProofDrawer.tsx  # Collapsible "● TDX ENCLAVE" Public RPC vs TEE live proof panel
                └── ShowdownCard.tsx    # 1200x630 Canvas/PNG viral CT receipt card generator
```

---

## 4. Three-Tier Verification & Testing Pyramid

1. **Tier 1 — `cargo test` (`litesvm` + `anchor-litesvm`, milliseconds):**
   - Test every leverage/PnL/liquidation/flip/counter-flip/ghost-pot edge case and `approved_signer` auth in-process.
2. **Tier 2 — `bun test` (`mb-test-validator` + `@magicblock-labs/ephemeral-validator@1.1.1`, seconds):**
   - Test full L1 → ER delegation → `CreateEphemeralPermissionCpi` / `UpdateEphemeralPermissionCpi` ACL isolation → `MagicIntentBundleBuilder` commit + L1 `#[action]` SPL payout locally without devnet faucet flakiness.
3. **Tier 3 — Live Solana Devnet + `https://devnet-tee.magicblock.app` (Run by Day 2–3!):**
   - Test real Intel TDX DCAP QVL attestation (`verifyTeeRpcIntegrity`), real `getAuthToken` WebSocket streaming, live SOL/USD ticks, and Solscan-verifiable L1 settlement transactions.
