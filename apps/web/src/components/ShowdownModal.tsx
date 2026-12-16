import { useState } from "react";
import { Receipt, chips, modeName } from "./Receipt";
import { type GameMode, type SettlementProof, type TableState } from "@blind-call/sdk";

interface ShowdownModalProps {
  table: TableState;
  settlement: SettlementProof;
  gameMode: GameMode;

  onRematch: (mode: GameMode) => void;
  onLobby: () => void;
  onLearn: () => void;
  onOpenProof: () => void;
}

interface OutcomePresentation {
  badge: string;
  headline: string;
  subtitle: string;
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
          : "VEX-09 was already liquidated when your hand folded.",
      };
    case "counterFlipTrap":
      return {
        badge: "SELECTIVE DISCLOSURE TRAP",
        headline: youWon ? "COUNTER-FLIP TRAP" : "TRAPPED BY COUNTER-FLIP",
        subtitle: youWon
          ? "You flipped after their scan. VEX-09 held a stale read."
          : "Your Scan went stale — rival flipped sides and took the pot.",
      };
    case "exposedGhost":
      return {
        badge: "LIQUIDATION EXPOSED AT SHOWDOWN",
        headline: youWon ? "GHOST EXPOSED" : "CAUGHT LIQUIDATED",
        subtitle: youWon
          ? "VEX-09 was liquidated. You survived longer."
          : "Your liquidation was exposed at showdown.",
      };
    case "deadReadScan":
      return {
        badge: "INTEL ADVANTAGE",
        headline: youWon ? "DEAD READ VICTORY" : "READ LIKE A BOOK",
        subtitle: youWon
          ? "You read their direction and finished ahead."
          : "Rival read the board better and closed out the Showdown.",
      };
    case "foldWin":
      return {
        badge: "FOLD VICTORY",
        headline: youWon ? "PRESSURE FOLD" : "FOLDED HAND",
        subtitle: youWon
          ? "You forced VEX-09 off the pot before Showdown."
          : "You laid it down and preserved your remaining stack.",
      };
    case "autoFoldTimeout":
      return {
        badge: "SHOT-CLOCK EXPIRATION",
        headline: youWon ? "SHOT-CLOCK FOLD" : "TIMED OUT",
        subtitle: youWon
          ? "Rival failed to answer your raise before the shot clock expired."
          : "Unanswered raise folded automatically at 00:00.",
      };
    case "splitPotTie":
      return {
        badge: "DEADLOCKED SHOWDOWN",
        headline: "SPLIT POT",
        subtitle: "The pot splits evenly. Net chips reflect each player’s bets and scan fees.",
      };
    default:
      return {
        badge: isSplit ? "SPLIT SHOWDOWN" : "SHOWDOWN RESULT",
        headline: youWon ? "SHOWDOWN WIN" : isSplit ? "SPLIT POT" : "OUT-TRADED",
        subtitle: youWon
          ? "Your position finished ahead at the bell."
          : "VEX-09 finished ahead at the bell.",
      };
  }
}

function formatRevealedHand(side: number, lev: number, liq: boolean): string {
  if (side === 0) return "HAND HIDDEN";
  const dir = side === 1 ? "▲ LONG" : "▼ SHORT";
  const levStr = lev > 0 ? `${lev}X` : "--";
  return liq ? `${dir} · ${levStr} · LIQ` : `${dir} · ${levStr}`;
}

export function ShowdownModal({
  table,
  settlement,
  gameMode,

  onRematch,
  onLobby,
  onLearn,
  onOpenProof,
}: ShowdownModalProps) {
  const [nextMode, onChangeMode] = useState(gameMode);
  const ghost = table.outcomeCode === "ghostPot" && table.winnerSeat === 0;
  const pres = presentOutcome(table);
  const net = table.payoutA - table.depositA;
  const split = table.outcomeCode === "splitPotTie";
  const result = split ? "split" : table.winnerSeat === 0 ? "won" : "lost";
  const art = ghost ? "crown" : result === "lost" ? "vex" : "ghost";
  const hands = [
    [
      "YOU",
      table.revealedSideA,
      table.revealedLevA,
      table.revealedLiqA,
      table.revealedPnlBpsA,
      table.payoutA,
    ],
    [
      "VEX-09",
      table.revealedSideB,
      table.revealedLevB,
      table.revealedLiqB,
      table.revealedPnlBpsB,
      table.payoutB,
    ],
  ] as const;
  return (
    <div
      data-testid="showdown-modal"
      data-via={settlement.settledVia}
      data-vault={settlement.vaultAfter}
      data-balance-a={settlement.balAAfter}
      data-balance-b={settlement.balBAfter}
      data-net={net}
      data-outcome={table.outcomeCode}
      className={`receipt ${result} ${ghost ? "jackpot" : "standard"}`}
    >
      <div className="w-full text-center space-y-3">
        {result === "won" && (
          <div className="collect" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <i key={i} style={{ left: 14 + i * 12 + "%", animationDelay: i * 55 + "ms" }}>
                ♠
              </i>
            ))}
          </div>
        )}
        <div className="win">
          <img src={`/${art}.webp`} alt="" />
          <div className="kicker">{ghost ? "♠ BLIND CALL　 /　 VEX-09 FOLDED" : pres.badge}</div>
          <h2 data-testid="showdown-headline">
            {ghost ? (
              <>
                GHOST POT <em>VICTORY</em>
              </>
            ) : (
              pres.headline
            )}
          </h2>
          {!ghost && (
            <p>
              {gameMode === "guided_ghost" && result === "lost" && table.outcomeCode === "exposedGhost"
                ? "VEX-09 stayed to showdown. Your −100% position lost. Next time press Bluff as soon as it lights up, before the final 5 seconds."
                : pres.subtitle}
            </p>
          )}
          <div className="score">
            <div>
              {ghost ? "POSITION" : "FINAL POT"}
              <strong>{ghost ? "−100%" : "$" + chips(table.pot)}</strong>
            </div>
            <div data-testid="showdown-net-pnl" className={net < 0 ? "negative" : ""}>
              {net < 0 ? "NET LOSS" : net > 0 ? "NET PROFIT" : "EVEN"}
              <strong>
                {net < 0 ? "-" : net > 0 ? "+" : ""}${chips(Math.abs(net))}
              </strong>
            </div>
          </div>
          {ghost ? (
            <p>
              {formatRevealedHand(table.revealedSideA, table.revealedLevA, true)} · $
              {chips(table.payoutA)} returned
            </p>
          ) : (
            <div className="hands">
              {hands.map(([name, side, lev, liq, pnl, payout]) => (
                <div key={name}>
                  <b>{name}</b>
                  <span>
                    {side ? formatRevealedHand(side, lev, liq) + " · " + pnl / 100 + "%" : "HAND HIDDEN"}
                  </span>
                  <span>${chips(payout)} back</span>
                </div>
              ))}
            </div>
          )}
          <p className="origin">{modeName(gameMode)} · DEMO CHIPS</p>
        </div>
        {/* NEXT HAND MODE SWITCHER */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-chassis border border-rail">
          <button
            type="button"
            data-testid="rematch-mode-live"
            aria-pressed={nextMode === "live"}
            onClick={() => onChangeMode("live")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              nextMode === "live"
                ? "bg-long-dim text-long border border-long/45"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            ● LIVE PYTH
          </button>
          <button
            type="button"
            data-testid="rematch-mode-turbo"
            aria-pressed={nextMode === "turbo"}
            onClick={() => onChangeMode("turbo")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              nextMode === "turbo"
                ? "bg-pot-dim text-pot border border-brass"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            TURBO
          </button>
          <button
            type="button"
            data-testid="rematch-mode-guided"
            aria-pressed={nextMode === "guided_ghost"}
            onClick={() => onChangeMode("guided_ghost")}
            className={`py-1.5 rounded font-mono text-[10px] font-bold cursor-pointer transition ${
              nextMode === "guided_ghost"
                ? "bg-short-dim text-danger border border-danger/60"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            GHOST DEMO
          </button>
        </div>

        <div className="flex gap-2">
          {ghost && <Receipt mode={gameMode} table={table} settlement={settlement} />}
          <button
            type="button"
            data-testid="rematch-btn"
            onClick={() => onRematch(nextMode)}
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

        <nav className="afterHand">
          <button data-testid="return-lobby" onClick={onLobby}>
            ← Return to lobby
          </button>
          <button onClick={onLearn}>How to play</button>
          {settlement.l1Signature && (
            <a
              href={`https://solscan.io/tx/${settlement.l1Signature}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
              data-testid="solscan-settlement-link"
              className="inline-block text-xs font-mono text-pot hover:underline"
            >
              Settlement ↗
            </a>
          )}
        </nav>
      </div>
    </div>
  );
}
