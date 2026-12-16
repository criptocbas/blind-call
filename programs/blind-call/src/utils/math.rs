use anchor_lang::prelude::*;
use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{OutcomeCode, SeatSecret, Table};

pub fn validate_side(side: i8) -> Result<()> {
    require!(
        side == SIDE_LONG || side == SIDE_SHORT,
        BlindCallError::InvalidSide
    );
    Ok(())
}

pub fn validate_leverage(leverage: u16) -> Result<()> {
    require!(
        leverage == LEVERAGE_SAFE || leverage == LEVERAGE_SPICY || leverage == LEVERAGE_DEGEN,
        BlindCallError::InvalidLeverage
    );
    Ok(())
}

/// Exact fixed-point leveraged PnL in basis points (10_000 = +100.00%).
///
/// CRITICAL: Multiplies `(delta * 10_000 * side * leverage)` in `i128` BEFORE dividing
/// by `entry_price_e8` so sub-basis-point moves at 1000x (e.g., -0.095% -> -9_500 bps)
/// never suffer premature integer truncation.
pub fn compute_leg_pnl_bps(
    entry_price_e8: i64,
    current_price_e8: i64,
    side: i8,
    leverage: u16,
) -> Result<i64> {
    require!(entry_price_e8 > 0 && current_price_e8 > 0, BlindCallError::InvalidPrice);
    validate_side(side)?;
    validate_leverage(leverage)?;

    let delta: i128 = (current_price_e8 as i128)
        .checked_sub(entry_price_e8 as i128)
        .ok_or(BlindCallError::MathOverflow)?;
    let numerator: i128 = delta
        .checked_mul(BPS_SCALE as i128)
        .ok_or(BlindCallError::MathOverflow)?
        .checked_mul(side as i128)
        .ok_or(BlindCallError::MathOverflow)?
        .checked_mul(leverage as i128)
        .ok_or(BlindCallError::MathOverflow)?;
    let pnl_bps: i128 = numerator
        .checked_div(entry_price_e8 as i128)
        .ok_or(BlindCallError::MathOverflow)?;

    Ok(pnl_bps.clamp(i64::MIN as i128, i64::MAX as i128) as i64)
}

/// Exact liquidation price given cumulative `realized_pnl_bps` headroom.
/// Liquidates when `realized_pnl_bps + leg_pnl_bps <= -9_500`.
pub fn compute_liq_price_e8(
    entry_price_e8: i64,
    side: i8,
    leverage: u16,
    realized_pnl_bps: i64,
) -> Result<i64> {
    require!(entry_price_e8 > 0, BlindCallError::InvalidPrice);
    validate_side(side)?;
    validate_leverage(leverage)?;

    let headroom_bps: i128 = ((-LIQ_THRESHOLD_BPS) as i128)
        .saturating_add(realized_pnl_bps as i128)
        .max(0);
    let denom: i128 = (BPS_SCALE as i128)
        .checked_mul(leverage as i128)
        .ok_or(BlindCallError::MathOverflow)?;
    let delta_price: i128 = (entry_price_e8 as i128)
        .checked_mul(headroom_bps)
        .ok_or(BlindCallError::MathOverflow)?
        .checked_div(denom)
        .ok_or(BlindCallError::MathOverflow)?;

    let liq = if side == SIDE_LONG {
        (entry_price_e8 as i128).saturating_sub(delta_price)
    } else {
        (entry_price_e8 as i128).saturating_add(delta_price)
    };
    Ok(liq.max(1) as i64)
}

/// Marks a single private `SeatSecret` against `current_price_e8`.
/// Triggers irreversible Silent In-TEE Liquidation (Ghost State) if `total_pnl_bps <= -9_500`.
/// Records both `now_ms` (1s Clock::unix_timestamp) and `now_slot` (~10ms ER slot resolution)
/// for deterministic double-liquidation tie-breaking.
pub fn mark_seat(
    seat: &mut SeatSecret,
    current_price_e8: i64,
    now_ms: i64,
    now_slot: u64,
) -> Result<()> {
    if !seat.sealed || seat.liquidated || seat.entry_price_e8 <= 0 {
        return Ok(());
    }
    let leg_pnl = compute_leg_pnl_bps(seat.entry_price_e8, current_price_e8, seat.side, seat.leverage)?;
    let total_pnl = seat.realized_pnl_bps.saturating_add(leg_pnl);

    if total_pnl <= LIQ_THRESHOLD_BPS {
        seat.liquidated = true;
        seat.marked_pnl_bps = LIQUIDATED_PNL_BPS;
        seat.liquidated_at_ms = now_ms;
        seat.liquidated_at_slot = now_slot;
    } else {
        seat.marked_pnl_bps = total_pnl;
    }
    Ok(())
}

/// Applies fold/auto-fold payout math and Ghost Pot reveal logic.
pub fn resolve_fold(
    table: &mut Table,
    winner_seat_idx: u8,
    winner_secret: &SeatSecret,
    is_auto_fold_timeout: bool,
) -> Result<()> {
    let (payout_a, payout_b) = if winner_seat_idx == SEAT_A {
        (
            table
                .remaining_stack_a
                .checked_add(table.pot)
                .ok_or(BlindCallError::MathOverflow)?,
            table.remaining_stack_b,
        )
    } else {
        (
            table.remaining_stack_a,
            table
                .remaining_stack_b
                .checked_add(table.pot)
                .ok_or(BlindCallError::MathOverflow)?,
        )
    };

    table.winner_seat = winner_seat_idx;
    table.payout_a = payout_a;
    table.payout_b = payout_b;
    table.pending_raise = 0;
    table.raiser_seat = SEAT_NONE;

    if winner_secret.liquidated {
        table.outcome_code = OutcomeCode::GhostPot;
        // Reveal the Ghost winner's liquidated stats for the viral Showdown Card!
        if winner_seat_idx == SEAT_A {
            table.revealed_side_a = winner_secret.side;
            table.revealed_lev_a = winner_secret.leverage;
            table.revealed_pnl_bps_a = winner_secret.marked_pnl_bps;
            table.revealed_liq_a = true;
        } else {
            table.revealed_side_b = winner_secret.side;
            table.revealed_lev_b = winner_secret.leverage;
            table.revealed_pnl_bps_b = winner_secret.marked_pnl_bps;
            table.revealed_liq_b = true;
        }
    } else if is_auto_fold_timeout {
        table.outcome_code = OutcomeCode::AutoFoldTimeout;
    } else {
        table.outcome_code = OutcomeCode::FoldWin;
    }

    table.assert_payout_solvency()?;
    Ok(())
}

/// Resolves 00:00 Showdown (with full reveal of both seats) and asserts exact solvency.
pub fn resolve_showdown(
    table: &mut Table,
    seat_a: &SeatSecret,
    seat_b: &SeatSecret,
) -> Result<()> {
    // Reveal both seats into Table for Showdown UI & Showdown Receipt Card
    table.revealed_side_a = seat_a.side;
    table.revealed_lev_a = seat_a.leverage;
    table.revealed_pnl_bps_a = seat_a.marked_pnl_bps;
    table.revealed_liq_a = seat_a.liquidated;

    table.revealed_side_b = seat_b.side;
    table.revealed_lev_b = seat_b.leverage;
    table.revealed_pnl_bps_b = seat_b.marked_pnl_bps;
    table.revealed_liq_b = seat_b.liquidated;

    let (winner_seat, outcome_code) = match (seat_a.liquidated, seat_b.liquidated) {
        // Stale / unstarted feed safety: split tie
        _ if table.start_price_e8 <= 0 => (SEAT_SPLIT_TIE, OutcomeCode::SplitPotTie),
        // One alive, one liquidated Ghost
        (false, true) => (SEAT_A, OutcomeCode::ExposedGhost),
        (true, false) => (SEAT_B, OutcomeCode::ExposedGhost),
        // Both liquidated Ghosts -> later survivor wins (sub-second ER slot resolution first, then unix ms)
        (true, true) => {
            if seat_a.liquidated_at_slot > seat_b.liquidated_at_slot {
                (SEAT_A, OutcomeCode::ExposedGhost)
            } else if seat_b.liquidated_at_slot > seat_a.liquidated_at_slot {
                (SEAT_B, OutcomeCode::ExposedGhost)
            } else if seat_a.liquidated_at_ms > seat_b.liquidated_at_ms {
                (SEAT_A, OutcomeCode::ExposedGhost)
            } else if seat_b.liquidated_at_ms > seat_a.liquidated_at_ms {
                (SEAT_B, OutcomeCode::ExposedGhost)
            } else {
                (SEAT_SPLIT_TIE, OutcomeCode::SplitPotTie)
            }
        }
        // Both alive -> higher marked PnL wins
        (false, false) => {
            if seat_a.marked_pnl_bps > seat_b.marked_pnl_bps {
                let code = if seat_a.counter_flipped {
                    OutcomeCode::CounterFlipTrap
                } else if table.a_scanned_b_at_ms > 0 && !seat_b.counter_flipped {
                    OutcomeCode::DeadReadScan
                } else {
                    OutcomeCode::StandardPnlWin
                };
                (SEAT_A, code)
            } else if seat_b.marked_pnl_bps > seat_a.marked_pnl_bps {
                let code = if seat_b.counter_flipped {
                    OutcomeCode::CounterFlipTrap
                } else if table.b_scanned_a_at_ms > 0 && !seat_a.counter_flipped {
                    OutcomeCode::DeadReadScan
                } else {
                    OutcomeCode::StandardPnlWin
                };
                (SEAT_B, code)
            } else {
                (SEAT_SPLIT_TIE, OutcomeCode::SplitPotTie)
            }
        }
    };

    let (payout_a, payout_b) = match winner_seat {
        SEAT_A => (
            table
                .remaining_stack_a
                .checked_add(table.pot)
                .ok_or(BlindCallError::MathOverflow)?,
            table.remaining_stack_b,
        ),
        SEAT_B => (
            table.remaining_stack_a,
            table
                .remaining_stack_b
                .checked_add(table.pot)
                .ok_or(BlindCallError::MathOverflow)?,
        ),
        _ => {
            let half_a = table.pot / 2;
            let half_b = table.pot - half_a;
            (
                table
                    .remaining_stack_a
                    .checked_add(half_a)
                    .ok_or(BlindCallError::MathOverflow)?,
                table
                    .remaining_stack_b
                    .checked_add(half_b)
                    .ok_or(BlindCallError::MathOverflow)?,
            )
        }
    };

    table.winner_seat = winner_seat;
    table.outcome_code = outcome_code;
    table.payout_a = payout_a;
    table.payout_b = payout_b;
    table.assert_payout_solvency()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sub_bps_precision_at_1000x() {
        // SOL at $100.00000000 -> -0.095% = $99.90500000
        let entry = 100_00000000i64;
        let current = 99_90500000i64;
        let pnl = compute_leg_pnl_bps(entry, current, SIDE_LONG, LEVERAGE_DEGEN).unwrap();
        assert_eq!(pnl, -9_500, "Exact -0.095% move at 1000x MUST equal -9_500 bps");

        // -0.001% move at 1000x -> -100 bps (-1.00%)
        let tiny = 99_99900000i64;
        let tiny_pnl = compute_leg_pnl_bps(entry, tiny, SIDE_LONG, LEVERAGE_DEGEN).unwrap();
        assert_eq!(tiny_pnl, -100);
    }

    #[test]
    fn test_liq_price_and_post_flip_headroom() {
        let entry = 100_00000000i64;
        // 1000x Long with 0 realized PnL -> liq at $99.90500000
        let liq_long = compute_liq_price_e8(entry, SIDE_LONG, LEVERAGE_DEGEN, 0).unwrap();
        assert_eq!(liq_long, 99_90500000);

        // After flipping with +2_500 bps (+25%) locked profit, headroom is 12_000 bps -> 0.12% on 1000x
        let liq_short_after_gain =
            compute_liq_price_e8(entry, SIDE_SHORT, LEVERAGE_DEGEN, 2_500).unwrap();
        assert_eq!(liq_short_after_gain, 100_12000000);

        // After flipping with -4_500 bps (-45%) locked loss, headroom is 5_000 bps -> 0.05% on 1000x
        let liq_short_after_loss =
            compute_liq_price_e8(entry, SIDE_SHORT, LEVERAGE_DEGEN, -4_500).unwrap();
        assert_eq!(liq_short_after_loss, 100_05000000);
    }

    #[test]
    fn test_exact_liquidation_boundaries_all_three_leverages() {
        let entry = 100_00000000i64;
        // 50x: -1.90% ($98.10) liquidates; -1.8999% ($98.1001) survives
        assert_eq!(compute_leg_pnl_bps(entry, 98_10000000, SIDE_LONG, LEVERAGE_SAFE).unwrap(), -9_500);
        assert!(compute_leg_pnl_bps(entry, 98_10010000, SIDE_LONG, LEVERAGE_SAFE).unwrap() > -9_500);

        // 250x: -0.38% ($99.62) liquidates; -0.3799% ($99.6201) survives
        assert_eq!(compute_leg_pnl_bps(entry, 99_62000000, SIDE_LONG, LEVERAGE_SPICY).unwrap(), -9_500);
        assert!(compute_leg_pnl_bps(entry, 99_62010000, SIDE_LONG, LEVERAGE_SPICY).unwrap() > -9_500);

        // 1000x: -0.095% ($99.905) liquidates; -0.0949% ($99.9051) survives
        assert_eq!(compute_leg_pnl_bps(entry, 99_90500000, SIDE_LONG, LEVERAGE_DEGEN).unwrap(), -9_500);
        assert!(compute_leg_pnl_bps(entry, 99_90510000, SIDE_LONG, LEVERAGE_DEGEN).unwrap() > -9_500);
    }

    #[test]
    fn test_silent_liquidation_is_irreversible() {
        let mut seat = SeatSecret {
            table: Pubkey::default(),
            seat_idx: SEAT_B,
            authority: Pubkey::default(),
            approved_signer: Pubkey::default(),
            sealed: true,
            side: SIDE_LONG,
            leverage: LEVERAGE_DEGEN,
            entry_price_e8: 100_00000000,
            liq_price_e8: 99_90500000,
            realized_pnl_bps: 0,
            marked_pnl_bps: 0,
            flip_used: false,
            counter_flipped: false,
            liquidated: false,
            liquidated_at_ms: 0,
            liquidated_at_slot: 0,
            bump: 255,
        };

        // Wick hits -0.095% -> silently liquidates
        mark_seat(&mut seat, 99_90500000, 10_000, 500).unwrap();
        assert!(seat.liquidated);
        assert_eq!(seat.marked_pnl_bps, -10_000);
        assert_eq!(seat.liquidated_at_ms, 10_000);
        assert_eq!(seat.liquidated_at_slot, 500);

        // SOL violently pumps +2% -> Ghost stays liquidated!
        mark_seat(&mut seat, 102_00000000, 15_000, 900).unwrap();
        assert!(seat.liquidated);
        assert_eq!(seat.marked_pnl_bps, -10_000);
        assert_eq!(seat.liquidated_at_slot, 500);
    }
}
