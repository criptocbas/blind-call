import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionReceipt,
  BlindCallBot,
  BlindCallClient,
  CHIP_UNIT,
  COUNTER_FLIP_WINDOW_MS,
  Keypair,
  LEVERAGE_TIERS,
  LeverageTier,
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
} from "@blind-call/sdk";
import { LiveChartCanvas, type PricePoint } from "./components/LiveChartCanvas";
import { TeeProofDrawer } from "./components/TeeProofDrawer";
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

export function App() {
  const [stage, setStage] = useState<UiStage>("landing");
  const [statusText, setStatusText] = useState("Ready");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isTurboReplay, setIsTurboReplay] = useState(true); // Turbo Vol Replay clearly labeled; toggleable to LIVE Pyth SOL/USD!
  const [muted, setMuted] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [handsCompleted, setHandsCompleted] = useState(0);

  // Session & Table State
  const sessionRef = useRef<BootstrappedSession | null>(null);
  const bundleRef = useRef<TableBundle | null>(null);
  const ticksRef = useRef<PricePoint[]>([]);
  const tickLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const showdownFiredRef = useRef(false);
  const liquidatedAlertedRef = useRef(false);
  const scannedAlertedRef = useRef(false);

  const [attested, setAttested] = useState(false);
  const [table, setTable] = useState<TableState | null>(null);
  const [mySeat, setMySeat] = useState<SeatSecretState | null>(null);
  const [rivalScan, setRivalScan] = useState<ScanIntelState | null>(null);
  const [privacyProof, setPrivacyProof] = useState<PrivacyProofSnapshot | null>(null);
  const [settlement, setSettlement] = useState<SettlementProof | null>(null);
  const [receipts, setReceipts] = useState<ActionReceipt[]>([]);
  const [tickCount, setTickCount] = useState(0);
  const [walletChips, setWalletChips] = useState<number>(1000);
  const [botToast, setBotToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionBusy, setActionBusy] = useState(false);

  // Selection state during Sealing
  const [pickSide, setPickSide] = useState<PositionSide>(SIDE_LONG);
  const [pickLev, setPickLev] = useState<LeverageTier>(1000);

  // 100ms smooth UI clock ticker
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 100);
    return () => clearInterval(id);
  }, []);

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
    setReceipts((prev) => [...prev.slice(-39), r]);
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
      setStage("settling");
      setStatusText("Committing TEE outcome & settling SPL chips on Solana L1...");

      const { table: settledTable, proof } = await sess.clientA.waitForL1Settlement(
        bundle,
        startedAtMs
      );
      setTable(settledTable);
      setSettlement(proof);
      setWalletChips(Math.round(proof.balAAfter / CHIP_UNIT));
      setHandsCompleted((n) => n + 1);
      setStage("finished");
      if (settledTable.winnerSeat === 0) {
        soundEngine.potVictory();
      } else {
        soundEngine.cardSnap();
      }
    },
    [stopLoops]
  );

  const startHand = useCallback(
    async (turboModeOverride?: boolean) => {
      const turbo = turboModeOverride ?? isTurboReplay;
      setErrorMsg(null);
      setSettlement(null);
      setRivalScan(null);
      setMySeat(null);
      setTable(null);
      setPrivacyProof(null);
      setBotToast(null);
      setTickCount(0);
      ticksRef.current = [];
      showdownFiredRef.current = false;
      liquidatedAlertedRef.current = false;
      scannedAlertedRef.current = false;
      stopLoops();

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
          isTurboReplay: turbo,
          onProgress: (msg, rec) => {
            setStatusText(msg);
            if (rec) addReceipt(rec);
          },
        });
        bundleRef.current = bundle;
        setReceipts(setupReceipts.slice(-30));
        ticksRef.current = [{ t: Date.now(), priceUsd: initialPythUsd }];

        // Verify live privacy isolation immediately for the Proof Drawer!
        void sess.clientA.probePrivacyProof(bundle).then(setPrivacyProof).catch(() => {});

        const initialTable = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
        if (initialTable) setTable(initialTable);

        setStage("sealing");
        setStatusText("Pick your hidden position — 5s Sealing Clock Active!");
        soundEngine.cardSnap();

        // Start authenticated In-Browser Onchain Bot (Seat B)
        sess.bot.start(bundle, turbo, (act) => {
          setBotToast(act.action);
          if (act.receipt) addReceipt(act.receipt);
        });

        // Start continuous state poll + market ticker
        const curve = TURBO_REPLAY_CURVES_BPS[handsCompleted % TURBO_REPLAY_CURVES_BPS.length];
        let curveStep = 0;
        let baseAnchorE8 = BigInt(Math.round(initialPythUsd * 1e8));

        let tickBusy = false;
        tickLoopRef.current = setInterval(async () => {
          if (tickBusy || showdownFiredRef.current) return;
          tickBusy = true;
          try {
            const curTable = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
            if (!curTable) return;
            setTable(curTable);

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

            // Transition UI Sealing -> Live once both seal (or seal timeout triggers)
            if (curTable.phase === "street1" || curTable.phase === "street2") {
              setStage("live");
              if (curTable.startPriceE8 > 0) {
                baseAnchorE8 = BigInt(curTable.startPriceE8);
              }
            }

            // Auto-seal timeout or continuous live market tick!
            const now = Date.now();
            if (curTable.phase === "sealing" && now >= curTable.phaseEndsAtMs + 300) {
              const r = await sess.clientA.tickMarket(bundle, turbo, turbo ? baseAnchorE8 : undefined);
              addReceipt(r);
              setTickCount((c) => c + 1);
            } else if (
              (curTable.phase === "street1" || curTable.phase === "street2") &&
              now < curTable.phaseEndsAtMs - 900
            ) {
              let nextTurboE8: bigint | undefined;
              if (turbo) {
                const bps = curve[Math.min(curveStep, curve.length - 1)];
                curveStep++;
                const jitter = (Math.random() - 0.5) * 0.6;
                nextTurboE8 = BigInt(
                  Math.round(Number(baseAnchorE8) * (1 + (bps + jitter) / 10_000))
                );
              }
              const r = await sess.clientA.tickMarket(bundle, turbo, nextTurboE8);
              addReceipt(r);
              setTickCount((c) => c + 1);
              const updated = await sess.clientA.fetchTable(bundle.tablePda, "TEE");
              if (updated && updated.lastPriceE8 > 0) {
                setTable(updated);
                ticksRef.current.push({ t: Date.now(), priceUsd: updated.lastPriceE8 / 1e8 });
                if (ticksRef.current.length > 240) ticksRef.current.shift();
              }
            } else if (
              (curTable.phase === "street1" || curTable.phase === "street2") &&
              now >= curTable.phaseEndsAtMs + 400 &&
              !showdownFiredRef.current
            ) {
              showdownFiredRef.current = true;
              const tStart = Date.now();
              try {
                const r = await sess.clientA.showdown(bundle, turbo);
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
        }, 1_350);

        // Live visual price stream for smooth 60fps chart between onchain ticks (LIVE mode only)
        if (!turbo) {
          pollLoopRef.current = setInterval(async () => {
            try {
              const px = await sess.clientA.readLivePythSolUsd();
              ticksRef.current.push({ t: Date.now(), priceUsd: px.priceUsd });
              if (ticksRef.current.length > 240) ticksRef.current.shift();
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
    [addReceipt, ensureSession, finalizeSettlement, handsCompleted, isTurboReplay, stopLoops]
  );

  const handleSeal = async () => {
    const sess = sessionRef.current;
    const bundle = bundleRef.current;
    if (!sess || !bundle || actionBusy) return;
    setActionBusy(true);
    try {
      const r = await sess.clientA.sealHand(bundle, 0, pickSide, pickLev, isTurboReplay);
      addReceipt(r);
      soundEngine.cardSnap();
      const [t, s] = await Promise.all([
        sess.clientA.fetchTable(bundle.tablePda, "TEE"),
        sess.clientA.fetchSeatSecret(bundle.seatAPda),
      ]);
      if (t) setTable(t);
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
      if (t) setTable(t);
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
      if (t) setTable(t);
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
      await new Promise((res) => setTimeout(res, 300));
      const [t, intel] = await Promise.all([
        sess.clientA.fetchTable(bundle.tablePda, "TEE"),
        sess.clientA.fetchScanIntel(bundle.scanBPda),
      ]);
      if (t) setTable(t);
      if (intel) setRivalScan(intel);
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
      const r = await sess.clientA.flipSides(bundle, 0, isTurboReplay);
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

  const facingRaise = Boolean(table && table.pendingRaise > 0 && table.raiserSeat === 1);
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

  return (
    <div
      className={`felt-surface h-dvh w-full overflow-hidden flex flex-col text-ink-primary select-none ${
        counterScanRemainingMs > 0 ? "counter-scan-alarm" : ""
      }`}
    >
      {/* TOP BAR */}
      <header className="h-14 shrink-0 px-5 border-b border-rail/80 bg-chassis/80 backdrop-blur flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-display text-2xl font-extrabold tracking-widest uppercase text-ink-primary">
            ♠ BLIND CALL
          </span>
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
              isTurboReplay
                ? "bg-pot-dim/70 border-brass text-pot"
                : "bg-long-dim border-long/40 text-long"
            }`}
          >
            {isTurboReplay ? "⚡ TURBO VOL REPLAY" : "● LIVE PYTH SOL/USD"}
          </span>
          {handsCompleted > 0 && (
            <span className="text-xs font-mono text-ink-secondary">
              HANDS: {handsCompleted}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="px-3 py-1 rounded bg-obsidian border border-rail font-mono text-xs tabular-nums-strict">
            <span className="text-ink-secondary mr-1.5">BALANCE</span>
            <span className="text-pot font-bold">${walletChips}</span>
            <span className="text-ink-muted ml-1">DEMO</span>
          </div>

          <button
            type="button"
            onClick={() => setProofOpen(true)}
            data-testid="open-proof-drawer"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-tee-dim border border-tee/40 text-tee font-mono text-xs hover:bg-tee/15 transition cursor-pointer"
          >
            <span className="h-2 w-2 rounded-full bg-tee animate-pulse" />
            {attested ? "TDX VERIFIED" : "TDX ENCLAVE"}
            {lastTeeLatency !== null && ` · ${lastTeeLatency}ms`}
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.muted = !muted;
              setMuted(!muted);
            }}
            className="px-2.5 py-1.5 rounded bg-obsidian border border-steel text-xs font-mono text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            {muted ? "MUTED" : "SFX"}
          </button>
        </div>
      </header>

      {/* ERROR BANNER */}
      {errorMsg && (
        <div className="px-5 py-2 bg-short-dim border-b border-short text-short font-mono text-xs flex items-center justify-between">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline ml-3 cursor-pointer"
          >
            dismiss
          </button>
        </div>
      )}

      {/* MAIN FELT ARENA */}
      <main className="flex-1 relative flex flex-col justify-between p-4 max-w-5xl w-full mx-auto min-h-0">
        {/* OPPONENT SEAT RAIL */}
        <div className="flex items-center justify-between bg-obsidian/85 border border-rail rounded-xl px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div
              className={`px-3 py-1.5 rounded-lg border font-mono text-xs font-bold ${
                rivalScan?.scanned
                  ? rivalScan.revealedSide === 1
                    ? "bg-long-dim border-long text-long"
                    : "bg-short-dim border-short text-short"
                  : "bg-tee-dim/70 border-tee/40 text-tee"
              }`}
              data-testid="opponent-card"
            >
              {rivalScan?.scanned
                ? `${rivalScan.revealedSide === 1 ? "▲ LONG" : "▼ SHORT"} · ??X`
                : "🔒 SEALED // TDX"}
            </div>
            <div>
              <div className="text-xs font-semibold text-ink-primary">
                ONCHAIN BOT (SEAT B)
              </div>
              <div className="text-[11px] font-mono text-ink-secondary">
                {botToast ?? (table?.bSealed ? "POSITION LOCKED IN TDX" : "READY")}
              </div>
            </div>
          </div>

          <div className="text-right font-mono tabular-nums-strict">
            <div className="text-[10px] text-ink-muted uppercase">STACK</div>
            <div className="text-sm font-bold text-ink-primary">
              ${table ? Math.round(table.remainingStackB / CHIP_UNIT) : 100}
            </div>
          </div>
        </div>

        {/* CENTER BATTLEFIELD: LIVE PYTH CHART + POT + CLOCK */}
        <div className="flex-1 my-3 flex flex-col bg-obsidian/70 border border-rail rounded-xl p-3 min-h-0 relative">
          <div className="flex items-center justify-between mb-2 px-1">
            <div className="font-mono tabular-nums-strict">
              <div className="text-[10px] text-ink-muted uppercase">SOL/USD</div>
              <div className="text-xl font-bold text-ink-primary" data-testid="live-price">
                {latestPriceUsd !== null ? `$${latestPriceUsd.toFixed(4)}` : "$--.--"}
              </div>
            </div>

            <div className="px-4 py-1.5 rounded-full bg-pot-dim border border-brass flex items-center gap-2 shadow-lg">
              <span className="text-[11px] font-mono text-pot/80 uppercase">POT</span>
              <span
                className="font-display text-2xl font-extrabold text-pot tabular-nums-strict"
                data-testid="pot-amount"
              >
                ${table ? Math.round(table.pot / CHIP_UNIT) : 0}
              </span>
            </div>

            <div className="text-right font-mono tabular-nums-strict">
              <div className="text-[10px] text-ink-muted uppercase">
                {table?.phase === "sealing"
                  ? "SEAL CLOCK"
                  : table?.phase === "street2"
                    ? "RIVER"
                    : "STREET 1"}
              </div>
              <div
                className={`font-display text-3xl font-extrabold ${
                  remainingMs > 0 && remainingMs <= 5_000 ? "text-danger" : "text-ink-primary"
                }`}
                data-testid="hand-clock"
              >
                00:{(remainingMs / 1000).toFixed(1).padStart(4, "0")}
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0 relative">
            <LiveChartCanvas
              ticksRef={ticksRef}
              entryPriceUsd={mySeat && mySeat.entryPriceE8 > 0 ? mySeat.entryPriceE8 / 1e8 : null}
              liqPriceUsd={mySeat && mySeat.liqPriceE8 > 0 ? mySeat.liqPriceE8 / 1e8 : null}
              side={mySeat?.side ?? 0}
              liquidated={Boolean(mySeat?.liquidated)}
              isTurboReplay={isTurboReplay}
            />

            {/* COUNTER-SCAN 3s TRAP BANNER */}
            {counterScanRemainingMs > 0 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-danger/95 text-ink-primary font-display tracking-wider uppercase text-lg shadow-2xl animate-pulse">
                ⚠ EYES ON YOUR HAND — SLAM FLIP TO TRAP (
                {(counterScanRemainingMs / 1000).toFixed(1)}s)
              </div>
            )}

            {/* SILENT LIQUIDATION GHOST OVERLAY */}
            {stage === "live" && mySeat?.liquidated && (
              <div
                data-testid="ghost-banner"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-short-dim/95 border border-danger text-center shadow-2xl"
              >
                <div className="font-display text-lg font-extrabold tracking-widest uppercase text-danger">
                  SILENTLY LIQUIDATED — GHOST STATE
                </div>
                <div className="text-[11px] font-mono text-ink-primary">
                  Opponent can&apos;t see it. Bluff a FOLD before 00:00 to steal a Ghost Pot!
                </div>
              </div>
            )}
          </div>
        </div>

        {/* YOUR SEAT + ACTION DOCK */}
        <div className="bg-obsidian/90 border border-rail rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                data-testid="player-card"
                className={`px-3.5 py-2 rounded-lg border font-mono text-sm font-bold ${
                  mySeat?.liquidated
                    ? "bg-obsidian border-ghost text-ghost line-through"
                    : mySeat?.sealed
                      ? mySeat.side === 1
                        ? "bg-long-dim border-long text-long"
                        : "bg-short-dim border-short text-short"
                      : "bg-chassis border-steel text-ink-secondary"
                }`}
              >
                {mySeat?.sealed
                  ? `${mySeat.side === 1 ? "▲ LONG" : "▼ SHORT"} · ${mySeat.leverage}X`
                  : "UNSEALED"}
              </div>

              <div className="font-mono tabular-nums-strict">
                <div className="text-[10px] text-ink-muted uppercase">YOUR PNL</div>
                <div
                  data-testid="player-pnl"
                  className={`text-lg font-bold ${
                    mySeat?.liquidated
                      ? "text-danger"
                      : (mySeat?.markedPnlBps ?? 0) >= 0
                        ? "text-long"
                        : "text-short"
                  }`}
                >
                  {mySeat?.liquidated
                    ? "-100.0% (GHOST)"
                    : `${(mySeat?.markedPnlBps ?? 0) >= 0 ? "+" : ""}${(
                        (mySeat?.markedPnlBps ?? 0) / 100
                      ).toFixed(2)}%`}
                </div>
              </div>

              {mySeat?.counterFlipped && (
                <span className="px-2 py-0.5 rounded bg-pot-dim border border-pot text-pot text-[11px] font-mono font-bold">
                  ⚡ TRAP SPRUNG
                </span>
              )}
            </div>

            <div className="text-right font-mono tabular-nums-strict">
              <div className="text-[10px] text-ink-muted uppercase">YOUR STACK</div>
              <div className="text-base font-bold text-ink-primary">
                ${table ? Math.round(table.remainingStackA / CHIP_UNIT) : 100}
              </div>
            </div>
          </div>

          {/* LIVE ACTION BUTTONS */}
          {stage === "sealing" && !table?.aSealed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-rail">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="pick-long"
                  onClick={() => setPickSide(SIDE_LONG)}
                  className={`px-4 py-2 rounded-lg font-display text-lg font-bold uppercase border cursor-pointer ${
                    pickSide === SIDE_LONG
                      ? "bg-long-dim border-long text-long"
                      : "bg-chassis border-steel text-ink-secondary"
                  }`}
                >
                  ▲ LONG
                </button>
                <button
                  type="button"
                  data-testid="pick-short"
                  onClick={() => setPickSide(SIDE_SHORT)}
                  className={`px-4 py-2 rounded-lg font-display text-lg font-bold uppercase border cursor-pointer ${
                    pickSide === SIDE_SHORT
                      ? "bg-short-dim border-short text-short"
                      : "bg-chassis border-steel text-ink-secondary"
                  }`}
                >
                  ▼ SHORT
                </button>

                <div className="flex items-center gap-1.5 ml-2">
                  {LEVERAGE_TIERS.map((lev) => (
                    <button
                      key={lev}
                      type="button"
                      data-testid={`pick-lev-${lev}`}
                      onClick={() => setPickLev(lev)}
                      className={`px-3 py-2 rounded-lg font-mono text-xs font-bold border cursor-pointer ${
                        pickLev === lev
                          ? "bg-pot-dim border-pot text-pot"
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
                className="px-6 py-2.5 rounded-lg bg-pot hover:bg-pot-bright disabled:opacity-50 text-void font-display text-xl font-extrabold tracking-widest uppercase cursor-pointer"
              >
                {actionBusy ? "SEALING..." : "SEAL IN TEE"}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-2 pt-1 border-t border-rail">
              <button
                type="button"
                data-testid="btn-scan"
                disabled={!canScan}
                onClick={handleScan}
                className="py-2.5 rounded-lg bg-tee-dim border border-tee/50 text-tee font-mono text-xs font-bold disabled:opacity-35 hover:bg-tee/20 cursor-pointer"
              >
                SCAN ($5)
              </button>

              <button
                type="button"
                data-testid="btn-flip"
                disabled={!canFlip}
                onClick={handleFlip}
                className={`py-2.5 rounded-lg border font-mono text-xs font-bold disabled:opacity-35 cursor-pointer ${
                  counterScanRemainingMs > 0
                    ? "bg-danger text-ink-primary border-danger animate-pulse"
                    : "bg-chassis border-steel text-ink-primary hover:border-pot"
                }`}
              >
                {mySeat?.flipUsed ? "FLIPPED" : "FLIP SIDES"}
              </button>

              <button
                type="button"
                data-testid="btn-fold"
                disabled={!facingRaise || actionBusy || stage !== "live"}
                onClick={handleFold}
                className="py-2.5 rounded-lg bg-chassis border border-steel text-ink-secondary font-mono text-xs font-bold disabled:opacity-30 hover:text-short hover:border-short cursor-pointer"
              >
                FOLD
              </button>

              <button
                type="button"
                data-testid="btn-call"
                disabled={!facingRaise || actionBusy || stage !== "live"}
                onClick={handleCall}
                className="py-2.5 rounded-lg bg-ink-primary text-void font-mono text-xs font-bold disabled:opacity-30 cursor-pointer"
              >
                {facingRaise && table
                  ? `CALL $${Math.round(table.pendingRaise / CHIP_UNIT)}`
                  : "CHECK"}
              </button>

              <button
                type="button"
                data-testid="btn-raise"
                disabled={!canRaise}
                onClick={() => handleRaise(Math.min(maxRaiseChips, mySeat?.liquidated ? 40 : 20))}
                className="py-2.5 rounded-lg bg-pot hover:bg-pot-bright text-void font-display text-lg font-extrabold tracking-wider uppercase disabled:opacity-35 cursor-pointer"
              >
                RAISE +${Math.min(maxRaiseChips, mySeat?.liquidated ? 40 : 20)}
              </button>
            </div>
          )}
        </div>

        {/* DIRECT-INTO-THE-ARENA LANDING OVERLAY */}
        {stage === "landing" && (
          <div className="absolute inset-0 flex items-center justify-center bg-void/70 backdrop-blur-xs rounded-xl z-20 p-4">
            <div className="max-w-md w-full bg-obsidian/95 border border-rail rounded-2xl p-7 text-center space-y-5 shadow-2xl">
              <div className="font-display text-5xl font-extrabold tracking-widest uppercase">
                ♠ BLIND CALL
              </div>
              <p className="text-sm text-ink-secondary">
                Play the chart. Bluff the margin. A 30-second leveraged Hold&apos;em game where you
                can win the pot even after silent liquidation.
              </p>

              <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-chassis border border-rail">
                <button
                  type="button"
                  data-testid="mode-live"
                  onClick={() => setIsTurboReplay(false)}
                  className={`py-2 rounded-md font-mono text-xs font-bold cursor-pointer ${
                    !isTurboReplay ? "bg-long-dim text-long border border-long/40" : "text-ink-secondary"
                  }`}
                >
                  ● LIVE PYTH SOL/USD
                </button>
                <button
                  type="button"
                  data-testid="mode-turbo"
                  onClick={() => setIsTurboReplay(true)}
                  className={`py-2 rounded-md font-mono text-xs font-bold cursor-pointer ${
                    isTurboReplay ? "bg-pot-dim text-pot border border-brass" : "text-ink-secondary"
                  }`}
                >
                  ⚡ TURBO VOL REPLAY
                </button>
              </div>

              <button
                type="button"
                data-testid="play-hand-btn"
                onClick={() => void startHand()}
                className="w-full py-3.5 rounded-xl bg-pot hover:bg-pot-bright text-void font-display text-2xl font-extrabold tracking-widest uppercase shadow-lg cursor-pointer"
              >
                PLAY A HAND
              </button>

              <div className="text-[11px] font-mono text-ink-muted">
                Demo chips · Zero gas mid-hand · Intel TDX Private ER on Solana Devnet
              </div>
            </div>
          </div>
        )}

        {/* BOOTSTRAPPING / PREPARING / SETTLING OVERLAY */}
        {(stage === "bootstrapping" || stage === "preparing" || stage === "settling") && (
          <div className="absolute inset-0 flex items-center justify-center bg-void/75 backdrop-blur-xs rounded-xl z-20 p-4">
            <div className="max-w-sm w-full bg-obsidian border border-rail rounded-xl p-6 text-center space-y-3 shadow-2xl">
              <div className="h-7 w-7 mx-auto rounded-full border-2 border-tee border-t-transparent animate-spin" />
              <div className="font-display text-2xl uppercase tracking-wider text-ink-primary">
                {stage === "settling" ? "SETTLING ON SOLANA L1" : "PREPARING PRIVATE TABLE"}
              </div>
              <div className="text-xs font-mono text-ink-secondary" data-testid="status-text">
                {statusText}
              </div>
            </div>
          </div>
        )}

        {/* SHOWDOWN / GHOST POT OVERLAY */}
        {stage === "finished" && table && settlement && (
          <div
            data-testid="showdown-modal"
            className="absolute inset-0 flex items-center justify-center bg-void/80 backdrop-blur-xs rounded-xl z-20 p-4"
          >
            <div className="max-w-md w-full bg-obsidian border border-brass rounded-2xl p-6 text-center space-y-4 shadow-2xl">
              <div className="inline-block px-3 py-1 rounded-full bg-pot-dim border border-brass text-pot font-mono text-xs font-bold uppercase">
                {table.outcomeCode}
              </div>

              <h2 className="font-display text-5xl font-extrabold tracking-wider uppercase text-ink-primary">
                {table.outcomeCode === "ghostPot"
                  ? "GHOST POT"
                  : table.winnerSeat === 0
                    ? "POT TAKEN"
                    : table.winnerSeat === 2
                      ? "SPLIT POT"
                      : "OUT-PLAYED"}
              </h2>

              <p className="text-xs font-mono text-ink-secondary">
                {table.outcomeCode === "ghostPot"
                  ? table.winnerSeat === 0
                    ? "You won while silently liquidated (-100% PnL)!"
                    : "You folded to a silently liquidated Ghost!"
                  : `Payout settled on Solana L1 via ${
                      settlement.settledVia === "magic_action"
                        ? "Automatic Magic Action"
                        : "ClaimPayout Fallback"
                    }`}
              </p>

              <div className="grid grid-cols-2 gap-3 text-left font-mono text-xs bg-chassis border border-rail rounded-lg p-3.5">
                <div>
                  <div className="text-ink-muted">YOU (SEAT A)</div>
                  <div className="text-base font-bold text-pot">
                    +${Math.round(table.payoutA / CHIP_UNIT)} RETURNED
                  </div>
                  <div className="text-ink-secondary">
                    PnL: {(table.revealedPnlBpsA / 100).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-ink-muted">BOT (SEAT B)</div>
                  <div className="text-base font-bold text-ink-primary">
                    +${Math.round(table.payoutB / CHIP_UNIT)} RETURNED
                  </div>
                  <div className="text-ink-secondary">
                    PnL: {(table.revealedPnlBpsB / 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-chassis border border-rail">
                <button
                  type="button"
                  data-testid="rematch-mode-live"
                  onClick={() => setIsTurboReplay(false)}
                  className={`py-1.5 rounded font-mono text-[11px] font-bold cursor-pointer ${
                    !isTurboReplay ? "bg-long-dim text-long border border-long/40" : "text-ink-secondary"
                  }`}
                >
                  ● LIVE PYTH SOL/USD
                </button>
                <button
                  type="button"
                  data-testid="rematch-mode-turbo"
                  onClick={() => setIsTurboReplay(true)}
                  className={`py-1.5 rounded font-mono text-[11px] font-bold cursor-pointer ${
                    isTurboReplay ? "bg-pot-dim text-pot border border-brass" : "text-ink-secondary"
                  }`}
                >
                  ⚡ TURBO VOL REPLAY
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  data-testid="rematch-btn"
                  onClick={() => void startHand()}
                  className="flex-1 py-3 rounded-xl bg-pot hover:bg-pot-bright text-void font-display text-2xl font-extrabold tracking-widest uppercase cursor-pointer"
                >
                  REMATCH
                </button>
                <button
                  type="button"
                  onClick={() => setProofOpen(true)}
                  className="px-4 py-3 rounded-xl bg-tee-dim border border-tee/40 text-tee font-mono text-xs font-bold cursor-pointer"
                >
                  PROOF
                </button>
              </div>

              {settlement.l1Signature && (
                <a
                  href={`https://solscan.io/tx/${settlement.l1Signature}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="solscan-settlement-link"
                  className="inline-block text-xs font-mono text-pot hover:underline"
                >
                  View Solana L1 Settlement TX ↗
                </a>
              )}
            </div>
          </div>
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
        tickCount={tickCount}
        isTurboReplay={isTurboReplay}
      />
    </div>
  );
}
