import { describe, expect, test } from "bun:test";
import { PublicKey } from "@solana/web3.js";
import {
  ActionReceipt,
  AtomicHandState,
  BlindCallBot,
  BlindCallClient,
  CHIP_UNIT,
  GUIDED_CRITICAL_WICK_STEP_INDEX,
  GUIDED_GHOST_LOCKED_LEVERAGE,
  GUIDED_GHOST_LOCKED_SIDE,
  GameplayDomainEvent,
  GameplaySessionController,
  SIDE_LONG,
  SIDE_SHORT,
  SeatSecretState,
  TableState,
  advanceGuidedCurveStepOnConfirmedTick,
  buildPvpJoinUrl,
  buildSynchronizedPosition,
  buildTableBundle,
  computeLegPnlBps,
  computeLiqPriceE8,
  createGuidedPublicTapeTracker,
  decodeTableCode,
  deriveActionCapabilities,
  deriveGuidedGhostState,
  deriveTablePda,
  encodeTableCode,
  getGuidedGhostCurveBps,
  loadPvpSessionFromStorage,
  parseJoinCodeFromUrl,
  savePvpSessionToStorage,
  updateGuidedPublicTapeTracker,
  verifyPositionSync,
} from "../src/index";

function mockTable(overrides: Partial<TableState> = {}): TableState {
  const zero = PublicKey.default;
  return {
    tableId: 42n,
    mint: zero,
    authorityA: zero,
    authorityB: zero,
    approvedSignerA: zero,
    approvedSignerB: zero,
    depositA: 100 * CHIP_UNIT,
    depositB: 100 * CHIP_UNIT,
    ante: 10 * CHIP_UNIT,
    scanFee: 5 * CHIP_UNIT,
    remainingStackA: 90 * CHIP_UNIT,
    remainingStackB: 90 * CHIP_UNIT,
    committedA: 10 * CHIP_UNIT,
    committedB: 10 * CHIP_UNIT,
    pot: 20 * CHIP_UNIT,
    pendingRaise: 0,
    raiserSeat: 255,
    phase: "street1",
    handStartedAtMs: 1_000_000,
    phaseEndsAtMs: 1_030_000,
    startPriceE8: 100_00000000,
    lastPriceE8: 100_00000000,
    lastTickAtMs: 1_000_000,
    isTurboReplay: true,
    isBotTable: true,
    permsReadyA: true,
    permsReadyB: true,
    aScannedBAtMs: 0,
    bScannedAAtMs: 0,
    aSealed: true,
    bSealed: true,
    winnerSeat: 255,
    payoutA: 0,
    payoutB: 0,
    outcomeCode: "none",
    revealedSideA: 0,
    revealedLevA: 0,
    revealedPnlBpsA: 0,
    revealedLiqA: false,
    revealedSideB: 0,
    revealedLevB: 0,
    revealedPnlBpsB: 0,
    revealedLiqB: false,
    settled: false,
    ...overrides,
  };
}

function mockSeat(overrides: Partial<SeatSecretState> = {}): SeatSecretState {
  return {
    seatIdx: 0,
    sealed: true,
    side: SIDE_LONG,
    leverage: 1000,
    entryPriceE8: 100_00000000,
    liqPriceE8: 99_90500000,
    realizedPnlBps: 0,
    markedPnlBps: 0,
    flipUsed: false,
    counterFlipped: false,
    liquidated: false,
    liquidatedAtMs: 0,
    liquidatedAtSlot: 0,
    ...overrides,
  };
}

describe("Phase 2C — Fixed-Point Math Parity with Rust", () => {
  test("exact sub-bps precision at 1000x and all 3 leverage liquidation boundaries", () => {
    const entry = 100_00000000;
    expect(computeLegPnlBps(entry, 99_90500000, SIDE_LONG, 1000)).toBe(-9_500);
    expect(computeLegPnlBps(entry, 99_90510000, SIDE_LONG, 1000)).toBeGreaterThan(-9_500);
    expect(computeLegPnlBps(entry, 99_99900000, SIDE_LONG, 1000)).toBe(-100);

    expect(computeLegPnlBps(entry, 99_62000000, SIDE_LONG, 250)).toBe(-9_500);
    expect(computeLegPnlBps(entry, 99_62010000, SIDE_LONG, 250)).toBeGreaterThan(-9_500);

    expect(computeLegPnlBps(entry, 98_10000000, SIDE_LONG, 50)).toBe(-9_500);
    expect(computeLegPnlBps(entry, 98_10010000, SIDE_LONG, 50)).toBeGreaterThan(-9_500);
  });

  test("post-flip cumulative liquidation headroom matches Rust byte-for-byte", () => {
    const entry = 100_00000000;
    expect(computeLiqPriceE8(entry, SIDE_LONG, 1000, 0)).toBe(99_90500000);
    expect(computeLiqPriceE8(entry, SIDE_SHORT, 1000, 2_500)).toBe(100_12000000);
    expect(computeLiqPriceE8(entry, SIDE_SHORT, 1000, -4_500)).toBe(100_05000000);
    expect(computeLiqPriceE8(100_02000000, SIDE_SHORT, 1000, 2_000)).toBe(100_13502300);
  });
});

describe("Phase 2C — Gameplay State Synchronization", () => {
  test("hydrates tick-0 lazy entry/liq prices and verifies 0-discrepancy sync", () => {
    const table = mockTable({ startPriceE8: 100_00000000, lastPriceE8: 100_00000000 });
    const lazySeat = mockSeat({ entryPriceE8: 0, liqPriceE8: 0, markedPnlBps: 0 });
    const pos = buildSynchronizedPosition(table, lazySeat)!;

    expect(pos.effectiveEntryPriceE8).toBe(100_00000000);
    expect(pos.effectiveLiqPriceE8).toBe(99_90500000);
    expect(pos.isSynchronized).toBe(true);
    expect(pos.syncMismatchReason).toBeNull();
  });

  test("detects Phase 2B stale-seat discrepancy when tick breaches LIQ without updated seat", () => {
    const tableAfterWick = mockTable({ lastPriceE8: 99_85500000 }); // -14.5 bps
    const staleSeat = mockSeat({ markedPnlBps: -3_500, liquidated: false });

    const check = verifyPositionSync(tableAfterWick, staleSeat);
    expect(check.isSynchronized).toBe(false);
    expect(check.expectedLiquidatedAtCurrentTick).toBe(true);
    expect(check.mismatchReason).toContain("breaches LIQ");
  });

  test("confirms irreversible Ghost persistence during green recovery is synchronized", () => {
    const tableAfterRecovery = mockTable({ lastPriceE8: 100_15500000 }); // +15.5 bps green!
    const ghostSeat = mockSeat({
      liquidated: true,
      markedPnlBps: -10_000,
      liquidatedAtMs: 1_003_000,
      liquidatedAtSlot: 999,
    });
    const check = verifyPositionSync(tableAfterRecovery, ghostSeat);
    expect(check.isSynchronized).toBe(true);
    expect(check.expectedMarkedPnlBps).toBe(-10_000);
  });
});

describe("Phase 2C — Guided Ghost Reliability & Competitive Mode Preservation", () => {
  test("guided curve guarantees -14.5 bps liquidation breach and >= +15 bps recovery", () => {
    const longCurve = getGuidedGhostCurveBps(SIDE_LONG);
    expect(Math.min(...longCurve)).toBeLessThanOrEqual(-14.0);
    expect(Math.max(...longCurve)).toBeGreaterThanOrEqual(20.0);

    const shortCurve = getGuidedGhostCurveBps(SIDE_SHORT);
    expect(Math.max(...shortCurve)).toBeGreaterThanOrEqual(14.0);
    expect(Math.min(...shortCurve)).toBeLessThanOrEqual(-20.0);
  });

  test("prevents premature completion across sealing -> adverse_wick -> recovery, then unlocks bluff", () => {
    const tracker = createGuidedPublicTapeTracker();

    // 1. Sealing stage: LONG 1000x strictly locked for introductory guided hand
    const sealingTable = mockTable({ phase: "sealing", aSealed: false });
    const gSeal = deriveGuidedGhostState({
      table: sealingTable,
      seat: null,
      playerSide: SIDE_SHORT, // Even if caller passes SHORT, intro locks LONG 1000x!
      publicTracker: tracker,
    });
    expect(gSeal.stage).toBe("seal_1000x");
    expect(gSeal.lockedSide).toBe(GUIDED_GHOST_LOCKED_SIDE);
    expect(gSeal.lockedLeverage).toBe(GUIDED_GHOST_LOCKED_LEVERAGE);
    expect(gSeal.blockedActions).toContain("direction_change");
    expect(gSeal.blockedActions).toContain("leverage_change");
    const capsSeal = deriveActionCapabilities({
      mode: "guided_ghost",
      stage: "sealing",
      seatIdx: 0,
      table: sealingTable,
      position: null,
      guidedGhost: gSeal,
      remainingMs: 4_000,
      actionBusy: false,
    });
    expect(capsSeal.lockedSide).toBe(SIDE_LONG);
    expect(capsSeal.lockedLeverage).toBe(1000);

    // 2. Adverse wick (-3.5 bps, not yet liquidated): RAISE / FLIP / SCAN / FOLD blocked!
    const tWick1 = mockTable({ lastPriceE8: 99_96500000 });
    updateGuidedPublicTapeTracker(tracker, tWick1, SIDE_LONG);
    const sWick1 = mockSeat({ markedPnlBps: -3_500, liquidated: false });
    const gWick = deriveGuidedGhostState({
      table: tWick1,
      seat: sWick1,
      playerSide: SIDE_LONG,
      publicTracker: tracker,
    });
    expect(gWick.stage).toBe("adverse_wick");
    const capsWick = deriveActionCapabilities({
      mode: "guided_ghost",
      stage: "live",
      seatIdx: 0,
      table: tWick1,
      position: buildSynchronizedPosition(tWick1, sWick1),
      guidedGhost: gWick,
      remainingMs: 26_000,
      actionBusy: false,
    });
    expect(capsWick.canRaise).toBe(false);
    expect(capsWick.canFlip).toBe(false);
    expect(capsWick.canScan).toBe(false);

    // 3. Liquidated on -14.5 bps wick, BEFORE recovery: STILL blocks premature Raise!
    const tWick2 = mockTable({ lastPriceE8: 99_85500000 });
    updateGuidedPublicTapeTracker(tracker, tWick2, SIDE_LONG);
    const sLiq = mockSeat({ markedPnlBps: -10_000, liquidated: true });
    const gRec = deriveGuidedGhostState({
      table: tWick2,
      seat: sLiq,
      playerSide: SIDE_LONG,
      publicTracker: tracker,
    });
    expect(gRec.stage).toBe("recovery");
    expect(tracker.adverseWickSeen).toBe(true);
    expect(tracker.recoverySeenAfterWick).toBe(false);
    const capsRec = deriveActionCapabilities({
      mode: "guided_ghost",
      stage: "live",
      seatIdx: 0,
      table: tWick2,
      position: buildSynchronizedPosition(tWick2, sLiq),
      guidedGhost: gRec,
      remainingMs: 24_000,
      actionBusy: false,
    });
    expect(capsRec.canRaise).toBe(false);

    // 4. Green recovery (+15.5 bps) while Ghost remains liquidated: UNLOCKS Bluff Raise!
    const tRecover = mockTable({ lastPriceE8: 100_15500000 });
    updateGuidedPublicTapeTracker(tracker, tRecover, SIDE_LONG);
    const gBluff = deriveGuidedGhostState({
      table: tRecover,
      seat: sLiq,
      playerSide: SIDE_LONG,
      publicTracker: tracker,
    });
    expect(gBluff.stage).toBe("bluff_ready");
    expect(tracker.recoverySeenAfterWick).toBe(true);
    const capsBluff = deriveActionCapabilities({
      mode: "guided_ghost",
      stage: "live",
      seatIdx: 0,
      table: tRecover,
      position: buildSynchronizedPosition(tRecover, sLiq),
      guidedGhost: gBluff,
      remainingMs: 20_000,
      actionBusy: false,
    });
    expect(capsBluff.canRaise).toBe(true);
    expect(capsBluff.recommendedRaiseChips).toBe(40);
    expect(capsBluff.canFlip).toBe(false); // GhostCannotFlip
  });

  test("ordinary competitive live & turbo modes remain 100% unconstrained by guided gates", () => {
    const table = mockTable({ lastPriceE8: 99_96500000 });
    const seat = mockSeat({ markedPnlBps: -3_500, liquidated: false });
    const pos = buildSynchronizedPosition(table, seat);

    for (const mode of ["live", "turbo"] as const) {
      const caps = deriveActionCapabilities({
        mode,
        stage: "live",
        seatIdx: 0,
        table,
        position: pos,
        guidedGhost: null,
        remainingMs: 25_000,
        actionBusy: false,
      });
      expect(caps.lockedSide).toBeNull();
      expect(caps.lockedLeverage).toBeNull();
      expect(caps.canRaise).toBe(true);
      expect(caps.canFlip).toBe(true);
      expect(caps.canScan).toBe(true);
    }
  });

  test("missed critical adverse wick sample still recognizes post-wick recovery without weakening premature raise protection", () => {
    const tracker = createGuidedPublicTapeTracker();

    // Opening tick (-3.5 bps at +1.2s): NOT recovered -> premature raise must NOT fold!
    const tOpen = mockTable({
      handStartedAtMs: 1_000_000,
      lastTickAtMs: 1_001_200,
      lastPriceE8: 99_96500000,
    });
    updateGuidedPublicTapeTracker(tracker, tOpen, SIDE_LONG, 1_001_200);
    expect(tracker.adverseWickSeen).toBe(false);
    expect(tracker.recoverySeenAfterWick).toBe(false);

    // Delayed poll SKIPS both -14.5 bps and -13.0 bps wick ticks completely!
    // Next observed sample is +6.5 bps recovery at +4.5s elapsed:
    const tDelayedRecovery = mockTable({
      handStartedAtMs: 1_000_000,
      lastTickAtMs: 1_004_500,
      lastPriceE8: 100_06500000,
    });
    updateGuidedPublicTapeTracker(tracker, tDelayedRecovery, SIDE_LONG, 1_004_500);
    expect(tracker.adverseWickSeen).toBe(false);
    expect(tracker.inferredPostWickRecovery).toBe(true);
    expect(tracker.recoverySeenAfterWick).toBe(true);
    expect(tracker.recoverySource).toBe("inferred_post_wick_recovery");

    // Also verify a single late sample at strong +15.5 bps recovery succeeds immediately
    const tracker2 = createGuidedPublicTapeTracker();
    const tStrong = mockTable({
      handStartedAtMs: 1_000_000,
      lastTickAtMs: 1_002_000,
      lastPriceE8: 100_15500000,
    });
    updateGuidedPublicTapeTracker(tracker2, tStrong, SIDE_LONG, 1_002_000);
    expect(tracker2.recoverySeenAfterWick).toBe(true);
    expect(tracker2.inferredPostWickRecovery).toBe(true);
  });

  test("failed tick submission on critical adverse wick never skips wick; retries until onchain liquidation confirms", async () => {
    // Pure step helper check: pins at critical wick index until seatLiquidated === true
    expect(
      advanceGuidedCurveStepOnConfirmedTick({ currentStep: 0, seatLiquidated: false })
    ).toBe(GUIDED_CRITICAL_WICK_STEP_INDEX);
    expect(
      advanceGuidedCurveStepOnConfirmedTick({ currentStep: 1, seatLiquidated: false })
    ).toBe(GUIDED_CRITICAL_WICK_STEP_INDEX);
    expect(
      advanceGuidedCurveStepOnConfirmedTick({ currentStep: 1, seatLiquidated: true })
    ).toBe(2);

    // Full GameplaySessionController simulation with a transient RPC failure on the critical wick!
    const now = Date.now();
    const startE8 = 100_00000000;
    const bundle = buildTableBundle(77n, PublicKey.default, PublicKey.default, PublicKey.default);

    let currentTable = mockTable({
      phase: "sealing",
      aSealed: false,
      bSealed: true,
      startPriceE8: startE8,
      lastPriceE8: startE8,
      handStartedAtMs: 0,
      phaseEndsAtMs: now + 5_000,
    });
    let currentSeat = mockSeat({ sealed: false, side: 0, leverage: 0, liquidated: false, markedPnlBps: 0 });
    const sealedCalls: Array<{ side: number; lev: number }> = [];
    const submittedTurboPricesE8: number[] = [];
    let tickAttempt = 0;

    const makeAtomic = (): AtomicHandState => ({
      slot: 100 + tickAttempt,
      fetchedAtMs: Date.now(),
      table: { ...currentTable },
      seat: { ...currentSeat },
      rivalScan: null,
    });

    const mockClient = {
      fetchAtomicHandState: async () => makeAtomic(),
      sealHand: async (_b: unknown, _idx: number, side: number, lev: number) => {
        sealedCalls.push({ side, lev });
        currentTable = {
          ...currentTable,
          phase: "street1",
          aSealed: true,
          handStartedAtMs: Date.now(),
          phaseEndsAtMs: Date.now() + 30_000,
          startPriceE8: startE8,
          lastPriceE8: startE8,
          lastTickAtMs: Date.now(),
        };
        currentSeat = mockSeat({
          sealed: true,
          side,
          leverage: lev,
          entryPriceE8: startE8,
          liqPriceE8: computeLiqPriceE8(startE8, side, lev, 0),
          markedPnlBps: 0,
          liquidated: false,
        });
        return { step: "seal_hand", layer: "TEE", signature: "sig-seal", latencyMs: 40, timestamp: Date.now() } as ActionReceipt;
      },
      tickMarketAndSync: async (_b: unknown, _idx: number, _isTurbo: boolean, turboPriceE8?: bigint) => {
        tickAttempt++;
        const px = Number(turboPriceE8 ?? BigInt(startE8));
        submittedTurboPricesE8.push(px);

        // Inject a transient RPC failure RIGHT ON the critical -14.5 bps adverse wick (attempt #2)!
        if (tickAttempt === 2) {
          throw new Error("Simulated transient ER RPC timeout on adverse wick");
        }

        currentTable = {
          ...currentTable,
          lastPriceE8: px,
          lastTickAtMs: Date.now(),
        };
        if (!currentSeat.liquidated) {
          const pnl = computeLegPnlBps(currentSeat.entryPriceE8, px, currentSeat.side, currentSeat.leverage);
          if (pnl <= -9_500) {
            currentSeat = { ...currentSeat, liquidated: true, markedPnlBps: -10_000, liquidatedAtSlot: 100 + tickAttempt };
          } else {
            currentSeat = { ...currentSeat, markedPnlBps: pnl };
          }
        }
        return {
          receipt: { step: "tick_market", layer: "TEE", signature: `sig-tick-${tickAttempt}`, latencyMs: 35, timestamp: Date.now() } as ActionReceipt,
          snapshot: makeAtomic(),
        };
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "guided_ghost",
      initialPythUsd: 100,
      playerSideHint: SIDE_SHORT, // Must lock to LONG!
    });

    // Attempt to seal SHORT 50x -> controller MUST enforce LONG 1000x!
    await ctrl.sealHand(SIDE_SHORT, 50);
    expect(sealedCalls).toEqual([{ side: SIDE_LONG, lev: 1000 }]);

    // Tick 1: -3.5 bps (alive)
    await ctrl.runTickOnce();
    expect(ctrl.getSnapshot().position?.liquidated).toBe(false);
    expect(ctrl.getSnapshot().guidedGhost?.stage).toBe("adverse_wick");

    // Tick 2: -14.5 bps FAILS transiently -> curveStep MUST NOT skip past the wick!
    await ctrl.runTickOnce();
    expect(ctrl.getSnapshot().telemetry.authoritativeTicksFailed).toBe(1);
    expect(ctrl.getSnapshot().position?.liquidated).toBe(false);

    // Tick 3: MUST RETRY the exact same -14.5 bps critical wick and liquidate!
    await ctrl.runTickOnce();
    expect(submittedTurboPricesE8[2]).toBe(submittedTurboPricesE8[1]); // Retried exact adverse wick price!
    expect(ctrl.getSnapshot().position?.liquidated).toBe(true);
    expect(ctrl.getSnapshot().guidedGhost?.stage).toBe("recovery");

    // Advance through remaining recovery ticks (-13.0, -3.5, +6.5) -> reaches bluff_ready!
    await ctrl.runTickOnce();
    await ctrl.runTickOnce();
    await ctrl.runTickOnce();
    expect(ctrl.getSnapshot().guidedGhost?.stage).toBe("bluff_ready");
    expect(ctrl.getSnapshot().capabilities.canRaise).toBe(true);
    expect(ctrl.getSnapshot().telemetry.syncDiscrepanciesDetected).toBe(0);
    ctrl.stop();
  });

  test("BlindCallBot stays public-price-only, calls premature raise, and folds reliably after delayed-poll recovery", async () => {
    const bundle = buildTableBundle(88n, PublicKey.default, PublicKey.default, PublicKey.default);
    const botActions: string[] = [];
    let seatAReadAttempted = false;
    let botTable = mockTable({
      handStartedAtMs: Date.now() - 1_200,
      phaseEndsAtMs: Date.now() + 28_800,
      lastTickAtMs: Date.now(),
      lastPriceE8: 99_96500000, // -3.5 bps (before wick)
      pendingRaise: 20 * CHIP_UNIT,
      raiserSeat: 0,
    });
    const botSeat = mockSeat({ seatIdx: 1, side: SIDE_SHORT, leverage: 250 });

    const mockBotClient = {
      fetchAtomicHandState: async (_b: unknown, seatIdx: 0 | 1) => {
        if (seatIdx === 0) seatAReadAttempted = true; // Verify bot NEVER touches Seat A!
        return {
          slot: 200,
          fetchedAtMs: Date.now(),
          table: { ...botTable },
          seat: { ...botSeat },
          rivalScan: null,
        };
      },
      call: async () => {
        botActions.push("call");
        botTable = { ...botTable, pendingRaise: 0, raiserSeat: 255 };
        return { step: "call", layer: "TEE", signature: "sig-call", latencyMs: 30, timestamp: Date.now() } as ActionReceipt;
      },
      fold: async () => {
        botActions.push("fold");
        botTable = { ...botTable, phase: "settling", outcomeCode: "ghostPot", winnerSeat: 0 };
        return { step: "fold", layer: "TEE", signature: "sig-fold", latencyMs: 30, timestamp: Date.now() } as ActionReceipt;
      },
    } as unknown as BlindCallClient;

    const bot = new BlindCallBot(mockBotClient);
    // Use private step deterministically via start+stop or invoking step directly
    const runBotStep = () =>
      (bot as unknown as { step: (b: unknown, t: boolean, cb?: (a: { kind: string }) => void) => Promise<void> }).step(
        bundle,
        true
      );
    (bot as unknown as { options: { guidedGhostDemo: boolean; guidedRivalSide: number } }).options = {
      guidedGhostDemo: true,
      guidedRivalSide: SIDE_SHORT,
    };

    // 1. Premature raise at -3.5 bps (before wick/recovery): Bot MUST CALL, never fold early!
    await runBotStep();
    expect(botActions).toEqual(["call"]);
    expect(seatAReadAttempted).toBe(false);

    // 2. Delayed bot polling misses -14.5 bps wick completely and wakes up at +6.5 bps (+4.5s elapsed)
    //    facing Player A's Ghost Bluff Raise -> Bot MUST FOLD reliably!
    botTable = {
      ...botTable,
      handStartedAtMs: Date.now() - 4_500,
      lastTickAtMs: Date.now(),
      lastPriceE8: 100_06500000, // +6.5 bps green recovery!
      pendingRaise: 40 * CHIP_UNIT,
      raiserSeat: 0,
    };
    await runBotStep();
    expect(botActions).toEqual(["call", "fold"]);
    expect(seatAReadAttempted).toBe(false);
    bot.stop();
  });
});

describe("Phase 2C — Counter-Flip Observability Telemetry", () => {
  test("captures scan execution, detection latency, remaining reaction window, flip timing, and trapped/missed classification", async () => {
    const bundle = buildTableBundle(99n, PublicKey.default, PublicKey.default, PublicKey.default);
    const events: GameplayDomainEvent[] = [];
    const scanExecutedAt = Date.now() - 420; // Opponent scanned 420ms ago

    let seatState = mockSeat({
      sealed: true,
      side: SIDE_LONG,
      leverage: 250,
      flipUsed: false,
      counterFlipped: false,
    });
    const tableState = mockTable({
      phase: "street1",
      handStartedAtMs: Date.now() - 8_000,
      phaseEndsAtMs: Date.now() + 22_000,
      bScannedAAtMs: scanExecutedAt,
    });

    const mockClient = {
      fetchAtomicHandState: async (): Promise<AtomicHandState> => ({
        slot: 300,
        fetchedAtMs: Date.now(),
        table: { ...tableState },
        seat: { ...seatState },
        rivalScan: null,
      }),
      flipSides: async () => {
        await new Promise((r) => setTimeout(r, 25));
        seatState = {
          ...seatState,
          side: SIDE_SHORT,
          flipUsed: true,
          counterFlipped: true,
        };
        return {
          step: "flip_sides",
          layer: "TEE",
          signature: "sig-flip",
          latencyMs: 25,
          timestamp: Date.now(),
        } as ActionReceipt;
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      onEvent: (ev) => events.push(ev),
    });

    // Initial atomic sync detects opponent Scan and records detection latency + remaining reaction window
    await ctrl.start();
    ctrl.stop();
    const afterDetect = ctrl.getSnapshot().counterFlipTelemetry;
    expect(afterDetect.opponentScanExecutedAtMs).toBe(scanExecutedAt);
    expect(afterDetect.scanDetectedAtMs).not.toBeNull();
    expect(afterDetect.scanDetectionLatencyMs).toBeGreaterThanOrEqual(400);
    expect(afterDetect.remainingWindowAtNotificationMs).toBeGreaterThan(2_000);
    expect(afterDetect.remainingWindowAtNotificationMs).toBeLessThanOrEqual(2_650);
    expect(afterDetect.classification).toBe("window_open");

    // Human reacts & submits Flip -> verify submission, confirmation & "trapped" classification
    await ctrl.flipSides();
    const afterFlip = ctrl.getSnapshot().counterFlipTelemetry;
    expect(afterFlip.flipSubmittedAtMs).not.toBeNull();
    expect(afterFlip.humanReactionMs).not.toBeNull();
    expect(afterFlip.flipConfirmedAtMs).not.toBeNull();
    expect(afterFlip.flipConfirmLatencyMs).toBeGreaterThanOrEqual(20);
    expect(afterFlip.totalScanToFlipConfirmMs).toBeGreaterThanOrEqual(420);
    expect(afterFlip.counterFlipSucceeded).toBe(true);
    expect(afterFlip.classification).toBe("trapped");

    expect(events.some((e) => e.type === "counter_scanned")).toBe(true);
    expect(events.some((e) => e.type === "flip_submitted")).toBe(true);
    expect(events.some((e) => e.type === "flip_confirmed" && e.counterFlipped)).toBe(true);
  });
});

describe("Phase 2C — Shareable PvP Table Codes & Reconnect Storage", () => {
  test("encodes, decodes, normalizes Crockford typos, rejects invalid checksum, and matches PDA", () => {
    const tableId = 179739428612345n;
    const code = encodeTableCode(tableId, "live");
    expect(code.startsWith("BC-")).toBe(true);

    const decoded = decodeTableCode(code);
    expect(decoded.tableId).toBe(tableId);
    expect(decoded.mode).toBe("live");
    expect(decoded.tablePda.equals(deriveTablePda(tableId)[0])).toBe(true);

    // Lowercase without hyphens or prefix
    const stripped = code.replace(/^BC-/, "").replace(/-/g, "").toLowerCase();
    expect(decodeTableCode(stripped).tableId).toBe(tableId);

    // Turbo mode bit preserved
    const turboCode = encodeTableCode(999999n, "turbo");
    expect(decodeTableCode(turboCode).mode).toBe("turbo");

    // Single character typo MUST fail CRC-8 checksum
    const badCode = code.slice(0, -1) + (code.endsWith("0") ? "1" : "0");
    expect(() => decodeTableCode(badCode)).toThrow("checksum");

    // Deep-link URL round-trip
    const joinUrl = buildPvpJoinUrl("https://blindcall.gg/", code);
    expect(parseJoinCodeFromUrl(joinUrl)?.tableId).toBe(tableId);
  });

  test("persists and restores PvP reconnect session cleanly", () => {
    const store = new Map<string, string>();
    const storage = {
      setItem: (k: string, v: string) => store.set(k, v),
      getItem: (k: string) => store.get(k) ?? null,
    };
    const burnerBytes = Array.from({ length: 64 }, (_, i) => i);
    savePvpSessionToStorage(
      {
        version: 1,
        tableCode: encodeTableCode(777n, "live"),
        tableId: "777",
        seatIdx: 0,
        mode: "live",
        authorityPubkey: PublicKey.default.toBase58(),
        burnerSecretKey: burnerBytes,
        mint: PublicKey.default.toBase58(),
        ataA: PublicKey.default.toBase58(),
        savedAtMs: Date.now(),
      },
      storage
    );
    const restored = loadPvpSessionFromStorage(777n, storage);
    expect(restored?.seatIdx).toBe(0);
    expect(restored?.burnerSecretKey.length).toBe(64);
  });
});

describe("Phase 2C Stabilization — Stall Recovery, Bounded Polling, Duplicate Prevention & Fast Scan", () => {
  const makeProof = (sig = "sig-l1-settle") => ({
    settledVia: "magic_action" as const,
    l1Signature: sig,
    slot: 533650000,
    blockTime: 1797412000,
    durationMs: 1200,
    balAAfter: 2_015_000_000,
    balBAfter: 1_985_000_000,
    vaultAfter: 0,
  });

  test("delayed/hung polling is bounded by rpcTimeoutMs and surfaces health stall state", async () => {
    const bundle = buildTableBundle(201n, PublicKey.default, PublicKey.default, PublicKey.default);
    let callCount = 0;
    const tLive = mockTable({
      phase: "street1",
      handStartedAtMs: Date.now() - 5_000,
      phaseEndsAtMs: Date.now() + 25_000,
    });
    const seat = mockSeat();

    const mockClient = {
      fetchAtomicHandState: async () => {
        callCount++;
        if (callCount === 1) {
          return { slot: 10, fetchedAtMs: Date.now(), table: { ...tLive }, seat: { ...seat }, rivalScan: null };
        }
        // Simulate hung TEE socket that never resolves!
        return new Promise<AtomicHandState>(() => {});
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      rpcTimeoutMs: 60,
      stallThresholdMs: 100,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
    });

    await ctrl.start();
    const t0 = Date.now();
    await ctrl.runTickOnce();
    const elapsed = Date.now() - t0;
    ctrl.stop();

    expect(elapsed).toBeLessThan(400); // Bounded timeout fired instead of hanging!
    const snap = ctrl.getSnapshot();
    expect(snap.health.consecutivePollFailures).toBe(1);
    expect(snap.health.lastPollError).toContain("RPC timeout");
  });

  test("unavailable TEE table account immediately checks L1 and settles if already undelegated", async () => {
    const bundle = buildTableBundle(202n, PublicKey.default, PublicKey.default, PublicKey.default);
    let reads = 0;
    let l1WaitCalls = 0;
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0, payoutA: 115 * CHIP_UNIT, payoutB: 85 * CHIP_UNIT });

    const mockClient = {
      fetchAtomicHandState: async () => {
        reads++;
        if (reads === 1) {
          return {
            slot: 20,
            fetchedAtMs: Date.now(),
            table: mockTable({ phase: "street1", phaseEndsAtMs: Date.now() + 15_000 }),
            seat: mockSeat(),
            rivalScan: null,
          };
        }
        // TEE returns null because rival already folded and undelegated back to L1!
        return { slot: 21, fetchedAtMs: Date.now(), table: null, seat: null, rivalScan: null };
      },
      fetchTable: async (_pda: unknown, layer: "L1" | "TEE") => (layer === "L1" ? tSettled : null),
      waitForL1Settlement: async () => {
        l1WaitCalls++;
        return { table: tSettled, proof: makeProof("sig-l1-undelegated") };
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
    });

    await ctrl.start();
    await ctrl.runTickOnce();
    await new Promise((r) => setTimeout(r, 25));
    ctrl.stop();

    expect(l1WaitCalls).toBe(1);
    expect(ctrl.getSnapshot().stage).toBe("finished");
    expect(ctrl.getSnapshot().settlement?.l1Signature).toBe("sig-l1-undelegated");
  });

  test("expiration during a stalled tick/poll triggers independent deadline showdown without waiting for tickBusy", async () => {
    const bundle = buildTableBundle(203n, PublicKey.default, PublicKey.default, PublicKey.default);
    let showdownCalls = 0;
    let tickCalls = 0;
    const now = Date.now();
    const tExpiring = mockTable({
      phase: "street1",
      handStartedAtMs: now - 30_500,
      phaseEndsAtMs: now - 400, // Already expired!
    });
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0 });

    const mockClient = {
      fetchAtomicHandState: async () => ({
        slot: 30,
        fetchedAtMs: Date.now(),
        table: { ...tExpiring },
        seat: mockSeat(),
        rivalScan: null,
      }),
      tickMarketAndSync: async () => {
        tickCalls++;
        // Never resolves -> simulates stalled network tick holding tickBusy!
        return new Promise<never>(() => {});
      },
      showdown: async () => {
        showdownCalls++;
        return { step: "showdown", layer: "TEE", signature: "sig-showdown", latencyMs: 40, timestamp: Date.now() } as ActionReceipt;
      },
      waitForL1Settlement: async () => ({ table: tSettled, proof: makeProof("sig-l1-deadline") }),
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      rpcTimeoutMs: 5_000,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
    });

    await ctrl.start();
    ctrl.stop();
    // Simulate tickBusy held by an in-flight stalled tick
    (ctrl as unknown as { tickBusy: boolean }).tickBusy = true;
    (ctrl as unknown as { stopped: boolean }).stopped = false;

    // Independent deadline monitor fires showdown & settles even while tickBusy === true!
    await ctrl.runDeadlineCheckOnce();
    await new Promise((r) => setTimeout(r, 25));

    expect(tickCalls).toBe(0);
    expect(showdownCalls).toBe(1);
    expect(ctrl.getSnapshot().stage).toBe("finished");
    expect(ctrl.getSnapshot().settlement?.l1Signature).toBe("sig-l1-deadline");
    ctrl.stop();
  });

  test("repeated transient RPC failures surface recovery controls and settle cleanly once connectivity returns", async () => {
    const bundle = buildTableBundle(204n, PublicKey.default, PublicKey.default, PublicKey.default);
    let outage = true;
    let showdownAttempts = 0;
    const now = Date.now();
    const tExpired = mockTable({
      phase: "street1",
      handStartedAtMs: now - 36_000,
      phaseEndsAtMs: now - 6_000, // Expired 6s ago (past stallThresholdMs)
    });
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0 });

    let firstReadDone = false;
    const mockClient = {
      fetchAtomicHandState: async () => {
        if (!firstReadDone) {
          firstReadDone = true;
          return { slot: 40, fetchedAtMs: now, table: { ...tExpired }, seat: mockSeat(), rivalScan: null };
        }
        if (outage) throw new Error("502 Bad Gateway from devnet-tee");
        return { slot: 41, fetchedAtMs: Date.now(), table: { ...tExpired }, seat: mockSeat(), rivalScan: null };
      },
      fetchTable: async () => {
        if (outage) throw new Error("Network offline");
        return tSettled;
      },
      showdown: async () => {
        showdownAttempts++;
        if (outage) throw new Error("502 Bad Gateway during showdown");
        return { step: "showdown", layer: "TEE", signature: "sig-recovered-showdown", latencyMs: 35, timestamp: Date.now() } as ActionReceipt;
      },
      waitForL1Settlement: async () => ({ table: tSettled, proof: makeProof("sig-l1-recovered") }),
      reconcileSettlement: async () => ({ table: tSettled, proof: makeProof("sig-l1-reconciled") }),
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      stallThresholdMs: 2_000,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
    });

    await ctrl.start();
    ctrl.stop();
    (ctrl as unknown as { stopped: boolean }).stopped = false;

    // During outage: deadline check fails cleanly, exposes recoveryAvailable & stallReason!
    await ctrl.runDeadlineCheckOnce();
    const stalledSnap = ctrl.getSnapshot();
    expect(showdownAttempts).toBe(1);
    expect(stalledSnap.stage).toBe("live");
    expect(stalledSnap.health.expiredWithoutSettlement).toBe(true);
    expect(stalledSnap.health.isStalled).toBe(true);
    expect(stalledSnap.health.recoveryAvailable).toBe(true);
    expect(stalledSnap.health.consecutivePollFailures).toBeGreaterThanOrEqual(1);

    // Connectivity returns -> user clicks RECOVER / SETTLE (or automatic retry fires!)
    outage = false;
    await ctrl.reconcileSettlement();
    expect(ctrl.getSnapshot().stage).toBe("finished");
    expect(ctrl.getSnapshot().settlement?.l1Signature).toBe("sig-l1-reconciled");
    ctrl.stop();
  });

  test("prevents duplicate finalization and guarantees exactly-once payout settlement", async () => {
    const bundle = buildTableBundle(205n, PublicKey.default, PublicKey.default, PublicKey.default);
    let reconcileCalls = 0;
    let settledEventCount = 0;
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0 });

    const mockClient = {
      fetchAtomicHandState: async () => ({
        slot: 50,
        fetchedAtMs: Date.now(),
        table: mockTable({ phase: "street1", phaseEndsAtMs: Date.now() - 1_000 }),
        seat: mockSeat(),
        rivalScan: null,
      }),
      reconcileSettlement: async () => {
        reconcileCalls++;
        await new Promise((r) => setTimeout(r, 40));
        return { table: tSettled, proof: makeProof("sig-exactly-once") };
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
      onEvent: (ev) => {
        if (ev.type === "settled") settledEventCount++;
      },
    });

    await ctrl.start();
    ctrl.stop();

    // Fire 3 concurrent reconcileSettlement calls (simulating rapid multi-click + timer race)
    const [s1, s2, s3] = await Promise.all([
      ctrl.reconcileSettlement(),
      ctrl.reconcileSettlement(),
      ctrl.reconcileSettlement(),
    ]);
    // Plus a 4th call AFTER completion must be a no-op returning the cached settled snapshot!
    const s4 = await ctrl.reconcileSettlement();

    expect(reconcileCalls).toBe(1);
    expect(settledEventCount).toBe(1);
    expect(s1.stage).toBe("finished");
    expect(s2.settlement?.l1Signature).toBe("sig-exactly-once");
    expect(s3.settlement?.l1Signature).toBe("sig-exactly-once");
    expect(s4.settlement?.l1Signature).toBe("sig-exactly-once");
  });

  test("fast read-only observer detects opponent Scan well before primary 1250ms tick interval and rejects stale slots", async () => {
    const bundle = buildTableBundle(206n, PublicKey.default, PublicKey.default, PublicKey.default);
    const events: GameplayDomainEvent[] = [];
    const now = Date.now();
    let scanTime = 0;
    let readIdx = 0;

    const mockClient = {
      fetchAtomicHandState: async (): Promise<AtomicHandState> => {
        readIdx++;
        // Simulate an older out-of-order slot on read #4 (must be ignored!)
        if (readIdx === 4) {
          return {
            slot: 99,
            fetchedAtMs: Date.now(),
            table: mockTable({ phase: "street1", phaseEndsAtMs: now + 25_000, bScannedAAtMs: 0 }),
            seat: mockSeat(),
            rivalScan: null,
          };
        }
        return {
          slot: 100 + readIdx,
          fetchedAtMs: Date.now(),
          table: mockTable({
            phase: "street1",
            phaseEndsAtMs: now + 25_000,
            bScannedAAtMs: scanTime,
          }),
          seat: mockSeat(),
          rivalScan: null,
        };
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 10_000, // Primary tick intentionally slow (10s)
      fastSyncIntervalMs: 40, // Fast observer runs every 40ms
      deadlineCheckIntervalMs: 10_000,
      onEvent: (ev) => events.push(ev),
    });

    await ctrl.start();
    // Opponent executes Scan right after start()
    scanTime = Date.now();
    await new Promise((r) => setTimeout(r, 140));
    ctrl.stop();

    const scanEv = events.find((e) => e.type === "counter_scanned");
    expect(scanEv).toBeDefined();
    if (scanEv && scanEv.type === "counter_scanned") {
      expect(scanEv.detectionLatencyMs).toBeLessThan(150);
    }
    expect(ctrl.getSnapshot().telemetry.lastSyncSlot).toBeGreaterThanOrEqual(102);
  });

  test("post-Flip dual-seat atomic mark stays strictly synchronized with 0-bps parity for both seats", () => {
    // Reproduces Mobile Hand 6: Seat B flipped at $100.08 -> table.lastPriceE8 updated to $100.08
    // With atomic dual-seat marking in flip_sides.rs, Seat A is simultaneously marked at $100.08!
    const tAfterBFlip = mockTable({
      startPriceE8: 100_00000000,
      lastPriceE8: 100_08000000,
      lastTickAtMs: 1_005_000,
    });
    const seatAMarkedAtFlip = mockSeat({
      seatIdx: 0,
      side: SIDE_LONG,
      leverage: 250,
      entryPriceE8: 100_00000000,
      liqPriceE8: computeLiqPriceE8(100_00000000, SIDE_LONG, 250, 0),
      markedPnlBps: 2_000, // Exact +20.00% at $100.08
    });
    const seatBAfterFlip = mockSeat({
      seatIdx: 1,
      side: SIDE_LONG, // flipped SHORT -> LONG
      leverage: 50,
      entryPriceE8: 100_08000000,
      liqPriceE8: computeLiqPriceE8(100_08000000, SIDE_LONG, 50, -400),
      realizedPnlBps: -400,
      markedPnlBps: -400,
      flipUsed: true,
    });

    expect(verifyPositionSync(tAfterBFlip, seatAMarkedAtFlip).isSynchronized).toBe(true);
    expect(verifyPositionSync(tAfterBFlip, seatBAfterFlip).isSynchronized).toBe(true);

    // Now Seat A also flips at $100.12 -> BOTH Seat A and Seat B remain 0-bps synchronized!
    const tAfterAFlip = mockTable({
      startPriceE8: 100_00000000,
      lastPriceE8: 100_12000000,
      lastTickAtMs: 1_010_000,
    });
    const seatAAfterFlip = mockSeat({
      seatIdx: 0,
      side: SIDE_SHORT,
      leverage: 250,
      entryPriceE8: 100_12000000,
      liqPriceE8: computeLiqPriceE8(100_12000000, SIDE_SHORT, 250, 3_000),
      realizedPnlBps: 3_000,
      markedPnlBps: 3_000,
      flipUsed: true,
    });
    const bLegPnl = computeLegPnlBps(100_08000000, 100_12000000, SIDE_LONG, 50);
    const seatBMarkedAtAFlip = mockSeat({
      ...seatBAfterFlip,
      markedPnlBps: -400 + bLegPnl,
    });

    expect(verifyPositionSync(tAfterAFlip, seatAAfterFlip).isSynchronized).toBe(true);
    expect(verifyPositionSync(tAfterAFlip, seatBMarkedAtAFlip).isSynchronized).toBe(true);
  });

  test("coordinates concurrent automatic showdown (delayed success) and manual reconcileSettlement with zero overlapping operations", async () => {
    const bundle = buildTableBundle(207n, PublicKey.default, PublicKey.default, PublicKey.default);
    const now = Date.now();
    const tExpired = mockTable({
      phase: "street1",
      handStartedAtMs: now - 35_000,
      phaseEndsAtMs: now - 2_000,
    });
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0 });

    let activeTerminalOps = 0;
    let overlappingOperations = false;
    let showdownCalls = 0;
    let waitForSettlementCalls = 0;
    let reconcileCalls = 0;
    let settledEvents = 0;
    let releaseShowdown!: () => void;
    const showdownGate = new Promise<void>((r) => {
      releaseShowdown = r;
    });

    const trackOp = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeTerminalOps++;
      if (activeTerminalOps > 1) overlappingOperations = true;
      try {
        return await fn();
      } finally {
        activeTerminalOps--;
      }
    };

    const mockClient = {
      fetchAtomicHandState: async () => ({
        slot: 60,
        fetchedAtMs: now,
        table: { ...tExpired },
        seat: mockSeat(),
        rivalScan: null,
      }),
      showdown: async () =>
        trackOp(async () => {
          showdownCalls++;
          await showdownGate;
          return {
            step: "showdown",
            layer: "TEE",
            signature: "sig-auto-showdown",
            latencyMs: 55,
            timestamp: Date.now(),
          } as ActionReceipt;
        }),
      waitForL1Settlement: async () =>
        trackOp(async () => {
          waitForSettlementCalls++;
          await new Promise((r) => setTimeout(r, 20));
          return { table: tSettled, proof: makeProof("sig-l1-coordinated") };
        }),
      reconcileSettlement: async () =>
        trackOp(async () => {
          reconcileCalls++;
          return { table: tSettled, proof: makeProof("sig-l1-should-not-overlap") };
        }),
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
      onEvent: (ev) => {
        if (ev.type === "settled") settledEvents++;
      },
    });

    await ctrl.start();
    ctrl.stop();
    (ctrl as unknown as { stopped: boolean }).stopped = false;

    // 1. Automatic expired-hand showdown starts and remains pending
    const autoPromise = ctrl.runDeadlineCheckOnce();
    await new Promise((r) => setTimeout(r, 15));
    expect(showdownCalls).toBe(1);

    // 2. Manual reconcileSettlement() starts while automatic showdown is still pending!
    const manualPromiseA = ctrl.reconcileSettlement();
    const manualPromiseB = ctrl.reconcileSettlement();
    await new Promise((r) => setTimeout(r, 15));

    // Must NOT have started client.reconcileSettlement or waitForL1Settlement yet!
    expect(overlappingOperations).toBe(false);
    expect(reconcileCalls).toBe(0);
    expect(waitForSettlementCalls).toBe(0);

    // 3. Release pending automatic showdown -> manual recovery takes over L1 wait cleanly
    releaseShowdown();
    const [, snapA, snapB] = await Promise.all([autoPromise, manualPromiseA, manualPromiseB]);

    expect(overlappingOperations).toBe(false);
    expect(showdownCalls).toBe(1);
    expect(waitForSettlementCalls).toBe(1);
    expect(reconcileCalls).toBe(0);
    expect(settledEvents).toBe(1);
    expect(snapA.stage).toBe("finished");
    expect(snapB.settlement?.l1Signature).toBe("sig-l1-coordinated");
  });

  test("coordinates failed pending automatic showdown with manual recovery across outage and reconnect", async () => {
    const bundle = buildTableBundle(208n, PublicKey.default, PublicKey.default, PublicKey.default);
    const now = Date.now();
    const tExpired = mockTable({
      phase: "street1",
      handStartedAtMs: now - 35_000,
      phaseEndsAtMs: now - 3_000,
    });
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 1 });

    let offline = true;
    let activeTerminalOps = 0;
    let overlappingOperations = false;
    let showdownCalls = 0;
    let reconcileCalls = 0;
    let settledEvents = 0;
    let rejectShowdown!: (err: Error) => void;
    const showdownGate = new Promise<void>((_, rej) => {
      rejectShowdown = rej;
    });

    const trackOp = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeTerminalOps++;
      if (activeTerminalOps > 1) overlappingOperations = true;
      try {
        return await fn();
      } finally {
        activeTerminalOps--;
      }
    };

    const mockClient = {
      fetchAtomicHandState: async () => ({
        slot: 70,
        fetchedAtMs: now,
        table: { ...tExpired },
        seat: mockSeat(),
        rivalScan: null,
      }),
      fetchTable: async () => {
        throw new Error("RPC still unreachable");
      },
      showdown: async () =>
        trackOp(async () => {
          showdownCalls++;
          await showdownGate;
          return {
            step: "showdown",
            layer: "TEE",
            signature: "unreachable",
            latencyMs: 0,
            timestamp: Date.now(),
          } as ActionReceipt;
        }),
      reconcileSettlement: async () =>
        trackOp(async () => {
          reconcileCalls++;
          await new Promise((r) => setTimeout(r, 15));
          if (offline) {
            throw new Error("Still offline during manual recovery");
          }
          return { table: tSettled, proof: makeProof("sig-l1-post-reconnect") };
        }),
      waitForL1Settlement: async () => {
        throw new Error("Should not call waitForL1Settlement after failed showdown");
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
      onEvent: (ev) => {
        if (ev.type === "settled") settledEvents++;
      },
    });

    await ctrl.start();
    ctrl.stop();
    (ctrl as unknown as { stopped: boolean }).stopped = false;

    // 1. Automatic showdown hangs during outage
    const autoPromise = ctrl.runDeadlineCheckOnce();
    await new Promise((r) => setTimeout(r, 15));

    // 2. Manual reconcileSettlement starts while automatic showdown is still pending
    const firstManual = ctrl.reconcileSettlement();
    await new Promise((r) => setTimeout(r, 15));
    expect(overlappingOperations).toBe(false);
    expect(reconcileCalls).toBe(0);

    // 3. Pending automatic showdown fails (offline); manual recovery then runs sequentially & also fails offline
    rejectShowdown(new Error("503 TEE offline"));
    await autoPromise;
    await expect(firstManual).rejects.toThrow("Still offline during manual recovery");
    expect(overlappingOperations).toBe(false);
    expect(showdownCalls).toBe(1);
    expect(reconcileCalls).toBe(1);
    expect(settledEvents).toBe(0);
    expect(ctrl.getSnapshot().stage).toBe("settling");
    expect(ctrl.getSnapshot().settlementError).toContain("Still offline");

    // 4. Connectivity returns -> second manual recovery succeeds with exactly one payout!
    offline = false;
    const recoveredSnap = await ctrl.reconcileSettlement();
    const idempotentSnap = await ctrl.reconcileSettlement();
    expect(overlappingOperations).toBe(false);
    expect(reconcileCalls).toBe(2);
    expect(settledEvents).toBe(1);
    expect(recoveredSnap.stage).toBe("finished");
    expect(recoveredSnap.settlement?.l1Signature).toBe("sig-l1-post-reconnect");
    expect(idempotentSnap.settlement?.l1Signature).toBe("sig-l1-post-reconnect");
  });

  test("manual reconcileSettlement joins already in-flight automatic finalizeSettlement without redundant calls", async () => {
    const bundle = buildTableBundle(209n, PublicKey.default, PublicKey.default, PublicKey.default);
    const now = Date.now();
    const tExpired = mockTable({
      phase: "street1",
      handStartedAtMs: now - 35_000,
      phaseEndsAtMs: now - 1_500,
    });
    const tSettled = mockTable({ phase: "settled", settled: true, winnerSeat: 0 });

    let activeSettlementOps = 0;
    let overlappingOperations = false;
    let waitForSettlementCalls = 0;
    let reconcileCalls = 0;
    let settledEvents = 0;
    let releaseSettlement!: () => void;
    const settlementGate = new Promise<void>((r) => {
      releaseSettlement = r;
    });

    const mockClient = {
      fetchAtomicHandState: async () => ({
        slot: 80,
        fetchedAtMs: now,
        table: { ...tExpired },
        seat: mockSeat(),
        rivalScan: null,
      }),
      showdown: async () => ({
        step: "showdown",
        layer: "TEE",
        signature: "sig-showdown-fast",
        latencyMs: 25,
        timestamp: Date.now(),
      }) as ActionReceipt,
      waitForL1Settlement: async () => {
        activeSettlementOps++;
        if (activeSettlementOps > 1) overlappingOperations = true;
        waitForSettlementCalls++;
        try {
          await settlementGate;
          return { table: tSettled, proof: makeProof("sig-l1-joined") };
        } finally {
          activeSettlementOps--;
        }
      },
      reconcileSettlement: async () => {
        reconcileCalls++;
        return { table: tSettled, proof: makeProof("sig-l1-redundant") };
      },
    } as unknown as BlindCallClient;

    const ctrl = new GameplaySessionController({
      client: mockClient,
      bundle,
      mode: "live",
      initialPythUsd: 100,
      enableVisualPythStream: false,
      tickIntervalMs: 60_000,
      fastSyncIntervalMs: 0,
      deadlineCheckIntervalMs: 60_000,
      onEvent: (ev) => {
        if (ev.type === "settled") settledEvents++;
      },
    });

    await ctrl.start();
    ctrl.stop();
    (ctrl as unknown as { stopped: boolean }).stopped = false;

    // Automatic showdown finishes quickly and enters finalizeSettlement (waiting on settlementGate)
    await ctrl.runDeadlineCheckOnce();
    await new Promise((r) => setTimeout(r, 15));
    expect(waitForSettlementCalls).toBe(1);
    expect(ctrl.getSnapshot().stage).toBe("settling");

    // Manual reconcileSettlement joins the in-flight finalizeSettlement promise
    const joinedPromise = ctrl.reconcileSettlement();
    releaseSettlement();
    const snap = await joinedPromise;

    expect(overlappingOperations).toBe(false);
    expect(waitForSettlementCalls).toBe(1);
    expect(reconcileCalls).toBe(0);
    expect(settledEvents).toBe(1);
    expect(snap.stage).toBe("finished");
    expect(snap.settlement?.l1Signature).toBe("sig-l1-joined");
  });

  test("generated JSON and TypeScript IDL artifacts stay structurally synchronized", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const idlDir = path.resolve(import.meta.dir, "../src/idl");
    const jsonIdl = JSON.parse(fs.readFileSync(path.join(idlDir, "blind_call.json"), "utf8"));
    const tsSource = fs.readFileSync(path.join(idlDir, "blind_call.ts"), "utf8");
    const tsJsonMatch = tsSource.match(/export type BlindCall = (\{[\s\S]*\});\s*$/);
    expect(tsJsonMatch).not.toBeNull();
    const tsIdl = JSON.parse(tsJsonMatch![1]);

    const toCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

    expect(tsIdl.address).toBe(jsonIdl.address);
    expect(tsIdl.instructions.length).toBe(jsonIdl.instructions.length);

    for (let i = 0; i < jsonIdl.instructions.length; i++) {
      const jIx = jsonIdl.instructions[i];
      const tIx = tsIdl.instructions[i];
      expect(tIx.name).toBe(toCamel(jIx.name));
      expect(tIx.discriminator).toEqual(jIx.discriminator);
      expect(tIx.accounts.map((a: { name: string }) => a.name)).toEqual(
        jIx.accounts.map((a: { name: string }) => toCamel(a.name))
      );
    }

    const flipIx = tsIdl.instructions.find((ix: { name: string }) => ix.name === "flipSides");
    expect(flipIx).toBeDefined();
    expect(flipIx.accounts.map((a: { name: string }) => a.name)).toContain("otherSeatSecret");
  });
});
