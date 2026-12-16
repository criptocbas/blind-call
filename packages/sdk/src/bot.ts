import {
  ActionReceipt,
  BlindCallClient,
  CHIP_UNIT,
  TableBundle,
  TableState,
} from "./client";
import {
  LEVERAGE_TIERS,
  LeverageTier,
  PositionSide,
  RAISE_LOCK_REMAINING_MS,
  SCAN_LOCK_REMAINING_MS,
  SIDE_LONG,
  SIDE_SHORT,
} from "./constants";
import {
  GUIDED_GHOST_LOCKED_SIDE,
  GuidedPublicTapeTracker,
  createGuidedPublicTapeTracker,
  updateGuidedPublicTapeTracker,
} from "./guided";

export interface BotActivity {
  kind: "seal" | "raise" | "call" | "fold" | "scan" | "flip";
  action: string;
  amountChips?: number;
  receipt?: ActionReceipt;
}

export interface BotStartOptions {
  /** ONLY enabled in the explicitly labeled Guided Ghost Bluff Demo mode. */
  guidedGhostDemo?: boolean;
  /** Optional hint for Guided Demo so bot opens the opposing side cleanly. */
  guidedRivalSide?: PositionSide;
}

/**
 * Cryptographically isolated In-Browser Onchain Bot Opponent (Seat B).
 *
 * Holds its own independent Devnet `Keypair`, its own `getAuthToken` JWT, and its
 * own `teeConnection` — it NEVER inspects Player A's private `SeatSecretA` in memory.
 */
export class BlindCallBot {
  private readonly client: BlindCallClient;
  private busy = false;
  private hasRaisedOnce = false;
  private hasScannedOnce = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private options: BotStartOptions = {};
  private guidedTape: GuidedPublicTapeTracker = createGuidedPublicTapeTracker();

  constructor(botClient: BlindCallClient) {
    this.client = botClient;
  }

  public start(
    bundle: TableBundle,
    isTurboReplay: boolean,
    onAction?: (activity: BotActivity) => void,
    options?: BotStartOptions
  ): void {
    this.stop();
    this.hasRaisedOnce = false;
    this.hasScannedOnce = false;
    this.options = options ?? {};
    this.guidedTape = createGuidedPublicTapeTracker();

    this.timer = setInterval(() => {
      void this.step(bundle, isTurboReplay, onAction);
    }, 950);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.busy = false;
  }

  private async step(
    bundle: TableBundle,
    isTurboReplay: boolean,
    onAction?: (activity: BotActivity) => void
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const snap = await this.client.fetchAtomicHandState(bundle, 1);
      const table = snap.table;
      if (!table) return;

      if (table.phase === "settling" || table.phase === "settled") {
        this.stop();
        return;
      }

      // 1. Sealing phase: pick a dynamic hidden hand
      if (table.phase === "sealing" && !table.bSealed) {
        const side: PositionSide = this.options.guidedGhostDemo
          ? this.options.guidedRivalSide ?? SIDE_SHORT
          : Math.random() < 0.5
            ? SIDE_LONG
            : SIDE_SHORT;
        const leverage: LeverageTier = this.options.guidedGhostDemo
          ? 250
          : LEVERAGE_TIERS[Math.floor(Math.random() * LEVERAGE_TIERS.length)];
        const receipt = await this.client.sealHand(bundle, 1, side, leverage, isTurboReplay);
        onAction?.({ kind: "seal", action: "SEALED POSITION IN TDX", receipt });
        return;
      }

      if (table.phase !== "street1" && table.phase !== "street2") return;

      const remainingMs = table.phaseEndsAtMs - Date.now();
      if (remainingMs <= 1_200) return;

      const mySeat = snap.seat;
      if (!mySeat) return;

      // In Guided Ghost Demo, track public Table price trajectory ONLY (never inspects SeatSecretA!)
      // Handles both direct adverse-wick observation AND delayed-poll missed-wick recovery inference!
      if (this.options.guidedGhostDemo) {
        const expectedPlayerSide: PositionSide =
          this.options.guidedRivalSide === SIDE_LONG ? SIDE_SHORT : GUIDED_GHOST_LOCKED_SIDE;
        updateGuidedPublicTapeTracker(this.guidedTape, table, expectedPlayerSide, Date.now());
      }

      // 2. React to Player A's pending raise!
      if (table.pendingRaise > 0 && table.raiserSeat === 0) {
        const raiseChips = Math.round(table.pendingRaise / CHIP_UNIT);
        // In Guided Ghost Demo: ONLY fold once the public tape confirms post-wick recovery
        // (either directly observed wick+recovery OR inferred post-wick recovery under delayed polling).
        // If a premature raise ever arrived before recovery, CALL instead so the sequence never ends early!
        const shouldFold = this.options.guidedGhostDemo
          ? this.guidedTape.recoverySeenAfterWick
          : this.decideFoldAgainstRaise(table, mySeat.markedPnlBps, mySeat.liquidated, raiseChips);
        if (shouldFold) {
          const receipt = await this.client.fold(bundle);
          onAction?.({ kind: "fold", action: "FOLDED TO YOUR BLUFF", receipt });
          this.stop();
        } else {
          const receipt = await this.client.call(bundle);
          onAction?.({
            kind: "call",
            action: `CALLED +$${raiseChips}`,
            amountChips: raiseChips,
            receipt,
          });
        }
        return;
      }

      // In Guided Ghost Demo, let the player experience the transient wick -> recovery -> Ghost Raise cleanly
      if (this.options.guidedGhostDemo) {
        // Optional Scan during recovery (~23s..12s left, after wick observed or recovery reached)
        if (
          !this.hasScannedOnce &&
          (this.guidedTape.adverseWickSeen || this.guidedTape.inferredPostWickRecovery) &&
          table.bScannedAAtMs === 0 &&
          remainingMs <= 23_000 &&
          remainingMs >= 12_000 &&
          table.remainingStackB >= table.scanFee
        ) {
          this.hasScannedOnce = true;
          const receipt = await this.client.scanOpponent(bundle, 1);
          onAction?.({ kind: "scan", action: "SCANNED YOUR HAND!", receipt });
        }
        return;
      }

      // 3. React to being Scanned by Player A (45% chance to Counter-Flip if alive!)
      if (
        table.aScannedBAtMs > 0 &&
        !mySeat.flipUsed &&
        !mySeat.liquidated &&
        Date.now() - table.aScannedBAtMs <= 2_500 &&
        Math.random() < 0.45
      ) {
        const receipt = await this.client.flipSides(bundle, 1, isTurboReplay);
        onAction?.({ kind: "flip", action: "EXECUTED HIDDEN MOVE", receipt });
        return;
      }

      // 4. Proactive Scan around 22s..11s remaining (gives player the 3s Counter-Flip alarm!)
      const reqCall = table.pendingRaise > 0 && table.raiserSeat === 0 ? table.pendingRaise : 0;
      if (
        !this.hasScannedOnce &&
        table.bScannedAAtMs === 0 &&
        remainingMs <= 22_000 &&
        remainingMs >= SCAN_LOCK_REMAINING_MS + 2_000 &&
        table.remainingStackB >= table.scanFee + reqCall &&
        Math.random() < 0.35
      ) {
        this.hasScannedOnce = true;
        const receipt = await this.client.scanOpponent(bundle, 1);
        onAction?.({ kind: "scan", action: "SCANNED YOUR HAND!", receipt });
        return;
      }

      // 5. Proactive Raise to force real poker confrontation every hand!
      if (
        !this.hasRaisedOnce &&
        table.pendingRaise === 0 &&
        remainingMs <= 20_000 &&
        remainingMs >= RAISE_LOCK_REMAINING_MS + 1_500
      ) {
        const maxRaise = Math.min(table.remainingStackA, table.remainingStackB);
        const target = Math.min(maxRaise, (Math.random() < 0.5 ? 15 : 25) * CHIP_UNIT);
        if (target > 0) {
          this.hasRaisedOnce = true;
          const chips = Math.round(target / CHIP_UNIT);
          const receipt = await this.client.raise(bundle, target);
          onAction?.({
            kind: "raise",
            action: `RAISED +$${chips}`,
            amountChips: chips,
            receipt,
          });
        }
      }
    } catch {
      // Transient ER race (e.g. player folded or hand expired mid-tick); safe to ignore
    } finally {
      this.busy = false;
    }
  }

  private decideFoldAgainstRaise(
    table: TableState,
    myPnlBps: number,
    amLiquidated: boolean,
    raiseChips: number
  ): boolean {
    // Big aggressive shove (>= $35) makes bot fold frequently if not printing huge profit
    if (raiseChips >= 35) {
      if (amLiquidated) return Math.random() < 0.75;
      if (myPnlBps < 1_500) return Math.random() < 0.7;
      return Math.random() < 0.25;
    }
    // Medium raise: fold if clearly underwater or liquidated
    if (amLiquidated) return Math.random() < 0.55;
    if (myPnlBps < -1_000 && table.pot > 25 * CHIP_UNIT) return Math.random() < 0.5;
    return Math.random() < 0.15;
  }
}
