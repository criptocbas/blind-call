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
