use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::{HandResolved, PlayerActed};
use crate::state::{ActionKind, Phase, PriceFeed, ScanIntel, SeatSecret, Table};
use crate::utils::{close_permissions_and_undelegate, resolve_fold, ErCleanupAccounts};

#[derive(Accounts)]
pub struct PlayerAction<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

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

    // === Optional ER Teardown & Permission Cleanup Accounts (used on Fold on ER) ===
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

pub fn handle_player_action(ctx: Context<PlayerAction>, action: ActionKind) -> Result<()> {
    let now_ms = Clock::get()?.unix_timestamp.saturating_mul(1_000);
    let table = &mut ctx.accounts.table;

    // Consistently enforce hand expiration across ALL gameplay actions (Raise, Call, Check, Fold)
    require!(now_ms < table.phase_ends_at_ms, BlindCallError::HandExpired);

    let seat_idx = table.seat_idx_for_signer(&ctx.accounts.signer.key())?;

    match action {
        ActionKind::Raise { amount } => {
            require!(table.pending_raise == 0, BlindCallError::RaiseAlreadyPending);

            let remaining_ms = table.phase_ends_at_ms.saturating_sub(now_ms);
            require!(
                remaining_ms >= RAISE_LOCK_REMAINING_MS,
                BlindCallError::RaiseLockedNearShowdown
            );

            let max_raise = table.max_raise_allowed();
            require!(
                amount > 0 && amount <= max_raise,
                BlindCallError::InvalidRaiseAmount
            );

            table.debit_to_pot(seat_idx, amount)?;
            table.pending_raise = amount;
            table.raiser_seat = seat_idx;
            table.assert_in_hand_solvency()?;

            emit!(PlayerActed {
                table: table.key(),
                seat_idx,
                action: 0,
                amount,
                pot: table.pot,
            });
        }

        ActionKind::Call => {
            require!(table.pending_raise > 0, BlindCallError::NoPendingRaise);
            require!(
                table.raiser_seat != seat_idx,
                BlindCallError::CannotRespondToOwnRaise
            );

            let call_amount = table.pending_raise;
            table.debit_to_pot(seat_idx, call_amount)?;
            table.pending_raise = 0;
            table.raiser_seat = SEAT_NONE;
            table.assert_in_hand_solvency()?;

            emit!(PlayerActed {
                table: table.key(),
                seat_idx,
                action: 1,
                amount: call_amount,
                pot: table.pot,
            });
        }

        ActionKind::Check => {
            require!(table.pending_raise == 0, BlindCallError::RaiseAlreadyPending);
            emit!(PlayerActed {
                table: table.key(),
                seat_idx,
                action: 2,
                amount: 0,
                pot: table.pot,
            });
        }

        ActionKind::Fold => {
            // Only allowed when facing an opponent's active raise!
            require!(table.pending_raise > 0, BlindCallError::NoPendingRaise);
            require!(
                table.raiser_seat != seat_idx,
                BlindCallError::CannotRespondToOwnRaise
            );

            let winner_seat_idx = if seat_idx == SEAT_A { SEAT_B } else { SEAT_A };
            let winner_secret = if winner_seat_idx == SEAT_A {
                &ctx.accounts.seat_secret_a
            } else {
                &ctx.accounts.seat_secret_b
            };

            resolve_fold(table, winner_seat_idx, winner_secret, false)?;
            table.phase = Phase::Settling;

            emit!(PlayerActed {
                table: table.key(),
                seat_idx,
                action: 3,
                amount: 0,
                pot: table.pot,
            });

            emit!(HandResolved {
                table: table.key(),
                winner_seat: table.winner_seat,
                outcome_code: table.outcome_code,
                payout_a: table.payout_a,
                payout_b: table.payout_b,
                final_price_e8: table.last_price_e8,
            });

            // Unified 6-PDA teardown + 4-Permission cleanup + Magic Action L1 settlement
            // (Identical to Showdown; if omitted on local LiteSVM or interrupted, `finalize_undelegate` recovers!)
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

                close_permissions_and_undelegate(ErCleanupAccounts {
                    payer: ctx.accounts.signer.to_account_info(),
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
        }
    }

    Ok(())
}
