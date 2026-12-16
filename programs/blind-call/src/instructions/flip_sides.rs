use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{Phase, PriceFeed, SeatSecret, Table};
use crate::utils::{
    compute_leg_pnl_bps, compute_liq_price_e8, mark_seat, resolve_authoritative_price,
};

/// Instant 14ms Flip Sides (1x per hand).
/// - Forbidden for silently liquidated Ghost hands (must bluff a fold instead!).
/// - Crystallizes current leg PnL into `realized_pnl_bps`, reverses `side`, updates
///   `entry_price_e8` & exact cumulative `liq_price_e8`.
/// - If executed within `3_000ms` of being Scanned, flags `counter_flipped = true`
///   (turning opponent's paid `ScanIntel` into a stale trap!).
#[derive(Accounts)]
pub struct FlipSides<'info> {
    pub signer: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::Street1 || table.phase == Phase::Street2 @ BlindCallError::InvalidPhase,
    )]
    pub table: Box<Account<'info, Table>>,

    #[account(
        mut,
        constraint = seat_secret.table == table.key(),
    )]
    pub seat_secret: Box<Account<'info, SeatSecret>>,

    /// Non-flipping opponent seat: atomically marked at the same `current_price`
    /// whenever `table.last_price_e8` advances, eliminating any single-slot
    /// shared-table vs. private-seat mark discrepancy!
    #[account(
        mut,
        constraint = other_seat_secret.table == table.key(),
        constraint = other_seat_secret.seat_idx != seat_secret.seat_idx @ BlindCallError::InvalidOpponent,
    )]
    pub other_seat_secret: Box<Account<'info, SeatSecret>>,

    #[account(
        seeds = [PRICE_FEED_SEED, table.key().as_ref()],
        bump = price_feed.bump,
    )]
    pub price_feed: Account<'info, PriceFeed>,

    /// CHECK: Optional live MagicBlock Pyth Lazer SOL/USD feed PDA (`ENYwebB...`)
    pub pyth_oracle: Option<UncheckedAccount<'info>>,
}

pub fn handle_flip_sides(ctx: Context<FlipSides>) -> Result<()> {
    let clock = Clock::get()?;
    let now_secs = clock.unix_timestamp;
    let now_ms = now_secs.saturating_mul(1_000);
    let now_slot = clock.slot;

    let table = &mut ctx.accounts.table;
    require!(now_ms < table.phase_ends_at_ms, BlindCallError::HandExpired);

    let seat_idx = table.seat_idx_for_signer(&ctx.accounts.signer.key())?;
    let seat = &mut ctx.accounts.seat_secret;
    let other_seat = &mut ctx.accounts.other_seat_secret;

    require_eq!(seat.seat_idx, seat_idx, BlindCallError::UnauthorizedSigner);
    require_neq!(other_seat.seat_idx, seat_idx, BlindCallError::InvalidOpponent);
    require!(!seat.flip_used, BlindCallError::FlipAlreadyUsed);

    let pyth_info = ctx.accounts.pyth_oracle.as_ref().map(|a| a.to_account_info());
    let current_price = resolve_authoritative_price(
        table.is_turbo_replay,
        &ctx.accounts.price_feed,
        pyth_info.as_ref(),
        now_secs,
    )?;

    // Ensure shared entry & initial liq prices are locked on BOTH seats before marking!
    for s in [&mut **seat, &mut **other_seat] {
        if s.sealed && s.entry_price_e8 == 0 && table.start_price_e8 > 0 {
            s.entry_price_e8 = table.start_price_e8;
            s.liq_price_e8 = compute_liq_price_e8(table.start_price_e8, s.side, s.leverage, 0)?;
        }
    }

    // Mark flipping seat at current tick BEFORE flipping (GhostCannotFlip check)
    mark_seat(seat, current_price, now_ms, now_slot)?;
    require!(!seat.liquidated, BlindCallError::GhostCannotFlip);

    // Crystallize pre-flip leg PnL into realized_pnl_bps
    let leg_pnl = compute_leg_pnl_bps(seat.entry_price_e8, current_price, seat.side, seat.leverage)?;
    seat.realized_pnl_bps = seat.realized_pnl_bps.saturating_add(leg_pnl);
    seat.marked_pnl_bps = seat.realized_pnl_bps;

    // Reverse direction & recompute cumulative liquidation price
    seat.side = -seat.side;
    seat.entry_price_e8 = current_price;
    seat.liq_price_e8 = compute_liq_price_e8(
        current_price,
        seat.side,
        seat.leverage,
        seat.realized_pnl_bps,
    )?;
    seat.flip_used = true;

    // Check 3-second Counter-Scan Trap window!
    let scanned_at = table.scanned_at_ms(seat_idx);
    if scanned_at > 0 && now_ms.saturating_sub(scanned_at) <= COUNTER_FLIP_WINDOW_MS {
        seat.counter_flipped = true;
    }

    // Atomically mark the non-flipping seat at the exact same `current_price` & `now_slot`
    // so BOTH seats remain strictly synchronized with `table.last_price_e8`!
    mark_seat(other_seat, current_price, now_ms, now_slot)?;

    table.last_price_e8 = current_price;
    table.last_tick_at_ms = now_ms;
    Ok(())
}
