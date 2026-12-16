# BLIND CALL — Two-Human PvP Multiplayer Architecture & Implementation Plan

> **Target Phase:** Phase 3 (Multiplayer PvP)  
> **Foundation Already Live Onchain (`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`):**  
> The Solana Anchor PER program **already supports** 2-human PvP natively (`is_bot_table: false` enforces `authority_b != authority_a` and `approved_signer_b != approved_signer_a`, `cancel_table` refunds 100% if unmatched, independent per-seat `SeatSecret` / `ScanIntel` Intel TDX ACLs, permissionless `tick_market` in Live mode, deterministic pre-expiration `showdown`, and permissionless `finalize_undelegate` + `claim_payout`).  
> **SDK Building Blocks Shipped in Phase 2C:** `packages/sdk/src/pvp.ts` (`encodeTableCode`, `decodeTableCode`, `buildPvpJoinUrl`, `parseJoinCodeFromUrl`, `savePvpSessionToStorage`, `loadPvpSessionFromStorage`).

---

## 1. Architecture Goals & Security Invariants

1. **Zero Central Matchmaking Database Required:**  
   Every PvP table is addressed purely by its deterministic onchain PDA derived from a checksummed, human-friendly table code (`BC-XXXX-XXXX-XXXX-XX`).
2. **True Cryptographic Isolation Between Humans:**  
   Player A's browser **never** holds Player B's wallet, `approved_signer` burner key, or TEE JWT (and vice versa). Each browser independently verifies Intel TDX remote attestation and authenticates its own `approved_signer` to `devnet-tee.magicblock.app`.
3. **Zero Popups Mid-Hand:**  
   Each player signs **at most 1 L1 wallet transaction** to enter a table (`create_table` for Host / Seat A, `join_table` + PDA delegations for Challenger / Seat B). All mid-hand actions (`seal_hand`, `raise`, `call`, `fold`, `scan_opponent`, `flip_sides`, `showdown`) are signed silently by the player's session-scoped `approved_signer` burner on MagicBlock TEE.
4. **Zero Stuck Funds Under Any Disconnect:**  
   Every phase has a permissionless or unilateral exit path: `cancel_table` before join; `showdown` (with Phase 2C deterministic pre-expiration closing price) + `finalize_undelegate` + `claim_payout` after join.

---

## 2. Shareable Table Codes & Deep Links (Implemented in `packages/sdk/src/pvp.ts`)

### Wire Format (10 Bytes = 16 Crockford Base32 Characters)

```
Byte 0       : [Version: 4 bits = 0x1] | [Reserved: 3 bits = 0] | [Mode: 1 bit (0=live, 1=turbo)]
Bytes 1..8   : table_id (uint64 big-endian)
Byte 9       : CRC-8 (poly 0x07) over bytes 0..8
Formatted    : BC-XXXX-XXXX-XXXX-XX
Join URL     : https://<host>/?join=BC-XXXX-XXXX-XXXX-XX
```

- Uses Crockford Base32 (`I`/`L` -> `1`, `O` -> `0`, case-insensitive, hyphens optional) to eliminate transcription mistakes when shared over Discord/Telegram/X.
- Single-character typos fail CRC-8 immediately before any RPC call.
- `decodeTableCode(code)` returns `{ tableId, mode, tablePda }` deterministically.

---

## 3. Authenticated Independent Sessions

### Session Modes

| Mode | Authority Identity | Funding / Chips | Burner (`approved_signer`) |
| :--- | :--- | :--- | :--- |
| **Wallet PvP (Primary)** | Connected Solana Wallet Adapter (`Phantom`, `Backpack`, `Solflare`) | Player's own Devnet USDC/Demo-USDC ATA + SOL for L1 entry | Ephemeral `Keypair` stored in `sessionStorage` keyed by `tableId` |
| **Demo-Sponsored PvP (Zero-Friction Devnet Testing)** | Fresh browser-local `authority` `Keypair` persisted in `sessionStorage` | New server endpoint `POST /api/sponsor-seat` (1-seat atomic L1 tx funding ONLY the requesting player's `authority`, `burner`, MagicBlock escrow, and Demo USDC ATA — strictly independent from the opponent!) | Ephemeral `Keypair` stored in `sessionStorage` |

### Server Endpoint Addition (`POST /api/sponsor-seat`)

- Accepts `{ authority, burner, mint? }` (single seat, ~0.49 SOL instead of 0.89 SOL).
- Uses the same pre-warmed `BLIND_CALL_DEMO_MINT` so **any two fresh browsers** on the same staging server automatically share the exact same SPL mint and can join each other's tables immediately!
- Applies the same per-IP rate limiting, daily cap, and optional `STAGING_ACCESS_TOKEN` gate from `sponsorCore.ts`.

---

## 4. Two-Human Handshake, Delegation & Readiness Protocol

```mermaid
sequenceDiagram
    participant A as Player A (Host Browser)
    participant L1 as Solana Devnet L1
    participant TEE as MagicBlock Intel TDX TEE
    participant B as Player B (Challenger Browser)

    A->>TEE: createAttestedTeeSession(burnerA) [parallel TDX + JWT]
    A->>L1: create_table(tableId, burnerA, is_bot_table=false)
    Note over A,L1: Phase = WaitingForPlayerB<br/>A shares BC-XXXX-XXXX-XXXX-XX<br/>(A may call cancel_table for 100% refund anytime)

    B->>B: decodeTableCode(code) -> tableId, tablePda
    B->>L1: fetchTable(tablePda, "L1") -> verify phase == WaitingForPlayerB & mint/stakes
    B->>TEE: createAttestedTeeSession(burnerB) [parallel TDX + JWT]
    B->>L1: join_table(burnerB) -> Phase = Preparing
    B->>L1: delegate_pda x6 (3 concurrent batched txs, shared blockhash)
    Note over A,B: Both browsers poll L1/TEE for delegation propagation (120ms)

    par Permission Initialization (Idempotent)
        A->>TEE: init_seat_permissions(0) [or combined AB if delegated]
        B->>TEE: init_seat_permissions(1)
    end
    Note over TEE: perms_ready_a && perms_ready_b -> Phase::Sealing (Full 5s clock starts!)

    par Independent Gameplay via GameplaySessionController
        A->>TEE: seal_hand(0) / raise / scan / flip / tick_market (primary)
        B->>TEE: seal_hand(1) / call / fold / scan / flip / tick_market (failover)
    end

    Note over TEE,L1: Fold or 00:00 Showdown -> 4-Perm Close + 6-PDA Undelegate + Magic Action SettlePayoutsL1
```

### Why Challenger (Seat B) Runs the 6 Delegations Immediately After `join_table`

- `delegate_pda` only checks `payer: Signer` and PDA seeds — it does **not** require `authority_a` to sign!
- Having Seat B submit `join_table` followed immediately by the 3 parallel delegation batches eliminates a full cross-browser coordination round-trip back to Seat A, cutting PvP table start latency by **~2–3 seconds**!
- **Failover:** If Seat B disconnects right after `join_table` (before delegating all 6 PDAs), Seat A's client detects `table.phase === "preparing"` on L1 for `> 4s` and automatically submits any remaining undelegated PDAs!

---

## 5. Authoritative Market Tick Coordination (Live Pyth & Turbo PvP)

| Mode | Primary Ticker | Failover Ticker | Collision / Fairness Behavior |
| :--- | :--- | :--- | :--- |
| **Live Pyth (`isTurboReplay: false`)** | Seat A (`GameplaySessionController`, `1,250ms` cadence) | Seat B checks `Date.now() - table.lastTickAtMs > 2_300ms`; if stale, Seat B cranks permissionless `tick_market(null)`! | `tick_market` reads the exact same `ENYwebB...` Pyth Lazer PDA on TEE regardless of who cranks it; both players stay synchronized via atomic `[Table, SeatSecret, ScanIntel]` slot fetches. |
| **Turbo Replay (`isTurboReplay: true`)** | Deterministic curve selected by `Number(tableId % BigInt(TURBO_REPLAY_CURVES_BPS.length))` with **zero random jitter** (`jitter = 0`) so both seats compute identical prices per step `Math.floor((now - handStartedAtMs) / 1250)`. Seat A pushes primary ticks. | Seat B pushes step `k` ONLY if `Date.now() - table.lastTickAtMs > 2_300ms`. | Both `approved_signer_a` and `approved_signer_b` are authorized Turbo pushers onchain; deterministic curve removes host advantage! |

---

## 6. Reconnect Handling & Crash Recovery

Every active PvP table persists a `PersistedPvpSession` record in `sessionStorage` (`packages/sdk/src/pvp.ts`):

```ts
{
  version: 1,
  tableCode, tableId, seatIdx, mode,
  authorityPubkey, burnerSecretKey, mint, ataA, ataB, savedAtMs
}
```

### Reconnect State Machine (`rehydratePvpTable(tableId)`)

On page refresh, tab crash, or transient Wi-Fi drop:

1. **Restore Identity:** Load `PersistedPvpSession` from `sessionStorage`, reconstruct `burner` `Keypair`, and re-acquire a fresh TEE JWT via `createAttestedTeeSession(burner)` (no wallet popup!).
2. **Inspect L1 `Table` Account Owner:**
   - **Owner === `BLIND_CALL_PROGRAM_ID` (On Solana L1):**
     - `WaitingForPlayerB`: Resume waiting room (with copyable code + `Cancel & Refund 100%` button).
     - `Preparing`: Check which of the 6 PDAs are still owned by `BLIND_CALL_PROGRAM_ID` and finish delegating them.
     - `Settling` & `!settled`: Immediately run permissionless `claim_payout` (`client.reconcileSettlement`)!
     - `Settled`: Fetch final `Table` + `findL1SettlementTx` and display the Showdown Receipt Modal.
   - **Owner === `DELEGATION_PROGRAM_ID` (`DELeGG...`, Delegated on Intel TDX TEE):**
     - Call `client.fetchAtomicHandState(bundle, seatIdx, { includeRivalScan: true })`.
     - `Preparing`: Call `init_seat_permissions(seatIdx)` (idempotent — skips already-created permissions!).
     - `Sealing` / `Street1` / `Street2`: Attach `GameplaySessionController` immediately at the current authoritative slot & clock!
     - `Settling`: Call `reconcileSettlement` (`finalize_undelegate` -> `waitForL1Settlement` -> `claim_payout` fallback).

---

## 7. Reliable Settlement & Adversarial Failure Matrix

| Failure Scenario | Onchain & SDK Guarantee | Fund Safety Outcome |
| :--- | :--- | :--- |
| **Challenger never joins** | Host clicks **Cancel Table** -> `cancel_table` returns `100%` of `deposit_a` from `TableVault` to `authority_a_ata`. | Zero loss. |
| **Opponent disconnects during `Sealing`** | `tick_market` auto-seals AFK seat to default `LONG 250x` at `phase_ends_at_ms` -> hand starts cleanly. | Hand plays normally. |
| **Opponent disconnects mid-hand (no pending raise)** | Remaining player ticks to `00:00` (or raises before 00:05 to force `AutoFoldTimeout`!) -> calls `showdown` -> L1 Magic Action settles both ATAs directly. | Exact SPL conservation (`vault == 0`). |
| **Both players disconnect mid-hand** | Either player on reconnect (or any permissionless keeper) invokes `showdown` -> Phase 2C **deterministic pre-expiration closing price** locks the exact last pre-expiry price regardless of delay (`+5s` or `+1h`) -> `SettlePayoutsL1` / `claim_payout`. | Deterministic & 0 stuck funds. |
| **Magic Action drops on Devnet congestion** | `waitForL1Settlement` detects undelegated `Settling` table after 10 polls and automatically triggers permissionless `claim_payout`; UI also exposes `reconcileSettlement()`. | Guaranteed L1 payout. |
| **TEE undelegation stalls in `Settling`** | `waitForL1Settlement` / `reconcileSettlement` invokes permissionless `finalize_undelegate` to close permissions, undelegate all 6 PDAs, and re-schedule `SettlePayoutsL1`. | Guaranteed recovery. |

---

## 8. Phased Implementation Roadmap (Phase 3)

| Milestone | Owner | Concrete Deliverables |
| :--- | :--- | :--- |
| **3A — SDK PvP Client & Single-Seat Sponsor** | Backend Lead | Add `POST /api/sponsor-seat` in `sponsorCore.ts`; add `createPvpTable`, `joinAndDelegatePvpTable`, `cancelPvpTable`, `rehydratePvpTable`, and failover-ticker mode in `GameplaySessionController`. |
| **3B — Dual-Browser Automated PvP E2E** | Backend Lead | Playwright 2-context Devnet E2E (`Browser A` creates table -> copies `BC-...` code -> `Browser B` joins via `/?join=...` -> verifies 6/6 hardware ACL isolation across separate browsers -> live Scan/Flip/Raise/Showdown + mid-hand tab-reload reconnect test -> L1 SPL conservation proof). |
| **3C — PvP Lobby & Reconnect UI** | Astra 6.3 | Host/Join modal with copyable code & deep link, waiting-room cancel button, reconnect banner, and Wallet Adapter toggle alongside Demo PvP. |
