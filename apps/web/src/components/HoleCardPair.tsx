interface HoleCardPairProps {
  /** "player" shows both cards revealed; "opponent" keeps both sealed unless `scannedSide` is disclosed. */
  variant: "player" | "opponent";
  sealed: boolean;
  side: number; // +1 LONG, -1 SHORT, 0 unknown/unsealed
  leverage: number; // 50 | 250 | 1000 | 0 unknown
  liquidated?: boolean;
  scannedSide?: number | null; // For opponent: +1 or -1 when Scan selectively disclosed direction
  counterFlipped?: boolean;
  scanAnimKey?: number;
  compact?: boolean;
  practice?: boolean;
}

/**
 * Two physical obsidian hole cards representing Direction (Card 1) and Leverage (Card 2).
 * Supports selective disclosure (Scan reveals ONLY Card 1 with a cyan laser sweep while Card 2 stays locked),
 * Ghost State fracture overlay on silent liquidation, and crisp 3D flip transitions.
 */
export function HoleCardPair({
  variant,
  sealed,
  side,
  leverage,
  liquidated = false,
  scannedSide = null,
  counterFlipped = false,
  scanAnimKey = 0,
  compact = false,
  practice = false,
}: HoleCardPairProps) {
  const cardDims = compact
    ? "w-[82px] h-[54px] sm:w-[102px] sm:h-[60px]"
    : "w-[92px] h-[64px] sm:w-[110px] sm:h-[72px]";

  const isOpponent = variant === "opponent";
  const showDirection = isOpponent ? Boolean(scannedSide) : sealed && side !== 0;
  const effectiveSide = isOpponent ? (scannedSide ?? 0) : side;
  const showLeverage = !isOpponent && sealed && leverage > 0;
  const isLong = effectiveSide === 1;

  const levAccent =
    leverage >= 1000
      ? "border-pot/80 text-pot-bright bg-pot-dim/60"
      : leverage >= 250
        ? "border-brass/80 text-pot bg-obsidian-elevated"
        : "border-steel text-ink-primary bg-obsidian-elevated";

  return (
    <div
      className={`flex items-center gap-1.5 sm:gap-2 relative ${liquidated ? "animate-ghost-hit" : ""}`}
      data-testid={isOpponent ? "opponent-card" : "player-card"}
    >
      {/* CARD 1: DIRECTION */}
      <div
        key={isOpponent ? `opp-dir-${scannedSide ?? 0}-${scanAnimKey}` : `pl-dir-${side}`}
        data-testid={isOpponent ? "opponent-direction-card" : "player-direction-card"}
        className={`relative overflow-hidden rounded-lg border card-bevel flex flex-col items-center justify-center transition-all duration-300 ${cardDims} ${
          liquidated
            ? "border-ghost/70 bg-obsidian text-ghost saturate-[0.18]"
            : showDirection
              ? isLong
                ? "border-long/80 bg-long-dim/85 text-long animate-card-reveal"
                : "border-short/80 bg-short-dim/85 text-short animate-card-reveal"
              : "border-tee/45 bg-obsidian card-hatch text-tee"
        }`}
      >
        {/* Corner mini-index */}
        <span className="absolute top-1 left-1.5 font-mono text-[8px] sm:text-[9px] font-bold opacity-75 leading-none">
          {showDirection ? (isLong ? "▲" : "▼") : "DIR"}
        </span>
        {isOpponent && showDirection && (
          <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-tee-dim/90 border border-tee/50 text-tee font-mono text-[7px] font-bold leading-none">
            SCAN
          </span>
        )}
        {!isOpponent && counterFlipped && !liquidated && (
          <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-pot-dim border border-pot/70 text-pot font-mono text-[7px] font-bold leading-none">
            TRAP
          </span>
        )}

        {showDirection ? (
          <>
            <span
              className={`font-display font-extrabold tracking-wider leading-none whitespace-nowrap mt-2 ${
                compact ? "text-base sm:text-xl" : "text-lg sm:text-2xl"
              }`}
            >
              {isLong ? "▲ LONG" : "▼ SHORT"}
            </span>
            <span className="font-mono text-[7px] sm:text-[8px] uppercase tracking-widest opacity-70 mt-0.5">
              {liquidated ? "LIQUIDATED" : "DIRECTION"}
            </span>
          </>
        ) : (
          <>
            <LockGlyph className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-tee opacity-90" />
            <span className="font-mono text-[8px] sm:text-[9px] font-bold tracking-wider text-tee/90 mt-0.5">
              {sealed ? "SEALED" : "WAIT"}
            </span>
          </>
        )}

        {/* Cyan Scan laser sweep when opponent direction is revealed */}
        {isOpponent && showDirection && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-2 bg-gradient-to-b from-tee/0 via-tee/90 to-tee/0 shadow-[0_0_16px_#64D2FF] animate-scan-laser" />
        )}

        {/* Jagged crimson fracture crack on Silent Liquidation */}
        {liquidated && <FractureOverlay />}
      </div>

      {/* CARD 2: LEVERAGE */}
      <div
        data-testid={isOpponent ? "opponent-leverage-card" : "player-leverage-card"}
        className={`relative overflow-hidden rounded-lg border card-bevel flex flex-col items-center justify-center transition-all duration-300 ${cardDims} ${
          liquidated
            ? "border-ghost/70 bg-obsidian text-ghost saturate-[0.18]"
            : showLeverage
              ? `${levAccent} animate-card-reveal`
              : "border-tee/45 bg-obsidian card-hatch text-tee"
        }`}
      >
        <span className="absolute top-1 left-1.5 font-mono text-[8px] sm:text-[9px] font-bold opacity-70 leading-none">
          LEV
        </span>
        {isOpponent && (
          <span className="absolute top-1 right-1.5 font-mono text-[7px] text-tee/80 leading-none">
            {practice ? "?" : "TDX"}
          </span>
        )}

        {showLeverage ? (
          <>
            <span className="font-display text-xl sm:text-2xl font-extrabold tracking-wider leading-none mt-1">
              {leverage}X
            </span>
            <span className="font-mono text-[8px] uppercase tracking-widest opacity-70 mt-0.5">
              {leverage >= 1000 ? "DEGEN" : leverage >= 250 ? "BLITZ" : "TIGHT"}
            </span>
          </>
        ) : (
          <>
            <span className="font-display text-lg sm:text-xl font-extrabold tracking-wider text-tee leading-none mt-1">
              ??X
            </span>
            <span className="font-mono text-[8px] uppercase tracking-wider text-tee/75 mt-0.5">
              LOCKED
            </span>
          </>
        )}

        {liquidated && <FractureOverlay />}
      </div>

      {/* Screen-reader & E2E clean summary string */}
      <span className="sr-only">
        {isOpponent
          ? showDirection
            ? `${isLong ? "▲ LONG" : "▼ SHORT"} · ??X`
            : practice
              ? "Hidden practice cards"
              : "🔒 SEALED // TDX"
          : sealed
            ? `${isLong ? "▲ LONG" : "▼ SHORT"} · ${leverage}X`
            : "UNSEALED"}
      </span>
    </div>
  );
}

function LockGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="4" y="9" width="12" height="8" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 9V6.5a3 3 0 0 1 6 0V9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="10" cy="13" r="1.2" fill="currentColor" />
    </svg>
  );
}

function FractureOverlay() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 w-full h-full"
      viewBox="0 0 100 70"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d="M14 0 L38 24 L29 36 L58 51 L48 70"
        stroke="#FF1E38"
        strokeWidth="2.2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M38 24 L68 18 L86 34" stroke="#FF1E38" strokeWidth="1.3" strokeOpacity="0.8" fill="none" />
    </svg>
  );
}
