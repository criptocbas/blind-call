import {
  LIQ_THRESHOLD_BPS,
  LeverageTier,
  PositionSide,
  SIDE_LONG,
  SIDE_SHORT,
} from "./constants";
import type { SeatSecretState, TableState } from "./client";

const BPS_SCALE = 10_000n;
const LIQUIDATED_PNL_BPS = -10_000;

/**
 * Exact fixed-point leveraged PnL in basis points (10_000 = +100.00%).
 *
 * Parity guarantee: mirrors `programs/blind-call/src/utils/math.rs::compute_leg_pnl_bps`
 * identically using BigInt (arbitrary precision numerator before integer division
 * truncated toward zero).
 */
export function computeLegPnlBps(
  entryPriceE8: bigint | number,
  currentPriceE8: bigint | number,
  side: number,
  leverage: number
): number {
  const entry = BigInt(Math.trunc(Number(entryPriceE8)));
  const current = BigInt(Math.trunc(Number(currentPriceE8)));
  if (entry <= 0n || current <= 0n) return 0;
  if (side !== SIDE_LONG && side !== SIDE_SHORT) return 0;
  if (leverage <= 0) return 0;

  const delta = current - entry;
  const numerator = delta * BPS_SCALE * BigInt(side) * BigInt(leverage);
  const pnl = numerator / entry;
  return Number(pnl);
}

/**
 * Exact liquidation price in 1e8 units given cumulative `realizedPnlBps` headroom.
 *
 * Parity guarantee: mirrors `programs/blind-call/src/utils/math.rs::compute_liq_price_e8`
 * identically using BigInt.
 */
export function computeLiqPriceE8(
  entryPriceE8: bigint | number,
  side: number,
  leverage: number,
  realizedPnlBps = 0
): number {
  const entry = BigInt(Math.trunc(Number(entryPriceE8)));
  if (entry <= 0n) return 0;
  if (side !== SIDE_LONG && side !== SIDE_SHORT) return 0;
  if (leverage <= 0) return 0;

  const rawHeadroom = BigInt(-LIQ_THRESHOLD_BPS) + BigInt(Math.trunc(realizedPnlBps));
  const headroom = rawHeadroom > 0n ? rawHeadroom : 0n;
  const denom = BPS_SCALE * BigInt(leverage);
  const deltaPrice = (entry * headroom) / denom;

  const liq = side === SIDE_LONG ? entry - deltaPrice : entry + deltaPrice;
  return Number(liq > 1n ? liq : 1n);
}

/**
 * Signed market move in basis points relative to `entryPriceE8` and `side`
 * (+1 LONG profits when price rises, -1 SHORT profits when price falls).
 */
export function computeDirectionalMoveBps(
  entryPriceE8: number,
  currentPriceE8: number,
  side: PositionSide
): number {
  if (entryPriceE8 <= 0 || currentPriceE8 <= 0) return 0;
  return ((currentPriceE8 - entryPriceE8) / entryPriceE8) * 10_000 * side;
}

export interface PositionSyncVerification {
  effectiveEntryPriceE8: number;
  effectiveLiqPriceE8: number;
  expectedMarkedPnlBps: number;
  expectedLiquidatedAtCurrentTick: boolean;
  isSynchronized: boolean;
  mismatchReason: string | null;
}

/**
 * Verifies that a private `SeatSecretState` is strictly synchronized with the
 * authoritative `TableState.lastPriceE8` from the same TEE slot.
 *
 * Also fills `effectiveEntryPriceE8` / `effectiveLiqPriceE8` deterministically during the
 * brief window right after Street1 starts before the first `tick_market` writes lazy fields.
 */
export function verifyPositionSync(
  table: TableState,
  seat: SeatSecretState
): PositionSyncVerification {
  const effectiveEntryPriceE8 =
    seat.entryPriceE8 > 0
      ? seat.entryPriceE8
      : table.startPriceE8 > 0 && (table.phase === "street1" || table.phase === "street2")
        ? table.startPriceE8
        : 0;

  const effectiveLiqPriceE8 =
    seat.liqPriceE8 > 0
      ? seat.liqPriceE8
      : effectiveEntryPriceE8 > 0 && (seat.side === SIDE_LONG || seat.side === SIDE_SHORT) && seat.leverage > 0
        ? computeLiqPriceE8(
            effectiveEntryPriceE8,
            seat.side as PositionSide,
            seat.leverage as LeverageTier,
            seat.realizedPnlBps
          )
        : 0;

  const markPriceE8 = table.lastPriceE8;
  if (!seat.sealed || effectiveEntryPriceE8 <= 0 || markPriceE8 <= 0) {
    return {
      effectiveEntryPriceE8,
      effectiveLiqPriceE8,
      expectedMarkedPnlBps: seat.markedPnlBps,
      expectedLiquidatedAtCurrentTick: seat.liquidated,
      isSynchronized: true,
      mismatchReason: null,
    };
  }

  // Once liquidated onchain, Silent Liquidation is irreversible regardless of future price.
  if (seat.liquidated) {
    const ok = seat.markedPnlBps === LIQUIDATED_PNL_BPS;
    return {
      effectiveEntryPriceE8,
      effectiveLiqPriceE8,
      expectedMarkedPnlBps: LIQUIDATED_PNL_BPS,
      expectedLiquidatedAtCurrentTick: true,
      isSynchronized: ok,
      mismatchReason: ok
        ? null
        : `Liquidated seat markedPnlBps=${seat.markedPnlBps} expected ${LIQUIDATED_PNL_BPS}`,
    };
  }

  const legPnl = computeLegPnlBps(
    effectiveEntryPriceE8,
    markPriceE8,
    seat.side,
    seat.leverage
  );
  const totalPnl = seat.realizedPnlBps + legPnl;
  const shouldBeLiquidated = totalPnl <= LIQ_THRESHOLD_BPS;
  const expectedMarkedPnlBps = shouldBeLiquidated ? LIQUIDATED_PNL_BPS : totalPnl;

  // Before the very first tick_market runs after Street1 begins, lastPriceE8 == startPriceE8
  // so legPnl == 0 and seat.markedPnlBps == 0 -> naturally synchronized!
  if (shouldBeLiquidated && !seat.liquidated) {
    return {
      effectiveEntryPriceE8,
      effectiveLiqPriceE8,
      expectedMarkedPnlBps,
      expectedLiquidatedAtCurrentTick: true,
      isSynchronized: false,
      mismatchReason: `Authoritative price ${markPriceE8} breaches LIQ ${effectiveLiqPriceE8} (expected -10000 bps liquidated) but seat.liquidated=false`,
    };
  }

  // Allow 0 bps discrepancy: exact BigInt parity with Rust!
  if (seat.markedPnlBps !== expectedMarkedPnlBps) {
    return {
      effectiveEntryPriceE8,
      effectiveLiqPriceE8,
      expectedMarkedPnlBps,
      expectedLiquidatedAtCurrentTick: false,
      isSynchronized: false,
      mismatchReason: `Seat markedPnlBps=${seat.markedPnlBps} != expected ${expectedMarkedPnlBps} at authoritative price ${markPriceE8}`,
    };
  }

  return {
    effectiveEntryPriceE8,
    effectiveLiqPriceE8,
    expectedMarkedPnlBps,
    expectedLiquidatedAtCurrentTick: false,
    isSynchronized: true,
    mismatchReason: null,
  };
}
