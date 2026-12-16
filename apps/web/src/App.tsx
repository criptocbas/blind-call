import { guidance } from "./components/Guide";
import { Practice } from "./components/Practice";
import { createHandFrames } from "./handFrames";
import { Lobby } from "./components/Lobby";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionReceipt,
  BlindCallBot,
  BlindCallClient,
  BotActivity,
  CHIP_UNIT,
  COUNTER_FLIP_WINDOW_MS,
  RAISE_LOCK_REMAINING_MS,
  GameMode,
  Keypair,
  LEVERAGE_TIERS,
  LeverageTier,
  deriveActionCapabilities,
  GameplaySessionController,
  GameplayStateSnapshot,
  EMPTY_SYNC_TELEMETRY,
  PositionSide,
  PrivacyProofSnapshot,
  PublicKey,
  SIDE_LONG,
  SIDE_SHORT,
  TableBundle,
  createAttestedTeeSession,
} from "@blind-call/sdk";
import { useCounterTiming } from "./useCounterTiming";
import { LiveChartCanvas } from "./components/LiveChartCanvas";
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

type UiStage = "landing" | "bootstrapping" | "preparing" | "sealing" | "live" | "settling" | "finished";

export function App() {
  const [stage, setStage] = useState<UiStage>("landing");
  const [statusText, setStatusText] = useState("Ready");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gameMode, setGameMode] = useState<GameMode>("guided_ghost");
  const [muted, setMuted] = useState(false);
  const [practice, setPractice] = useState(false);
  const [learned, setLearned] = useState(false);
  const [away, setAway] = useState(false);
  const [panel, setPanel] = useState<"leave" | "help" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [proofOpen, setProofOpen] = useState(false);
  const [handsCompleted, setHandsCompleted] = useState(0);

  // Session & Table Refs
  const sessionRef = useRef<BootstrappedSession | null>(null);
  const bundleRef = useRef<TableBundle | null>(null);
  const [attested, setAttested] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [snapshot, setSnapshot] = useState<GameplayStateSnapshot | null>(null);
  const controller = useRef<GameplaySessionController | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const generation = useRef(0);
  const preparing = useRef(false);
  const table = snapshot?.table;
  const mySeat = snapshot?.position;
  const rivalScan = snapshot?.rivalScan;
  const settlement = snapshot?.settlement ?? null;
  const settlementError = snapshot?.settlementError;
  const actionBusy = snapshot?.actionBusy;
  const guided = snapshot?.guidedGhost;
  const remainingMs = Math.max(0, (table?.phaseEndsAtMs ?? 0) - nowMs);
  const delayed =
    stage === "live" &&
    snapshot &&
    table &&
    (nowMs - snapshot.timing.capturedAtMs > 5_000 ||
      nowMs - table.phaseEndsAtMs > 5_000 ||
      Boolean(snapshot.health?.isStalled));
  // Refresh clock gates between controller emissions using the SDK reducer.
  const caps =
    snapshot?.stage === "live"
      ? deriveActionCapabilities({
          ...snapshot,
          actionBusy: snapshot.actionBusy || !!delayed || remainingMs === 0,
          remainingMs,
          seatIdx: 0,
        })
      : snapshot?.capabilities;
  const telemetry = snapshot?.telemetry ?? EMPTY_SYNC_TELEMETRY;

  const [privacyProof, setPrivacyProof] = useState<PrivacyProofSnapshot | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [receipts, setReceipts] = useState<ActionReceipt[]>([]);
  const [walletChips, setWalletChips] = useState<number>(2000);
  const [botActivity, setBotActivity] = useState<BotActivity | null>(null);
  const [botActivityKey, setBotActivityKey] = useState(0);

  const [potAnimKey, setPotAnimKey] = useState(0);
  const [tableSlamKey, setTableSlamKey] = useState(0);
  const [chipFlights, setChipFlights] = useState<
    Array<{ id: number; from: "you" | "rival"; amountChips: number }>
  >([]);

  // Position selection during Sealing
  const [selectedSide, setPickSide] = useState<PositionSide>(SIDE_LONG);
  const [selectedLev, setPickLev] = useState<LeverageTier>(1000);
  const pickSide = caps?.lockedSide ?? selectedSide;
  const pickLev = caps?.lockedLeverage ?? selectedLev;

  useEffect(() => {
    if (stage !== "live" && stage !== "sealing") return;
    const id = setInterval(() => setNowMs(Date.now()), 100);
    return () => clearInterval(id);
  }, [stage]);

  const flights = useRef(new Set<number>());
  const launchChipFlight = useCallback((from: "you" | "rival", amountChips: number) => {
    if (amountChips <= 0) return;
    const id = Date.now() + Math.floor(Math.random() * 10_000);
    setChipFlights((prev) => [...prev.slice(-4), { id, from, amountChips }]);
    setPotAnimKey((k) => k + 1);
    setTableSlamKey((k) => k + 1);
    const timer = window.setTimeout(() => {
      flights.current.delete(timer);
      setChipFlights((prev) => prev.filter((f) => f.id !== id));
    }, 620);
    flights.current.add(timer);
  }, []);

  const stopLoops = useCallback(() => {
    generation.current++;
    unsubscribe.current?.();
    unsubscribe.current = null;
    controller.current?.stop();
    controller.current = null;
    sessionRef.current?.bot.stop();
    flights.current.forEach((id) => clearTimeout(id));
    flights.current.clear();
    bundleRef.current = null;
    delete window.__BLIND_CALL_TELEMETRY__;
  }, []);

  useEffect(() => stopLoops, [stopLoops]);

  const active = stage !== "landing" && !(stage === "finished" && settlement);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!practice && stage === "landing" && returnFocus.current) {
      document
        .querySelector<HTMLButtonElement>(
          learned ? '[data-testid="play-hand-btn"]' : '[data-testid="learn"]',
        )
        ?.focus({ preventScroll: true });
      returnFocus.current = false;
    }
  }, [practice, stage, learned]);
  useEffect(() => {
    if (!active) {
      setAway(false);
      setPanel(null);
      return;
    }
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  function lobby(learn = false) {
    if (active) {
      setPanel("leave");
      return;
    }
    if (stage === "finished") {
      stopLoops();
      setSnapshot(null);
      setPrivacyProof(null);
      setReceipts([]);
      setStage("landing");
    }
    returnFocus.current = !learn;
    setProofOpen(false);
    setErrorMsg(null);
    setPractice(learn);
    window.scrollTo(0, 0);
  }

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
    setWalletChips(funded.initialChips / CHIP_UNIT);
    return sess;
  }, []);

  async function startHand(activeMode = gameMode) {
    if (preparing.current || active || practice) return;
    preparing.current = true;
    stopLoops();
    const hand = generation.current;
    const current = () => hand === generation.current;
    const isTurboOnchain = activeMode !== "live";
    const addReceipt = (r: ActionReceipt) => {
      if (current()) setReceipts((prev) => [...prev.slice(-49), r]);
    };
    soundEngine.cardSnap();
    setErrorMsg(null);
    setSnapshot(null);
    setReceipts([]);
    setPrivacyProof(null);
    setBotActivity(null);
    setChipFlights([]);
    try {
      const sess = await ensureSession();
      if (!current()) return;
      setStage("preparing");
      setStatusText("Creating Devnet table & preparing private Intel TDX session...");

      const tableId = BigInt(Date.now()) * 100n + BigInt(Math.floor(Math.random() * 99));
      const {
        bundle,
        receipts: setupReceipts,
        initialPythUsd,
      } = await sess.clientA.setupBotHand({
        tableId,
        mint: sess.mint,
        ataA: sess.ataA,
        ataB: sess.ataB,
        botAuthority: sess.authB,
        botBurner: sess.burnerB,
        botTeeClient: sess.clientB,
        isTurboReplay: isTurboOnchain,
        onProgress: (msg, rec) => {
          if (current()) setStatusText(msg);
          if (rec) addReceipt(rec);
        },
      });
      if (!current()) return;
      bundleRef.current = bundle;
      setReceipts(setupReceipts);
      void sess.clientA
        .probePrivacyProof(bundle)
        .then((proof) => {
          if (current()) setPrivacyProof(proof);
        })
        .catch(() => {});

      const engine = new GameplaySessionController({
        client: sess.clientA,
        bundle,
        mode: activeMode,
        initialPythUsd,
        curveIndex: handsCompleted,
        onReceipt: addReceipt,
        enableVisualPythStream: false,
      });
      controller.current = engine;
      let finished = false;
      const accept = createHandFrames();
      unsubscribe.current = engine.subscribe((next) => {
        if (!current() || finished) return;
        window.__BLIND_CALL_TELEMETRY__ = {
          ...next.telemetry,
          lastMismatch: window.__BLIND_CALL_TELEMETRY__?.lastMismatch,
        };
        if (!next.table || next.stage === "idle") return;
        const coherent = accept(next);
        if (!coherent) {
          if (next.position?.syncMismatchReason) {
            window.__BLIND_CALL_TELEMETRY__ = {
              ...next.telemetry,
              lastMismatch: {
                slot: next.telemetry.lastSyncSlot,
                reason: next.position.syncMismatchReason,
              },
            };
          }
          return;
        }
        setSnapshot(coherent);
        setNowMs(Date.now());
        setStage(next.stage);
        if (next.stage === "settling") {
          sess.bot.stop();
          setStatusText("Committing the private result and settling chips on Solana L1…");
        }
        if (next.stage === "finished" && next.settlement) {
          finished = true;
          sess.bot.stop();
          setWalletChips(next.settlement.balAAfter / CHIP_UNIT);
          setHandsCompleted((n) => n + 1);
        }
      });
      await engine.start();
      if (!current()) {
        engine.stop();
        return;
      }
      sess.bot.start(
        bundle,
        isTurboOnchain,
        (act) => {
          if (!current() || finished) return;
          if (act.kind === "scan") {
            if (act.receipt) addReceipt(act.receipt);
            return;
          }
          setBotActivity(act);
          setBotActivityKey((k) => k + 1);
          if (act.receipt) addReceipt(act.receipt);
        },
        { guidedGhostDemo: activeMode === "guided_ghost", guidedRivalSide: SIDE_SHORT },
      );
    } catch (err) {
      if (!current()) return;
      stopLoops();
      setSnapshot(null);
      setErrorMsg(
        err instanceof Error && /simulation failed|insufficient/i.test(err.message)
          ? "Table setup failed. Check the Devnet session balance before trying again."
          : err instanceof Error
            ? err.message
            : String(err),
      );
      setStage("landing");
    } finally {
      preparing.current = false;
    }
  }

  async function act(run: (engine: GameplaySessionController) => Promise<GameplayStateSnapshot>) {
    const engine = controller.current;
    if (!engine || engine.getSnapshot().actionBusy) return;
    setErrorMsg(null);
    try {
      await run(engine);
    } catch (err) {
      if (controller.current === engine) setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleReconcileSettlement() {
    const engine = controller.current;
    const snap = engine?.getSnapshot();
    const canRecover = Boolean(
      snap &&
        (snap.settlementError ||
          snap.health?.recoveryAvailable ||
          (snap.stage === "live" &&
            snap.table &&
            snap.table.phaseEndsAtMs > 0 &&
            Date.now() >= snap.table.phaseEndsAtMs)),
    );
    if (!engine || !canRecover || reconciling) return;
    setReconciling(true);
    try {
      await engine.reconcileSettlement();
    } catch {
      // The controller publishes the retry error in the snapshot.
    } finally {
      if (controller.current === engine) setReconciling(false);
    }
  }

  // Compare committed amounts because a call or scan can clear the raiser index.
  const previous = useRef<GameplayStateSnapshot | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = snapshot;
    if (!snapshot || !table) return;
    if (mySeat?.sealed && !before?.position?.sealed) soundEngine.cardSnap();
    if (table.bScannedAAtMs && !before?.table?.bScannedAAtMs) {
      setBotActivity({ kind: "scan", action: "SCANNED YOUR HAND" });
      setBotActivityKey((k) => k + 1);
    }
    if (rivalScan?.scanned && !before?.rivalScan?.scanned) {
      soundEngine.scanLaser();
    }
    if (mySeat?.flipUsed && !before?.position?.flipUsed) soundEngine.flipRelay(mySeat.side === SIDE_LONG);
    if (guided?.stage === "bluff_ready" && before?.guidedGhost?.stage !== guided.stage)
      soundEngine.cardSnap();
    if (!before?.table || stage !== "live") return;
    const mine = table.committedA - before.table.committedA;
    const theirs = table.committedB - before.table.committedB;
    if (mine > 0 || theirs > 0) soundEngine.chipSlam();
    launchChipFlight("you", mine / CHIP_UNIT);
    launchChipFlight("rival", theirs / CHIP_UNIT);
  }, [snapshot, table, mySeat, rivalScan, guided, stage, launchChipFlight]);

  const timing = snapshot?.timing;
  const deadline =
    timing && timing.counterScanRemainingMs
      ? Math.min(table?.phaseEndsAtMs ?? 0, timing.capturedAtMs + timing.counterScanRemainingMs)
      : 0;
  const counterScanRemainingMs = stage === "live" ? Math.max(0, deadline - nowMs) : 0;
  const banner = useCounterTiming(
    snapshot?.counterFlipTelemetry,
    counterScanRemainingMs > 0,
    !!caps?.canFlip && !proofOpen && !panel && !away,
    deadline,
  );
  const finalSeconds = stage === "live" && remainingMs <= 5000 ? Math.ceil(remainingMs / 1000) : 0;
  const alarmBeat = Math.ceil(counterScanRemainingMs / 500);
  useEffect(() => {
    if (alarmBeat) soundEngine.counterScanHeartbeat();
  }, [alarmBeat]);
  useEffect(() => {
    if (finalSeconds) soundEngine.liqProximityTick();
  }, [finalSeconds]);
  const ghostActive = stage === "live" && !!mySeat?.liquidated;
  useEffect(() => {
    if (ghostActive) soundEngine.silentLiquidationCrack();
  }, [ghostActive]);
  const victory = stage === "finished" && table?.winnerSeat === 0;
  useEffect(() => {
    if (victory) soundEngine.potVictory();
    else if (stage === "sealing" || stage === "finished" || stage === "settling") soundEngine.cardSnap();
  }, [stage, victory]);

  const {
    facingRaise,
    canRaise,
    canScan,
    canFlip,
    facingRaiseChips = 0,
    recommendedRaiseChips = 0,
  } = caps ?? {};
  const intro = gameMode === "guided_ghost";
  const coach = guidance({
    guided,
    locked: caps?.raiseLockedByClock,
    busy: actionBusy,
    canRaise,
    delayed,
  });
  const ready = intro && guided?.stage === "bluff_ready" && canRaise;
  const bluffTime = Math.max(0, remainingMs - RAISE_LOCK_REMAINING_MS);
  const latestPriceUsd = snapshot?.market?.priceUsd ?? null;
  const ticks = useMemo(() => {
    const start = snapshot?.market?.startPriceUsd;
    if (!snapshot || !start) return [];
    return [
      { t: 0, priceUsd: start },
      ...snapshot.chartTicks.filter((t) => t.authoritative && t.sequence > 0),
    ];
  }, [snapshot?.chartTicks, snapshot?.market?.startPriceUsd]);

  const lastTeeLatency = useMemo(() => {
    for (let i = receipts.length - 1; i >= 0; i--) {
      if (receipts[i].layer === "TEE") return receipts[i].latencyMs;
    }
    return null;
  }, [receipts]);

  const recovered = guided
    ? guided.recoveryConfirmed
    : mySeat?.liquidated &&
      latestPriceUsd !== null &&
      (latestPriceUsd - mySeat.effectiveEntryPriceE8 / 1e8) * mySeat.side >= 0;

  const modeBadge =
    gameMode === "guided_ghost"
      ? { label: "GUIDED GHOST DEMO", cls: "bg-short-dim/90 border-danger/60 text-danger" }
      : gameMode === "turbo"
        ? { label: "TURBO VOL REPLAY", cls: "bg-pot-dim/70 border-brass text-pot" }
        : { label: "● LIVE PYTH SOL/USD", cls: "bg-long-dim border-long/45 text-long" };

  return (
    <div
      className={`room h-dvh w-full flex flex-col text-ink-primary select-none ${
        counterScanRemainingMs > 0 ? "counter-scan-alarm" : ""
      }`}
    >
      {/* TOP BAR */}
      <header className="mast h-12 sm:h-14 shrink-0 px-3 sm:px-5 border-b border-rail/80 bg-chassis/85 backdrop-blur flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            className="brand"
            aria-label={away ? "Resume hand" : "Blind Call lobby"}
            onClick={() => (away ? setAway(false) : lobby())}
          >
            <b>♠</b> BLIND CALL
          </button>
          <span
            data-testid="active-mode-badge"
            className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-mono font-bold border truncate ${modeBadge.cls}`}
          >
            {practice ? "PRACTICE" : modeBadge.label}
          </span>
          {!practice && handsCompleted > 0 && (
            <span className="hidden md:inline text-xs font-mono text-ink-secondary">
              HANDS: {handsCompleted}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {!practice && (
            <>
              <div className="px-2 sm:px-3 py-1 rounded bg-obsidian border border-rail font-mono text-[11px] sm:text-xs tabular-nums-strict">
                <span className="hidden sm:inline text-ink-secondary mr-1.5">WALLET</span>
                <span className="text-pot font-bold">${walletChips}</span>
                <span className="hidden sm:inline text-ink-muted ml-1">DEMO</span>
              </div>

              <button
                type="button"
                onClick={() => setProofOpen(true)}
                aria-label="Execution proof"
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
                className="how"
                aria-label="How to play"
                onClick={() => (active ? setPanel("help") : lobby(true))}
              >
                How to play
              </button>
            </>
          )}
          <button
            type="button"
            aria-label="Game sound"
            aria-pressed={!muted}
            onClick={() => {
              soundEngine.muted = !muted;
              if (muted) soundEngine.cardSnap();
              setMuted(!muted);
            }}
            className="px-2 py-1 sm:py-1.5 rounded bg-obsidian border border-steel text-[10px] sm:text-xs font-mono text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            {muted ? "MUTED" : "SFX"}
          </button>
        </div>
      </header>

      {active && panel && (
        <dialog
          className="leave"
          ref={dialog}
          onCancel={() => setPanel(null)}
          aria-labelledby="dialog-title"
        >
          <h2 id="dialog-title">{panel === "help" ? "How to play" : "Leave the table?"}</h2>
          {panel === "help" && (
            <p>
              {gameMode === "guided_ghost"
                ? "Seal LONG 1000×. Wait for the rebound, then press Bluff before the last five seconds."
                : "LONG gains when price rises. SHORT gains when it falls. A raise asks your rival to match it or fold. At showdown the higher score wins. Scan buys direction only. Flip reverses your position."}
            </p>
          )}
          <p>
            Hands don’t pause. Your table stays open here. Keep this tab open until settlement. Leaving a
            raise unanswered can cost you the pot.
          </p>
          <button className="deal" onClick={() => setPanel(null)}>
            Stay at table
          </button>
          {panel === "leave" && (
            <button
              onClick={() => {
                setAway(true);
                setPanel(null);
                setProofOpen(false);
              }}
            >
              Lobby · Keep hand running
            </button>
          )}
        </dialog>
      )}

      {/* ERROR BANNER */}
      {errorMsg && (
        <div
          role="alert"
          className="fault px-4 py-1.5 bg-short-dim border-b border-short text-short font-mono text-xs flex items-center justify-between"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline ml-3 cursor-pointer shrink-0"
          >
            dismiss
          </button>
        </div>
      )}

      {practice ? (
        <Practice
          exit={() => lobby()}
          guided={() => {
            setLearned(true);
            setGameMode("guided_ghost");
            lobby();
          }}
        />
      ) : away && active ? (
        <main className="resume">
          <img src="/vex.webp" alt="" />
          <h1>Table still open</h1>
          <p>
            {settlementError
              ? "Settlement needs attention. Return to retry."
              : stage === "live" || stage === "sealing"
                ? `Clock running · ${Math.ceil(remainingMs / 1000)}s left`
                : statusText}
          </p>
          <button className="deal" onClick={() => setAway(false)}>
            Resume hand →
          </button>
          <p>Finish this hand before starting another.</p>
        </main>
      ) : stage === "landing" ? (
        <Lobby
          learned={learned}
          learn={() => lobby(true)}
          mode={gameMode}
          select={setGameMode}
          play={() => void startHand()}
        />
      ) : (
        <main
          className={`arena flex-1 relative flex flex-col justify-between p-2.5 sm:p-4 max-w-5xl w-full mx-auto min-h-0 gap-2 sm:gap-3 ${
            tableSlamKey % 2 ? "animate-table-slam" : tableSlamKey ? "slam-again" : ""
          }`}
        >
          <div
            className="table-play"
            data-stage={stage}
            data-guided={guided?.stage}
            data-intro={intro}
            data-ready={!!ready}
            data-final={finalSeconds > 0}
            inert={stage !== "live" && stage !== "sealing"}
          >
            {/* OPPONENT SEAT RAIL */}
            <OpponentSeatRail
              sealed={Boolean(table?.bSealed)}
              scannedSide={rivalScan?.scanned ? rivalScan.revealedSide : null}
              scanAnimKey={rivalScan?.scannedAtMs ?? 0}
              stackChips={table ? Math.round(table.remainingStackB / CHIP_UNIT) : 90}
              lastActivity={botActivity}
              activityKey={botActivityKey}
              isGuidedDemo={gameMode === "guided_ghost"}
              facingRaiseChips={facingRaiseChips}
            />

            {/* CENTER BATTLEFIELD: LIVE MARKET CHART + POT + CLOCK */}
            <div className="board flex-1 flex flex-col bg-obsidian/75 border border-rail rounded-xl p-2.5 sm:p-3 min-h-0 relative shadow-xl">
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
                    key={finalSeconds}
                    data-testid="hand-clock"
                  >
                    00:{(remainingMs / 1000).toFixed(1).padStart(4, "0")}
                  </div>
                </div>
              </div>

              <div className="flex-1 min-h-[175px] relative">
                {finalSeconds > 0 && (
                  <div className="fuse" style={{ transform: "scaleX(" + remainingMs / 5000 + ")" }} />
                )}
                <LiveChartCanvas
                  ticks={ticks}
                  markedPnlBps={mySeat?.markedPnlBps ?? 0}
                  entryPriceUsd={mySeat?.effectiveEntryPriceUsd ?? null}
                  liqPriceUsd={mySeat?.effectiveLiqPriceUsd ?? null}
                  side={mySeat?.side ?? 0}
                  liquidated={Boolean(mySeat?.liquidated)}
                  gameMode={gameMode}
                />
              </div>
            </div>

            {counterScanRemainingMs > 0 ? (
              <div ref={banner} role="alert" className="counter" data-testid="counter-scan-banner">
                <strong>VEX-09 SCANNED YOU</strong>
                <span>Flip to make their read stale</span>
                <b>{(counterScanRemainingMs / 1000).toFixed(1)}s</b>
                <i
                  style={{ transform: "scaleX(" + counterScanRemainingMs / COUNTER_FLIP_WINDOW_MS + ")" }}
                />
              </div>
            ) : null}
            {delayed ? (
              <div role="status" className="intel" data-testid="sync-delayed">
                <b>{remainingMs === 0 ? "HAND EXPIRED — SETTLEMENT DELAYED" : "TABLE UPDATE DELAYED"}</b>
                <span>
                  {snapshot?.health?.stallReason ??
                    "Showing the last confirmed hand. Keep this tab open."}
                </span>
                {(remainingMs === 0 || snapshot?.health?.recoveryAvailable) && (
                  <button
                    type="button"
                    data-testid="recover-expired-hand-btn"
                    disabled={reconciling}
                    onClick={() => void handleReconcileSettlement()}
                    className="ml-2 px-2.5 py-1 rounded bg-pot text-void font-mono text-[10px] font-bold uppercase cursor-pointer disabled:opacity-50"
                  >
                    {reconciling ? "RECOVERING..." : "RECOVER / SETTLE"}
                  </button>
                )}
              </div>
            ) : intro && stage === "live" ? (
              <div
                className="handGuide"
                data-testid={mySeat?.liquidated ? "ghost-banner" : "guided-instruction"}
              >
                {mySeat?.liquidated && <img alt="" src="/ghost.webp" />}
                <div role="status">
                  <strong>{coach[0]}</strong>
                  <p>{coach[1]}</p>
                </div>
              </div>
            ) : stage === "live" && mySeat?.liquidated ? (
              <div className="bluff" role="status" data-testid="ghost-banner">
                <img src="/ghost.webp" alt="" />
                <div>
                  <strong>SILENTLY LIQUIDATED</strong>
                  <p key={String(recovered)}>
                    {table?.pendingRaise && !facingRaise
                      ? "Bluff committed. Waiting for VEX-09."
                      : facingRaise
                        ? "VEX-09 raised. Your liquidation is still hidden."
                        : !canRaise
                          ? "Your liquidation is hidden. Raising is unavailable."
                          : recovered
                            ? "Price recovered. You didn’t. VEX-09 can’t see it. Bluff now."
                            : "VEX-09 can’t see it. Raise to bluff a fold."}
                  </p>
                </div>
              </div>
            ) : counterScanRemainingMs > 0 ? null : stage === "live" &&
              (rivalScan?.scanned || mySeat?.counterFlipped || table?.bScannedAAtMs) ? (
              <div className="intel" role="status">
                {mySeat?.counterFlipped ? (
                  <b>COUNTER-FLIP · THEIR READ IS STALE</b>
                ) : (
                  !!table?.bScannedAAtMs && <b>VEX-09 SAW YOUR DIRECTION ONLY</b>
                )}
                {rivalScan?.scanned && (
                  <span>
                    Scan · {rivalScan.revealedSide === 1 ? "LONG" : "SHORT"}{" "}
                    {Math.max(0, Math.floor((nowMs - rivalScan.scannedAtMs) / 1000))}s ago · Leverage
                    hidden · May be stale
                  </span>
                )}
              </div>
            ) : gameMode === "guided_ghost" && (stage === "live" || stage === "sealing") ? (
              <div role="status" className="tip">
                {table?.aSealed
                  ? "Hand sealed. Waiting for the first price."
                  : "Seal LONG at 1000×. These cards are fixed for this demo."}
              </div>
            ) : null}

            {/* YOUR SEAT + TWO POSITION CARDS + ACTION DOCK */}
            <section
              aria-label="Your Seat and Controls"
              className="dock bg-obsidian/92 border border-rail rounded-xl p-2.5 sm:p-3.5 space-y-2.5 shadow-xl"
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
                      PRIVATE PNL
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
                            mySeat?.markedPnlPct ?? 0
                          ).toFixed(2)}%`}
                    </div>
                    {mySeat && mySeat.effectiveLiqPriceE8 > 0 && (
                      <div className="limit">LIQ ${(mySeat.effectiveLiqPriceE8 / 1e8).toFixed(4)}</div>
                    )}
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
                        disabled={!caps?.canSeal || caps.lockedSide !== null}
                        aria-pressed={pickSide === SIDE_LONG}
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
                        disabled={!caps?.canSeal || caps.lockedSide !== null}
                        aria-pressed={pickSide === SIDE_SHORT}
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
                          disabled={!caps?.canSeal || caps.lockedLeverage !== null}
                          aria-pressed={pickLev === lev}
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
                    disabled={!caps?.canSeal}
                    onClick={() => void act((c) => c.sealHand(pickSide, pickLev))}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-pot hover:bg-pot-bright disabled:opacity-50 text-void font-display text-xl font-extrabold tracking-widest uppercase shadow-lg cursor-pointer transition"
                  >
                    {actionBusy
                      ? "SEALING..."
                      : gameMode === "guided_ghost"
                        ? "SEAL LONG · 1000×"
                        : "SEAL IN TEE"}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-5 gap-1.5 sm:gap-2 pt-2 border-t border-rail">
                  <button
                    type="button"
                    data-testid="btn-scan"
                    disabled={!canScan}
                    onClick={() => void act((c) => c.scanOpponent())}
                    className="py-2.5 px-1 rounded-lg bg-tee-dim border border-tee/50 text-tee font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 hover:bg-tee/20 cursor-pointer transition"
                  >
                    {table?.aScannedBAtMs ? "SCANNED" : "SCAN $5"}
                  </button>

                  <button
                    type="button"
                    data-testid="btn-flip"
                    disabled={!canFlip}
                    onClick={() => void act((c) => c.flipSides())}
                    className={`py-2.5 px-1 rounded-lg border font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 cursor-pointer transition ${
                      counterScanRemainingMs > 0
                        ? "bg-danger text-ink-primary border-danger animate-pulse scale-[1.03]"
                        : "bg-chassis border-steel text-ink-primary hover:border-pot"
                    }`}
                  >
                    {mySeat?.flipUsed ? "FLIPPED" : counterScanRemainingMs > 0 ? "FLIP!" : "FLIP"}
                  </button>

                  <button
                    type="button"
                    data-testid="btn-fold"
                    disabled={!caps?.canFold}
                    onClick={() => void act((c) => c.fold())}
                    className="py-2.5 px-1 rounded-lg bg-chassis border border-steel text-ink-secondary font-mono text-[10px] sm:text-xs font-bold disabled:opacity-30 hover:text-short hover:border-short cursor-pointer transition"
                  >
                    FOLD
                  </button>

                  <button
                    type="button"
                    data-testid="btn-call"
                    disabled={!caps?.canCall}
                    onClick={() => void act((c) => c.call())}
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
                    disabled={!canRaise || (intro && !ready)}
                    onClick={() => void act((c) => c.raise(recommendedRaiseChips))}
                    className={`py-2.5 px-1 rounded-lg font-display text-sm sm:text-lg font-extrabold tracking-wider uppercase disabled:opacity-30 cursor-pointer transition ${
                      mySeat?.liquidated && canRaise
                        ? "bg-pot-bright text-void shadow-[0_0_24px_rgba(229,184,75,0.65)] animate-pulse"
                        : "bg-pot hover:bg-pot-bright text-void"
                    }`}
                  >
                    {intro ? (
                      ready ? (
                        <>
                          <span>Bluff · Raise {recommendedRaiseChips} chips</span>
                          <small>About {Math.max(1, Math.ceil(bluffTime / 1000))}s to act</small>
                        </>
                      ) : stage === "sealing" ? (
                        "Sealed"
                      ) : (
                        coach[2]
                      )
                    ) : table?.pendingRaise && !facingRaise ? (
                      "BET IN"
                    ) : mySeat?.liquidated ? (
                      `BLUFF +$${recommendedRaiseChips}`
                    ) : (
                      `RAISE +$${recommendedRaiseChips}`
                    )}
                  </button>
                </div>
              )}
            </section>
          </div>
          {/* BOOTSTRAPPING / PREPARING / SETTLING OVERLAY WITH RECOVERY */}
          {(stage === "bootstrapping" || stage === "preparing" || stage === "settling") && (
            <div className="waiting absolute inset-0 flex items-center justify-center bg-void/78 backdrop-blur-xs rounded-xl z-20 p-4">
              <div className="max-w-sm w-full bg-obsidian border border-rail rounded-2xl p-6 text-center space-y-3.5 shadow-2xl">
                {stage !== "settling" ? (
                  <>
                    <img src="/vex.webp" alt="" />
                    <h2>MEET VEX-09</h2>
                    <p>
                      {gameMode === "guided_ghost"
                        ? "Two moves. Seal your cards, then wait through the drop. When BLUFF lights up, press it. Raises close with 5 seconds left."
                        : "A scan reveals direction only. Flip after a scan to leave VEX-09 with stale intel."}
                    </p>
                  </>
                ) : (
                  <div className="muck">
                    <div aria-hidden="true">
                      <i>♠</i>
                      <i>♠</i>
                    </div>
                    <h2>
                      {snapshot?.latestReceipt?.step === "fold"
                        ? "HAND FOLDED"
                        : table && ["ghostPot", "foldWin", "autoFoldTimeout"].includes(table.outcomeCode)
                          ? table.winnerSeat === 0
                            ? "VEX-09 FOLDED"
                            : "HAND FOLDED"
                          : "SHOWDOWN"}
                    </h2>
                  </div>
                )}
                {!settlementError && <div className="shuffle" aria-hidden="true" />}
                <div className="font-display text-2xl uppercase tracking-wider text-ink-primary">
                  {stage === "settling"
                    ? settlementError
                      ? "SETTLEMENT RECOVERY"
                      : "SETTLING ON SOLANA L1"
                    : "PREPARING PRIVATE TABLE"}
                </div>
                <div
                  className="text-xs font-mono text-ink-secondary"
                  role="status"
                  data-testid="status-text"
                >
                  {settlementError ?? statusText}
                </div>

                {stage === "settling" && (settlementError || reconciling) && (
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
                      disabled={reconciling}
                      onClick={() => setPanel("leave")}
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
              onRematch={(mode) => {
                setGameMode(mode);
                void startHand(mode);
              }}
              onLobby={() => lobby()}
              onLearn={() => lobby(true)}
              onOpenProof={() => setProofOpen(true)}
            />
          )}
        </main>
      )}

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
