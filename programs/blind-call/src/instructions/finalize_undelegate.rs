use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{Phase, PriceFeed, ScanIntel, SeatSecret, Table};
use crate::utils::{close_permissions_and_undelegate, ErCleanupAccounts};

/// Permissionless deterministic ER recovery instruction.
/// Guarantees a table can NEVER remain stranded in `Phase::Settling` on the ER:
/// closes any open `EphemeralPermission` accounts, commits & undelegates all 6 PDAs,
/// and triggers the post-undelegate L1 Magic Action `SettlePayoutsL1`.
#[derive(Accounts)]
pub struct FinalizeUndelegate<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::Settling @ BlindCallError::NotReadyForSettlement,
        constraint = !table.settled @ BlindCallError::AlreadySettled,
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

    /// CHECK: MagicBlock context
    #[account(mut)]
    pub magic_context: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic program
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: L1 TableVault
    pub table_vault: UncheckedAccount<'info>,
    /// CHECK: L1 TableVaultAuth
    pub vault_auth: UncheckedAccount<'info>,
    /// CHECK: L1 authority_a ATA
    pub authority_a_ata: UncheckedAccount<'info>,
    /// CHECK: L1 authority_b ATA
    pub authority_b_ata: UncheckedAccount<'info>,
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

pub fn handle_finalize_undelegate(ctx: Context<FinalizeUndelegate>) -> Result<()> {
    ctx.accounts.table.assert_payout_solvency()?;

    close_permissions_and_undelegate(ErCleanupAccounts {
        payer: ctx.accounts.payer.to_account_info(),
        table: ctx.accounts.table.to_account_info(),
        seat_secret_a: ctx.accounts.seat_secret_a.to_account_info(),
        seat_secret_b: ctx.accounts.seat_secret_b.to_account_info(),
        scan_intel_a: ctx.accounts.scan_intel_a.to_account_info(),
        scan_intel_b: ctx.accounts.scan_intel_b.to_account_info(),
        price_feed: ctx.accounts.price_feed.to_account_info(),
        magic_context: ctx.accounts.magic_context.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        table_vault: ctx.accounts.table_vault.to_account_info(),
        vault_auth: ctx.accounts.vault_auth.to_account_info(),
        authority_a_ata: ctx.accounts.authority_a_ata.to_account_info(),
        authority_b_ata: ctx.accounts.authority_b_ata.to_account_info(),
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
    })
}
