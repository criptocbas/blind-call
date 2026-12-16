import { LeverageTier, PositionSide, SIDE_LONG, SIDE_SHORT } from "./constants";
import type { SeatSecretState, TableState } from "./client";
import { computeDirectionalMoveBps } from "./math";

export const GUIDED_GHOST_LOCKED_LEVERAGE: LeverageTier = 1000;

/**
 * Deterministic Guided Ghost Bluff Demo curve (basis points from start price):
 *  - Tick 0 (-3.5 bps): Immediate adverse pressure (-35% PnL at 1000x, alive)
 *  - Tick 1 (-14.5 bps): Breaches -9.5 bps liquidation line -> Irreversible Silent In-TEE Liquidation!
 *  - Tick 2 (-4.5 bps): Sharp V-shaped bounce begins while Ghost remains locked at -100%
 *  - Tick 3 (+6.5 bps): Crosses green above entry!
 *  - Tick 4 (+15.5 bps): Strong recovery pump -> unlocks Ghost Bluff Raise!
 *  - Ticks 5..19 (+22..+36 bps): Sustained recovery so opponent fold is completely convincing
 */
export const GUIDED_GHOST_BASE_CURVE_BPS: readonly number[] = [
  -3.5, -14.5, -4.5, 6.5, 15.5, 22.0, 26.0, 28.5, 27.0, 30.5, 29.0, 32.0, 30.5,
  33.0, 31.5, 34.0, 32.5, 35.0, 33.5, 36.0,
];

/** Minimum favorable recovery move (in bps from entry) required before unlocking the Guided Ghost Bluff Raise. */
export const GUIDED_RECOVERY_THRESHOLD_BPS = 5.0;

/** Minimum adverse wick move (in bps) observed on public Table price before the guided bot will fold to a bluff. */
export const GUIDED_PUBLIC_WICK_THRESHOLD_BPS = 10.0;

export function getGuidedGhostCurveBpsV2(playerSide: PositionSide): number[] {
  const dir = playerSide === SIDE_SHORT ? -1 : 1;
  return GUIDED_GHOST_BASE_CURVE_BPS.map((v) => Number((v * dir).toFixed(2)));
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
  | "leverage_change";

export interface GuidedGhostState {
  active: true;
  stage: GuidedGhostStage;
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

export interface GuidedPublicTapeTracker {
  adverseWickSeen: boolean;
  recoverySeenAfterWick: boolean;
  worstAdverseBps: number;
  bestRecoveryBps: number;
}

export function createGuidedPublicTapeTracker(): GuidedPublicTapeTracker {
  return {
    adverseWickSeen: false,
    recoverySeenAfterWick: false,
    worstAdverseBps: 0,
    bestRecoveryBps: 0,
  };
}

/**
 * Updates a public-only Guided Ghost tracker from `TableState` alone (never reads `SeatSecretA`!).
 * Used by `BlindCallBot` in `guided_ghost` mode to preserve 100% genuine TEE isolation
 * while guaranteeing the bot NEVER folds prematurely before the wick + recovery completes.
 */
export function updateGuidedPublicTapeTracker(
  tracker: GuidedPublicTapeTracker,
  table: TableState,
  expectedPlayerSide: PositionSide
): GuidedPublicTapeTracker {
  if (table.startPriceE8 <= 0 || table.lastPriceE8 <= 0) return tracker;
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
  if (tracker.adverseWickSeen && moveBps > tracker.bestRecoveryBps) {
    tracker.bestRecoveryBps = moveBps;
  }
  if (tracker.adverseWickSeen && moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS) {
    tracker.recoverySeenAfterWick = true;
  }
  return tracker;
}

/**
 * Deterministic reducer for the Guided Ghost sequence.
 * Enforces the full 6-beat narrative:
 *   1. Seal 1000x position
 *   2. Adverse wick breaches -9.5 bps threshold
 *   3. Irreversible silent liquidation inside Intel TDX
 *   4. Green V-shaped market recovery while Ghost remains -100%
 *   5. Player slams Ghost Bluff Raise (unlocked ONLY after recovery!)
 *   6. Opponent folds -> GhostPot victory & L1 settlement
 */
export function deriveGuidedGhostState(params: {
  table: TableState | null;
  seat: SeatSecretState | null;
  playerSide: PositionSide;
  publicTracker: GuidedPublicTapeTracker;
}): GuidedGhostState {
  const { table, seat, playerSide, publicTracker } = params;
  const effectiveSide: PositionSide =
    seat?.sealed && (seat.side === SIDE_LONG || seat.side === SIDE_SHORT)
      ? (seat.side as PositionSide)
      : playerSide;

  if (!table || table.phase === "waitingForPlayerB" || table.phase === "preparing") {
    return {
      active: true,
      stage: "preparing",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved: false,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: 0,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue: "Preparing private Intel TDX table for Guided Ghost scenario...",
      stepIndex: 1,
      totalSteps: 6,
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
      active: true,
      stage: "seal_1000x",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved: false,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: 0,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue:
        "1000X leverage locked for Guided Ghost Demo — Seal your position inside Intel TDX.",
      stepIndex: 1,
      totalSteps: 6,
    };
  }

  if (table.phase === "settling" || table.phase === "settled") {
    const isGhostPotWin =
      table.outcomeCode === "ghostPot" && table.winnerSeat === 0;
    return {
      active: true,
      stage: "completed",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: Boolean(seat?.liquidated || table.revealedLiqA),
      recoveryConfirmed: publicTracker.recoverySeenAfterWick || moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS,
      recoveryMoveBps: moveBps,
      bluffSubmitted: true,
      opponentFolded: isGhostPotWin,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue: isGhostPotWin
        ? "Ghost Pot captured! Opponent folded to your liquidated hand."
        : "Guided hand settling on Solana L1...",
      stepIndex: 6,
      totalSteps: 6,
    };
  }

  const liquidated = Boolean(seat?.liquidated);
  const adverseWickObserved = liquidated || publicTracker.adverseWickSeen;
  const recoveryConfirmed =
    liquidated &&
    (publicTracker.recoverySeenAfterWick || moveBps >= GUIDED_RECOVERY_THRESHOLD_BPS);
  const bluffSubmitted = table.pendingRaise > 0 && table.raiserSeat === 0;

  if (bluffSubmitted) {
    return {
      active: true,
      stage: "awaiting_fold",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: liquidated,
      recoveryConfirmed,
      recoveryMoveBps: moveBps,
      bluffSubmitted: true,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue:
        "Bluff raise submitted! Opponent sees the green recovery — waiting for onchain Fold...",
      stepIndex: 5,
      totalSteps: 6,
    };
  }

  if (!liquidated) {
    return {
      active: true,
      stage: "adverse_wick",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved,
      irreversibleLiquidationConfirmed: false,
      recoveryConfirmed: false,
      recoveryMoveBps: moveBps,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue:
        "Hold tight — watch the 1000x flash wick trigger silent liquidation inside Intel TDX...",
      stepIndex: 2,
      totalSteps: 6,
    };
  }

  if (!recoveryConfirmed) {
    return {
      active: true,
      stage: "recovery",
      lockedLeverage: 1000,
      playerSide: effectiveSide,
      adverseWickObserved: true,
      irreversibleLiquidationConfirmed: true,
      recoveryConfirmed: false,
      recoveryMoveBps: moveBps,
      bluffSubmitted: false,
      opponentFolded: false,
      blockedActions: ["raise", "flip", "scan", "fold", "leverage_change"],
      instructionCue:
        "SILENTLY LIQUIDATED! Stay calm — wait for SOL to rebound green before slamming your Ghost Bluff...",
      stepIndex: 3,
      totalSteps: 6,
    };
  }

  return {
    active: true,
    stage: "bluff_ready",
    lockedLeverage: 1000,
    playerSide: effectiveSide,
    adverseWickObserved: true,
    irreversibleLiquidationConfirmed: true,
    recoveryConfirmed: true,
    recoveryMoveBps: moveBps,
    bluffSubmitted: false,
    opponentFolded: false,
    blockedActions: ["flip", "scan", "fold", "leverage_change"],
    instructionCue:
      "SOL recovered green while you're secretly liquidated! Slam BLUFF RAISE now to steal the Ghost Pot!",
    stepIndex: 4,
    totalSteps: 6,
  };
}
