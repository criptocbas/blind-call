import { LeverageTier, PositionSide, SIDE_LONG, SIDE_SHORT } from "./constants";
import type { SeatSecretState, TableState } from "./client";
import { computeDirectionalMoveBps } from "./math";

/** Introductory Guided Ghost experience strictly locks LONG 1000x. */
export const GUIDED_GHOST_LOCKED_SIDE: PositionSide = SIDE_LONG;
export const GUIDED_GHOST_LOCKED_LEVERAGE: LeverageTier = 1000;

/**
 * Index of the critical adverse liquidation wick in `GUIDED_GHOST_BASE_CURVE_BPS`.
 * `GameplaySessionController` pins progression here until onchain `seat.liquidated === true`
 * is confirmed, making it impossible to skip the adverse wick on transient RPC failures.
 */
export const GUIDED_CRITICAL_WICK_STEP_INDEX = 1;

/**
 * Deterministic Guided Ghost Bluff Demo curve (basis points from start price):
 *  - Tick 0 (-3.5 bps): Immediate adverse pressure (-35% PnL at 1000x, alive)
 *  - Tick 1 (-14.5 bps): Breaches -9.5 bps liquidation line -> Irreversible Silent In-TEE Liquidation!
 *  - Tick 2 (-13.0 bps): Sustained adverse wick visibility window
 *  - Tick 3 (-3.5 bps): Sharp V-shaped bounce begins while Ghost remains locked at -100%
 *  - Tick 4 (+6.5 bps): Crosses green above entry!
 *  - Tick 5 (+15.5 bps): Strong recovery pump -> unlocks Ghost Bluff Raise!
 *  - Ticks 6..19 (+22..+35 bps): Sustained recovery so opponent fold is completely convincing
 */
export const GUIDED_GHOST_BASE_CURVE_BPS: readonly number[] = [
  -3.5, -14.5, -13.0, -3.5, 6.5, 15.5, 22.0, 26.0, 28.5, 27.0, 30.5, 29.0, 32.0,
  30.5, 33.0, 31.5, 34.0, 32.5, 35.0, 33.5,
];

/** Minimum favorable recovery move (in bps from entry) required before unlocking the Guided Ghost Bluff Raise. */
export const GUIDED_RECOVERY_THRESHOLD_BPS = 5.0;

/** Minimum adverse wick move (in bps) observed on public Table price for direct wick recognition. */
export const GUIDED_PUBLIC_WICK_THRESHOLD_BPS = 10.0;

/**
 * Fallback public recovery thresholds when a delayed bot poll missed the transient adverse wick ticks:
 * Because `GameplaySessionController` never emits positive recovery ticks (`>= +5 bps`) until onchain
 * liquidation is confirmed, observing strong positive recovery after `>= 3s` elapsed (or `>= +12 bps`)
 * on public `TableState` alone proves post-wick recovery without ever touching `SeatSecretA`.
 */
export const GUIDED_MISSED_WICK_MIN_ELAPSED_MS = 3_000;
export const GUIDED_MISSED_WICK_STRONG_RECOVERY_BPS = 12.0;

export function getGuidedGhostCurveBpsV2(
  playerSide: PositionSide = GUIDED_GHOST_LOCKED_SIDE
): number[] {
  const dir = playerSide === SIDE_SHORT ? -1 : 1;
  return GUIDED_GHOST_BASE_CURVE_BPS.map((v) => Number((v * dir).toFixed(2)));
}

/**
 * Computes the next Guided Ghost curve step ONLY AFTER an authoritative tick confirms.
 *
 * Guarantees:
 * - Failed tick submissions do NOT call this function, so `curveStep` never skips ahead.
 * - Progression cannot move past the critical adverse wick (`index 1`) until onchain
 *   `seatLiquidated === true` is confirmed in the atomic TEE snapshot!
 */
export function advanceGuidedCurveStepOnConfirmedTick(params: {
  currentStep: number;
  seatLiquidated: boolean;
  curveLength?: number;
}): number {
  const maxIdx = Math.max(0, (params.curveLength ?? GUIDED_GHOST_BASE_CURVE_BPS.length) - 1);
  if (params.currentStep < GUIDED_CRITICAL_WICK_STEP_INDEX) {
    return Math.min(GUIDED_CRITICAL_WICK_STEP_INDEX, maxIdx);
  }
  if (!params.seatLiquidated) {
    // Pin strictly to the critical adverse wick step until onchain liquidation confirms!
    return Math.min(GUIDED_CRITICAL_WICK_STEP_INDEX, maxIdx);
  }
  return Math.min(params.currentStep + 1, maxIdx);
}

export type GuidedGhostStage =
  | "preparing"
  | "seal_1000x"
  | "adverse_wick"
  | "recovery"
  | "bluff_ready"
  | "awaiting_fold"
  | "completed";

export type GuidedBlockedAction =
  | "raise"
  | "flip"
  | "scan"
  | "fold"
  | "direction_change"
  | "leverage_change";

export interface GuidedGhostState {
  active: true;
  stage: GuidedGhostStage;
  lockedSide: PositionSide;
  lockedLeverage: 1000;
  playerSide: PositionSide;
  adverseWickObserved: boolean;
  irreversibleLiquidationConfirmed: boolean;
  recoveryConfirmed: boolean;
  recoveryMoveBps: number;
  bluffSubmitted: boolean;
  opponentFolded: boolean;
  blockedActions: GuidedBlockedAction[];
  instructionCue: string;
  stepIndex: number;
  totalSteps: 6;
}

export type GuidedRecoverySource =
  | "none"
  | "observed_wick_and_recovery"
  | "inferred_post_wick_recovery";

export interface GuidedPublicTapeTracker {
  adverseWickSeen: boolean;
  inferredPostWickRecovery: boolean;
  recoverySeenAfterWick: boolean;
  recoverySource: GuidedRecoverySource;
  worstAdverseBps: number;
  bestRecoveryBps: number;
  samplesObserved: number;
}

export function createGuidedPublicTapeTracker(): GuidedPublicTapeTracker {
  return {
    adverseWickSeen: false,
    inferredPostWickRecovery: false,
    recoverySeenAfterWick: false,
    recoverySource: "none",
    worstAdverseBps: 0,
    bestRecoveryBps: 0,
    samplesObserved: 0,
  };
}

/**
 * Updates a public-only Guided Ghost tracker from `TableState` alone (never reads `SeatSecretA`!).
 * Used by `BlindCallBot` in `guided_ghost` mode to preserve 100% genuine TEE isolation
 * while guaranteeing:
 *  1. Premature raises BEFORE or DURING the adverse wick NEVER trigger a premature fold.
 *  2. Delayed bot polling that misses the transient adverse wick frames STILL recognizes
 *     post-wick green recovery once public `TableState` reaches `>= +5 bps` (with `>= 3s`
 *     elapsed since hand start) or strong recovery (`>= +12 bps`).
 */
export function updateGuidedPublicTapeTracker(
  tracker: GuidedPublicTapeTracker,
  table: TableState,
  expectedPlayerSide: PositionSide = GUIDED_GHOST_LOCKED_SIDE,
  nowMs?: number
): GuidedPublicTapeTracker {
  if (table.startPriceE8 <= 0 || table.lastPriceE8 <= 0) return tracker;
  if (table.phase !== "street1" && table.phase !== "street2") return tracker;

  tracker.samplesObserved++;
  const moveBps = computeDirectionalMoveBps(
    table.startPriceE8,
    table.lastPriceE8,
    expectedPlayerSide
  );

  if (moveBps < tracker.worstAdverseBps) {
    tracker.worstAdverseBps = moveBps;
  }
  if (moveBps <= -GUIDED_PUBLIC_WICK_THRESHOLD_BPS) {
    tracker.adverseWickSeen = true;
  }
  if (moveBps > tracker.bestRecoveryBps) {
    tracker.bestRecoveryBps = moveBps;
  }

  // Path 1: Directly observed adverse wick followed by green recovery
  if (tracker.adverseWickSeen && moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS) {
    tracker.recoverySeenAfterWick = true;
    tracker.recoverySource = "observed_wick_and_recovery";
    return tracker;
  }

  // Path 2: Delayed-poll resilience — public tape is already firmly in post-wick green recovery!
  // Because the guided curve opens strictly negative and never crosses positive before onchain
  // liquidation, reaching >= +5 bps after >= 3s elapsed (or >= +12 bps at any point) strictly
  // implies the adverse wick already occurred without needing any private SeatSecretA access.
  const refTimeMs =
    table.lastTickAtMs > table.handStartedAtMs
      ? table.lastTickAtMs
      : nowMs ?? Date.now();
  const elapsedMs =
    table.handStartedAtMs > 0 ? Math.max(0, refTimeMs - table.handStartedAtMs) : 0;

  if (
    !tracker.recoverySeenAfterWick &&
    ((moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS &&
      elapsedMs >= GUIDED_MISSED_WICK_MIN_ELAPSED_MS) ||
      moveBps >= GUIDED_MISSED_WICK_STRONG_RECOVERY_BPS)
  ) {
    tracker.inferredPostWickRecovery = true;
    tracker.recoverySeenAfterWick = true;
    tracker.recoverySource = "inferred_post_wick_recovery";
  }

  return tracker;
}

/**
 * Deterministic reducer for the introductory Guided Ghost sequence (locked to LONG 1000x).
 * Enforces the full 6-beat narrative:
 *   1. Seal locked LONG 1000x position
 *   2. Adverse wick breaches -9.5 bps threshold
 *   3. Irreversible silent liquidation inside Intel TDX
 *   4. Green V-shaped market recovery while Ghost remains -100%
 *   5. Player slams Ghost Bluff Raise (unlocked ONLY after recovery!)
 *   6. Opponent folds -> GhostPot victory & L1 settlement
 */
export function deriveGuidedGhostState(params: {
  table: TableState | null;
  seat: SeatSecretState | null;
  playerSide?: PositionSide;
  publicTracker: GuidedPublicTapeTracker;
}): GuidedGhostState {
  const { table, seat, publicTracker } = params;
  // Introductory guided scenario is consistently locked to LONG 1000x
  const effectiveSide: PositionSide =
    seat?.sealed && (seat.side === SIDE_LONG || seat.side === SIDE_SHORT)
      ? (seat.side as PositionSide)
      : GUIDED_GHOST_LOCKED_SIDE;

  const baseLocked = {
    active: true as const,
    lockedSide: GUIDED_GHOST_LOCKED_SIDE,
    lockedLeverage: 1000 as const,
    playerSide: effectiveSide,
    totalSteps: 6 as const,
  };

  if (!table || table.phase === "waitingForPlayerB" || table.phase === "preparing") {
    return {
      ...baseLocked,
      stage: "preparing",
      adverseWickObserved: false,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: 0,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue: "Preparing private Intel TDX table for Guided Ghost intro (LONG 1000X)...",
      stepIndex: 1,
    };
  }

  const moveBps =
    table.startPriceE8 > 0 && table.lastPriceE8 > 0
      ? Number(
          computeDirectionalMoveBps(
            table.startPriceE8,
            table.lastPriceE8,
            effectiveSide
          ).toFixed(2)
        )
      : 0;

  if (table.phase === "sealing") {
    return {
      ...baseLocked,
      stage: "seal_1000x",
      adverseWickObserved: false,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: 0,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue:
        "LONG 1000X locked for the Guided Ghost intro — Seal your position inside Intel TDX.",
      stepIndex: 1,
    };
  }

  if (table.phase === "settling" || table.phase === "settled") {
    const isGhostPotWin =
      table.outcomeCode === "ghostPot" && table.winnerSeat === 0;
    return {
      ...baseLocked,
      stage: "completed",
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: Boolean(seat?.liquidated || table.revealedLiqA),
      recoveryConfirmed:
        publicTracker.recoverySeenAfterWick || moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS,
      recoveryMoveBps: moveBps,
      bluffSubmitted: true,
      opponentFolded: isGhostPotWin,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue: isGhostPotWin
        ? "Ghost Pot captured! Opponent folded to your liquidated hand."
        : "Guided hand settling on Solana L1...",
      stepIndex: 6,
    };
  }

  const liquidated = Boolean(seat?.liquidated);
  const adverseWickObserved =
    liquidated || publicTracker.adverseWickSeen || publicTracker.inferredPostWickRecovery;
  const recoveryConfirmed =
    liquidated &&
    (publicTracker.recoverySeenAfterWick || moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS);
  const bluffSubmitted = table.pendingRaise > 0 && table.raiserSeat === 0;

  if (bluffSubmitted) {
    return {
      ...baseLocked,
      stage: "awaiting_fold",
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: liquidated,
      recoveryConfirmed,
      recoveryMoveBps: moveBps,
      bluffSubmitted: true,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue:
        "Bluff raise submitted! Opponent sees the green recovery — waiting for onchain Fold...",
      stepIndex: 5,
    };
  }

  if (!liquidated) {
    return {
      ...baseLocked,
      stage: "adverse_wick",
      adverseWickObserved,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: moveBps,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue:
        "Hold tight — watch the 1000x flash wick trigger silent liquidation inside Intel TDX...",
      stepIndex: 2,
    };
  }

  if (!recoveryConfirmed) {
    return {
      ...baseLocked,
      stage: "recovery",
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: true,
      recoveryConfirmed: false,
      recoveryMoveBps: moveBps,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "direction_change", "leverage_change"],
      instructionCue:
        "SILENTLY LIQUIDATED! Stay calm — wait for SOL to rebound green before slamming your Ghost Bluff...",
      stepIndex: 3,
    };
  }

  return {
    ...baseLocked,
    stage: "bluff_ready",
    adverseWickObserved: true,
    irreversibleLiquidationConfirmed: true,
    recoveryConfirmed: true,
    recoveryMoveBps: moveBps,
    bluffSubmitted: false,
    opponentFolded: false,
    blockedActions: ["flip", "scan", "fold", "direction_change", "leverage_change"],
    instructionCue:
      "SOL recovered green while you're secretly liquidated! Slam BLUFF RAISE now to steal the Ghost Pot!",
    stepIndex: 4,
  };
}
