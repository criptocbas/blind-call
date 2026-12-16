import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionReceipt,
  BlindCallBot,
  BlindCallClient,
  BotActivity,
  CHIP_UNIT,
  COUNTER_FLIP_WINDOW_MS,
  GameMode,
  Keypair,
  LEVERAGE_TIERS,
  LeverageTier,
  MarketTelemetry,
  PositionSide,
  PrivacyProofSnapshot,
  PublicKey,
  RAISE_LOCK_REMAINING_MS,
  SCAN_LOCK_REMAINING_MS,
  SIDE_LONG,
  SIDE_SHORT,
  ScanIntelState,
  SeatSecretState,
  SettlementProof,
  TURBO_REPLAY_CURVES_BPS,
  TableBundle,
  TableState,
  createAttestedTeeSession,
  getGuidedGhostCurveBps,
} from "@blind-call/sdk";
import { LiveChartCanvas, type PricePoint } from "./components/LiveChartCanvas";
import { TeeProofDrawer } from "./components/TeeProofDrawer";
import { HoleCardPair } from "./components/HoleCardPair";
import { OpponentSeatRail } from "./components/OpponentSeatRail";
import { PotCenterpiece } from "./components/PotCenterpiece";
import { ShowdownModal } from "./components/ShowdownModal";
import { soundEngine } from "./audio/soundEngine";

interface BootstrappedSession {
  authA: Keypair;
  authB: Keypair;
  burnerA: Keypair;
  burnerB: Keypair;
  clientA: BlindCallClient;
  clientB: BlindCallClient;
  bot: BlindCallBot;
  mint: PublicKey;
  ataA: PublicKey;
  ataB: PublicKey;
  attested: boolean;
}

type UiStage =
  | "landing"
  | "bootstrapping"
  | "preparing"
  | "sealing"
  | "live"
  | "settling"
  | "finished";

const EMPTY_TELEMETRY: MarketTelemetry = {
  authoritativeTicksConfirmed: 0,
  authoritativeTicksFailed: 0,
  avgTickIntervalMs: null,
  maxTickGapMs: null,
  avgTickLatencyMs: null,
  visualVsAuthMaxDivergenceBps: null,
  visualVsAuthLastDivergenceBps: null,
};

declare global {
  interface Window {
    __BLIND_CALL_TELEMETRY__?: MarketTelemetry;
  }
}

export function App() {
  const [stage, setStage] = useState<UiStage>("landing");
  const [statusText, setStatusText] = useState("Ready");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gameMode, setGameMode] = useState<GameMode>("guided_ghost");
  const [muted, setMuted] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [handsCompleted, setHandsCompleted] = useState(0);

  // Session & Table Refs
  const sessionRef = useRef<BootstrappedSession | null>(null);
  const bundleRef = useRef<TableBundle | null>(null);
  const ticksRef = useRef<PricePoint[]>([]);
  const tickLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const showdownFiredRef = useRef(false);
  const liquidatedAlertedRef = useRef(false);
  const scannedAlertedRef = useRef(false);
  const lastPotRef = useRef(0);
  const settlingStartRef = useRef(0);
  const pickSideRef = useRef<PositionSide>(SIDE_LONG);

  // Authoritative sampling & visual divergence accumulators
  const telemetryAccRef = useRef({
    confirmed: 0,
    failed: 0,
    lastAuthTs: 0,
    intervals: [] as number[],
    latencies: [] as number[],
    lastAuthPriceUsd: 0,
    maxDivBps: 0,
    lastDivBps: 0,
    hasDiv: false,
  });

  const [attested, setAttested] = useState(false);
  const [table, setTable] = useState<TableState | null>(null);
  const [mySeat, setMySeat] = useState<SeatSecretState | null>(null);
  const [rivalScan, setRivalScan] = useState<ScanIntelState | null>(null);
  const [scanAnimKey, setScanAnimKey] = useState(0);
  const [privacyProof, setPrivacyProof] = useState<PrivacyProofSnapshot | null>(null);
  const [settlement, setSettlement] = useState<SettlementProof | null>(null);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [receipts, setReceipts] = useState<ActionReceipt[]>([]);
  const [telemetry, setTelemetry] = useState<MarketTelemetry>(EMPTY_TELEMETRY);
  const [walletChips, setWalletChips] = useState<number>(2000);
  const [botActivity, setBotActivity] = useState<BotActivity | null>(null);
  const [botActivityKey, setBotActivityKey] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionBusy, setActionBusy] = useState(false);
  const [potAnimKey, setPotAnimKey] = useState(0);
  const [tableSlamKey, setTableSlamKey] = useState(0);
  const [chipFlights, setChipFlights] = useState<
    Array<{ id: number; from: "you" | "rival"; amountChips: number }>
  >([]);

  // Position selection during Sealing
  const [pickSide, setPickSide] = useState<PositionSide>(SIDE_LONG);
  const [pickLev, setPickLev] = useState<LeverageTier>(1000);

  useEffect(() => {
    pickSideRef.current = pickSide;
  }, [pickSide]);

  // 100ms smooth UI clock ticker
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 100);
    return () => clearInterval(id);
  }, []);

  const syncTelemetryState = useCallback(() => {
    const acc = telemetryAccRef.current;
    const avgInt =
      acc.intervals.length > 0
        ? Math.round(acc.intervals.reduce((a, b) => a + b, 0) / acc.intervals.length)
        : null;
    const maxGap = acc.intervals.length > 0 ? Math.max(...acc.intervals) : null;
    const avgLat =
      acc.latencies.length > 0
        ? Math.round(acc.latencies.reduce((a, b) => a + b, 0) / acc.latencies.length)
        : null;
    const snap: MarketTelemetry = {
      authoritativeTicksConfirmed: acc.confirmed,
      authoritativeTicksFailed: acc.failed,
      avgTickIntervalMs: avgInt,
      maxTickGapMs: maxGap,
      avgTickLatencyMs: avgLat,
      visualVsAuthMaxDivergenceBps: acc.hasDiv ? Number(acc.maxDivBps.toFixed(2)) : null,
      visualVsAuthLastDivergenceBps: acc.hasDiv ? Number(acc.lastDivBps.toFixed(2)) : null,
    };
    setTelemetry(snap);
    window.__BLIND_CALL_TELEMETRY__ = snap;
  }, []);

  const launchChipFlight = useCallback((from: "you" | "rival", amountChips: number) => {
    if (amountChips <= 0) return;
    const id = Date.now() + Math.floor(Math.random() * 10_000);
    setChipFlights((prev) => [...prev.slice(-4), { id, from, amountChips }]);
    setPotAnimKey((k) => k + 1);
    setTableSlamKey((k) => k + 1);
    setTimeout(() => {
      setChipFlights((prev) => prev.filter((f) => f.id !== id));
    }, 620);
  }, []);

  const updateTableState = useCallback(
    (next: TableState) => {
      if (lastPotRef.current > 0 && next.pot > lastPotRef.current) {
        const diffChips = Math.round((next.pot - lastPotRef.current) / CHIP_UNIT);
        const from: "you" | "rival" = next.raiserSeat === 1 ? "rival" : "you";
        launchChipFlight(from, diffChips);
      }
      lastPotRef.current = next.pot;
      setTable(next);
    },
    [launchChipFlight]
  );

  const stopLoops = useCallback(() => {
    if (tickLoopRef.current) {
      clearInterval(tickLoopRef.current);
      tickLoopRef.current = null;
    }
    if (pollLoopRef.current) {
      clearInterval(pollLoopRef.current);
      pollLoopRef.current = null;
    }
    sessionRef.current?.bot.stop();
  }, []);

  useEffect(() => () => stopLoops(), [stopLoops]);

  const addReceipt = useCallback((r: ActionReceipt) => {
    setReceipts((prev) => [...prev.slice(-49), r]);
  }, []);

  const ensureSession = useCallback(async (): Promise<BootstrappedSession> => {
    if (sessionRef.current) return sessionRef.current;

    setStage("bootstrapping");
    setStatusText("Sponsoring Devnet Demo Chips & Verifying Intel TDX Enclave...");

    const authA = Keypair.generate();
    const authB = Keypair.generate();
    const burnerA = Keypair.generate();
    const burnerB = Keypair.generate();

    const [sponsorResp, sessionA, sessionB] = await Promise.all([
      fetch("/api/sponsor-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorityA: authA.publicKey.toBase58(),
          authorityB: authB.publicKey.toBase58(),
          burnerA: burnerA.publicKey.toBase58(),
          burnerB: burnerB.publicKey.toBase58(),
        }),
      }),
      createAttestedTeeSession(burnerA),
      createAttestedTeeSession(burnerB, { skipAttestation: true }),
    ]);

    if (!sponsorResp.ok) {
      const errBody = await sponsorResp.text();
      throw new Error(`Devnet sponsor failed: ${errBody}`);
    }
    const funded = (await sponsorResp.json()) as {
      mint: string;
      ataA: string;
      ataB: string;
      fundSig: string;
      initialChips: number;
    };

    const clientA = new BlindCallClient({ authority: authA, burner: burnerA, session: sessionA });
    const clientB = new BlindCallClient({ authority: authB, burner: burnerB, session: sessionB });
    const bot = new BlindCallBot(clientB);

    const sess: BootstrappedSession = {
      authA,
      authB,
      burnerA,
      burnerB,
      clientA,
      clientB,
      bot,
      mint: new PublicKey(funded.mint),
      ataA: new PublicKey(funded.ataA),
      ataB: new PublicKey(funded.ataB),
      attested: sessionA.attested,
    };

    sessionRef.current = sess;
    setAttested(sessionA.attested);
    setWalletChips(Math.round(funded.initialChips / CHIP_UNIT));
    return sess;
  }, []);

  const finalizeSettlement = useCallback(
    async (sess: BootstrappedSession, bundle: TableBundle, startedAtMs: number) => {
      stopLoops();
      settlingStartRef.current = startedAtMs;
      setSettlementError(null);
      setStage("settling");
      setStatusText("Committing TEE outcome & settling SPL chips on Solana L1...");

      try {
        const { table: settledTable, proof } = await sess.clientA.waitForL1Settlement(
          bundle,
          startedAtMs,
          { onStatus: setStatusText }
        );
        updateTableState(settledTable);
        setSettlement(proof);
        setWalletChips(Math.round(proof.balAAfter / CHIP_UNIT));
        setHandsCompleted((n) => n + 1);
        setStage("finished");
        if (settledTable.winnerSeat === 0) {
          soundEngine.potVictory();
        } else {
          soundEngine.cardSnap();
        }
      } catch (err) {
        setSettlementError(
          err instanceof Error
            ? err.message
            : "Settlement confirmation timed out — click Retry / Reconcile to recover."
        );
      }
    },
    [stopLoops, updateTableState]
  );

  const handleReconcileSettlement = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || reconciling) return;
    setReconciling(true);
    setSettlementError(null);
    try {
      const { table: settledTable, proof } = await sess.clientA.reconcileSettlement(
        bundle,
        settlingStartRef.current || Date.now(),
        setStatusText
      );
      updateTableState(settledTable);
      setSettlement(proof);
      setWalletChips(Math.round(proof.balAAfter / CHIP_UNIT));
      setHandsCompleted((n) => n + 1);
      setStage("finished");
      if (settledTable.winnerSeat === 0) soundEngine.potVictory();
    } catch (err) {
      setSettlementError(err instanceof Error ? err.message : String(err));
    } finally {
      setReconciling(false);
    }
  };

  const startHand = useCallback(
    async (modeOverride?: GameMode) => {
      const activeMode = modeOverride ?? gameMode;
      const isTurboOnchain = activeMode !== "live";
      const isGuidedDemo = activeMode === "guided_ghost";

      setErrorMsg(null);
      setSettlement(null);
      setSettlementError(null);
      setRivalScan(null);
      setMySeat(null);
      setTable(null);
      setPrivacyProof(null);
      setBotActivity(null);
      setChipFlights([]);
      lastPotRef.current = 0;
      ticksRef.current = [];
      showdownFiredRef.current = false;
      liquidatedAlertedRef.current = false;
      scannedAlertedRef.current = false;
      telemetryAccRef.current = {
        confirmed: 0,
        failed: 0,
        lastAuthTs: 0,
        intervals: [],
        latencies: [],
        lastAuthPriceUsd: 0,
        maxDivBps: 0,
        lastDivBps: 0,
        hasDiv: false,
      };
      syncTelemetryState();
      stopLoops();

      // Pre-select recommended LONG 1000X for the Guided Ghost Bluff scenario
      if (isGuidedDemo) {
        setPickSide(SIDE_LONG);
        setPickLev(1000);
      }

      try {
        const sess = await ensureSession();
        setStage("preparing");
        setStatusText("Creating Devnet table & preparing private Intel TDX session...");

        const tableId = BigInt(Date.now()) * 100n + BigInt(Math.floor(Math.random() * 99));
        const { bundle, receipts: setupReceipts, initialPythUsd } = await sess.clientA.setupBotHand({
          tableId,
          mint: sess.mint,
          ataA: sess.ataA,
          ataB: sess.ataB,
          botAuthority: sess.authB,
          botBurner: sess.burnerB,
          botTeeClient: sess.clientB,
          isTurboReplay: isTurboOnchain,
          onProgress: (msg, rec) => {
            setStatusText(msg);
            if (rec) addReceipt(rec);
          },
        });
        bundleRef.current = bundle;
        setReceipts(setupReceipts.slice(-30));
        ticksRef.current = [{ t: Date.now(), priceUsd: initialPythUsd }];
        telemetryAccRef.current.lastAuthPriceUsd = initialPythUsd;

        // Run live hardware privacy isolation probes immediately for the Proof Drawer
        void sess.clientA.probePrivacyProof(bundle).then(setPrivacyProof).catch(() => {});

        const initialTable = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
        if (initialTable) updateTableState(initialTable);

        setStage("sealing");
        setStatusText("Pick your hidden position — 5s Sealing Clock Active!");
        soundEngine.cardSnap();

        // Start authenticated In-Browser Onchain Bot (Seat B)
        sess.bot.start(
          bundle,
          isTurboOnchain,
          (act) => {
            setBotActivity(act);
            setBotActivityKey((k) => k + 1);
            if (act.receipt) addReceipt(act.receipt);
            if (act.kind === "raise" || act.kind === "call") {
              soundEngine.chipSlam();
            }
          },
          isGuidedDemo
            ? {
                guidedGhostDemo: true,
                guidedRivalSide: pickSideRef.current === SIDE_LONG ? SIDE_SHORT : SIDE_LONG,
              }
            : undefined
        );

        // Continuous authoritative market ticker & state sync
        let curveStep = 0;
        let baseAnchorE8 = BigInt(Math.round(initialPythUsd * 1e8));
        const randomCurve =
          TURBO_REPLAY_CURVES_BPS[handsCompleted % TURBO_REPLAY_CURVES_BPS.length];

        let tickBusy = false;
        tickLoopRef.current = setInterval(async () => {
          if (tickBusy || showdownFiredRef.current) return;
          tickBusy = true;
          try {
            const curTable = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
            if (!curTable) return;
            updateTableState(curTable);

            if (curTable.phase === "settling" || curTable.phase === "settled") {
              if (!showdownFiredRef.current) {
                showdownFiredRef.current = true;
                void finalizeSettlement(sess, bundle, Date.now());
              }
              return;
            }

            // Refresh own private SeatSecret on TEE
            const seat = await sess.clientA.fetchSeatSecret(bundle.seatAPda);
            if (seat) {
              setMySeat(seat);
              if (seat.liquidated && !liquidatedAlertedRef.current) {
                liquidatedAlertedRef.current = true;
                soundEngine.silentLiquidationCrack();
              }
            }

            if (curTable.aScannedBAtMs > 0) {
              const intel = await sess.clientA.fetchScanIntel(bundle.scanBPda).catch(() => null);
              if (intel) setRivalScan(intel);
            }

            if (curTable.bScannedAAtMs > 0 && !scannedAlertedRef.current) {
              scannedAlertedRef.current = true;
              soundEngine.counterScanHeartbeat();
            }

            if (curTable.phase === "street1" || curTable.phase === "street2") {
              setStage("live");
              if (curTable.startPriceE8 > 0) {
                baseAnchorE8 = BigInt(curTable.startPriceE8);
              }
            }

            const now = Date.now();
            if (curTable.phase === "sealing" && now >= curTable.phaseEndsAtMs + 300) {
              try {
                const r = await sess.clientA.tickMarket(
                  bundle,
                  isTurboOnchain,
                  isTurboOnchain ? baseAnchorE8 : undefined
                );
                addReceipt(r);
              } catch {
                // ignore auto-seal race
              }
            } else if (
              (curTable.phase === "street1" || curTable.phase === "street2") &&
              now < curTable.phaseEndsAtMs - 900
            ) {
              let nextTurboE8: bigint | undefined;
              if (isTurboOnchain) {
                const activeCurve = isGuidedDemo
                  ? getGuidedGhostCurveBps(seat?.side ?? pickSideRef.current)
                  : randomCurve;
                const bps = activeCurve[Math.min(curveStep, activeCurve.length - 1)];
                curveStep++;
                const jitter = isGuidedDemo ? 0 : (Math.random() - 0.5) * 0.6;
                nextTurboE8 = BigInt(
                  Math.round(Number(baseAnchorE8) * (1 + (bps + jitter) / 10_000))
                );
              }
              try {
                const r = await sess.clientA.tickMarket(bundle, isTurboOnchain, nextTurboE8);
                addReceipt(r);

                const acc = telemetryAccRef.current;
                const tsNow = Date.now();
                if (acc.lastAuthTs > 0) {
                  acc.intervals.push(tsNow - acc.lastAuthTs);
                }
                acc.lastAuthTs = tsNow;
                acc.confirmed++;
                acc.latencies.push(r.latencyMs);

                const updated = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
                if (updated && updated.lastPriceE8 > 0) {
                  updateTableState(updated);
                  const authPriceUsd = updated.lastPriceE8 / 1e8;
                  acc.lastAuthPriceUsd = authPriceUsd;
                  ticksRef.current.push({ t: tsNow, priceUsd: authPriceUsd });
                  if (ticksRef.current.length > 240) ticksRef.current.shift();
                }
                syncTelemetryState();
              } catch {
                telemetryAccRef.current.failed++;
                syncTelemetryState();
              }
            } else if (
              (curTable.phase === "street1" || curTable.phase === "street2") &&
              now >= curTable.phaseEndsAtMs + 400 &&
              !showdownFiredRef.current
            ) {
              showdownFiredRef.current = true;
              const tStart = Date.now();
              try {
                const r = await sess.clientA.showdown(bundle, isTurboOnchain);
                addReceipt(r);
                void finalizeSettlement(sess, bundle, tStart);
              } catch {
                const check = await sess.clientA.fetchTable(bundle.tablePda, "TEE").catch(() => null);
                if (!check || check.phase === "settling" || check.phase === "settled") {
                  void finalizeSettlement(sess, bundle, tStart);
                } else {
                  showdownFiredRef.current = false;
                }
              }
            }
          } catch {
            // Transient ER race between bot & human actions; next tick reconciles cleanly
          } finally {
            tickBusy = false;
          }
        }, 1_300);

        // Live visual Pyth price stream + visual-vs-authoritative divergence telemetry (LIVE mode only)
        if (!isTurboOnchain) {
          pollLoopRef.current = setInterval(async () => {
            try {
              const px = await sess.clientA.readLivePythSolUsd();
              ticksRef.current.push({ t: Date.now(), priceUsd: px.priceUsd });
              if (ticksRef.current.length > 240) ticksRef.current.shift();

              const acc = telemetryAccRef.current;
              if (acc.lastAuthPriceUsd > 0) {
                const divBps =
                  (Math.abs(px.priceUsd - acc.lastAuthPriceUsd) / acc.lastAuthPriceUsd) * 10_000;
                acc.lastDivBps = divBps;
                if (divBps > acc.maxDivBps) acc.maxDivBps = divBps;
                acc.hasDiv = true;
              }
            } catch {
              // ignore transient poll glitch
            }
          }, 450);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setStage("landing");
      }
    },
    [
      addReceipt,
      ensureSession,
      finalizeSettlement,
      gameMode,
      handsCompleted,
      stopLoops,
      syncTelemetryState,
      updateTableState,
    ]
  );

  const isTurboOnchain = gameMode !== "live";

  const handleSeal = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.sealHand(bundle, 0, pickSide, pickLev, isTurboOnchain);
      addReceipt(r);
      soundEngine.cardSnap();
      const [t, s] = await Promise.all([
        sess.clientA.fetchTable(bundle.tablePda, "TEE"),
        sess.clientA.fetchSeatSecret(bundle.seatAPda),
      ]);
      if (t) updateTableState(t);
      if (s) setMySeat(s);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRaise = async (chips: number) => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.raise(bundle, chips * CHIP_UNIT);
      addReceipt(r);
      soundEngine.chipSlam();
      const t = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
      if (t) updateTableState(t);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const handleCall = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.call(bundle);
      addReceipt(r);
      soundEngine.chipSlam();
      const t = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
      if (t) updateTableState(t);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const handleFold = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy || showdownFiredRef.current) return;
    setActionBusy(true);
    showdownFiredRef.current = true;
    try {
      const tStart = Date.now();
      const r = await sess.clientA.fold(bundle);
      addReceipt(r);
      soundEngine.cardSnap();
      await finalizeSettlement(sess, bundle, tStart);
    } catch (e) {
      const check = await sess.clientA.fetchTable(bundle.tablePda, "TEE").catch(() => null);
      if (!check || check.phase === "settling" || check.phase === "settled") {
        await finalizeSettlement(sess, bundle, Date.now());
      } else {
        showdownFiredRef.current = false;
        setErrorMsg(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleScan = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.scanOpponent(bundle, 0);
      addReceipt(r);
      soundEngine.scanLaser();
      await new Promise((res) => setTimeout(res, 280));
      const [t, intel] = await Promise.all([
        sess.clientA.fetchTable(bundle.tablePda, "TEE"),
        sess.clientA.fetchScanIntel(bundle.scanBPda),
      ]);
      if (t) updateTableState(t);
      if (intel) {
        setRivalScan(intel);
        setScanAnimKey((k) => k + 1);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const handleFlip = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.flipSides(bundle, 0, isTurboOnchain);
      addReceipt(r);
      const s = await sess.clientA.fetchSeatSecret(bundle.seatAPda);
      if (s) {
        setMySeat(s);
        soundEngine.flipRelay(s.side === 1);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const remainingMs = useMemo(() => {
    if (!table || table.phaseEndsAtMs <= 0) return 0;
    return Math.max(0, table.phaseEndsAtMs - nowMs);
  }, [table, nowMs]);

  const counterScanRemainingMs = useMemo(() => {
    if (!table || table.bScannedAAtMs <= 0 || mySeat?.flipUsed || mySeat?.liquidated) return 0;
    return Math.max(0, COUNTER_FLIP_WINDOW_MS - (nowMs - table.bScannedAAtMs));
  }, [table, mySeat, nowMs]);

  const settlingElapsedSec = useMemo(() => {
    if (stage !== "settling" || settlingStartRef.current <= 0) return 0;
    return Math.floor((nowMs - settlingStartRef.current) / 1000);
  }, [stage, nowMs]);

  const facingRaise = Boolean(table && table.pendingRaise > 0 && table.raiserSeat === 1);
  const facingRaiseChips = facingRaise && table ? Math.round(table.pendingRaise / CHIP_UNIT) : 0;
  const maxRaiseChips = table
    ? Math.floor(Math.min(table.remainingStackA, table.remainingStackB) / CHIP_UNIT)
    : 0;
  const reqCall = facingRaise && table ? table.pendingRaise : 0;
  const canRaise =
    stage === "live" &&
    !actionBusy &&
    Boolean(table) &&
    table!.pendingRaise === 0 &&
    remainingMs >= RAISE_LOCK_REMAINING_MS &&
    maxRaiseChips >= 5;
  const canScan =
    stage === "live" &&
    !actionBusy &&
    Boolean(table) &&
    table!.aScannedBAtMs === 0 &&
    remainingMs >= SCAN_LOCK_REMAINING_MS &&
    table!.remainingStackA >= table!.scanFee + reqCall;
  const canFlip =
    stage === "live" &&
    !actionBusy &&
    Boolean(mySeat) &&
    !mySeat!.flipUsed &&
    !mySeat!.liquidated &&
    remainingMs > 500;

  const latestPriceUsd =
    ticksRef.current.length > 0
      ? ticksRef.current[ticksRef.current.length - 1].priceUsd
      : table && table.lastPriceE8 > 0
        ? table.lastPriceE8 / 1e8
        : null;

  const lastTeeLatency = useMemo(() => {
    for (let i = receipts.length - 1; i >= 0; i--) {
      if (receipts[i].layer === "TEE") return receipts[i].latencyMs;
    }
    return null;
  }, [receipts]);

  const modeBadge =
    gameMode === "guided_ghost"
      ? { label: "👻 GUIDED GHOST DEMO", cls: "bg-short-dim/90 border-danger/60 text-danger" }
      : gameMode === "turbo"
        ? { label: "⚡ TURBO VOL REPLAY", cls: "bg-pot-dim/70 border-brass text-pot" }
        : { label: "● LIVE PYTH SOL/USD", cls: "bg-long-dim border-long/45 text-long" };

  return (
    <div
      className={`felt-surface h-dvh w-full overflow-hidden flex flex-col text-ink-primary select-none ${
        counterScanRemainingMs > 0 ? "counter-scan-alarm" : ""
      }`}
    >
      {/* TOP BAR */}
      <header className="h-12 sm:h-14 shrink-0 px-3 sm:px-5 border-b border-rail/80 bg-chassis/85 backdrop-blur flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="font-display text-xl sm:text-2xl font-extrabold tracking-widest uppercase text-ink-primary shrink-0">
            ♠ BLIND CALL
          </span>
          <span
            data-testid="active-mode-badge"
            className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-mono font-bold border truncate ${modeBadge.cls}`}
          >
            {modeBadge.label}
          </span>
          {handsCompleted > 0 && (
            <span className="hidden md:inline text-xs font-mono text-ink-secondary">
              HANDS: {handsCompleted}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div className="px-2 sm:px-3 py-1 rounded bg-obsidian border border-rail font-mono text-[11px] sm:text-xs tabular-nums-strict">
            <span className="hidden sm:inline text-ink-secondary mr-1.5">WALLET</span>
            <span className="text-pot font-bold">${walletChips}</span>
            <span className="hidden sm:inline text-ink-muted ml-1">DEMO</span>
          </div>

          <button
            type="button"
            onClick={() => setProofOpen(true)}
            data-testid="open-proof-drawer"
            className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded bg-tee-dim border border-tee/40 text-tee font-mono text-[10px] sm:text-xs hover:bg-tee/15 transition cursor-pointer"
          >
            <span className="h-2 w-2 rounded-full bg-tee animate-pulse shrink-0" />
            <span>{attested ? "TDX" : "TEE"}</span>
            {lastTeeLatency !== null && (
              <span className="hidden sm:inline">· {lastTeeLatency}ms</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.muted = !muted;
              setMuted(!muted);
            }}
            className="px-2 py-1 sm:py-1.5 rounded bg-obsidian border border-steel text-[10px] sm:text-xs font-mono text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            {muted ? "MUTE" : "SFX"}
          </button>
        </div>
      </header>

      {/* ERROR BANNER */}
      {errorMsg && (
        <div className="px-4 py-1.5 bg-short-dim border-b border-short text-short font-mono text-xs flex items-center justify-between">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline ml-3 cursor-pointer shrink-0"
          >
            dismiss
          </button>
        </div>
      )}

      {/* MAIN FELT ARENA */}
      <main
        key={tableSlamKey > 0 ? `arena-${tableSlamKey}` : "arena-0"}
        className={`flex-1 relative flex flex-col justify-between p-2.5 sm:p-4 max-w-5xl w-full mx-auto min-h-0 gap-2 sm:gap-3 ${
          tableSlamKey > 0 ? "animate-table-slam" : ""
        }`}
      >
        {/* OPPONENT SEAT RAIL */}
        <OpponentSeatRail
          sealed={Boolean(table?.bSealed)}
          scannedSide={rivalScan?.scanned ? rivalScan.revealedSide : null}
          scanAnimKey={scanAnimKey}
          stackChips={table ? Math.round(table.remainingStackB / CHIP_UNIT) : 90}
          lastActivity={botActivity}
          activityKey={botActivityKey}
          isGuidedDemo={gameMode === "guided_ghost"}
          facingRaiseChips={facingRaiseChips}
        />

        {/* CENTER BATTLEFIELD: LIVE MARKET CHART + POT + CLOCK */}
        <div className="flex-1 flex flex-col bg-obsidian/75 border border-rail rounded-xl p-2.5 sm:p-3 min-h-0 relative shadow-xl">
          <div className="flex items-center justify-between mb-1.5 sm:mb-2 px-0.5 gap-2">
            <div className="font-mono tabular-nums-strict min-w-0">
              <div className="text-[9px] sm:text-[10px] text-ink-muted uppercase tracking-wider">
                SOL/USD
              </div>
              <div
                className="text-base sm:text-xl font-bold text-ink-primary truncate"
                data-testid="live-price"
              >
                {latestPriceUsd !== null ? `$${latestPriceUsd.toFixed(4)}` : "$--.--"}
              </div>
            </div>

            <PotCenterpiece
              potChips={table ? Math.round(table.pot / CHIP_UNIT) : 0}
              potAnimKey={potAnimKey}
              flights={chipFlights}
            />

            <div className="text-right font-mono tabular-nums-strict shrink-0">
              <div className="text-[9px] sm:text-[10px] text-ink-muted uppercase tracking-wider">
                {table?.phase === "sealing"
                  ? "SEAL CLOCK"
                  : table?.phase === "street2"
                    ? "RIVER"
                    : "STREET 1"}
              </div>
              <div
                className={`font-display text-2xl sm:text-3xl font-extrabold leading-none ${
                  remainingMs > 0 && remainingMs <= 5_000 ? "text-danger" : "text-ink-primary"
                }`}
                data-testid="hand-clock"
              >
                00:{(remainingMs / 1000).toFixed(1).padStart(4, "0")}
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-[175px] relative">
            <LiveChartCanvas
              ticksRef={ticksRef}
              entryPriceUsd={mySeat && mySeat.entryPriceE8 > 0 ? mySeat.entryPriceE8 / 1e8 : null}
              liqPriceUsd={mySeat && mySeat.liqPriceE8 > 0 ? mySeat.liqPriceE8 / 1e8 : null}
              side={mySeat?.side ?? 0}
              liquidated={Boolean(mySeat?.liquidated)}
              gameMode={gameMode}
            />

            {/* COUNTER-SCAN 3s TRAP BANNER */}
            {counterScanRemainingMs > 0 && (
              <div
                data-testid="counter-scan-banner"
                className="absolute top-2.5 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-lg bg-danger/95 text-ink-primary font-display tracking-wider uppercase text-sm sm:text-lg shadow-2xl animate-pulse whitespace-nowrap z-10"
              >
                ⚠ EYES ON YOUR HAND — SLAM FLIP ({(counterScanRemainingMs / 1000).toFixed(1)}s)
              </div>
            )}

            {/* SILENT LIQUIDATION GHOST OVERLAY */}
            {stage === "live" && mySeat?.liquidated && (
              <div
                data-testid="ghost-banner"
                className="absolute bottom-2.5 left-1/2 -translate-x-1/2 max-w-[92%] px-3.5 py-2 rounded-xl bg-short-dim/95 border border-danger text-center shadow-[0_0_28px_rgba(255,30,56,0.35)] z-10"
              >
                <div className="font-display text-base sm:text-xl font-extrabold tracking-widest uppercase text-danger leading-tight">
                  SILENTLY LIQUIDATED — GHOST STATE
                </div>
                <div className="text-[10px] sm:text-[11px] font-mono text-ink-primary mt-0.5">
                  {gameMode === "guided_ghost"
                    ? "VEX-09 can't see it! SOL just recovered — slam RAISE to steal a Ghost Pot!"
                    : "Opponent can't see it. Bluff a FOLD before 00:00 to steal a Ghost Pot!"}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* YOUR SEAT + TWO POSITION CARDS + ACTION DOCK */}
        <section
          aria-label="Your Seat and Controls"
          className="bg-obsidian/92 border border-rail rounded-xl p-2.5 sm:p-3.5 space-y-2.5 shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <HoleCardPair
                variant="player"
                sealed={Boolean(mySeat?.sealed)}
                side={mySeat?.side ?? 0}
                leverage={mySeat?.leverage ?? 0}
                liquidated={Boolean(mySeat?.liquidated)}
                counterFlipped={Boolean(mySeat?.counterFlipped)}
              />

              <div className="font-mono tabular-nums-strict min-w-0">
                <div className="text-[9px] sm:text-[10px] text-ink-muted uppercase tracking-wider">
                  YOUR PNL
                </div>
                <div
                  data-testid="player-pnl"
                  className={`text-base sm:text-xl font-bold leading-tight ${
                    mySeat?.liquidated
                      ? "text-danger"
                      : (mySeat?.markedPnlBps ?? 0) >= 0
                        ? "text-long"
                        : "text-short"
                  }`}
                >
                  {mySeat?.liquidated
                    ? "-100% GHOST"
                    : `${(mySeat?.markedPnlBps ?? 0) >= 0 ? "+" : ""}${(
                        (mySeat?.markedPnlBps ?? 0) / 100
                      ).toFixed(2)}%`}
                </div>
                {mySeat?.counterFlipped && (
                  <span
                    data-testid="trap-sprung-badge"
                    className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-pot-dim border border-pot text-pot text-[9px] font-bold"
                  >
                    ⚡ TRAP SPRUNG
                  </span>
                )}
              </div>
            </div>

            <div className="text-right font-mono tabular-nums-strict ml-auto shrink-0">
              <div className="text-[9px] sm:text-[10px] text-ink-muted uppercase tracking-wider">
                YOUR STACK
              </div>
              <div className="text-sm sm:text-lg font-bold text-ink-primary flex items-center justify-end gap-1">
                <span className="inline-block w-2 h-2 rounded-full bg-long/80" />$
                {table ? Math.round(table.remainingStackA / CHIP_UNIT) : 90}
              </div>
            </div>
          </div>

          {/* SEALING OR LIVE ACTION BAR */}
          {stage === "sealing" && !table?.aSealed ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-rail">
              <div className="flex items-center justify-between sm:justify-start gap-1.5 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="pick-long"
                    onClick={() => setPickSide(SIDE_LONG)}
                    className={`px-3.5 py-2 rounded-lg font-display text-base sm:text-lg font-bold uppercase border cursor-pointer transition ${
                      pickSide === SIDE_LONG
                        ? "bg-long-dim border-long text-long shadow-[0_0_16px_rgba(0,229,153,0.2)]"
                        : "bg-chassis border-steel text-ink-secondary"
                    }`}
                  >
                    ▲ LONG
                  </button>
                  <button
                    type="button"
                    data-testid="pick-short"
                    onClick={() => setPickSide(SIDE_SHORT)}
                    className={`px-3.5 py-2 rounded-lg font-display text-base sm:text-lg font-bold uppercase border cursor-pointer transition ${
                      pickSide === SIDE_SHORT
                        ? "bg-short-dim border-short text-short shadow-[0_0_16px_rgba(255,59,92,0.2)]"
                        : "bg-chassis border-steel text-ink-secondary"
                    }`}
                  >
                    ▼ SHORT
                  </button>
                </div>

                <div className="flex items-center gap-1 sm:ml-1.5">
                  {LEVERAGE_TIERS.map((lev) => (
                    <button
                      key={lev}
                      type="button"
                      data-testid={`pick-lev-${lev}`}
                      onClick={() => setPickLev(lev)}
                      className={`px-2.5 sm:px-3 py-2 rounded-lg font-mono text-xs font-bold border cursor-pointer transition ${
                        pickLev === lev
                          ? "bg-pot-dim border-pot text-pot-bright"
                          : "bg-chassis border-steel text-ink-secondary"
                      }`}
                    >
                      {lev}X
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                data-testid="seal-hand-btn"
                disabled={actionBusy}
                onClick={handleSeal}
                className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-pot hover:bg-pot-bright disabled:opacity-50 text-void font-display text-xl font-extrabold tracking-widest uppercase shadow-lg cursor-pointer transition"
              >
                {actionBusy
                  ? "SEALING..."
                  : gameMode === "guided_ghost"
                    ? "SEAL & START DEMO"
                    : "SEAL IN TEE"}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2 pt-2 border-t border-rail">
              <button
                type="button"
                data-testid="btn-scan"
                disabled={!canScan}
                onClick={handleScan}
                className="py-2.5 px-1 rounded-lg bg-tee-dim border border-tee/50 text-tee font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 hover:bg-tee/20 cursor-pointer transition"
              >
                SCAN $5
              </button>

              <button
                type="button"
                data-testid="btn-flip"
                disabled={!canFlip}
                onClick={handleFlip}
                className={`py-2.5 px-1 rounded-lg border font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 cursor-pointer transition ${
                  counterScanRemainingMs > 0
                    ? "bg-danger text-ink-primary border-danger animate-pulse scale-[1.03]"
                    : "bg-chassis border-steel text-ink-primary hover:border-pot"
                }`}
              >
                {mySeat?.flipUsed ? "FLIPPED" : "FLIP"}
              </button>

              <button
                type="button"
                data-testid="btn-fold"
                disabled={!facingRaise || actionBusy || stage !== "live"}
                onClick={handleFold}
                className="py-2.5 px-1 rounded-lg bg-chassis border border-steel text-ink-secondary font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 hover:text-short hover:border-short cursor-pointer transition"
              >
                FOLD
              </button>

              <button
                type="button"
                data-testid="btn-call"
                disabled={!facingRaise || actionBusy || stage !== "live"}
                onClick={handleCall}
                className={`py-2.5 px-1 rounded-lg font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 cursor-pointer transition ${
                  facingRaise
                    ? "bg-ink-primary text-void shadow-[0_0_16px_rgba(242,239,233,0.3)]"
                    : "bg-chassis border border-steel text-ink-muted"
                }`}
              >
                {facingRaise ? `CALL $${facingRaiseChips}` : "CHECK"}
              </button>

              <button
                type="button"
                data-testid="btn-raise"
                disabled={!canRaise}
                onClick={() => handleRaise(Math.min(maxRaiseChips, mySeat?.liquidated ? 40 : 20))}
                className={`py-2.5 px-1 rounded-lg font-display text-sm sm:text-lg font-extrabold tracking-wider uppercase disabled:opacity-30 cursor-pointer transition ${
                  mySeat?.liquidated && canRaise
                    ? "bg-pot-bright text-void shadow-[0_0_24px_rgba(229,184,75,0.65)] animate-pulse"
                    : "bg-pot hover:bg-pot-bright text-void"
                }`}
              >
                {mySeat?.liquidated
                  ? `BLUFF +$${Math.min(maxRaiseChips, 40)}`
                  : `RAISE +$${Math.min(maxRaiseChips, 20)}`}
              </button>
            </div>
          )}
        </section>

        {/* DIRECT-INTO-THE-ARENA LANDING OVERLAY */}
        {stage === "landing" && (
          <div className="absolute inset-0 flex items-center justify-center bg-void/72 backdrop-blur-xs rounded-xl z-20 p-3 sm:p-4">
            <div className="max-w-md w-full bg-obsidian/96 border border-rail rounded-2xl p-5 sm:p-7 text-center space-y-4 sm:space-y-5 shadow-2xl">
              <div className="space-y-1.5">
                <div className="font-display text-4xl sm:text-5xl font-extrabold tracking-widest uppercase">
                  ♠ BLIND CALL
                </div>
                <p className="text-xs sm:text-sm text-ink-secondary">
                  Play the chart. Bluff the margin. A 30-second leveraged Hold&apos;em duel where
                  you can win the pot even after silent liquidation.
                </p>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-chassis border border-rail">
                  <button
                    type="button"
                    data-testid="mode-live"
                    onClick={() => setGameMode("live")}
                    className={`py-2 px-1 rounded-lg font-mono text-[10px] sm:text-[11px] font-bold cursor-pointer transition ${
                      gameMode === "live"
                        ? "bg-long-dim text-long border border-long/45"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    ● LIVE PYTH
                  </button>
                  <button
                    type="button"
                    data-testid="mode-turbo"
                    onClick={() => setGameMode("turbo")}
                    className={`py-2 px-1 rounded-lg font-mono text-[10px] sm:text-[11px] font-bold cursor-pointer transition ${
                      gameMode === "turbo"
                        ? "bg-pot-dim text-pot border border-brass"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    ⚡ TURBO
                  </button>
                  <button
                    type="button"
                    data-testid="mode-guided"
                    onClick={() => setGameMode("guided_ghost")}
                    className={`py-2 px-1 rounded-lg font-mono text-[10px] sm:text-[11px] font-bold cursor-pointer transition ${
                      gameMode === "guided_ghost"
                        ? "bg-short-dim text-danger border border-danger/60"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    👻 GHOST DEMO
                  </button>
                </div>

                <div className="text-[11px] font-mono text-ink-secondary bg-chassis/70 border border-rail/70 rounded-lg px-3 py-2 text-left">
                  {gameMode === "guided_ghost" ? (
                    <span>
                      <strong className="text-danger">SCRIPTED DEMO SCENARIO:</strong> Experience a
                      real onchain transient liquidation → V-recovery → Ghost Bluff Fold → Solana L1
                      settlement. Competitive modes stay 100% unscripted.
                    </span>
                  ) : gameMode === "turbo" ? (
                    <span>
                      <strong className="text-pot">COMPETITIVE TURBO REPLAY:</strong> High-volatility
                      replay tape against an independent, unscripted TDX Bot.
                    </span>
                  ) : (
                    <span>
                      <strong className="text-long">COMPETITIVE LIVE PYTH:</strong> Real-time Pyth
                      Lazer SOL/USD feed streaming directly inside Intel TDX.
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                data-testid="play-hand-btn"
                onClick={() => void startHand()}
                className="w-full py-3.5 rounded-xl bg-pot hover:bg-pot-bright text-void font-display text-2xl font-extrabold tracking-widest uppercase shadow-[0_0_24px_rgba(229,184,75,0.28)] cursor-pointer transition"
              >
                {gameMode === "guided_ghost" ? "PLAY GUIDED GHOST HAND" : "PLAY A HAND"}
              </button>

              <div className="text-[10px] sm:text-[11px] font-mono text-ink-muted">
                Demo chips · Zero gas mid-hand · Intel TDX Private ER on Solana Devnet
              </div>
            </div>
          </div>
        )}

        {/* BOOTSTRAPPING / PREPARING / SETTLING OVERLAY WITH RECOVERY */}
        {(stage === "bootstrapping" || stage === "preparing" || stage === "settling") && (
          <div className="absolute inset-0 flex items-center justify-center bg-void/78 backdrop-blur-xs rounded-xl z-20 p-4">
            <div className="max-w-sm w-full bg-obsidian border border-rail rounded-2xl p-6 text-center space-y-3.5 shadow-2xl">
              {!settlementError && (
                <div className="h-8 w-8 mx-auto rounded-full border-2 border-tee border-t-transparent animate-spin" />
              )}
              <div className="font-display text-2xl uppercase tracking-wider text-ink-primary">
                {stage === "settling"
                  ? settlementError
                    ? "SETTLEMENT RECOVERY"
                    : "SETTLING ON SOLANA L1"
                  : "PREPARING PRIVATE TABLE"}
              </div>
              <div className="text-xs font-mono text-ink-secondary" data-testid="status-text">
                {settlementError ?? statusText}
              </div>

              {stage === "settling" && (settlementError || settlingElapsedSec >= 10) && (
                <div className="pt-2 space-y-2 border-t border-rail">
                  <button
                    type="button"
                    data-testid="retry-settlement-btn"
                    disabled={reconciling}
                    onClick={() => void handleReconcileSettlement()}
                    className="w-full py-2.5 rounded-lg bg-pot hover:bg-pot-bright disabled:opacity-50 text-void font-display text-lg font-extrabold tracking-wider uppercase cursor-pointer"
                  >
                    {reconciling ? "RECONCILING..." : "RETRY / RECONCILE L1 SETTLEMENT"}
                  </button>
                  <button
                    type="button"
                    data-testid="abort-settling-btn"
                    onClick={() => {
                      stopLoops();
                      setStage("landing");
                    }}
                    className="w-full py-2 rounded-lg bg-chassis border border-steel text-ink-secondary font-mono text-xs hover:text-ink-primary cursor-pointer"
                  >
                    RETURN TO LOBBY
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SHOWDOWN / GHOST POT MODAL */}
        {stage === "finished" && table && settlement && (
          <ShowdownModal
            table={table}
            settlement={settlement}
            gameMode={gameMode}
            onChangeMode={setGameMode}
            onRematch={() => void startHand()}
            onOpenProof={() => setProofOpen(true)}
          />
        )}
      </main>

      <TeeProofDrawer
        open={proofOpen}
        onClose={() => setProofOpen(false)}
        attested={attested}
        tablePda={bundleRef.current?.tablePda.toBase58() ?? null}
        privacyProof={privacyProof}
        receipts={receipts}
        settlement={settlement}
        telemetry={telemetry}
        gameMode={gameMode}
      />
    </div>
  );
}
