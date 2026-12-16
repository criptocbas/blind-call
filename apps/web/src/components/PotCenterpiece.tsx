interface ChipFlight {
  id: number;
  from: "you" | "rival";
  amountChips: number;
}

interface PotCenterpieceProps {
  potChips: number;
  potAnimKey: number;
  flights: ChipFlight[];
}

/**
 * High-weight central brass pot pill with stacked casino chip icon
 * and animated gold chip tokens flying in from either player during betting.
 */
export function PotCenterpiece({ potChips, potAnimKey, flights }: PotCenterpieceProps) {
  return (
    <div className="relative flex items-center justify-center">
      {/* Animated flying chip tokens */}
      {flights.map((f) => (
        <div
          key={f.id}
          className={`pointer-events-none absolute left-1/2 z-30 flex items-center gap-1 px-2 py-0.5 rounded-full bg-pot border border-pot-bright text-void font-mono text-[11px] font-extrabold shadow-[0_0_16px_rgba(229,184,75,0.65)] ${
            f.from === "you" ? "animate-chip-from-you" : "animate-chip-from-rival"
          }`}
        >
          +${f.amountChips}
        </div>
      ))}

      <div
        key={potAnimKey}
        className="px-4 sm:px-5 py-1.5 rounded-full bg-gradient-to-b from-pot-dim/95 to-[#1A1508] border border-brass flex items-center gap-2.5 shadow-[0_0_28px_rgba(229,184,75,0.22)] animate-pot-pop"
      >
        <div className="clay" aria-hidden="true">
          {Array.from({ length: Math.min(9, Math.ceil(potChips / 10)) }, (_, i) => (
            <i key={i} style={{ bottom: i * 3 }} />
          ))}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[10px] font-mono font-bold tracking-widest text-pot/80 uppercase">
            POT
          </span>
          <span
            className="font-display text-2xl sm:text-3xl font-extrabold text-pot-bright tabular-nums-strict leading-none"
            data-testid="pot-amount"
          >
            ${potChips}
          </span>
        </div>
      </div>
    </div>
  );
}
