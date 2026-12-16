import type { BotActivity } from "@blind-call/sdk";
import { HoleCardPair } from "./HoleCardPair";

interface OpponentSeatRailProps {
  sealed: boolean;
  scannedSide: number | null;
  scanAnimKey: number;
  stackChips: number;
  lastActivity: BotActivity | null;
  activityKey: number;
  isGuidedDemo: boolean;
  facingRaiseChips: number;
}

/**
 * Prominent Backroom Terminal opponent rail with custom geometric rival avatar,
 * two-card HoleCardPair (with selective Scan disclosure), animated action badge,
 * and tabular live stack.
 */
export function OpponentSeatRail({
  sealed,
  scannedSide,
  scanAnimKey,
  stackChips,
  lastActivity,
  activityKey,
  isGuidedDemo,
  facingRaiseChips,
}: OpponentSeatRailProps) {
  const pillStyle = (() => {
    if (!lastActivity) return "bg-chassis border-steel text-ink-secondary";
    switch (lastActivity.kind) {
      case "raise":
        return "bg-pot-dim border-pot text-pot-bright shadow-[0_0_16px_rgba(229,184,75,0.28)]";
      case "scan":
        return "bg-short-dim border-danger text-danger shadow-[0_0_16px_rgba(255,30,56,0.3)]";
      case "fold":
        return "bg-long-dim border-long text-long";
      case "call":
        return "bg-obsidian-elevated border-brass text-pot";
      case "flip":
        return "bg-tee-dim border-tee text-tee";
      default:
        return "bg-chassis border-rail text-ink-secondary";
    }
  })();

  const ringColor =
    facingRaiseChips > 0
      ? "border-pot shadow-[0_0_14px_rgba(229,184,75,0.35)]"
      : lastActivity?.kind === "scan"
        ? "border-danger shadow-[0_0_14px_rgba(255,30,56,0.35)]"
        : sealed
          ? "border-tee/60"
          : "border-steel";

  return (
    <section
      aria-label="Opponent Seat"
      className="flex items-center justify-between gap-2 sm:gap-4 bg-obsidian/90 border border-rail rounded-xl px-3 py-2 sm:px-4 sm:py-2.5 shadow-lg"
    >
      {/* Left: Avatar + Name + Animated Action Badge */}
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        <div
          className={`relative shrink-0 w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-chassis border-2 flex items-center justify-center transition-all ${ringColor}`}
        >
          <RivalAvatarSvg />
          <span
            className={`absolute -bottom-1 -right-1 w-3 h-3 rounded-full border-2 border-obsidian ${
              sealed ? "bg-long" : "bg-pot animate-pulse"
            }`}
          />
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-display text-base sm:text-lg font-extrabold tracking-wider uppercase text-ink-primary leading-none">
              VEX-09
            </span>
            <span className="px-1.5 py-0.5 rounded bg-tee-dim/80 border border-tee/30 font-mono text-[9px] font-bold text-tee uppercase leading-none">
              {isGuidedDemo ? "DEMO RIVAL" : "TDX BOT"}
            </span>
          </div>

          <div
            key={activityKey}
            data-testid="opponent-action-pill"
            className={`mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-wide max-w-[190px] sm:max-w-none truncate transition-all ${pillStyle}`}
          >
            <span className="truncate">
              {lastActivity?.action ?? (sealed ? "HAND LOCKED IN TDX" : "SEATING...")}
            </span>
          </div>
        </div>
      </div>

      {/* Center: Two Physical Opponent Hole Cards (Direction + Leverage) */}
      <div className="shrink-0">
        <HoleCardPair
          variant="opponent"
          sealed={sealed}
          side={0}
          leverage={0}
          scannedSide={scannedSide}
          scanAnimKey={scanAnimKey}
          compact
        />
      </div>

      {/* Right: Opponent Visible Stack */}
      <div className="text-right font-mono tabular-nums-strict shrink-0">
        <div className="text-[9px] sm:text-[10px] text-ink-muted uppercase tracking-wider">
          RIVAL STACK
        </div>
        <div
          data-testid="opponent-stack"
          className="text-sm sm:text-lg font-bold text-ink-primary flex items-center justify-end gap-1"
        >
          <span className="inline-block w-2 h-2 rounded-full bg-pot/80" />
          ${stackChips}
        </div>
      </div>
    </section>
  );
}

function RivalAvatarSvg() {
  return (
    <svg className="w-7 h-7 sm:w-8 sm:h-8" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      {/* Hooded quant silhouette */}
      <path
        d="M18 4L29 12V24L18 32L7 24V12L18 4Z"
        fill="#111619"
        stroke="#2A3633"
        strokeWidth="1.4"
      />
      <path
        d="M11 16L18 11L25 16L23 24H13L11 16Z"
        fill="#0A222E"
        stroke="#64D2FF"
        strokeWidth="1.2"
      />
      {/* Glowing visor eyes */}
      <path d="M13.5 17.5H16.8" stroke="#64D2FF" strokeWidth="2" strokeLinecap="round" />
      <path d="M19.2 17.5H22.5" stroke="#64D2FF" strokeWidth="2" strokeLinecap="round" />
      <path d="M15 22.5H21" stroke="#E5B84B" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
