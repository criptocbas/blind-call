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
        <ChipStackSvg />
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

function ChipStackSvg() {
  return (
    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <ellipse cx="12" cy="17" rx="8" ry="3.2" fill="#8C6F2E" stroke="#E5B84B" strokeWidth="1.2" />
      <ellipse cx="12" cy="13" rx="8" ry="3.2" fill="#B58E36" stroke="#F8D982" strokeWidth="1.2" />
      <ellipse cx="12" cy="9" rx="8" ry="3.2" fill="#E5B84B" stroke="#F8D982" strokeWidth="1.3" />
      <ellipse cx="12" cy="9" rx="4.2" ry="1.5" stroke="#2B220E" strokeWidth="1.1" />
    </svg>
  );
}
