import { expect, test } from "bun:test";
import type { GameplayStateSnapshot } from "@blind-call/sdk";
import { createHandFrames } from "../src/handFrames";

function frame(sequence: number, slot: number, isSynchronized = true) {
  return {
    stage: "live", telemetry: { lastSyncSlot: slot }, market: { sequence },
    position: { isSynchronized },
    chartTicks: Array.from({length: sequence}, (_, i) => ({ sequence: i + 1 })),
  } as GameplayStateSnapshot;
}

test("neither stale nor mismatched points return with the next tick", () => {
  const accept = createHandFrames();
  expect(accept(frame(1, 10))).toBeTruthy();
  expect(accept(frame(2, 9))).toBeNull();
  expect(accept(frame(3, 11, false))).toBeNull();
  expect(accept(frame(4, 12))?.chartTicks.map(t => t.sequence)).toEqual([1, 4]);
});

test("coherent same-price retry and new hand have independent histories", () => {
  const accept = createHandFrames();
  expect(accept(frame(1, 20, false))).toBeNull();
  expect(accept(frame(1, 21))?.chartTicks).toHaveLength(1);
  expect(createHandFrames()(frame(1, 1))).toBeTruthy();
});
