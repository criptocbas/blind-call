use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::HandResolved;
use crate::state::{Phase, PriceFeed, ScanIntel, SeatSecret, Table};
use crate::utils::{
    close_permissions_and_undelegate, compute_liq_price_e8, mark_seat, resolve_fold,
    resolve_showdown, resolve_showdown_price, ErCleanupAccounts,
};

/// Permissionless 00:00 Showdown & Settlement Trigger.
/// - Handles Unanswered Raise -> Auto-Fold Timeout (or GhostPot if raiser liquidated!)
/// - Handles normal 00:00 Showdown (marking both seats at final price, revealing both into `Table`)
/// - Explicit live oracle outage fallback to `table.last_price_e8` so funds can NEVER freeze
/// - Runs identical 4-Permission cleanup + 6-PDA `commit_and_undelegate` + L1 `SettlePayoutsL1` Magic Action!
#[derive(Accounts)]
pub struct Showdown<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::Street1 || table.phase == Phase::Street2 @ BlindCallError::InvalidPhase,
    )]
    pub table: Box<Account<'info, Table>>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_A]],
        bump = seat_secret_a.bump,
    )]
    pub seat_secret_a: Box<Account<'info, SeatSecret>>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_B]],
        bump = seat_secret_b.bump,
    )]
    pub seat_secret_b: Box<Account<'info, SeatSecret>>,

    #[account(
        mut,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[SEAT_A]],
        bump = scan_intel_a.bump,
    )]
    pub scan_intel_a: Box<Account<'info, ScanIntel>>,

    #[account(
        mut,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[SEAT_B]],
        bump = scan_intel_b.bump,
    )]
    pub scan_intel_b: Box<Account<'info, ScanIntel>>,

    #[account(
        mut,
        seeds = [PRICE_FEED_SEED, table.key().as_ref()],
        bump = price_feed.bump,
    )]
    pub price_feed: Box<Account<'info, PriceFeed>>,

    /// CHECK: Optional live MagicBlock Pyth Lazer SOL/USD feed PDA (`ENYwebB...`)
    pub pyth_oracle: Option<UncheckedAccount<'info>>,

    // === Optional ER Teardown & Permission Cleanup Accounts ===
    /// CHECK: MagicBlock context
    #[account(mut)]
    pub magic_context: Option<UncheckedAccount<'info>>,
    /// CHECK: MagicBlock magic program
    pub magic_program: Option<UncheckedAccount<'info>>,
    /// CHECK: L1 TableVault
    pub table_vault: Option<UncheckedAccount<'info>>,
    /// CHECK: L1 TableVaultAuth
    pub vault_auth: Option<UncheckedAccount<'info>>,
    /// CHECK: L1 authority_a ATA
    pub authority_a_ata: Option<UncheckedAccount<'info>>,
    /// CHECK: L1 authority_b ATA
    pub authority_b_ata: Option<UncheckedAccount<'info>>,
    /// CHECK: MagicBlock ephemeral vault for closing permissions
    #[account(mut)]
    pub ephemeral_vault: Option<UncheckedAccount<'info>>,
    /// CHECK: MagicBlock Permission Program (`ACLseo...`)
    pub permission_program: Option<UncheckedAccount<'info>>,
    /// CHECK: SeatSecret[0] EphemeralPermission PDA
    #[account(mut)]
    pub seat_perm_a: Option<UncheckedAccount<'info>>,
    /// CHECK: SeatSecret[1] EphemeralPermission PDA
    #[account(mut)]
    pub seat_perm_b: Option<UncheckedAccount<'info>>,
    /// CHECK: ScanIntel[0] EphemeralPermission PDA
    #[account(mut)]
    pub scan_perm_a: Option<UncheckedAccount<'info>>,
    /// CHECK: ScanIntel[1] EphemeralPermission PDA
    #[account(mut)]
    pub scan_perm_b: Option<UncheckedAccount<'info>>,
}

pub fn handle_showdown(ctx: Context<Showdown>) -> Result<()> {
    let clock = Clock::get()?;
    let now_secs = clock.unix_timestamp;
    let now_ms = now_secs.saturating_mul(1_000);
    let now_slot = clock.slot;

    let table = &mut ctx.accounts.table;
    require!(now_ms >= table.phase_ends_at_ms, BlindCallError::HandNotExpired);

    let pyth_info = ctx.accounts.pyth_oracle.as_ref().map(|a| a.to_account_info());
    let final_price = resolve_showdown_price(
        table.is_turbo_replay,
        &ctx.accounts.price_feed,
        pyth_info.as_ref(),
        table.last_price_e8,
        table.last_tick_at_ms,
        table.phase_ends_at_ms,
        now_secs,
    )?;

    let seat_a = &mut ctx.accounts.seat_secret_a;
    let seat_b = &mut ctx.accounts.seat_secret_b;

    if final_price > 0 {
        for seat in [&mut *seat_a, &mut *seat_b] {
            if seat.sealed && seat.entry_price_e8 == 0 && table.start_price_e8 > 0 {
                seat.entry_price_e8 = table.start_price_e8;
                seat.liq_price_e8 =
                    compute_liq_price_e8(table.start_price_e8, seat.side, seat.leverage, 0)?;
            }
        }
        table.last_price_e8 = final_price;
        mark_seat(seat_a, final_price, now_ms, now_slot)?;
        mark_seat(seat_b, final_price, now_ms, now_slot)?;
    }

    // Rule: Unanswered raise at 00:00 -> Auto-Fold Timeout (opponent had >= 5s to respond!)
    if table.pending_raise > 0 && table.raiser_seat != SEAT_NONE {
        let winner_seat_idx = table.raiser_seat;
        let winner_secret = if winner_seat_idx == SEAT_A {
            &*seat_a
        } else {
            &*seat_b
        };
        resolve_fold(table, winner_seat_idx, winner_secret, true)?;
    } else {
        resolve_showdown(table, seat_a, seat_b)?;
    }

    table.phase = Phase::Settling;

    emit!(HandResolved {
        table: table.key(),
        winner_seat: table.winner_seat,
        outcome_code: table.outcome_code,
        payout_a: table.payout_a,
        payout_b: table.payout_b,
        final_price_e8: table.last_price_e8,
    });

    if let (
        Some(magic_context),
        Some(magic_program),
        Some(table_vault),
        Some(vault_auth),
        Some(authority_a_ata),
        Some(authority_b_ata),
    ) = (
        &ctx.accounts.magic_context,
        &ctx.accounts.magic_program,
        &ctx.accounts.table_vault,
        &ctx.accounts.vault_auth,
        &ctx.accounts.authority_a_ata,
        &ctx.accounts.authority_b_ata,
    ) {
        table.exit(&crate::ID)?;
        seat_a.exit(&crate::ID)?;
        seat_b.exit(&crate::ID)?;

        close_permissions_and_undelegate(ErCleanupAccounts {
            payer: ctx.accounts.payer.to_account_info(),
            table: ctx.accounts.table.to_account_info(),
            seat_secret_a: ctx.accounts.seat_secret_a.to_account_info(),
            seat_secret_b: ctx.accounts.seat_secret_b.to_account_info(),
            scan_intel_a: ctx.accounts.scan_intel_a.to_account_info(),
            scan_intel_b: ctx.accounts.scan_intel_b.to_account_info(),
            price_feed: ctx.accounts.price_feed.to_account_info(),
            magic_context: magic_context.to_account_info(),
            magic_program: magic_program.to_account_info(),
            table_vault: table_vault.to_account_info(),
            vault_auth: vault_auth.to_account_info(),
            authority_a_ata: authority_a_ata.to_account_info(),
            authority_b_ata: authority_b_ata.to_account_info(),
            ephemeral_vault: ctx.accounts.ephemeral_vault.as_ref().map(|a| a.to_account_info()),
            permission_program: ctx.accounts.permission_program.as_ref().map(|a| a.to_account_info()),
            seat_perm_a: ctx.accounts.seat_perm_a.as_ref().map(|a| a.to_account_info()),
            seat_perm_b: ctx.accounts.seat_perm_b.as_ref().map(|a| a.to_account_info()),
            scan_perm_a: ctx.accounts.scan_perm_a.as_ref().map(|a| a.to_account_info()),
            scan_perm_b: ctx.accounts.scan_perm_b.as_ref().map(|a| a.to_account_info()),
            seat_a_bump: ctx.accounts.seat_secret_a.bump,
            seat_b_bump: ctx.accounts.seat_secret_b.bump,
            scan_a_bump: ctx.accounts.scan_intel_a.bump,
            scan_b_bump: ctx.accounts.scan_intel_b.bump,
        })?;
    }

    Ok(())
}
