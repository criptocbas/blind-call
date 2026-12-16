# Phase 2C Integrated Reliability Stabilization

Branch: `engineering/phase-2c-stabilization` (branched from integrated checkpoint `83ee1fa`).  
Original branches (`main` at `2bb6659`, `creative/ghost` at `92fa939`, `engineering/phase-2c` at `6eabd4f`, `integration/phase-2c` at `83ee1fa`) remain untouched.

## Summary of Verification

- **Local test suite:** **44 / 44 tests passing** (`4/4` Rust math, `17/17` compiled SBF LiteSVM integration incl. `test_17_flip_sides_atomic_dual_seat_synchronization`, `21/21` SDK tests with `137 expect()` assertions incl. 7 new stabilization tests, `2/2` frontend `handFrames.test.ts`), plus Astra's isolated `creative-review.cjs` fixtures (`mini`, `laptop`, `mobile`, `desktop`) and combined production web build (`bun run build:web`).
- **Live Devnet program upgrade:** Deployed updated `blind_call` SBF binary (`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`) after extending program data by `+16384` bytes (`deploy tx: 2XR2wWjqBGjDxjg5PHurDZ2kpaFMwPuhAZ2GR3CYuhjDcj1FH6NLYucUvcAcbh6CqS7aWhtUU2ze9p5P1Z7pbqKw`).
- **Live Devnet + TEE verification (28 / 28 consecutive settled hands across 4 runs):**
  - **Compact sponsorship (2 hands):** [sponsorship-compact-2hands.json](sponsorship-compact-2hands.json) — 2/2 automatic `SettlePayoutsL1`, `vault = 0`, exact SPL conservation.
  - **Standard integrated desktop browser (5 hands):** [desktop-standard/hands.json](desktop-standard/hands.json) + [desktop-standard/hands.json.l1.json](desktop-standard/hands.json.l1.json) — 5/5 automatic `SettlePayoutsL1`, `funding: 1`, `issues: []`, `0` overflow, `0` rendered mismatches across 6,657 frames, `0` SDK sync discrepancies across 456/456 atomic checks, `85/85` authoritative ticks confirmed (`0` failed).
  - **Extended integrated mobile browser (6 hands):** [mobile-extended/hands.json](mobile-extended/hands.json) + [mobile-extended/hands.json.l1.json](mobile-extended/hands.json.l1.json) — 6/6 automatic `SettlePayoutsL1`, `funding: 1`, `issues: []`, `0` overflow, `0` rendered mismatches across 6,923 frames, `0` SDK sync discrepancies across 494/494 atomic checks (including Live Pyth Mobile Hand 6 Counter-Flip).
  - **Extended sponsorship soak (15 hands):** [sponsorship-extended-15hands.json](sponsorship-extended-15hands.json) — 15/15 automatic `SettlePayoutsL1`, `vault = 0`, exact SPL conservation (`authA` remaining `0.0445 SOL`, `authB` remaining `0.0269 SOL`).
- **Devnet SOL capacity after all runs:** `16.5523 SOL` remaining (started stabilization at `18.8384 SOL`).

---

## P0 — Expired Hand Stalled Without Recovery

### Forensics of the Original Stalled Table
Decoded live on Devnet L1 + `devnet-tee.magicblock.app`:
- **Table PDA:** `J4m4dmu4VEgLp7Qxk92DPE4aGdhVgxantvGhiVx43FUc`
- **TableVault ATA:** `7RnKsiLw...` still holding `200,000,000` raw Demo USDC (`$200`), `settled = false`
- **Delegation state:** Still owned by `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh` on L1
- **TEE state:** Frozen in `Phase::Street1` (`handStartedAtMs = 1797411187000`, `phaseEndsAtMs = 1797411217000`, `aScannedBAtMs = 1797411188000`, `lastTickAtMs = 1797411190000`) — market updates ceased 3 seconds into the hand and never reached showdown or undelegation.

### Root Cause
1. `GameplaySessionController.tickLoopStep()` awaited `syncAtomic("poll")` **before** evaluating expiration (`phaseEndsAtMs`), while holding `tickBusy = true`.
2. `BlindCallClient.fetchAtomicHandState()`, `fetchTable()`, `readLivePythSolUsd()`, and `confirmTransaction()` had no bounded timeout; a dropped WebSocket or hung RPC read could stall `tickBusy` indefinitely.
3. Exceptions in the polling loop were caught and ignored without tracking consecutive failures, exposing stall telemetry, or surfacing recovery controls.
4. When TEE returned `table === null` (e.g., after undelegation or transient unavailability), the controller ignored the null state instead of checking L1 settlement status.
5. `reconcileSettlement()` only handled `Phase::Settling` and could not recover an expired hand still in `Street1`/`Street2`.

### Fix
- **`packages/sdk/src/client.ts`:**
  - Added `withTimeout()` (`RPC_READ_TIMEOUT_MS = 7_500`) across `fetchAtomicHandState()`, `fetchTable()`, and `readLivePythSolUsd()`.
  - Added WS-drop-proof `confirmSignatureBounded()` that races WebSocket confirmation against delayed HTTP `getSignatureStatuses` fallback polling (`1.2s` delay / `750ms` cadence on TEE; `3.5s` delay / `1.8s` cadence on L1) with clean teardown and no leaked rejection on the losing branch.
  - Upgraded `reconcileSettlement(tablePda, { isTurboReplay })` so expired `Street1`/`Street2` hands execute `showdown()` before `finalizeUndelegate()` / `claimPayout()`.
- **`packages/sdk/src/gameplay.ts`:**
  - Added `ConnectionHealthState` (`snapshot.health`) tracking `lastSuccessfulSyncAtMs`, `consecutivePollFailures`, `lastPollError`, `isStalled`, `expiredWithoutSettlement`, `recoveryAvailable`, and `stallReason`.
  - Added an independent `500ms` deadline watchdog (`deadlineTimer`) completely decoupled from `tickBusy` and ordinary polling.
  - Added single-flight guards on `triggerExpiredShowdown()`, `finalizeSettlement()`, and `reconcileSettlement()` to prevent duplicate finalization or payout calls.
  - Added L1 settlement fallback check whenever TEE returns `table === null`.
- **`apps/web/src/App.tsx`:** Minimal surgical wiring in the existing `sync-delayed` status banner to show `HAND EXPIRED — SETTLEMENT DELAYED` and a `[ RECOVER / SETTLE ]` button (`data-testid="recover-expired-hand-btn"`) calling `handleReconcileSettlement()`.

### Deterministic Regression Tests (`packages/sdk/test/phase2c.test.ts`)
7 dedicated stabilization tests verifying:
1. Delayed/hung polling bounded by `rpcTimeoutMs` surfacing `health.isStalled`.
2. Unavailable (`null`) TEE table triggering L1 settlement recovery without hanging.
3. Repeated transient RPC failures updating `consecutivePollFailures` and cleanly recovering when connectivity returns.
4. Expiration during a stalled update firing independent deadline watchdog and exposing `recoveryAvailable` when showdown fails.
5. Manual recovery after connectivity returns transitioning to `finished` with L1 proof.
6. Duplicate finalization prevention & exactly-once `settle` / `showdown` / `reconcile` execution under concurrent callers.
7. Fast scan push/observer detection reducing notification latency while preserving monotonic slot ordering.

---

## P0 — Authoritative SDK Synchronization Discrepancy (Mobile Hand 6)

### Root Cause
`programs/blind-call/src/instructions/flip_sides.rs` was the **only** gameplay instruction in the Anchor program that updated shared `table.last_price_e8 = current_price` while calling `mark_seat()` exclusively on the flipping player's `SeatSecret`. Whenever the opponent executed `flip_sides` on a live Pyth tick that moved the price, the human player's `SeatSecret` retained its prior `marked_pnl_bps` until the next `tick_market` — causing an exact fixed-point mismatch against `table.last_price_e8` when fetched atomically in the interim slot.

### Fix (Zero Relaxed Tolerances, Zero Masking)
- **`programs/blind-call/src/instructions/flip_sides.rs`:**
  - Added `other_seat_secret: Box<Account<'info, SeatSecret>>` (constrained to `other_seat_secret.table == table.key()` and `other_seat_secret.seat_idx != seat_secret.seat_idx`), boxed `table` and `seat_secret` for SBF stack safety.
  - Lazily locks `entry_price_e8` and `liq_price_e8` on both seats if unset, marks the flipping seat before executing the flip (`GhostCannotFlip` preserved), and atomically executes `mark_seat(other_seat, current_price, now_ms, now_slot)` in the **same transaction and slot** as `table.last_price_e8 = current_price`.
- **IDL & Callers:** Regenerated `packages/sdk/src/idl/blind_call.json`, updated `BlindCallClient.flipSides()`, `packages/sdk/scripts/devnet-tee-e2e.ts`, and LiteSVM tests.
- **Regression Coverage:** Added `test_17_flip_sides_atomic_dual_seat_synchronization` in `tests/litesvm/src/lib.rs` testing both players flipping, shared `table.last_price_e8` advances, cumulative post-flip performance, and immediate post-action dual-seat synchronization.
- **Live Verification:** `0` discrepancies across **950 / 950** atomic sync checks (`456/456` desktop + `494/494` mobile, including Mobile Hand 6 Live Pyth Counter-Flip and live opponent Flips during sponsorship verification).

---

## P1 — Standard Sponsorship Failure on 5th-Hand Setup (`0x1`)

### Forensics
Inspected Devnet sponsor transaction `23wdKkBE...` (`authorityA = CvvXDeaX...`, `authorityB = B4ez7hdF...`):
- `authorityA` started at `130,000,000` lamports and ended after 4 hands at `3,208,160` lamports → **`31,697,960` lamports (`0.03170 SOL`) per hand** (`create_table` + `Table`/`TableVault`/`SeatSecret`/`ScanIntel`/`PriceFeed` rent + 6x delegation fees).
- `authorityB` started at `80,000,000` lamports and ended after 4 hands at `35,169,300` lamports → **`11,207,675` lamports (`0.01121 SOL`) per hand**.
- `burnerA` and `burnerB` consumed `0` lamports on MagicBlock TEE (zero-fee execution).
- Hand 5 failed in `create_table` simulation with SystemProgram `0x1` (`InsufficientFunds`) because `3.21M < 31.70M`.
- Audit also revealed hidden shortfalls in previous `compact` (`60M / 31.70M = 1.89` hands) and `extended` (`340M / 31.70M = 10.73` hands).

### Right-Sized Empirical Profiles (`apps/web/server/sponsorCore.ts`)

| Profile | Min Hands | `authA` | `authB` | `burner` (×2) | `escrow` (×2) | Total / Session | Verified Live Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `compact` | 2 | `0.075 SOL` | `0.028 SOL` | `0.002 SOL` | `0.004 SOL` | `0.1191 SOL` | **2 / 2 hands** (`authA` rem `0.0116 SOL`) |
| `standard` | 5 | `0.180 SOL` | `0.068 SOL` | `0.003 SOL` | `0.006 SOL` | `0.2701 SOL` | **5 / 5 hands** (desktop browser, 1 funding) |
| `extended` | 15 | `0.520 SOL` | `0.195 SOL` | `0.005 SOL` | `0.012 SOL` | `0.7531 SOL` | **15 / 15 hands** (`authA` rem `0.0445 SOL`) + **6 / 6 mobile** |

---

## P1 — Counter-Flip Notification Performance (3-Second Rule Preserved)

### Changes (`packages/sdk/src/gameplay.ts`)
- Added a non-blocking read-only fast sync observer (`fastSyncIntervalMs = 450ms`) independent of the 1,000ms market-tick write cycle.
- Added a push `teeConnection.onAccountChange(tablePda)` subscription (cleaned up in `stop()`) that immediately triggers an atomic snapshot fetch when the opponent modifies `Table` (e.g., `scan_opponent`), guarded by strict monotonic slot ordering (`lastAppliedSlot`).
- The onchain `COUNTER_FLIP_WINDOW_MS = 3_000` game rule was **not modified**.

### 5-Stage Measured Breakdown (Baseline vs. Stabilized, in ms)

| Run / Hand | Chain Stamp → Detect | Detect → UI Banner | Usable Estimate | Actionable → Submit | Submit → Confirm | Total Stamp → Confirm | Outcome |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| *Baseline mobile 3 live* | *1,392* | *23* | *1,585* | *349* | *571* | *2,335* | *trapped* |
| *Baseline mobile 4 turbo* | *1,665* | *15* | *1,320* | *368* | *344* | *2,392* | *trapped* |
| *Baseline mobile 6 live* | *907* | *22* | *2,071* | *366* | *330* | *1,625* | *trapped* |
| **Stabilized desktop 2 turbo** | **681** | **18** | **2,301** | **341** | **269** | **1,309** | **trapped** |
| **Stabilized desktop 3 live** | **403** | **11** | **2,586** | **272** | **220** | **906** | **trapped** |
| **Stabilized desktop 5 live** | **135** | **8** | **2,857** | **289** | **322** | **754** | **trapped** |
| **Stabilized mobile 3 live** | **715** | **19** | **2,266** | **383** | **166** | **1,283** | **trapped** |
| **Stabilized mobile 4 turbo** | **836** | **8** | **2,156** | **386** | **285** | **1,515** | **trapped** |
| **Stabilized mobile 6 live** | **563** | **11** | **2,426** | **323** | **283** | **1,180** | **trapped** |

### Assessment & Recommendation on the 3-Second Window
- **Latency improvement:** Mobile usable window increased from **1.32–2.07s → 2.16–2.43s** (+355 to +836 ms), and desktop usable window reached **2.30–2.86s** (with `135ms` fastest detection; note that Solana `Clock::unix_timestamp` has 1,000ms integer floor granularity, so up to ~500ms average quantization is inherent to the `Chain Stamp → Detect` column).
- **Verdict:** Notification improvements make the 3-second window **comfortable for automated tests and attentive desktop players** (~2.3–2.86s usable, ~220–320ms confirm). For **casual first-time mobile human players** (reading the crimson alert ~800ms + thumb reach ~400ms + TEE confirm ~300ms + network jitter ~400ms ≈ 1.9–2.4s), the 2.16–2.43s mobile window is now playable rather than broken, though still tight under mobile cellular jitter. We recommend keeping `3.0s` for the Blitz competitive feel if playtests feel responsive, or considering a modest bump to `4.0s` in a future gameplay-tuning pass if human mobile playtesting shows high missed-trap rates.

---

## Intermediate Unsuccessful Attempt & Observed Edge Events (Transparent Record)

1. **First Desktop Standard Verification (`desktop-standard/failure.json`):** Exposed a regression introduced by our initial `confirmSignatureBounded` implementation: immediate `180ms` HTTP `getSignatureStatuses` polling during concurrent L1 delegation transactions triggered 175 Devnet RPC `429` console errors and 4 unhandled timeout rejection `"Error"` pageerrors on the losing `Promise.race` branch. **Fixed** by delaying fallback HTTP polling (`1.2s` TEE / `3.5s` L1 at `750ms` / `1.8s` cadence) and suppressing rejection on the losing race branch once settled. Subsequent 5-hand desktop and 6-hand mobile runs recorded **`issues: []` (0 console errors, 0 pageerrors, 0 429s)**.
2. **Mobile Hand 5 (`guided`) Transient Failed Tick:** Recorded `authoritativeTicksConfirmed: 6, authoritativeTicksFailed: 1`. The critical-wick retry guard retried cleanly without skipping the wick, completed all 6 guided stages, and settled automatically as `GHOST POT VICTORY` (`+$15`, `vault = 0`).

---

## SDK Interface Notes for Astra (Zero Breaking Changes)

All SDK changes are strictly **additive** and backward-compatible with Astra's integrated frontend:

- **`GameplayStateSnapshot.health: ConnectionHealthState`** (new field on snapshot):
  - `lastSuccessfulSyncAtMs: number`
  - `consecutivePollFailures: number`
  - `lastPollError: string | null`
  - `isStalled: boolean`
  - `expiredWithoutSettlement: boolean`
  - `recoveryAvailable: boolean`
  - `stallReason: string | null`
- **`GameplayControllerConfig`** (new optional fields, safe defaults built in):
  - `rpcTimeoutMs?: number` (default `7_500`)
  - `fastSyncIntervalMs?: number` (default `450`)
  - `stallThresholdMs?: number` (default `6_000`)
- **`BlindCallClient.reconcileSettlement(tablePda, opts?)`**:
  - Added optional `opts?: { isTurboReplay?: boolean }` so expired active hands can be settled cleanly via `showdown()` before `finalizeUndelegate()` / `claimPayout()`.
- **`BlindCallClient.flipSides(...)`**:
  - Function signature unchanged; internally resolves and passes both `seatSecret` and `otherSeatSecret` PDAs to match the upgraded onchain `FlipSides` instruction.
- **`apps/web/src/App.tsx`**:
  - Only ~20 lines touched inside the existing `sync-delayed` banner and `handleReconcileSettlement()` to wire `data-testid="recover-expired-hand-btn"` when an active hand expires/stalls. Zero visual redesign.
