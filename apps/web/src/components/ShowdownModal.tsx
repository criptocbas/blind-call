import { CHIP_UNIT, type GameMode, type SettlementProof, type TableState } from "@blind-call/sdk";

interface ShowdownModalProps {
  table: TableState;
  settlement: SettlementProof;
  gameMode: GameMode;
  onChangeMode: (mode: GameMode) => void;
  onRematch: () => void;
  onOpenProof: () => void;
}

interface OutcomePresentation {
  badge: string;
  headline: string;
  subtitle: string;
  accentClass: string;
  borderClass: string;
}

function presentOutcome(table: TableState): OutcomePresentation {
  const youWon = table.winnerSeat === 0;
  const isSplit = table.winnerSeat === 2;

  switch (table.outcomeCode) {
    case "ghostPot":
      return {
        badge: "SIGNATURE BLUFF · GHOST POT",
        headline: youWon ? "GHOST POT VICTORY" : "BLUFFED BY A GHOST",
        subtitle: youWon
          ? "You won the entire pot while silently liquidated (-100% PnL)!"
          : "You folded to a rival who was already silently liquidated!",
        accentClass: youWon ? "text-pot-bright" : "text-danger",
        borderClass: youWon
          ? "border-pot shadow-[0_0_52px_rgba(229,184,75,0.28)]"
          : "border-danger/80 shadow-[0_0_40px_rgba(255,30,56,0.22)]",
      };
    case "counterFlipTrap":
      return {
        badge: "SELECTIVE DISCLOSURE TRAP",
        headline: youWon ? "COUNTER-FLIP TRAP" : "TRAPPED BY COUNTER-FLIP",
        subtitle: youWon
          ? "Your Counter-Flip turned their paid Scan into a lethal trap."
          : "Your Scan went stale — rival flipped sides and took the pot.",
        accentClass: youWon ? "text-long" : "text-short",
        borderClass: youWon ? "border-long/70" : "border-short/70",
      };
    case "exposedGhost":
      return {
        badge: "LIQUIDATION EXPOSED AT SHOWDOWN",
        headline: youWon ? "GHOST EXPOSED" : "CAUGHT LIQUIDATED",
        subtitle: youWon
          ? "You called their bluff and exposed their silent liquidation!"
          : "Your silent liquidation was exposed at 00:00 Showdown.",
        accentClass: youWon ? "text-long" : "text-short",
        borderClass: youWon ? "border-long/70" : "border-short/70",
      };
    case "deadReadScan":
      return {
        badge: "INTEL ADVANTAGE",
        headline: youWon ? "DEAD READ VICTORY" : "READ LIKE A BOOK",
        subtitle: youWon
          ? "Your mid-hand TEE Scan paid off cleanly at Showdown."
          : "Rival read the board better and closed out the Showdown.",
        accentClass: youWon ? "text-tee" : "text-short",
        borderClass: youWon ? "border-tee/70" : "border-short/60",
      };
    case "foldWin":
      return {
        badge: "FOLD VICTORY",
        headline: youWon ? "PRESSURE FOLD" : "FOLDED HAND",
        subtitle: youWon
          ? "You forced VEX-09 off the pot before Showdown."
          : "You laid it down and preserved your remaining stack.",
        accentClass: youWon ? "text-pot-bright" : "text-ink-secondary",
        borderClass: youWon ? "border-brass" : "border-steel",
      };
    case "autoFoldTimeout":
      return {
        badge: "SHOT-CLOCK EXPIRATION",
        headline: youWon ? "SHOT-CLOCK FOLD" : "TIMED OUT",
        subtitle: youWon
          ? "Rival failed to answer your raise before the shot clock expired."
          : "Unanswered raise folded automatically at 00:00.",
        accentClass: youWon ? "text-pot-bright" : "text-short",
        borderClass: youWon ? "border-brass" : "border-short/60",
      };
    case "splitPotTie":
      return {
        badge: "DEADLOCKED SHOWDOWN",
        headline: "SPLIT POT",
        subtitle: "Exact finish-line tie — committed chips split evenly on Solana L1.",
        accentClass: "text-ink-primary",
        borderClass: "border-steel",
      };
    default:
      return {
        badge: isSplit ? "SPLIT SHOWDOWN" : "SHOWDOWN RESULT",
        headline: youWon ? "SHOWDOWN WIN" : isSplit ? "SPLIT POT" : "OUT-TRADED",
        subtitle: youWon
          ? "Your leveraged position outperformed at the 00:00 buzzer."
          : "VEX-09 finished ahead on leveraged PnL at Showdown.",
        accentClass: youWon ? "text-long" : "text-short",
        borderClass: youWon ? "border-long/70" : "border-short/60",
      };
  }
}

function formatRevealedHand(side: number, lev: number, liq: boolean): string {
  if (side === 0) return "FOLDED · HIDDEN";
  const dir = side === 1 ? "▲ LONG" : "▼ SHORT";
  const levStr = lev > 0 ? `${lev}X` : "--";
  return liq ? `${dir} · ${levStr} · LIQ` : `${dir} · ${levStr}`;
}

export function ShowdownModal({
  table,
  settlement,
  gameMode,
  onChangeMode,
  onRematch,
  onOpenProof,
}: ShowdownModalProps) {
  const ghost = table.outcomeCode === "ghostPot" && table.winnerSeat === 0;
  const pres = presentOutcome(table);
  const netChipsA = Math.round((table.payoutA - table.depositA) / CHIP_UNIT);
  const returnedChipsA = Math.round(table.payoutA / CHIP_UNIT);
  const returnedChipsB = Math.round(table.payoutB / CHIP_UNIT);
  const netChipsB = Math.round((table.payoutB - table.depositB) / CHIP_UNIT);

  const netHeroText =
    netChipsA > 0
      ? `+$${netChipsA} NET PROFIT`
      : netChipsA < 0
        ? `-$${Math.abs(netChipsA)} NET LOSS`
        : "$0 EVEN";
  const netHeroColor = netChipsA > 0 ? "text-long" : netChipsA < 0 ? "text-short" : "text-ink-primary";

  return (
    <div
      data-testid="showdown-modal"
      className={
        ghost
          ? "receipt"
          : "absolute inset-0 flex items-center justify-center bg-void/82 backdrop-blur-sm rounded-xl z-30 p-3 sm:p-4 overflow-y-auto"
      }
    >
      <div
        className={`max-w-md w-full bg-obsidian/98 border rounded-2xl p-5 sm:p-6 text-center space-y-4 shadow-2xl ${pres.borderClass}`}
      >
        {ghost ? (
          <div className="win">
            <img src="/ghost.webp" alt="" />
            <div className="kicker">♠　BLIND CALL　 /　 VEX-09 FOLDED</div>
            <h2 data-testid="showdown-headline">
              GHOST POT <em>VICTORY</em>
            </h2>
            <div className="score">
              <div>
                POSITION<strong>−100%</strong>
              </div>
              <div data-testid="showdown-net-pnl">
                NET PROFIT<strong>+${netChipsA}</strong>
              </div>
            </div>
            <p>
              {formatRevealedHand(table.revealedSideA, table.revealedLevA, true)} · ${returnedChipsA}{" "}
              returned · Demo chips
            </p>
          </div>
        ) : (
          <>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-pot-dim/80 border border-brass/80 text-pot font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-wider">
              {pres.badge}
            </div>

            <div className="space-y-1">
              <h2
                data-testid="showdown-headline"
                className={`font-display text-4xl sm:text-5xl font-extrabold tracking-wider uppercase leading-none ${pres.accentClass}`}
              >
                {pres.headline}
              </h2>
              <p className="text-xs sm:text-sm text-ink-secondary">{pres.subtitle}</p>
            </div>

            {/* HERO NET PROFIT / LOSS */}
            <div className="rounded-xl bg-chassis border border-rail py-3 px-4">
              <div
                data-testid="showdown-net-pnl"
                className={`font-display text-3xl sm:text-4xl font-extrabold tracking-wider tabular-nums-strict ${netHeroColor}`}
              >
                {netHeroText}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-ink-secondary tabular-nums-strict">
                Returned to Wallet: <span className="text-ink-primary font-bold">${returnedChipsA}</span>{" "}
                <span className="text-ink-muted">·</span> Buy-in: $
                {Math.round(table.depositA / CHIP_UNIT)} <span className="text-ink-muted">·</span>{" "}
                {settlement.settledVia === "magic_action" ? "Magic Action L1 ✓" : "ClaimPayout L1 ✓"}
              </div>
            </div>

            {/* REVEALED HANDS BREAKDOWN */}
            <div className="grid grid-cols-2 gap-2.5 text-left font-mono text-xs bg-chassis/80 border border-rail rounded-xl p-3">
              <div className="space-y-1">
                <div className="text-[10px] text-ink-muted uppercase">YOU (SEAT A)</div>
                <div className="text-[11px] font-bold text-ink-primary">
                  {formatRevealedHand(table.revealedSideA, table.revealedLevA, table.revealedLiqA)}
                </div>
                <div
                  className={`text-xs font-bold ${
                    table.revealedLiqA
                      ? "text-danger"
                      : table.revealedPnlBpsA >= 0
                        ? "text-long"
                        : "text-short"
                  }`}
                >
                  PnL: {table.revealedPnlBpsA >= 0 ? "+" : ""}
                  {(table.revealedPnlBpsA / 100).toFixed(1)}%
                </div>
                <div className="text-[10px] text-ink-secondary">
                  {netChipsA >= 0 ? `+$${netChipsA}` : `-$${Math.abs(netChipsA)}`} (${returnedChipsA} ret)
                </div>
              </div>

              <div className="space-y-1 border-l border-rail pl-2.5">
                <div className="text-[10px] text-ink-muted uppercase">VEX-09 (SEAT B)</div>
                <div className="text-[11px] font-bold text-ink-primary">
                  {formatRevealedHand(table.revealedSideB, table.revealedLevB, table.revealedLiqB)}
                </div>
                <div
                  className={`text-xs font-bold ${
                    table.revealedLiqB
                      ? "text-danger"
                      : table.revealedPnlBpsB >= 0
                        ? "text-long"
                        : "text-short"
                  }`}
                >
                  PnL: {table.revealedPnlBpsB >= 0 ? "+" : ""}
                  {(table.revealedPnlBpsB / 100).toFixed(1)}%
                </div>
                <div className="text-[10px] text-ink-secondary">
                  {netChipsB >= 0 ? `+$${netChipsB}` : `-$${Math.abs(netChipsB)}`} (${returnedChipsB} ret)
                </div>
              </div>
            </div>
          </>
        )}
        {/* NEXT HAND MODE SWITCHER */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-chassis border border-rail">
          <button
            type="button"
            data-testid="rematch-mode-live"
            onClick={() => onChangeMode("live")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              gameMode === "live"
                ? "bg-long-dim text-long border border-long/45"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            ● LIVE PYTH
          </button>
          <button
            type="button"
            data-testid="rematch-mode-turbo"
            onClick={() => onChangeMode("turbo")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              gameMode === "turbo"
                ? "bg-pot-dim text-pot border border-brass"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            TURBO
          </button>
          <button
            type="button"
            data-testid="rematch-mode-guided"
            onClick={() => onChangeMode("guided_ghost")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              gameMode === "guided_ghost"
                ? "bg-short-dim text-danger border border-danger/60"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            GHOST DEMO
          </button>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            data-testid="rematch-btn"
            onClick={onRematch}
            className="flex-1 py-3 rounded-xl bg-pot hover:bg-pot-bright text-void font-display text-2xl font-extrabold tracking-widest uppercase shadow-lg cursor-pointer transition"
          >
            REMATCH
          </button>
          <button
            type="button"
            onClick={onOpenProof}
            className="px-4 py-3 rounded-xl bg-tee-dim border border-tee/45 text-tee font-mono text-xs font-bold hover:bg-tee/15 cursor-pointer transition"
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
            View Solana L1 Settlement TX ({settlement.l1Signature.slice(0, 8)}...) ↗
          </a>
        )}
      </div>
    </div>
  );
}
