import type { GameplayStateSnapshot } from "@blind-call/sdk";

// A delayed RPC can arrive after a newer action. A rejected point can also
// travel in the SDK's rolling history for the rest of the hand.
export function createHandFrames() {
  let slot = -1;
  const rejected = new Set<number>();
  return (next: GameplayStateSnapshot): GameplayStateSnapshot | null => {
    if (next.stage !== "live" && next.stage !== "sealing") return next;
    const incoming = next.telemetry.lastSyncSlot ?? 0;
    const sequence = next.market?.sequence;
    if (incoming < slot || (next.stage === "live" && !next.position?.isSynchronized)) {
      if (sequence) rejected.add(sequence);
      return null;
    }
    slot = incoming;
    // A subsequent coherent read at the same price can reuse the sequence.
    if (sequence) rejected.delete(sequence);
    if (!rejected.size) return next;
    return { ...next, chartTicks: next.chartTicks.filter(t => !rejected.has(t.sequence)) };
  };
}
