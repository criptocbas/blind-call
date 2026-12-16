import {
  ActionReceipt,
  AtomicHandState,
  BlindCallClient,
  CHIP_UNIT,
  GameMode,
  MarketTelemetry,
  ScanIntelState,
  SeatSecretState,
  SettlementProof,
  TURBO_REPLAY_CURVES_BPS,
  TableBundle,
  TableState,
  withTimeout,
} from "./client";
import {
  COUNTER_FLIP_WINDOW_MS,
  LeverageTier,
  PositionSide,
  RAISE_LOCK_REMAINING_MS,
  SCAN_LOCK_REMAINING_MS,
  SIDE_LONG,
  SIDE_SHORT,
} from "./constants";
import {
  GUIDED_GHOST_LOCKED_LEVERAGE,
  GUIDED_GHOST_LOCKED_SIDE,
  GuidedGhostStage,
  GuidedGhostState,
  GuidedPublicTapeTracker,
  advanceGuidedCurveStepOnConfirmedTick,
  createGuidedPublicTapeTracker,
  deriveGuidedGhostState,
  getGuidedGhostCurveBpsV2,
  updateGuidedPublicTapeTracker,
} from "./guided";
import { verifyPositionSync } from "./math";

export type GameplayStage =
  | "idle"
  | "preparing"
  | "sealing"
  | "live"
  | "settling"
  | "finished";

export interface ChartTickPoint {
  t: number;
  priceUsd: number;
  priceE8: number;
  authoritative: boolean;
  sequence: number;
}

export interface AuthoritativeMarketState {
  priceE8: number;
  priceUsd: number;
  startPriceE8: number;
  startPriceUsd: number;
  tickAtMs: number;
  slot: number | null;
  sequence: number;
}

export interface SynchronizedPositionState {
  raw: SeatSecretState;
  seatIdx: number;
  sealed: boolean;
  side: number;
  leverage: number;
  effectiveEntryPriceE8: number;
  effectiveEntryPriceUsd: number | null;
  effectiveLiqPriceE8: number;
  effectiveLiqPriceUsd: number | null;
  realizedPnlBps: number;
  markedPnlBps: number;
  markedPnlPct: number;
  flipUsed: boolean;
  counterFlipped: boolean;
  liquidated: boolean;
  liquidatedAtMs: number;
  liquidatedAtSlot: number;
  authoritativeMarkPriceE8: number;
  isSynchronized: boolean;
  syncMismatchReason: string | null;
}

export interface ActionCapabilities {
  canSeal: boolean;
  canRaise: boolean;
  canCall: boolean;
  canFold: boolean;
  canScan: boolean;
  canFlip: boolean;
  facingRaise: boolean;
  facingRaiseChips: number;
  maxRaiseChips: number;
  recommendedRaiseChips: number;
  raiseLockedByClock: boolean;
  scanLockedByClock: boolean;
  lockedSide: PositionSide | null;
  lockedLeverage: LeverageTier | null;
  blockedReasons: Partial<
    Record<"seal" | "raise" | "call" | "fold" | "scan" | "flip", string>
  >;
}

export type CounterFlipClassification =
  | "not_scanned"
  | "window_open"
  | "trapped"
  | "missed_window"
  | "expired_without_flip";

export interface CounterFlipTelemetry {
  /** Authoritative onchain unix ms timestamp when opponent executed Scan (`bScannedAAtMs` / `aScannedBAtMs`). */
  opponentScanExecutedAtMs: number | null;
  /** Local client wall-clock ms when this client first detected the opponent's Scan. */
  scanDetectedAtMs: number | null;
  /** Measured detection latency (`scanDetectedAtMs - opponentScanExecutedAtMs`, clamped >= 0). */
  scanDetectionLatencyMs: number | null;
  /** Usable Counter-Flip window remaining (ms) at the instant this client detected/notified the Scan. */
  remainingWindowAtNotificationMs: number | null;
  /** Local client wall-clock ms when player submitted `flipSides()`. */
  flipSubmittedAtMs: number | null;
  /** Human reaction time from Scan notification to Flip submission (`flipSubmittedAtMs - scanDetectedAtMs`). */
  humanReactionMs: number | null;
  /** Local client wall-clock ms when `flipSides()` confirmed on TEE. */
  flipConfirmedAtMs: number | null;
  /** Onchain TEE execution latency (`flipConfirmedAtMs - flipSubmittedAtMs`). */
  flipConfirmLatencyMs: number | null;
  /** Total elapsed ms from opponent Scan execution to Flip confirmation. */
  totalScanToFlipConfirmMs: number | null;
  /** Authoritative onchain classification (`SeatSecret.counterFlipped`) once Flip confirms. */
  counterFlipSucceeded: boolean | null;
  /** Lifecycle classification for Counter-Flip reaction window analytics. */
  classification: CounterFlipClassification;
}

export interface SynchronizedMarketTelemetry extends MarketTelemetry {
  atomicSnapshotsFetched: number;
  syncChecksPassed: number;
  syncDiscrepanciesDetected: number;
  lastSyncSlot: number | null;
}

export interface ConnectionHealthState {
  lastSuccessfulSyncAtMs: number;
  consecutivePollFailures: number;
  lastPollError: string | null;
  isStalled: boolean;
  expiredWithoutSettlement: boolean;
  recoveryAvailable: boolean;
  stallReason: string | null;
}

export interface GameplayStateSnapshot {
  mode: GameMode;
  stage: GameplayStage;
  table: TableState | null;
  market: AuthoritativeMarketState | null;
  /**
   * Live display price for smooth chart rendering.
   * In Turbo & Guided modes, ALWAYS equals `market.priceUsd` (0.00 bps divergence).
   * In Live Pyth mode, reflects the fast Pyth stream while NEVER altering authoritative
   * `position.markedPnlBps` or `position.liquidated`.
   */
  visualPriceUsd: number | null;
  position: SynchronizedPositionState | null;
  rivalScan: ScanIntelState | null;
  timing: {
    capturedAtMs: number;
    remainingMs: number;
    counterScanRemainingMs: number;
  };
  capabilities: ActionCapabilities;
  guidedGhost: GuidedGhostState | null;
  telemetry: SynchronizedMarketTelemetry;
  counterFlipTelemetry: CounterFlipTelemetry;
  health: ConnectionHealthState;
  chartTicks: ChartTickPoint[];
  latestReceipt: ActionReceipt | null;
  settlement: SettlementProof | null;
  settlementError: string | null;
  actionBusy: boolean;
}

export type GameplayDomainEvent =
  | { type: "liquidated"; priceUsd: number; slot: number }
  | {
      type: "counter_scanned";
      remainingMs: number;
      executedAtMs: number;
      detectedAtMs: number;
      detectionLatencyMs: number;
    }
  | {
      type: "flip_submitted";
      submittedAtMs: number;
      humanReactionMs: number | null;
    }
  | {
      type: "flip_confirmed";
      confirmedAtMs: number;
      confirmLatencyMs: number;
      counterFlipped: boolean;
      telemetry: CounterFlipTelemetry;
    }
  | { type: "scan_revealed"; revealedSide: number }
  | { type: "pot_increased"; deltaChips: number; from: "you" | "rival" }
  | { type: "guided_stage_changed"; stage: GuidedGhostStage; cue: string }
  | { type: "settled"; table: TableState; proof: SettlementProof }
  | { type: "error"; message: string };

export const EMPTY_COUNTER_FLIP_TELEMETRY: CounterFlipTelemetry = {
  opponentScanExecutedAtMs: null,
  scanDetectedAtMs: null,
  scanDetectionLatencyMs: null,
  remainingWindowAtNotificationMs: null,
  flipSubmittedAtMs: null,
  humanReactionMs: null,
  flipConfirmedAtMs: null,
  flipConfirmLatencyMs: null,
  totalScanToFlipConfirmMs: null,
  counterFlipSucceeded: null,
  classification: "not_scanned",
};

export const EMPTY_SYNC_TELEMETRY: SynchronizedMarketTelemetry = {
  authoritativeTicksConfirmed: 0,
  authoritativeTicksFailed: 0,
  avgTickIntervalMs: null,
  maxTickGapMs: null,
  avgTickLatencyMs: null,
  visualVsAuthMaxDivergenceBps: null,
  visualVsAuthLastDivergenceBps: null,
  atomicSnapshotsFetched: 0,
  syncChecksPassed: 0,
  syncDiscrepanciesDetected: 0,
  lastSyncSlot: null,
};

export function buildSynchronizedPosition(
  table: TableState | null,
  seat: SeatSecretState | null
): SynchronizedPositionState | null {
  if (!seat) return null;
  const sync = table
    ? verifyPositionSync(table, seat)
    : {
        effectiveEntryPriceE8: seat.entryPriceE8,
        effectiveLiqPriceE8: seat.liqPriceE8,
        expectedMarkedPnlBps: seat.markedPnlBps,
        expectedLiquidatedAtCurrentTick: seat.liquidated,
        isSynchronized: true,
        mismatchReason: null,
      };

  return {
    raw: seat,
    seatIdx: seat.seatIdx,
    sealed: seat.sealed,
    side: seat.side,
    leverage: seat.leverage,
    effectiveEntryPriceE8: sync.effectiveEntryPriceE8,
    effectiveEntryPriceUsd:
      sync.effectiveEntryPriceE8 > 0 ? sync.effectiveEntryPriceE8 / 1e8 : null,
    effectiveLiqPriceE8: sync.effectiveLiqPriceE8,
    effectiveLiqPriceUsd:
      sync.effectiveLiqPriceE8 > 0 ? sync.effectiveLiqPriceE8 / 1e8 : null,
    realizedPnlBps: seat.realizedPnlBps,
    markedPnlBps: seat.markedPnlBps,
    markedPnlPct: Number((seat.markedPnlBps / 100).toFixed(2)),
    flipUsed: seat.flipUsed,
    counterFlipped: seat.counterFlipped,
    liquidated: seat.liquidated,
    liquidatedAtMs: seat.liquidatedAtMs,
    liquidatedAtSlot: seat.liquidatedAtSlot,
    authoritativeMarkPriceE8: table?.lastPriceE8 ?? 0,
    isSynchronized: sync.isSynchronized,
    syncMismatchReason: sync.mismatchReason,
  };
}

export function deriveActionCapabilities(params: {
  mode: GameMode;
  stage: GameplayStage;
  seatIdx: 0 | 1;
  table: TableState | null;
  position: SynchronizedPositionState | null;
  guidedGhost: GuidedGhostState | null;
  remainingMs: number;
  actionBusy: boolean;
}): ActionCapabilities {
  const { mode, stage, seatIdx, table, position, guidedGhost, remainingMs, actionBusy } = params;
  const blockedReasons: ActionCapabilities["blockedReasons"] = {};
  const isSeatA = seatIdx === 0;
  const mySealed = table ? (isSeatA ? table.aSealed : table.bSealed) : false;
  const myStack = table ? (isSeatA ? table.remainingStackA : table.remainingStackB) : 0;
  const myScannedOppAtMs = table ? (isSeatA ? table.aScannedBAtMs : table.bScannedAAtMs) : 0;

  const facingRaise = Boolean(
    table && table.pendingRaise > 0 && table.raiserSeat !== seatIdx && table.raiserSeat !== 255
  );
  const facingRaiseChips = facingRaise && table ? Math.round(table.pendingRaise / CHIP_UNIT) : 0;
  const maxRaiseChips = table
    ? Math.floor(Math.min(table.remainingStackA, table.remainingStackB) / CHIP_UNIT)
    : 0;
  const reqCall = facingRaise && table ? table.pendingRaise : 0;

  const raiseLockedByClock = remainingMs < RAISE_LOCK_REMAINING_MS;
  const scanLockedByClock = remainingMs < SCAN_LOCK_REMAINING_MS;
  const recommendedRaiseChips = Math.min(maxRaiseChips, position?.liquidated ? 40 : 20);
  const lockedSide: PositionSide | null =
    mode === "guided_ghost" ? GUIDED_GHOST_LOCKED_SIDE : null;
  const lockedLeverage: LeverageTier | null =
    mode === "guided_ghost" ? GUIDED_GHOST_LOCKED_LEVERAGE : null;

  let canSeal = stage === "sealing" && !actionBusy && Boolean(table) && !mySealed;
  let canRaise =
    stage === "live" &&
    !actionBusy &&
    Boolean(table) &&
    table!.pendingRaise === 0 &&
    !raiseLockedByClock &&
    maxRaiseChips >= 5;
  let canCall = stage === "live" && !actionBusy && facingRaise;
  let canFold = stage === "live" && !actionBusy && facingRaise;
  let canScan =
    stage === "live" &&
    !actionBusy &&
    Boolean(table) &&
    myScannedOppAtMs === 0 &&
    !scanLockedByClock &&
    myStack >= table!.scanFee + reqCall;
  let canFlip =
    stage === "live" &&
    !actionBusy &&
    Boolean(position) &&
    !position!.flipUsed &&
    !position!.liquidated &&
    remainingMs > 500;

  if (position?.liquidated) {
    blockedReasons.flip = "Silently liquidated Ghost hands cannot Flip — bluff a Fold instead.";
  }
  if (raiseLockedByClock && stage === "live") {
    blockedReasons.raise = "Raises are locked in the final 5 seconds.";
  }
  if (scanLockedByClock && stage === "live") {
    blockedReasons.scan = "Scans are locked in the final 3 seconds.";
  }

  // Enforce Guided Ghost sequence gates ONLY in `guided_ghost` mode!
  // Competitive modes (`live` and `turbo`) stay 100% pure onchain rules.
  if (mode === "guided_ghost" && guidedGhost) {
    if (guidedGhost.blockedActions.includes("raise")) {
      canRaise = false;
      blockedReasons.raise = guidedGhost.instructionCue;
    }
    if (guidedGhost.blockedActions.includes("flip")) {
      canFlip = false;
      blockedReasons.flip = guidedGhost.instructionCue;
    }
    if (guidedGhost.blockedActions.includes("scan")) {
      canScan = false;
      blockedReasons.scan = guidedGhost.instructionCue;
    }
    if (guidedGhost.blockedActions.includes("fold")) {
      canFold = false;
      blockedReasons.fold = guidedGhost.instructionCue;
    }
  }

  return {
    canSeal,
    canRaise,
    canCall,
    canFold,
    canScan,
    canFlip,
    facingRaise,
    facingRaiseChips,
    maxRaiseChips,
    recommendedRaiseChips,
    raiseLockedByClock,
    scanLockedByClock,
    lockedSide,
    lockedLeverage,
    blockedReasons,
  };
}

export interface GameplayControllerConfig {
  client: BlindCallClient;
  bundle: TableBundle;
  mode: GameMode;
  initialPythUsd: number;
  seatIdx?: 0 | 1;
  curveIndex?: number;
  playerSideHint?: PositionSide;
  tickIntervalMs?: number;
  fastSyncIntervalMs?: number;
  deadlineCheckIntervalMs?: number;
  rpcTimeoutMs?: number;
  stallThresholdMs?: number;
  visualPythPollMs?: number;
  enableVisualPythStream?: boolean;
  onReceipt?: (receipt: ActionReceipt) => void;
  onEvent?: (event: GameplayDomainEvent) => void;
}

/**
 * Coherent, SDK-owned Gameplay State Engine for BLIND CALL.
 *
 * Resolves Phase 2B's tick/PnL/liquidation lag by decoding `Table`, `SeatSecret`, and
 * `ScanIntel` from a SINGLE `getMultipleAccountsInfoAndContext` TEE slot after every tick
 * and action, verifying exact BigInt parity with onchain Rust math, and orchestrating the
 * Guided Ghost scenario cleanly without affecting competitive modes.
 */
export class GameplaySessionController {
  private readonly client: BlindCallClient;
  private readonly bundle: TableBundle;
  private readonly mode: GameMode;
  private readonly seatIdx: 0 | 1;
  private readonly isTurboOnchain: boolean;
  private readonly tickIntervalMs: number;
  private readonly fastSyncIntervalMs: number;
  private readonly deadlineCheckIntervalMs: number;
  private readonly rpcTimeoutMs: number;
  private readonly stallThresholdMs: number;
  private readonly visualPythPollMs: number;
  private readonly enableVisualPythStream: boolean;
  private readonly curveIndex: number;
  private readonly onReceipt?: (receipt: ActionReceipt) => void;
  private readonly onEvent?: (event: GameplayDomainEvent) => void;

  private listeners = new Set<(snapshot: GameplayStateSnapshot) => void>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private fastSyncTimer: ReturnType<typeof setInterval> | null = null;
  private deadlineTimer: ReturnType<typeof setInterval> | null = null;
  private visualTimer: ReturnType<typeof setInterval> | null = null;
  private accountSubId: number | null = null;
  private tickBusy = false;
  private fastSyncBusy = false;
  private actionBusy = false;
  private showdownFired = false;
  private showdownInFlight: Promise<boolean> | null = null;
  private lastShowdownAttemptMs = 0;
  private manualRecoveryRequested = false;
  private settlementInFlight: Promise<GameplayStateSnapshot> | null = null;
  private finalized = false;
  private autoSealFired = false;
  private stopped = false;

  private healthAcc = {
    lastSuccessfulSyncAtMs: Date.now(),
    consecutivePollFailures: 0,
    lastPollError: null as string | null,
    stallReason: null as string | null,
  };

  private stage: GameplayStage = "sealing";
  private table: TableState | null = null;
  private seat: SeatSecretState | null = null;
  private rivalScan: ScanIntelState | null = null;
  private lastSlot: number | null = null;
  private marketSeq = 0;
  private baseAnchorE8: bigint;
  private visualPriceUsd: number | null;
  private chartTicks: ChartTickPoint[] = [];
  private latestReceipt: ActionReceipt | null = null;
  private settlement: SettlementProof | null = null;
  private settlementError: string | null = null;
  private settlingStartedAtMs = 0;
  private playerSideHint: PositionSide;
  private curveStep = 0;
  private lastPot = 0;
  private liquidatedEmitted = false;
  private counterScanEmitted = false;
  private lastGuidedStage: GuidedGhostStage | null = null;
  private guidedTape: GuidedPublicTapeTracker = createGuidedPublicTapeTracker();
  private counterFlipAcc = {
    opponentScanExecutedAtMs: null as number | null,
    scanDetectedAtMs: null as number | null,
    remainingWindowAtNotificationMs: null as number | null,
    flipSubmittedAtMs: null as number | null,
    flipConfirmedAtMs: null as number | null,
    counterFlipSucceeded: null as boolean | null,
  };

  private telemetryAcc = {
    confirmed: 0,
    failed: 0,
    lastAuthTs: 0,
    intervals: [] as number[],
    latencies: [] as number[],
    lastAuthPriceUsd: 0,
    maxDivBps: 0,
    lastDivBps: 0,
    hasDiv: false,
    atomicSnapshotsFetched: 0,
    syncChecksPassed: 0,
    syncDiscrepanciesDetected: 0,
  };

  private currentSnapshot: GameplayStateSnapshot;

  constructor(config: GameplayControllerConfig) {
    this.client = config.client;
    this.bundle = config.bundle;
    this.mode = config.mode;
    this.seatIdx = config.seatIdx ?? 0;
    this.isTurboOnchain = config.mode !== "live";
    this.tickIntervalMs = config.tickIntervalMs ?? 1_250;
    this.fastSyncIntervalMs = config.fastSyncIntervalMs ?? 450;
    this.deadlineCheckIntervalMs = config.deadlineCheckIntervalMs ?? 500;
    this.rpcTimeoutMs = config.rpcTimeoutMs ?? 6_500;
    this.stallThresholdMs = config.stallThresholdMs ?? 5_000;
    this.visualPythPollMs = config.visualPythPollMs ?? 450;
    this.enableVisualPythStream = config.enableVisualPythStream ?? !this.isTurboOnchain;
    this.curveIndex = config.curveIndex ?? 0;
    this.playerSideHint =
      config.mode === "guided_ghost"
        ? GUIDED_GHOST_LOCKED_SIDE
        : config.playerSideHint ?? SIDE_LONG;
    this.onReceipt = config.onReceipt;
    this.onEvent = config.onEvent;

    this.baseAnchorE8 = BigInt(Math.round(config.initialPythUsd * 1e8));
    this.visualPriceUsd = config.initialPythUsd;
    this.telemetryAcc.lastAuthPriceUsd = config.initialPythUsd;
    this.chartTicks = [
      {
        t: Date.now(),
        priceUsd: config.initialPythUsd,
        priceE8: Number(this.baseAnchorE8),
        authoritative: true,
        sequence: 0,
      },
    ];
    this.currentSnapshot = this.buildSnapshot(Date.now());
  }

  public getSnapshot(): GameplayStateSnapshot {
    return this.currentSnapshot;
  }

  public subscribe(listener: (snapshot: GameplayStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.currentSnapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setPlayerSideHint(side: PositionSide): void {
    this.playerSideHint =
      this.mode === "guided_ghost" ? GUIDED_GHOST_LOCKED_SIDE : side;
    this.emitSnapshot(Date.now());
  }

  /** Executes a single tick loop cycle on demand (useful for deterministic testing). */
  public async runTickOnce(): Promise<void> {
    await this.tickLoopStep();
  }

  /** Executes a single independent deadline & stall monitor check (useful for deterministic testing). */
  public async runDeadlineCheckOnce(): Promise<void> {
    await this.deadlineMonitorStep();
  }

  public async start(): Promise<GameplayStateSnapshot> {
    this.stopped = false;
    await this.syncAtomic("initial");

    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => {
      void this.tickLoopStep();
    }, this.tickIntervalMs);

    // Independent deadline & stall watchdog — NEVER blocked by `tickBusy` or failing polls!
    if (this.deadlineTimer) clearInterval(this.deadlineTimer);
    this.deadlineTimer = setInterval(() => {
      void this.deadlineMonitorStep();
    }, this.deadlineCheckIntervalMs);

    // Fast read-only observer for rapid Counter-Flip Scan detection (~150-450ms vs 1250ms)
    if (this.fastSyncIntervalMs > 0) {
      if (this.fastSyncTimer) clearInterval(this.fastSyncTimer);
      this.fastSyncTimer = setInterval(() => {
        void this.fastSyncStep();
      }, this.fastSyncIntervalMs);
    }

    // Optional push-based TEE Table account change subscription for sub-250ms Scan/action notice
    if (
      this.accountSubId === null &&
      typeof this.client.teeConnection?.onAccountChange === "function"
    ) {
      try {
        this.accountSubId = this.client.teeConnection.onAccountChange(
          this.bundle.tablePda,
          () => {
            if (!this.stopped && !this.showdownFired) {
              void this.fastSyncStep();
            }
          },
          "confirmed"
        );
      } catch {
        // Fallback to fastSyncTimer cleanly if WebSocket subscription is unavailable
      }
    }

    if (this.enableVisualPythStream && !this.isTurboOnchain) {
      if (this.visualTimer) clearInterval(this.visualTimer);
      this.visualTimer = setInterval(() => {
        void this.visualPollStep();
      }, this.visualPythPollMs);
    }

    return this.currentSnapshot;
  }

  public stop(): void {
    this.stopped = true;
    this.stopActiveTimers();
  }

  private stopActiveTimers(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.fastSyncTimer) {
      clearInterval(this.fastSyncTimer);
      this.fastSyncTimer = null;
    }
    if (this.deadlineTimer) {
      clearInterval(this.deadlineTimer);
      this.deadlineTimer = null;
    }
    if (this.visualTimer) {
      clearInterval(this.visualTimer);
      this.visualTimer = null;
    }
    if (
      this.accountSubId !== null &&
      typeof this.client.teeConnection?.removeAccountChangeListener === "function"
    ) {
      const subId = this.accountSubId;
      this.accountSubId = null;
      void this.client.teeConnection.removeAccountChangeListener(subId).catch(() => {});
    }
  }

  public async sealHand(
    side: PositionSide,
    requestedLeverage: LeverageTier
  ): Promise<GameplayStateSnapshot> {
    if (this.actionBusy) return this.currentSnapshot;
    const effectiveSide: PositionSide =
      this.mode === "guided_ghost" ? GUIDED_GHOST_LOCKED_SIDE : side;
    const effectiveLeverage: LeverageTier =
      this.mode === "guided_ghost" ? GUIDED_GHOST_LOCKED_LEVERAGE : requestedLeverage;
    this.playerSideHint = effectiveSide;
    this.actionBusy = true;
    this.emitSnapshot(Date.now());
    try {
      const receipt = await this.client.sealHand(
        this.bundle,
        this.seatIdx,
        effectiveSide,
        effectiveLeverage,
        this.isTurboOnchain
      );
      this.recordReceipt(receipt);
      return await this.syncAtomic("action");
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async raise(chips: number): Promise<GameplayStateSnapshot> {
    const caps = this.currentSnapshot.capabilities;
    if (!caps.canRaise) {
      throw new Error(caps.blockedReasons.raise ?? "Raise is currently unavailable.");
    }
    if (this.actionBusy) return this.currentSnapshot;
    this.actionBusy = true;
    this.emitSnapshot(Date.now());
    try {
      const amountBaseUnits = Math.max(1, Math.round(chips)) * CHIP_UNIT;
      const receipt = await this.client.raise(this.bundle, amountBaseUnits);
      this.recordReceipt(receipt);
      return await this.syncAtomic("action");
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async call(): Promise<GameplayStateSnapshot> {
    const caps = this.currentSnapshot.capabilities;
    if (!caps.canCall) {
      throw new Error(caps.blockedReasons.call ?? "No pending raise to call.");
    }
    if (this.actionBusy) return this.currentSnapshot;
    this.actionBusy = true;
    this.emitSnapshot(Date.now());
    try {
      const receipt = await this.client.call(this.bundle);
      this.recordReceipt(receipt);
      return await this.syncAtomic("action");
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async fold(): Promise<GameplayStateSnapshot> {
    const caps = this.currentSnapshot.capabilities;
    if (!caps.canFold) {
      throw new Error(caps.blockedReasons.fold ?? "Fold is currently unavailable.");
    }
    if (this.actionBusy || this.showdownFired || this.showdownInFlight || this.settlementInFlight) {
      return this.currentSnapshot;
    }
    this.actionBusy = true;
    this.showdownFired = true;
    this.emitSnapshot(Date.now());
    const tStart = Date.now();
    let foldError: unknown = null;
    const foldRun = (async (): Promise<boolean> => {
      try {
        const receipt = await this.client.fold(this.bundle);
        this.recordReceipt(receipt);
        return true;
      } catch (err) {
        const check = await this.client.fetchTable(this.bundle.tablePda, "TEE").catch(() => null);
        if (!check || check.phase === "settling" || check.phase === "settled") {
          return true;
        }
        if (!this.manualRecoveryRequested && !this.settlementInFlight) {
          this.showdownFired = false;
        }
        foldError = err;
        return false;
      } finally {
        this.showdownInFlight = null;
      }
    })();

    this.showdownInFlight = foldRun;
    try {
      const transitioned = await foldRun;
      if (transitioned) {
        if (!this.finalized && !this.settlementInFlight && !this.manualRecoveryRequested) {
          await this.finalizeSettlement(tStart);
        } else if (this.settlementInFlight) {
          await this.settlementInFlight;
        }
        return this.currentSnapshot;
      }
      if (foldError) throw foldError;
      return this.currentSnapshot;
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async scanOpponent(): Promise<GameplayStateSnapshot> {
    const caps = this.currentSnapshot.capabilities;
    if (!caps.canScan) {
      throw new Error(caps.blockedReasons.scan ?? "Scan is currently unavailable.");
    }
    if (this.actionBusy) return this.currentSnapshot;
    this.actionBusy = true;
    this.emitSnapshot(Date.now());
    try {
      const receipt = await this.client.scanOpponent(this.bundle, this.seatIdx);
      this.recordReceipt(receipt);
      // Brief pause for ER ACL update propagation before atomic read
      await new Promise((r) => setTimeout(r, 220));
      const snap = await this.syncAtomic("action", true);
      if (snap.rivalScan?.scanned) {
        this.onEvent?.({ type: "scan_revealed", revealedSide: snap.rivalScan.revealedSide });
      }
      return snap;
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async flipSides(): Promise<GameplayStateSnapshot> {
    const caps = this.currentSnapshot.capabilities;
    if (!caps.canFlip) {
      throw new Error(caps.blockedReasons.flip ?? "Flip is currently unavailable.");
    }
    if (this.actionBusy) return this.currentSnapshot;
    this.actionBusy = true;
    const submittedAtMs = Date.now();
    this.counterFlipAcc.flipSubmittedAtMs = submittedAtMs;
    const humanReactionMs =
      this.counterFlipAcc.scanDetectedAtMs !== null
        ? Math.max(0, submittedAtMs - this.counterFlipAcc.scanDetectedAtMs)
        : null;
    this.onEvent?.({
      type: "flip_submitted",
      submittedAtMs,
      humanReactionMs,
    });
    this.emitSnapshot(submittedAtMs);
    try {
      const receipt = await this.client.flipSides(
        this.bundle,
        this.seatIdx,
        this.isTurboOnchain
      );
      const confirmedAtMs = Date.now();
      this.counterFlipAcc.flipConfirmedAtMs = confirmedAtMs;
      this.recordReceipt(receipt);
      const snap = await this.syncAtomic("action");
      const counterFlipped = Boolean(snap.position?.counterFlipped);
      this.counterFlipAcc.counterFlipSucceeded = counterFlipped;
      const updatedSnap = this.emitSnapshot(confirmedAtMs);
      this.onEvent?.({
        type: "flip_confirmed",
        confirmedAtMs,
        confirmLatencyMs: Math.max(0, confirmedAtMs - submittedAtMs),
        counterFlipped,
        telemetry: updatedSnap.counterFlipTelemetry,
      });
      return updatedSnap;
    } finally {
      this.actionBusy = false;
      this.emitSnapshot(Date.now());
    }
  }

  public async reconcileSettlement(): Promise<GameplayStateSnapshot> {
    if (this.finalized && this.settlement) {
      return this.currentSnapshot;
    }
    if (this.settlementInFlight) {
      return this.settlementInFlight;
    }
    this.manualRecoveryRequested = true;
    this.stop();
    this.showdownFired = true;
    this.stage = "settling";
    this.settlementError = null;
    this.healthAcc.stallReason = null;
    this.settlingStartedAtMs = this.settlingStartedAtMs || Date.now();
    this.emitSnapshot(Date.now());

    const run = (async (): Promise<GameplayStateSnapshot> => {
      try {
        // Coordinate cleanly with any already-running automatic showdown or fold so
        // terminal TEE/L1 recovery operations NEVER overlap concurrently!
        let transitionedByInFlightOp = false;
        if (this.showdownInFlight) {
          transitionedByInFlightOp = await this.showdownInFlight;
        }
        if (this.finalized && this.settlement) {
          return this.currentSnapshot;
        }

        const { table, proof } = transitionedByInFlightOp
          ? await this.client.waitForL1Settlement(this.bundle, this.settlingStartedAtMs)
          : await this.client.reconcileSettlement(
              this.bundle,
              this.settlingStartedAtMs,
              undefined,
              { isTurboReplay: this.isTurboOnchain }
            );
        this.table = table;
        this.settlement = proof;
        this.stage = "finished";
        this.finalized = true;
        this.settlementError = null;
        this.healthAcc.consecutivePollFailures = 0;
        this.healthAcc.lastPollError = null;
        this.healthAcc.stallReason = null;
        this.emitSnapshot(Date.now());
        this.onEvent?.({ type: "settled", table, proof });
        return this.currentSnapshot;
      } catch (err) {
        this.settlementError = err instanceof Error ? err.message : String(err);
        this.emitSnapshot(Date.now());
        throw err;
      } finally {
        this.settlementInFlight = null;
        this.manualRecoveryRequested = false;
      }
    })();

    this.settlementInFlight = run;
    return run;
  }

  private recordReceipt(receipt: ActionReceipt): void {
    this.latestReceipt = receipt;
    this.onReceipt?.(receipt);
  }

  private applyAtomicState(
    atomic: AtomicHandState,
    source: "initial" | "poll" | "tick" | "action"
  ): GameplayStateSnapshot {
    // Monotonic slot guard: a slower concurrent fastSync read can NEVER overwrite a newer slot!
    if (this.lastSlot !== null && atomic.slot > 0 && atomic.slot < this.lastSlot) {
      return this.currentSnapshot;
    }
    this.telemetryAcc.atomicSnapshotsFetched++;
    this.lastSlot = atomic.slot;
    this.healthAcc.lastSuccessfulSyncAtMs = atomic.fetchedAtMs;
    this.healthAcc.consecutivePollFailures = 0;
    this.healthAcc.lastPollError = null;
    this.healthAcc.stallReason = null;

    if (atomic.table) {
      if (this.lastPot > 0 && atomic.table.pot > this.lastPot) {
        const deltaChips = Math.round((atomic.table.pot - this.lastPot) / CHIP_UNIT);
        const from: "you" | "rival" = atomic.table.raiserSeat === this.seatIdx ? "you" : "rival";
        this.onEvent?.({ type: "pot_increased", deltaChips, from });
      }
      this.lastPot = atomic.table.pot;
      this.table = atomic.table;

      if (atomic.table.phase === "street1" || atomic.table.phase === "street2") {
        this.stage = "live";
        if (atomic.table.startPriceE8 > 0) {
          this.baseAnchorE8 = BigInt(atomic.table.startPriceE8);
        }
      } else if (atomic.table.phase === "sealing") {
        this.stage = "sealing";
      } else if (atomic.table.phase === "preparing") {
        this.stage = "preparing";
      }

      const oppScannedMeAtMs =
        this.seatIdx === 0 ? atomic.table.bScannedAAtMs : atomic.table.aScannedBAtMs;
      if (oppScannedMeAtMs > 0 && !this.counterScanEmitted) {
        this.counterScanEmitted = true;
        const detectedAtMs = atomic.fetchedAtMs;
        const detectionLatencyMs = Math.max(0, detectedAtMs - oppScannedMeAtMs);
        const rem = Math.max(0, COUNTER_FLIP_WINDOW_MS - (detectedAtMs - oppScannedMeAtMs));
        this.counterFlipAcc.opponentScanExecutedAtMs = oppScannedMeAtMs;
        this.counterFlipAcc.scanDetectedAtMs = detectedAtMs;
        this.counterFlipAcc.remainingWindowAtNotificationMs = rem;
        this.onEvent?.({
          type: "counter_scanned",
          remainingMs: rem,
          executedAtMs: oppScannedMeAtMs,
          detectedAtMs,
          detectionLatencyMs,
        });
      }

      if (this.mode === "guided_ghost") {
        const effectiveSide: PositionSide =
          atomic.seat?.sealed && (atomic.seat.side === SIDE_LONG || atomic.seat.side === SIDE_SHORT)
            ? (atomic.seat.side as PositionSide)
            : GUIDED_GHOST_LOCKED_SIDE;
        updateGuidedPublicTapeTracker(
          this.guidedTape,
          atomic.table,
          effectiveSide,
          atomic.fetchedAtMs
        );
      }
    }

    if (atomic.seat) {
      this.seat = atomic.seat;
      if (atomic.seat.liquidated && !this.liquidatedEmitted) {
        this.liquidatedEmitted = true;
        this.onEvent?.({
          type: "liquidated",
          priceUsd: (atomic.table?.lastPriceE8 ?? 0) / 1e8,
          slot: atomic.slot,
        });
      }
    }

    if (atomic.rivalScan) {
      this.rivalScan = atomic.rivalScan;
    }

    // Verify atomic slot consistency between Table.lastPriceE8 and SeatSecret!
    if (this.table && this.seat && (this.table.phase === "street1" || this.table.phase === "street2")) {
      const check = verifyPositionSync(this.table, this.seat);
      if (check.isSynchronized) {
        this.telemetryAcc.syncChecksPassed++;
      } else {
        this.telemetryAcc.syncDiscrepanciesDetected++;
      }
    }

    // Append authoritative chart point on confirmed tick (or if price advanced)
    if (
      this.table &&
      this.table.lastPriceE8 > 0 &&
      (source === "tick" ||
        this.chartTicks.length === 0 ||
        this.chartTicks[this.chartTicks.length - 1].priceE8 !== this.table.lastPriceE8)
    ) {
      const authPriceUsd = this.table.lastPriceE8 / 1e8;
      this.telemetryAcc.lastAuthPriceUsd = authPriceUsd;
      if (this.isTurboOnchain) {
        this.visualPriceUsd = authPriceUsd;
      }
      this.marketSeq++;
      this.chartTicks = [
        ...this.chartTicks.slice(-239),
        {
          t: atomic.fetchedAtMs,
          priceUsd: authPriceUsd,
          priceE8: this.table.lastPriceE8,
          authoritative: true,
          sequence: this.marketSeq,
        },
      ];
    }

    return this.emitSnapshot(atomic.fetchedAtMs);
  }

  private async syncAtomic(
    source: "initial" | "poll" | "tick" | "action",
    forceIncludeScan = false
  ): Promise<GameplayStateSnapshot> {
    const includeRivalScan =
      forceIncludeScan ||
      Boolean(
        this.table &&
          (this.seatIdx === 0 ? this.table.aScannedBAtMs > 0 : this.table.bScannedAAtMs > 0)
      );
    const atomic = await withTimeout(
      this.client.fetchAtomicHandState(this.bundle, this.seatIdx, {
        includeRivalScan,
      }),
      this.rpcTimeoutMs,
      `fetchAtomicHandState(${source})`
    );
    if (!atomic.table) {
      await this.handleMissingTeeTable();
      return this.currentSnapshot;
    }
    return this.applyAtomicState(atomic, source);
  }

  /**
   * When TEE returns `table === null` during an active/expired hand (e.g. rival already
   * folded/showdowned and undelegated back to L1, or TEE account temporarily unavailable),
   * check L1 immediately rather than silently stalling!
   */
  private async handleMissingTeeTable(): Promise<void> {
    if (this.showdownFired || this.finalized) return;
    if (typeof this.client.fetchTable === "function") {
      const l1Table = await withTimeout(
        this.client.fetchTable(this.bundle.tablePda, "L1"),
        this.rpcTimeoutMs,
        "fetchTable(L1)"
      ).catch(() => null);
      if (l1Table && (l1Table.settled || l1Table.phase === "settling" || l1Table.phase === "settled")) {
        this.table = l1Table;
        this.showdownFired = true;
        void this.finalizeSettlement(Date.now());
        return;
      }
    }
    this.recordPollFailure("Table account unavailable on TEE enclave");
  }

  private recordPollFailure(reason: string): void {
    this.healthAcc.consecutivePollFailures++;
    this.healthAcc.lastPollError = reason;
    const now = Date.now();
    const expired =
      this.stage === "live" &&
      Boolean(this.table && this.table.phaseEndsAtMs > 0 && now >= this.table.phaseEndsAtMs);
    if (expired || this.healthAcc.consecutivePollFailures >= 3) {
      this.healthAcc.stallReason = reason;
    }
    this.emitSnapshot(now);
  }

  /**
   * Non-blocking fast atomic read observer for sub-second Counter-Flip Scan detection
   * and immediate rival Raise/Fold reaction during live play.
   */
  private async fastSyncStep(): Promise<void> {
    if (
      this.stopped ||
      this.fastSyncBusy ||
      this.showdownFired ||
      this.finalized ||
      this.stage !== "live"
    ) {
      return;
    }
    this.fastSyncBusy = true;
    try {
      const snap = await this.syncAtomic("poll");
      const curTable = snap.table;
      if (curTable && (curTable.phase === "settling" || curTable.phase === "settled")) {
        if (!this.showdownFired) {
          this.showdownFired = true;
          void this.finalizeSettlement(Date.now());
        }
      }
    } catch {
      // Fast observer defers error accounting to primary tickLoopStep & deadlineMonitorStep
    } finally {
      this.fastSyncBusy = false;
    }
  }

  /**
   * Independent deadline & prolonged-stall watchdog.
   * Runs completely decoupled from `tickBusy` and ordinary polling so a hung tick or
   * transient RPC outage can NEVER strand a player on an expired `00:00.0` hand!
   */
  private async deadlineMonitorStep(): Promise<void> {
    if (this.stopped || this.finalized) return;
    const now = Date.now();
    const curTable = this.table;
    if (!curTable) return;

    if (curTable.phase === "settling" || curTable.phase === "settled") {
      if (!this.showdownFired) {
        this.showdownFired = true;
        void this.finalizeSettlement(now);
      }
      return;
    }

    const isActivePhase = curTable.phase === "street1" || curTable.phase === "street2";
    const isExpired = isActivePhase && curTable.phaseEndsAtMs > 0 && now >= curTable.phaseEndsAtMs + 250;

    if (isExpired && !this.showdownFired) {
      // Throttle automatic showdown retries to once every 2s during outages so connectivity recovery settles cleanly
      if (now - this.lastShowdownAttemptMs >= 2_000) {
        await this.triggerExpiredShowdown();
      }
      // If still not transitioning after 5s past expiry, surface explicit stall recovery state!
      if (!this.showdownFired && now - curTable.phaseEndsAtMs >= this.stallThresholdMs) {
        this.healthAcc.stallReason =
          this.healthAcc.lastPollError ?? "Hand expired while TEE connection was interrupted.";
        this.emitSnapshot(now);
      }
      return;
    }

    // Emit stall status if active hand has not had a confirmed sync for >= stallThresholdMs
    if (
      isActivePhase &&
      now - this.healthAcc.lastSuccessfulSyncAtMs >= this.stallThresholdMs &&
      !this.healthAcc.stallReason
    ) {
      this.healthAcc.stallReason =
        this.healthAcc.lastPollError ?? "Delayed TEE updates — reconnecting...";
      this.emitSnapshot(now);
    }
  }

  /**
   * Single-flight expired-hand finalization: executes `showdown` on TEE, checks both TEE
   * and L1 on error, and guarantees duplicate-free transition into L1 settlement.
   * Coordinates with manual `reconcileSettlement()` via `showdownInFlight` and
   * `manualRecoveryRequested` so terminal operations NEVER overlap.
   */
  private async triggerExpiredShowdown(): Promise<void> {
    if (this.showdownFired || this.finalized || this.showdownInFlight || this.settlementInFlight) {
      return;
    }
    this.lastShowdownAttemptMs = Date.now();
    this.showdownFired = true;

    const run = (async (): Promise<boolean> => {
      const tStart = Date.now();
      try {
        const r = await withTimeout(
          this.client.showdown(this.bundle, this.isTurboOnchain),
          this.rpcTimeoutMs + 3_500,
          "showdown"
        );
        this.recordReceipt(r);
        if (!this.finalized && !this.settlementInFlight && !this.manualRecoveryRequested) {
          void this.finalizeSettlement(tStart);
        }
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        // Probe BOTH TEE and L1 before releasing the showdown latch!
        const teeCheck =
          typeof this.client.fetchTable === "function"
            ? await withTimeout(
                this.client.fetchTable(this.bundle.tablePda, "TEE"),
                this.rpcTimeoutMs,
                "post-showdown-check(TEE)"
              ).catch(() => undefined)
            : undefined;

        if (teeCheck && (teeCheck.phase === "settling" || teeCheck.phase === "settled")) {
          this.table = teeCheck;
          if (!this.finalized && !this.settlementInFlight && !this.manualRecoveryRequested) {
            void this.finalizeSettlement(tStart);
          }
          return true;
        }

        const l1Check =
          typeof this.client.fetchTable === "function"
            ? await withTimeout(
                this.client.fetchTable(this.bundle.tablePda, "L1"),
                this.rpcTimeoutMs,
                "post-showdown-check(L1)"
              ).catch(() => null)
            : null;

        if (l1Check && (l1Check.settled || l1Check.phase === "settling" || l1Check.phase === "settled")) {
          this.table = l1Check;
          if (!this.finalized && !this.settlementInFlight && !this.manualRecoveryRequested) {
            void this.finalizeSettlement(tStart);
          }
          return true;
        }

        // Neither TEE nor L1 confirmed settlement yet:
        // If manual recovery already took ownership, keep showdownFired latched and hand off cleanly.
        if (!this.manualRecoveryRequested && !this.settlementInFlight) {
          this.showdownFired = false;
          this.recordPollFailure(`Showdown retry pending: ${errMsg}`);
        }
        return false;
      } finally {
        this.showdownInFlight = null;
      }
    })();

    this.showdownInFlight = run;
    await run;
  }

  private async tickLoopStep(): Promise<void> {
    if (this.stopped || this.tickBusy || this.showdownFired || this.finalized) return;
    this.tickBusy = true;
    try {
      // Check deadline BEFORE waiting on polling so an expired hand never blocks behind a slow poll!
      const knownTable = this.table;
      const nowPre = Date.now();
      if (
        knownTable &&
        (knownTable.phase === "street1" || knownTable.phase === "street2") &&
        knownTable.phaseEndsAtMs > 0 &&
        nowPre >= knownTable.phaseEndsAtMs + 250
      ) {
        await this.triggerExpiredShowdown();
        return;
      }

      const snap = await this.syncAtomic("poll");
      const curTable = snap.table;
      if (!curTable) return;

      if (curTable.phase === "settling" || curTable.phase === "settled") {
        if (!this.showdownFired) {
          this.showdownFired = true;
          void this.finalizeSettlement(Date.now());
        }
        return;
      }

      const now = Date.now();

      // Guided Ghost safeguard: auto-seal at 1000x right before the 5s Sealing window closes
      // so the player NEVER falls through to the onchain default 250x (which wouldn't liquidate)!
      if (
        this.mode === "guided_ghost" &&
        curTable.phase === "sealing" &&
        !curTable.aSealed &&
        !this.autoSealFired &&
        !this.actionBusy &&
        curTable.phaseEndsAtMs > 0 &&
        now >= curTable.phaseEndsAtMs - 450
      ) {
        this.autoSealFired = true;
        try {
          await this.sealHand(this.playerSideHint, GUIDED_GHOST_LOCKED_LEVERAGE);
        } catch {
          this.autoSealFired = false;
        }
        return;
      }

      // Standard auto-seal timeout crank once 5s Sealing window expires
      if (curTable.phase === "sealing" && curTable.phaseEndsAtMs > 0 && now >= curTable.phaseEndsAtMs + 250) {
        try {
          const r = await withTimeout(
            this.client.tickMarket(
              this.bundle,
              this.isTurboOnchain,
              this.isTurboOnchain ? this.baseAnchorE8 : undefined
            ),
            this.rpcTimeoutMs + 3_500,
            "tickMarket(auto-seal)"
          );
          this.recordReceipt(r);
          await this.syncAtomic("tick");
        } catch (err) {
          this.recordPollFailure(err instanceof Error ? err.message : String(err));
        }
        return;
      }

      // Active gameplay: push authoritative tick & immediately fetch atomic [Table, SeatSecret, ScanIntel]!
      if (
        (curTable.phase === "street1" || curTable.phase === "street2") &&
        now < curTable.phaseEndsAtMs - 350
      ) {
        let nextTurboE8: bigint | undefined;
        let activeCurveLen = 0;
        if (this.isTurboOnchain) {
          const activeCurve =
            this.mode === "guided_ghost"
              ? getGuidedGhostCurveBpsV2(
                  (this.seat?.sealed && (this.seat.side === SIDE_LONG || this.seat.side === SIDE_SHORT)
                    ? this.seat.side
                    : GUIDED_GHOST_LOCKED_SIDE) as PositionSide
                )
              : TURBO_REPLAY_CURVES_BPS[this.curveIndex % TURBO_REPLAY_CURVES_BPS.length];
          activeCurveLen = activeCurve.length;
          const bps = activeCurve[Math.min(this.curveStep, activeCurve.length - 1)];
          const jitter = this.mode === "guided_ghost" ? 0 : (Math.random() - 0.5) * 0.6;
          nextTurboE8 = BigInt(
            Math.round(Number(this.baseAnchorE8) * (1 + (bps + jitter) / 10_000))
          );
        }

        try {
          const includeRivalScan =
            this.seatIdx === 0 ? curTable.aScannedBAtMs > 0 : curTable.bScannedAAtMs > 0;
          const { receipt, snapshot } = await withTimeout(
            this.client.tickMarketAndSync(
              this.bundle,
              this.seatIdx,
              this.isTurboOnchain,
              nextTurboE8,
              { includeRivalScan }
            ),
            this.rpcTimeoutMs + 3_500,
            "tickMarketAndSync"
          );
          this.recordReceipt(receipt);

          // CRITICAL: Advance curveStep ONLY AFTER confirmed authoritative tick submission!
          // In Guided Ghost mode, never advance past the critical adverse wick until onchain
          // `snapshot.seat.liquidated === true` is confirmed!
          if (this.isTurboOnchain) {
            if (this.mode === "guided_ghost") {
              this.curveStep = advanceGuidedCurveStepOnConfirmedTick({
                currentStep: this.curveStep,
                seatLiquidated: Boolean(snapshot.seat?.liquidated),
                curveLength: activeCurveLen,
              });
            } else {
              this.curveStep = Math.min(this.curveStep + 1, Math.max(0, activeCurveLen - 1));
            }
          }

          const tsNow = snapshot.fetchedAtMs;
          if (this.telemetryAcc.lastAuthTs > 0) {
            this.telemetryAcc.intervals.push(tsNow - this.telemetryAcc.lastAuthTs);
          }
          this.telemetryAcc.lastAuthTs = tsNow;
          this.telemetryAcc.confirmed++;
          this.telemetryAcc.latencies.push(receipt.latencyMs);

          this.applyAtomicState(snapshot, "tick");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // Expected clock boundary right at 00:00 — do NOT miscount as tick failure!
          if (!msg.includes("HandExpired") && !msg.includes("InvalidPhase")) {
            this.telemetryAcc.failed++;
            this.recordPollFailure(msg);
          }
        }
        return;
      }

      // Hand expired -> trigger deterministic single-flight Showdown!
      if (
        (curTable.phase === "street1" || curTable.phase === "street2") &&
        now >= curTable.phaseEndsAtMs + 250 &&
        !this.showdownFired
      ) {
        await this.triggerExpiredShowdown();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.recordPollFailure(msg);
      // Even when polling failed, immediately check if our known deadline already expired!
      if (
        this.table &&
        (this.table.phase === "street1" || this.table.phase === "street2") &&
        this.table.phaseEndsAtMs > 0 &&
        Date.now() >= this.table.phaseEndsAtMs + 250
      ) {
        await this.triggerExpiredShowdown();
      }
    } finally {
      this.tickBusy = false;
    }
  }

  private async visualPollStep(): Promise<void> {
    if (this.stopped || this.showdownFired || this.isTurboOnchain) return;
    try {
      const px = await this.client.readLivePythSolUsd();
      const now = Date.now();
      this.visualPriceUsd = px.priceUsd;
      if (this.telemetryAcc.lastAuthPriceUsd > 0) {
        const divBps =
          (Math.abs(px.priceUsd - this.telemetryAcc.lastAuthPriceUsd) /
            this.telemetryAcc.lastAuthPriceUsd) *
          10_000;
        this.telemetryAcc.lastDivBps = divBps;
        if (divBps > this.telemetryAcc.maxDivBps) this.telemetryAcc.maxDivBps = divBps;
        this.telemetryAcc.hasDiv = true;
      }
      this.chartTicks = [
        ...this.chartTicks.slice(-239),
        {
          t: now,
          priceUsd: px.priceUsd,
          priceE8: Number(px.priceE8),
          authoritative: false,
          sequence: this.marketSeq,
        },
      ];
      this.emitSnapshot(now);
    } catch {
      // ignore transient poll glitch
    }
  }

  private async finalizeSettlement(startedAtMs: number): Promise<void> {
    if (this.finalized || this.settlementInFlight) return;
    this.stop();
    this.settlingStartedAtMs = startedAtMs;
    this.stage = "settling";
    this.settlementError = null;
    this.emitSnapshot(Date.now());

    const run = (async (): Promise<GameplayStateSnapshot> => {
      try {
        const { table, proof } = await this.client.waitForL1Settlement(
          this.bundle,
          startedAtMs
        );
        this.table = table;
        this.settlement = proof;
        this.stage = "finished";
        this.finalized = true;
        this.settlementError = null;
        this.emitSnapshot(Date.now());
        this.onEvent?.({ type: "settled", table, proof });
        return this.currentSnapshot;
      } catch (err) {
        this.settlementError =
          err instanceof Error ? err.message : "Settlement confirmation timed out.";
        this.emitSnapshot(Date.now());
        this.onEvent?.({ type: "error", message: this.settlementError });
        return this.currentSnapshot;
      } finally {
        this.settlementInFlight = null;
      }
    })();

    this.settlementInFlight = run;
    await run;
  }

  private buildTelemetry(): SynchronizedMarketTelemetry {
    const acc = this.telemetryAcc;
    const avgInt =
      acc.intervals.length > 0
        ? Math.round(acc.intervals.reduce((a, b) => a + b, 0) / acc.intervals.length)
        : null;
    const maxGap = acc.intervals.length > 0 ? Math.max(...acc.intervals) : null;
    const avgLat =
      acc.latencies.length > 0
        ? Math.round(acc.latencies.reduce((a, b) => a + b, 0) / acc.latencies.length)
        : null;
    return {
      authoritativeTicksConfirmed: acc.confirmed,
      authoritativeTicksFailed: acc.failed,
      avgTickIntervalMs: avgInt,
      maxTickGapMs: maxGap,
      avgTickLatencyMs: avgLat,
      visualVsAuthMaxDivergenceBps: acc.hasDiv ? Number(acc.maxDivBps.toFixed(2)) : null,
      visualVsAuthLastDivergenceBps: acc.hasDiv ? Number(acc.lastDivBps.toFixed(2)) : null,
      atomicSnapshotsFetched: acc.atomicSnapshotsFetched,
      syncChecksPassed: acc.syncChecksPassed,
      syncDiscrepanciesDetected: acc.syncDiscrepanciesDetected,
      lastSyncSlot: this.lastSlot,
    };
  }

  private buildCounterFlipTelemetry(
    nowMs: number,
    position: SynchronizedPositionState | null
  ): CounterFlipTelemetry {
    const acc = this.counterFlipAcc;
    const executedAt = acc.opponentScanExecutedAtMs;
    const detectedAt = acc.scanDetectedAtMs;
    const submittedAt = acc.flipSubmittedAtMs;
    const confirmedAt = acc.flipConfirmedAtMs;
    const succeeded =
      acc.counterFlipSucceeded !== null
        ? acc.counterFlipSucceeded
        : position?.flipUsed && executedAt !== null
          ? position.counterFlipped
          : null;

    let classification: CounterFlipClassification = "not_scanned";
    if (executedAt !== null) {
      if (succeeded === true) {
        classification = "trapped";
      } else if (succeeded === false) {
        classification = "missed_window";
      } else if (nowMs - executedAt <= COUNTER_FLIP_WINDOW_MS) {
        classification = "window_open";
      } else {
        classification = "expired_without_flip";
      }
    }

    return {
      opponentScanExecutedAtMs: executedAt,
      scanDetectedAtMs: detectedAt,
      scanDetectionLatencyMs:
        executedAt !== null && detectedAt !== null
          ? Math.max(0, detectedAt - executedAt)
          : null,
      remainingWindowAtNotificationMs: acc.remainingWindowAtNotificationMs,
      flipSubmittedAtMs: submittedAt,
      humanReactionMs:
        detectedAt !== null && submittedAt !== null
          ? Math.max(0, submittedAt - detectedAt)
          : null,
      flipConfirmedAtMs: confirmedAt,
      flipConfirmLatencyMs:
        submittedAt !== null && confirmedAt !== null
          ? Math.max(0, confirmedAt - submittedAt)
          : null,
      totalScanToFlipConfirmMs:
        executedAt !== null && confirmedAt !== null
          ? Math.max(0, confirmedAt - executedAt)
          : null,
      counterFlipSucceeded: succeeded,
      classification,
    };
  }

  private buildSnapshot(nowMs: number): GameplayStateSnapshot {
    const remainingMs =
      this.table && this.table.phaseEndsAtMs > 0
        ? Math.max(0, this.table.phaseEndsAtMs - nowMs)
        : 0;
    const position = buildSynchronizedPosition(this.table, this.seat);
    const oppScannedMeAtMs = this.table
      ? this.seatIdx === 0
        ? this.table.bScannedAAtMs
        : this.table.aScannedBAtMs
      : 0;
    const counterScanRemainingMs =
      oppScannedMeAtMs > 0 && !position?.flipUsed && !position?.liquidated
        ? Math.max(0, COUNTER_FLIP_WINDOW_MS - (nowMs - oppScannedMeAtMs))
        : 0;

    const guidedGhost =
      this.mode === "guided_ghost"
        ? deriveGuidedGhostState({
            table: this.table,
            seat: this.seat,
            playerSide: this.playerSideHint,
            publicTracker: this.guidedTape,
          })
        : null;

    if (guidedGhost && guidedGhost.stage !== this.lastGuidedStage) {
      this.lastGuidedStage = guidedGhost.stage;
      this.onEvent?.({
        type: "guided_stage_changed",
        stage: guidedGhost.stage,
        cue: guidedGhost.instructionCue,
      });
    }

    const capabilities = deriveActionCapabilities({
      mode: this.mode,
      stage: this.stage,
      seatIdx: this.seatIdx,
      table: this.table,
      position,
      guidedGhost,
      remainingMs,
      actionBusy: this.actionBusy,
    });

    const market: AuthoritativeMarketState | null =
      this.table && this.table.lastPriceE8 > 0
        ? {
            priceE8: this.table.lastPriceE8,
            priceUsd: this.table.lastPriceE8 / 1e8,
            startPriceE8: this.table.startPriceE8,
            startPriceUsd: this.table.startPriceE8 / 1e8,
            tickAtMs: this.table.lastTickAtMs,
            slot: this.lastSlot,
            sequence: this.marketSeq,
          }
        : null;

    const expiredWithoutSettlement =
      this.stage === "live" &&
      Boolean(this.table && this.table.phaseEndsAtMs > 0 && nowMs >= this.table.phaseEndsAtMs + 250);
    const syncStale =
      this.stage === "live" &&
      nowMs - this.healthAcc.lastSuccessfulSyncAtMs >= this.stallThresholdMs;
    const isStalled =
      Boolean(this.healthAcc.stallReason) ||
      syncStale ||
      (expiredWithoutSettlement && nowMs - (this.table?.phaseEndsAtMs ?? nowMs) >= this.stallThresholdMs);
    const recoveryAvailable =
      Boolean(this.settlementError) ||
      (expiredWithoutSettlement &&
        (nowMs - (this.table?.phaseEndsAtMs ?? nowMs) >= this.stallThresholdMs ||
          this.healthAcc.consecutivePollFailures >= 2));

    const health: ConnectionHealthState = {
      lastSuccessfulSyncAtMs: this.healthAcc.lastSuccessfulSyncAtMs,
      consecutivePollFailures: this.healthAcc.consecutivePollFailures,
      lastPollError: this.healthAcc.lastPollError,
      isStalled,
      expiredWithoutSettlement,
      recoveryAvailable,
      stallReason: this.healthAcc.stallReason,
    };

    return {
      mode: this.mode,
      stage: this.stage,
      table: this.table,
      market,
      visualPriceUsd: this.isTurboOnchain
        ? market?.priceUsd ?? this.visualPriceUsd
        : this.visualPriceUsd ?? market?.priceUsd ?? null,
      position,
      rivalScan: this.rivalScan,
      timing: {
        capturedAtMs: nowMs,
        remainingMs,
        counterScanRemainingMs,
      },
      capabilities,
      guidedGhost,
      telemetry: this.buildTelemetry(),
      counterFlipTelemetry: this.buildCounterFlipTelemetry(nowMs, position),
      health,
      chartTicks: this.chartTicks,
      latestReceipt: this.latestReceipt,
      settlement: this.settlement,
      settlementError: this.settlementError,
      actionBusy: this.actionBusy,
    };
  }

  private emitSnapshot(nowMs: number): GameplayStateSnapshot {
    this.currentSnapshot = this.buildSnapshot(nowMs);
    for (const listener of this.listeners) {
      listener(this.currentSnapshot);
    }
    return this.currentSnapshot;
  }
}
