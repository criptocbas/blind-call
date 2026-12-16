use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::HandStarted;
use crate::state::{Phase, PriceFeed, SeatSecret, Table};
use crate::utils::{compute_liq_price_e8, mark_seat, resolve_authoritative_price};

/// Permissionless / Hydra-crankable tick inside the TEE.
/// - Strictly separates LIVE Pyth mode (rejects `turbo_price_e8`) from TURBO REPLAY mode
///   (requires authorized seat signer or authority to push replay prices).
/// - In `Sealing`, auto-seals any AFK player once `now_ms >= phase_ends_at_ms` (default: LONG 250x).
/// - In `Street1`/`Street2` (while `now_ms < phase_ends_at_ms`), marks both private `SeatSecret`s
///   (triggering Silent In-TEE Liquidations) and advances `Street1 -> Street2` at 15s elapsed.
#[derive(Accounts)]
pub struct TickMarket<'info> {
    /// Optional signer required ONLY when pushing a `turbo_price_e8` on a Turbo Replay table
    pub signer: Option<Signer<'info>>,

    #[account(mut)]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_A]],
        bump = seat_secret_a.bump,
    )]
    pub seat_secret_a: Account<'info, SeatSecret>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_B]],
        bump = seat_secret_b.bump,
    )]
    pub seat_secret_b: Account<'info, SeatSecret>,

    #[account(
        mut,
        seeds = [PRICE_FEED_SEED, table.key().as_ref()],
        bump = price_feed.bump,
    )]
    pub price_feed: Account<'info, PriceFeed>,

    /// CHECK: Authoritative MagicBlock Pyth Lazer SOL/USD feed PDA (`ENYwebB...`) — mandatory in LIVE mode
    pub pyth_oracle: Option<UncheckedAccount<'info>>,
}

pub fn handle_tick_market(ctx: Context<TickMarket>, turbo_price_e8: Option<i64>) -> Result<()> {
    let clock = Clock::get()?;
    let now_secs = clock.unix_timestamp;
    let now_ms = now_secs.saturating_mul(1_000);
    let now_slot = clock.slot;

    let table = &mut ctx.accounts.table;
    let feed = &mut ctx.accounts.price_feed;

    // Strict separation: reject Turbo price injection on LIVE tables!
    if let Some(p) = turbo_price_e8 {
        require!(
            table.is_turbo_replay,
            BlindCallError::TurboPriceNotAllowedInLiveMode
        );
        let pusher = ctx
            .accounts
            .signer
            .as_ref()
            .ok_or(BlindCallError::UnauthorizedTurboPusher)?;
        table
            .seat_idx_for_signer(&pusher.key())
            .map_err(|_| BlindCallError::UnauthorizedTurboPusher)?;
        require!(p > 0, BlindCallError::InvalidPrice);
        feed.price_e8 = p;
        feed.publish_time_ms = now_ms;
    }

    let pyth_info = ctx.accounts.pyth_oracle.as_ref().map(|a| a.to_account_info());
    let current_price = resolve_authoritative_price(
        table.is_turbo_replay,
        feed,
        pyth_info.as_ref(),
        now_secs,
    )?;

    if !table.is_turbo_replay {
        feed.price_e8 = current_price;
        feed.publish_time_ms = now_ms;
    }

    let seat_a = &mut ctx.accounts.seat_secret_a;
    let seat_b = &mut ctx.accounts.seat_secret_b;

    // Handle 5s Sealing timeout -> auto-seal unsealed seat(s) to default LONG 250x
    if table.phase == Phase::Sealing && now_ms >= table.phase_ends_at_ms {
        if !seat_a.sealed {
            seat_a.sealed = true;
            seat_a.side = SIDE_LONG;
            seat_a.leverage = LEVERAGE_SPICY;
            table.a_sealed = true;
        }
        if !seat_b.sealed {
            seat_b.sealed = true;
            seat_b.side = SIDE_LONG;
            seat_b.leverage = LEVERAGE_SPICY;
            table.b_sealed = true;
        }
        table.start_price_e8 = current_price;
        table.last_price_e8 = current_price;
        table.last_tick_at_ms = now_ms;
        table.phase = Phase::Street1;
        table.hand_started_at_ms = now_ms;
        table.phase_ends_at_ms = now_ms.saturating_add(HAND_DURATION_MS);

        emit!(HandStarted {
            table: table.key(),
            start_price_e8: current_price,
            hand_started_at_ms: now_ms,
            phase_ends_at_ms: table.phase_ends_at_ms,
        });
    }

    if table.phase != Phase::Street1 && table.phase != Phase::Street2 {
        return Ok(());
    }

    // Stop mutating active hand PnL once the 30s clock has expired — `showdown` owns finalization!
    require!(now_ms < table.phase_ends_at_ms, BlindCallError::HandExpired);

    // Lazily lock shared `table.start_price_e8` & exact initial `liq_price_e8` on both seats
    for seat in [&mut *seat_a, &mut *seat_b] {
        if seat.sealed && seat.entry_price_e8 == 0 && table.start_price_e8 > 0 {
            seat.entry_price_e8 = table.start_price_e8;
            seat.liq_price_e8 =
                compute_liq_price_e8(table.start_price_e8, seat.side, seat.leverage, 0)?;
        }
    }

    table.last_price_e8 = current_price;
    table.last_tick_at_ms = now_ms;

    // Mark both private positions — Silent In-TEE Liquidations happen ONLY inside SeatSecret!
    mark_seat(seat_a, current_price, now_ms, now_slot)?;
    mark_seat(seat_b, current_price, now_ms, now_slot)?;

    // Advance Street1 -> Street2 (River) at 15s elapsed
    if table.phase == Phase::Street1
        && now_ms.saturating_sub(table.hand_started_at_ms) >= STREET2_OFFSET_MS
    {
        table.phase = Phase::Street2;
    }

    Ok(())
}
