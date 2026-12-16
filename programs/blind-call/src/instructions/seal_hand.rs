use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::HandStarted;
use crate::state::{Phase, PriceFeed, SeatSecret, Table};
use crate::utils::{
    compute_liq_price_e8, resolve_authoritative_price, validate_leverage, validate_side,
};

#[derive(Accounts)]
pub struct SealHand<'info> {
    pub signer: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::Sealing @ BlindCallError::InvalidPhase,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        constraint = seat_secret.table == table.key(),
    )]
    pub seat_secret: Account<'info, SeatSecret>,

    #[account(
        seeds = [PRICE_FEED_SEED, table.key().as_ref()],
        bump = price_feed.bump,
    )]
    pub price_feed: Account<'info, PriceFeed>,

    /// CHECK: Optional live MagicBlock Pyth Lazer SOL/USD feed PDA (`ENYwebB...`)
    pub pyth_oracle: Option<UncheckedAccount<'info>>,
}

pub fn handle_seal_hand(ctx: Context<SealHand>, side: i8, leverage: u16) -> Result<()> {
    validate_side(side)?;
    validate_leverage(leverage)?;

    let table = &mut ctx.accounts.table;
    let seat_idx = table.seat_idx_for_signer(&ctx.accounts.signer.key())?;
    let seat = &mut ctx.accounts.seat_secret;

    require_eq!(seat.seat_idx, seat_idx, BlindCallError::UnauthorizedSigner);
    require!(!seat.sealed, BlindCallError::AlreadySealed);

    seat.sealed = true;
    seat.side = side;
    seat.leverage = leverage;
    seat.entry_price_e8 = 0; // Lazily locked to shared table.start_price_e8 once Street1 begins!
    seat.liq_price_e8 = 0;
    seat.realized_pnl_bps = 0;
    seat.marked_pnl_bps = 0;
    seat.flip_used = false;
    seat.counter_flipped = false;
    seat.liquidated = false;
    seat.liquidated_at_ms = 0;
    seat.liquidated_at_slot = 0;

    if seat_idx == SEAT_A {
        table.a_sealed = true;
    } else {
        table.b_sealed = true;
    }

    // Once BOTH players have sealed, capture shared `start_price_e8` and ignite the 30s clock!
    if table.a_sealed && table.b_sealed {
        let clock = Clock::get()?;
        let now_secs = clock.unix_timestamp;
        let now_ms = now_secs.saturating_mul(1_000);

        let pyth_info = ctx.accounts.pyth_oracle.as_ref().map(|a| a.to_account_info());
        let start_price = resolve_authoritative_price(
            table.is_turbo_replay,
            &ctx.accounts.price_feed,
            pyth_info.as_ref(),
            now_secs,
        )?;

        table.start_price_e8 = start_price;
        table.last_price_e8 = start_price;
        table.last_tick_at_ms = now_ms;
        table.phase = Phase::Street1;
        table.hand_started_at_ms = now_ms;
        table.phase_ends_at_ms = now_ms.saturating_add(HAND_DURATION_MS);

        // Immediately lock entry & liq price on the 2nd sealer so the first Street1 frame is synchronized!
        seat.entry_price_e8 = start_price;
        seat.liq_price_e8 = compute_liq_price_e8(start_price, seat.side, seat.leverage, 0)?;

        emit!(HandStarted {
            table: table.key(),
            start_price_e8: start_price,
            hand_started_at_ms: now_ms,
            phase_ends_at_ms: table.phase_ends_at_ms,
        });
    }

    Ok(())
}
