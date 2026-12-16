import { describe, expect, test } from "bun:test";
import { PublicKey } from "@solana/web3.js";
import {
  CHIP_UNIT,
  GUIDED_GHOST_LOCKED_LEVERAGE,
  SIDE_LONG,
  SIDE_SHORT,
  SeatSecretState,
  TableState,
  buildPvpJoinUrl,
  buildSynchronizedPosition,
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

    // 1. Sealing stage: 1000x locked
    const sealingTable = mockTable({ phase: "sealing", aSealed: false });
    const gSeal = deriveGuidedGhostState({
      table: sealingTable,
      seat: null,
      playerSide: SIDE_LONG,
      publicTracker: tracker,
    });
    expect(gSeal.stage).toBe("seal_1000x");
    expect(gSeal.lockedLeverage).toBe(GUIDED_GHOST_LOCKED_LEVERAGE);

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
      expect(caps.lockedLeverage).toBeNull();
      expect(caps.canRaise).toBe(true);
      expect(caps.canFlip).toBe(true);
      expect(caps.canScan).toBe(true);
    }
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
