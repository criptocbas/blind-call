# BLIND CALL — Phase 2C SDK Integration Contract for Astra (Ghost Frontend)

> **Owner (Backend & SDK):** Lead Backend Engineer (`engineering/phase-2c`)  
> **Consumer (Creative & Frontend):** Astra 6.3 (`creative/ghost`)  
> **Package:** `@blind-call/sdk` (`packages/sdk/src/`)  
> **Status:** Implemented, unit-tested (`14/14` tests / `106` assertions), and verified LIVE on Solana Devnet + MagicBlock Intel TDX TEE (`0` sync discrepancies across `58` live atomic checks) + clean Docker container staging E2E.

---

## 1. Root Cause of the Phase 2B Sync Discrepancy (Resolved)

In the Phase 2B `App.tsx` loop, `SeatSecret` was fetched **before** `tickMarket`, while `Table` was re-fetched **after** `tickMarket` without re-fetching `SeatSecret`. As a result:

1. For one full tick interval (~1.3s), the chart & header showed the **new** tick price (e.g., dipping past `LIQ` or recovering green) while `YOUR PNL`, `liquidated`, `ENTRY`, and `LIQ` stayed **stale by 1 tick**.
2. On the very first Street 1 frame, `SeatSecret.entryPriceE8` and `SeatSecret.liqPriceE8` were `0` until the first `tickMarket` lazily initialized them.
3. In Live Pyth mode, the 450ms visual poll could cross the liquidation line visually before an authoritative onchain `tickMarket` confirmed.

### Phase 2C Engineering Fix

- **Single-Slot Atomic TEE Fetch (`client.fetchAtomicHandState` / `client.tickMarketAndSync`):**  
  Reads `[Table, SeatSecret, ScanIntel]` in **one** `getMultipleAccountsInfoAndContext(..., "confirmed")` RPC call at the exact same TEE slot.
- **Exact Rust-Parity Fixed-Point Verification (`verifyPositionSync` in `packages/sdk/src/math.ts`):**  
  Uses identical BigInt integer arithmetic to `programs/blind-call/src/utils/math.rs` (`compute_leg_pnl_bps`, `compute_liq_price_e8`) to:
  1. Immediately populate `effectiveEntryPriceUsd` and `effectiveLiqPriceUsd` on tick 0 of Street 1 (never `null`/`0` during the opening move).
  2. Assert `0 bps` discrepancy between `Table.lastPriceE8`, `SeatSecret.markedPnlBps`, and `SeatSecret.liquidated` on every atomic snapshot.
- **Single Coherent Controller (`GameplaySessionController` in `packages/sdk/src/gameplay.ts`):**  
  Emits a single immutable `GameplayStateSnapshot` to React after every tick and every player action, replacing manual `tickLoopRef` + `pollLoopRef` + `mySeat`/`table` drift in `App.tsx`.

---

## 2. Primary Frontend Interface: `GameplaySessionController`

### Instantiation & Subscription

```ts
import {
  BlindCallBot,
  GameplaySessionController,
  type GameplayStateSnapshot,
  type GameplayDomainEvent,
  SIDE_LONG,
  SIDE_SHORT,
} from "@blind-call/sdk";

const controller = new GameplaySessionController({
  client: sess.clientA,
  bundle,
  mode: activeMode, // "guided_ghost" | "turbo" | "live"
  initialPythUsd,
  seatIdx: 0,
  curveIndex: handsCompleted,
  playerSideHint: pickSide,
  onReceipt: (receipt) => addReceipt(receipt),
  onEvent: (event: GameplayDomainEvent) => {
    switch (event.type) {
      case "liquidated":
        soundEngine.silentLiquidationCrack();
        // Trigger Ghost fracture / spectral VFX immediately on exact sync slot!
        break;
      case "counter_scanned":
        soundEngine.counterScanHeartbeat();
        // Observability: event.executedAtMs, event.detectedAtMs, event.detectionLatencyMs, event.remainingMs
        break;
      case "flip_submitted":
        // Observability: event.submittedAtMs, event.humanReactionMs
        break;
      case "flip_confirmed":
        // Observability: event.confirmedAtMs, event.confirmLatencyMs, event.counterFlipped, event.telemetry
        break;
      case "scan_revealed":
        soundEngine.scanLaser();
        break;
      case "pot_increased":
        launchChipFlight(event.from, event.deltaChips);
        break;
      case "guided_stage_changed":
        // Optional subtle Ghost tutorial toast / HUD cue: event.stage, event.cue
        break;
      case "settled":
        if (event.table.winnerSeat === 0) soundEngine.potVictory();
        break;
    }
  },
});

const unsubscribe = controller.subscribe((snapshot: GameplayStateSnapshot) => {
  setSnapshot(snapshot);
});

await controller.start();
```

Always call `unsubscribe()` and `controller.stop()` on hand reset / unmount.

---

## 3. Coherent `GameplayStateSnapshot` Contract

Render **all** HUD elements strictly from a single `snapshot` object so the chart, price readout, PnL, liquidation banner, hole cards, and action buttons are **always** from the exact same TEE slot:

| UI Surface | Authoritative Field on `GameplayStateSnapshot` | Synchronization Guarantee |
| :--- | :--- | :--- |
| **Header SOL/USD Price** | `snapshot.market?.priceUsd` *(authoritative)* · `snapshot.visualPriceUsd` *(smooth live display)* | In `turbo` and `guided_ghost`, `visualPriceUsd === market.priceUsd` (`0.00 bps` delta). In `live`, visual ticks are explicitly tagged `authoritative: false` and never alter `position.liquidated` or `position.markedPnlBps`. |
| **Chart Series** | `snapshot.chartTicks` (`Array<{ t, priceUsd, priceE8, authoritative, sequence }>`) | Authoritative ticks are appended **only** atomically alongside `snapshot.position`. |
| **Chart Entry / Liq Lines** | `snapshot.position?.effectiveEntryPriceUsd`, `snapshot.position?.effectiveLiqPriceUsd` | Populated on tick 0 of Street 1 (never missing before first tick) and updated atomically after `flipSides()`. |
| **Player PnL Readout** | `snapshot.position?.liquidated ? "-100% GHOST" : snapshot.position?.markedPnlPct` | Decoded from the **exact same TEE slot** as `snapshot.market.priceE8` (`snapshot.position.isSynchronized === true`). |
| **Silent Liquidation / Ghost State** | `snapshot.position?.liquidated` (`liquidatedAtMs`, `liquidatedAtSlot`) | Irreversible onchain; guaranteed synchronized with the wick tick that crossed `effectiveLiqPriceUsd`. |
| **Opponent Scan Reveal** | `snapshot.rivalScan?.scanned`, `snapshot.rivalScan?.revealedSide` | Atomically decoded in the same `getMultipleAccountsInfoAndContext` batch. |
| **Hand Clock & Counter-Scan Alarm** | `snapshot.timing.remainingMs`, `snapshot.timing.counterScanRemainingMs` | Interpolate smoothly between snapshots with `Math.max(0, snapshot.table.phaseEndsAtMs - nowMs)`. |
| **Action Dock Enablement** | `snapshot.capabilities` (`canSeal`, `canRaise`, `canCall`, `canFold`, `canScan`, `canFlip`, `lockedSide`, `lockedLeverage`) | Single source of truth for both onchain rules AND Guided Ghost anti-premature-completion gates (`lockedSide === 1` & `lockedLeverage === 1000` in Guided Ghost; `null` in Live/Turbo). |
| **Counter-Flip Observability** | `snapshot.counterFlipTelemetry` | Full reaction-window timestamps & latencies (`opponentScanExecutedAtMs`, `scanDetectedAtMs`, `scanDetectionLatencyMs`, `remainingWindowAtNotificationMs`, `flipSubmittedAtMs`, `humanReactionMs`, `flipConfirmedAtMs`, `flipConfirmLatencyMs`, `totalScanToFlipConfirmMs`, `counterFlipSucceeded`, `classification`). |
| **Proof Drawer Telemetry** | `snapshot.telemetry` (`authoritativeTicksConfirmed`, `syncChecksPassed`, `syncDiscrepanciesDetected`, `lastSyncSlot`, `visualVsAuthMaxDivergenceBps`) | Expose `window.__BLIND_CALL_TELEMETRY__ = snapshot.telemetry` for automated E2E verification. |

---

## 4. Guided Ghost Controls & Anti-Premature-Completion Contract

When `mode === "guided_ghost"`, `snapshot.guidedGhost` is non-null (`GuidedGhostState`). When `mode === "live"` or `mode === "turbo"`, `snapshot.guidedGhost` is **`null`** and competitive gameplay is 100% unconstrained.

### Guided Sequence Stages (`snapshot.guidedGhost.stage`)

For the introductory guided experience, the SDK locks a consistent **`LONG 1000X`** hand (`capabilities.lockedSide === SIDE_LONG`, `capabilities.lockedLeverage === 1000`, `guidedGhost.lockedSide === SIDE_LONG`, `"direction_change"` and `"leverage_change"` present in `guidedGhost.blockedActions`). Competitive `live` and `turbo` modes keep `lockedSide === null` and `lockedLeverage === null` with all directions and leverage tiers selectable.

| Step | `stage` | Locked / Blocked Controls | Recommended Ghost Frontend Presentation |
| :---: | :--- | :--- | :--- |
| 1 | `"seal_1000x"` | `capabilities.lockedSide === 1` (`LONG`) & `capabilities.lockedLeverage === 1000` (disable `SHORT`, `50X`, `250X` or show lock badges; `controller.sealHand()` enforces `LONG 1000X` onchain even if bypassed, and auto-seals `LONG 1000X` before 5s timeout!) | Clearly present the locked introductory `▲ LONG · 1000X` hand and prominent Seal CTA. |
| 2 | `"adverse_wick"` | `canRaise=false`, `canFlip=false`, `canScan=false`, `canFold=false` | Display `guidedGhost.instructionCue`. `curveStep` advances **only after** confirmed authoritative ticks and pins at the `-14.5 bps` adverse wick until onchain `seat.liquidated === true` confirms (cannot be skipped on transient RPC errors). |
| 3 | `"recovery"` | `canRaise=false`, `canFlip=false`, `canScan=false`, `canFold=false` | Ghost State VFX activates immediately (`position.liquidated === true`, `-100% GHOST`). Cue instructs player to wait for the green rebound before bluffing so the hand cannot end prematurely on the red wick. |
| 4 | `"bluff_ready"` | `canRaise=true` (`recommendedRaiseChips = 40`), `canFlip=false` (`GhostCannotFlip`) | Market is now green (`>= +5 bps` above entry) while player remains secretly liquidated! Highlight the Ghost Bluff Raise CTA (`BLUFF +$40`). |
| 5 | `"awaiting_fold"` | All actions locked while bot processes onchain Fold | Show bluff submitted indicator; `BlindCallBot` folds onchain -> `OutcomeCode::GhostPot`. |
| 6 | `"completed"` | Settling / Showdown | Display Ghost Pot Victory showdown modal + Solscan L1 `SettlePayoutsL1` proof link. |

### Bot-Level Safety & Missed-Update Resilience (Zero TEE Leakage)

`BlindCallBot` tracks **strictly public `TableState`** (`startPriceE8`, `lastPriceE8`, `handStartedAtMs`, `lastTickAtMs`) via `updateGuidedPublicTapeTracker` (never reading `SeatSecretA`, preserving 100% genuine Intel TDX isolation). It supports both direct adverse-wick observation AND delayed-poll missed-wick recovery inference (`>= +5 bps` after `>= 3s` elapsed or `>= +12 bps`), ensuring delayed bot polling can never permanently block recovery recognition while still calling any premature raise before recovery.

---

## 4B. Counter-Flip Observability Telemetry (Measuring Real Human Reaction Window)

`snapshot.counterFlipTelemetry` (`CounterFlipTelemetry`) automatically records every milestone needed to measure the real usable Counter-Flip reaction window during integration testing:

| Field | Unit / Type | Meaning |
| :--- | :---: | :--- |
| `opponentScanExecutedAtMs` | `number \| null` | Authoritative onchain `table.bScannedAAtMs` (or `aScannedBAtMs` for Seat B) |
| `scanDetectedAtMs` | `number \| null` | Client wall-clock timestamp when atomic TEE snapshot first observed the Scan |
| `scanDetectionLatencyMs` | `number \| null` | `max(0, scanDetectedAtMs - opponentScanExecutedAtMs)` |
| `remainingWindowAtNotificationMs` | `number \| null` | Usable ms left in the `3,000ms` Counter-Flip window at player notification |
| `flipSubmittedAtMs` | `number \| null` | Client wall-clock timestamp when player triggered `controller.flipSides()` |
| `humanReactionMs` | `number \| null` | `max(0, flipSubmittedAtMs - scanDetectedAtMs)` |
| `flipConfirmedAtMs` | `number \| null` | Client wall-clock timestamp when `flipSides()` confirmed on TEE |
| `flipConfirmLatencyMs` | `number \| null` | `max(0, flipConfirmedAtMs - flipSubmittedAtMs)` |
| `totalScanToFlipConfirmMs` | `number \| null` | `max(0, flipConfirmedAtMs - opponentScanExecutedAtMs)` |
| `counterFlipSucceeded` | `boolean \| null` | Authoritative onchain `SeatSecret.counterFlipped` after Flip confirmation |
| `classification` | enum | `"not_scanned" \| "window_open" \| "trapped" \| "missed_window" \| "expired_without_flip"` |

Expose `window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__ = snapshot.counterFlipTelemetry` (alongside `window.__BLIND_CALL_TELEMETRY__`) in integrated E2E runs to log the exact empirical human reaction window.

### Action Methods on `GameplaySessionController`

Replace direct `sess.clientA.*` calls during active hands with:

- `controller.sealHand(pickSide, pickLev)`
- `controller.raise(chips)` (use `snapshot.capabilities.recommendedRaiseChips`)
- `controller.call()`
- `controller.fold()`
- `controller.scanOpponent()`
- `controller.flipSides()`
- `controller.reconcileSettlement()`

All action methods automatically enforce `capabilities`, emit receipts, and perform an immediate atomic `[Table, SeatSecret, ScanIntel]` re-sync.

---

## 5. Preparation Performance Upgrades (Zero Frontend Changes Required)

The following Phase 2C optimizations are already active inside `@blind-call/sdk` and `apps/web/server/sponsorCore.ts` — Astra inherits them automatically:

- `createAttestedTeeSession` runs Intel TDX DCAP QVL verification + Ed25519 JWT auth **in parallel**.
- `POST /api/sponsor-session` executes all 10 funding/escrow/ATA/mint instructions in **1 atomic Devnet L1 tx** (pre-warmed demo mint on standalone staging).
- `client.setupBotHand` batches `create_table + join_table` into **1 atomic L1 tx**, shares a single blockhash across parallel delegation batches, and batches `init_seat_permissions(0) + init_seat_permissions(1)` into **1 atomic TEE tx** — returning granular `timings: PreparationTimings` for optional progress telemetry.

---

## 6. Preserved `data-testid` Contract for Automated Verification

Please preserve these `data-testid` attributes in the Ghost UI so Phase 2B/2C Playwright E2E and fresh-browser staging suites continue passing without selector breakage:

- Landing & Mode Selection: `mode-live`, `mode-turbo`, `mode-guided`, `play-hand-btn`
- Sealing: `pick-long`, `pick-short`, `pick-lev-50`, `pick-lev-250`, `pick-lev-1000`, `seal-hand-btn`
- Live Arena: `active-mode-badge`, `live-price`, `hand-clock`, `ghost-banner`, `counter-scan-banner`, `player-pnl`, `player-direction-card`, `player-leverage-card`, `opponent-direction-card`, `opponent-leverage-card`, `trap-sprung-badge`
- Action Dock: `btn-scan`, `btn-flip`, `btn-fold`, `btn-call`, `btn-raise`
- Settlement & Proof: `showdown-modal`, `showdown-headline`, `showdown-net-pnl`, `solscan-settlement-link`, `rematch-mode-turbo`, `rematch-btn`, `open-proof-drawer`, `retry-settlement-btn`, `abort-settling-btn`, `status-text`
