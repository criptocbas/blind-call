import type { GuidedGhostState } from "@blind-call/sdk";

interface Input {
  guided?: GuidedGhostState | null;
  locked?: boolean;
  busy?: boolean;
  canRaise?: boolean;
  delayed?: boolean | null;
}

export function guidance({ guided, locked, busy, canRaise, delayed }: Input) {
  if (delayed) return ["Table delayed", "Wait for a confirmed update.", "Waiting for table"];
  if (guided?.stage === "awaiting_fold")
    return ["Bluff committed", "VEX-09 must match your bet or fold.", "Bet in · Waiting for VEX-09"];
  if (busy) return ["Sending your move", "Keep this tab open for confirmation.", "Confirming…"];
  if (locked)
    return [
      "Bluff window closed",
      "Raises lock for the final 5 seconds. At showdown your position score decides the hand.",
      "Waiting for showdown",
    ];
  if (guided?.stage === "adverse_wick")
    return [
      "Watch the drop",
      "No move yet. Your LONG loses as SOL falls. Wait for liquidation.",
      "Wait for the drop",
    ];
  if (guided?.stage === "recovery")
    return [
      "You’re a Ghost",
      "Liquidated in secret. VEX-09 can’t see it. Your bluff unlocks on the rebound.",
      "Wait for the rebound",
    ];
  if (guided?.stage === "bluff_ready" && canRaise)
    return ["Bluff now", "SOL recovered. You’re still at −100%. Raise now to make VEX-09 fold.", "Bluff"];
  return [
    "Wait for the table",
    "The bluff needs a confirmed rebound and an open betting window.",
    "Bluff locked",
  ];
}
