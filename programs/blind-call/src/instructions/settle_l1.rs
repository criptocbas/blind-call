use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};
use ephemeral_rollups_sdk::anchor::action;

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::PayoutsSettledL1;
use crate::state::{Phase, Table};

/// Automatic post-commit Magic Action executed on Solana L1 right after ER undelegation.
/// Includes the 3 auto-injected trailing accounts (`source_program`, `escrow_auth`, `escrow`)
/// required by MagicBlock's Delegation Program!
#[action]
#[derive(Accounts)]
pub struct SettlePayoutsL1<'info> {
    #[account(
        mut,
        constraint = table.phase == Phase::Settling @ BlindCallError::NotReadyForSettlement,
        constraint = !table.settled @ BlindCallError::AlreadySettled,
    )]
    pub table: Account<'info, Table>,

    /// CHECK: PDA authority signing L1 SPL vault transfers
    #[account(
        seeds = [VAULT_AUTH_SEED, table.key().as_ref()],
        bump
    )]
    pub vault_auth: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, table.key().as_ref()],
        bump
    )]
    pub table_vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = authority_a_ata.owner == table.authority_a,
        constraint = authority_a_ata.mint == table.mint,
    )]
    pub authority_a_ata: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = authority_b_ata.owner == table.authority_b,
        constraint = authority_b_ata.mint == table.mint,
    )]
    pub authority_b_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,

    /// CHECK: Auto-injected trailing account #1 — source program that scheduled the action
    #[account(address = crate::ID)]
    pub source_program: UncheckedAccount<'info>,

    /// CHECK: Auto-injected trailing account #2 — payer identity owning the escrow
    pub escrow_auth: UncheckedAccount<'info>,

    /// CHECK: Auto-injected trailing account #3 — SOL balance escrow PDA
    #[account(mut)]
    pub escrow: UncheckedAccount<'info>,
}

/// Permissionless idempotent L1 settlement fallback in case a Magic Action ever drops.
#[derive(Accounts)]
pub struct ClaimPayout<'info> {
    #[account(
        mut,
        constraint = table.phase == Phase::Settling @ BlindCallError::NotReadyForSettlement,
        constraint = !table.settled @ BlindCallError::AlreadySettled,
    )]
    pub table: Account<'info, Table>,

    /// CHECK: PDA authority signing L1 SPL vault transfers
    #[account(
        seeds = [VAULT_AUTH_SEED, table.key().as_ref()],
        bump
    )]
    pub vault_auth: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, table.key().as_ref()],
        bump
    )]
    pub table_vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = authority_a_ata.owner == table.authority_a,
        constraint = authority_a_ata.mint == table.mint,
    )]
    pub authority_a_ata: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = authority_b_ata.owner == table.authority_b,
        constraint = authority_b_ata.mint == table.mint,
    )]
    pub authority_b_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

fn execute_settlement<'info>(
    table: &mut Account<'info, Table>,
    vault_auth: &AccountInfo<'info>,
    vault_auth_bump: u8,
    table_vault: &AccountInfo<'info>,
    authority_a_ata: &AccountInfo<'info>,
    authority_b_ata: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
) -> Result<()> {
    table.assert_payout_solvency()?;

    let table_key = table.key();
    let seeds: &[&[u8]] = &[VAULT_AUTH_SEED, table_key.as_ref(), &[vault_auth_bump]];

    if table.payout_a > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                *token_program.key,
                Transfer {
                    from: table_vault.clone(),
                    to: authority_a_ata.clone(),
                    authority: vault_auth.clone(),
                },
                &[seeds],
            ),
            table.payout_a,
        )?;
    }

    if table.payout_b > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                *token_program.key,
                Transfer {
                    from: table_vault.clone(),
                    to: authority_b_ata.clone(),
                    authority: vault_auth.clone(),
                },
                &[seeds],
            ),
            table.payout_b,
        )?;
    }

    table.settled = true;
    table.phase = Phase::Settled;

    emit!(PayoutsSettledL1 {
        table: table_key,
        authority_a: table.authority_a,
        payout_a: table.payout_a,
        authority_b: table.authority_b,
        payout_b: table.payout_b,
    });

    Ok(())
}

pub fn handle_settle_payouts_l1(ctx: Context<SettlePayoutsL1>) -> Result<()> {
    execute_settlement(
        &mut ctx.accounts.table,
        &ctx.accounts.vault_auth.to_account_info(),
        ctx.bumps.vault_auth,
        &ctx.accounts.table_vault.to_account_info(),
        &ctx.accounts.authority_a_ata.to_account_info(),
        &ctx.accounts.authority_b_ata.to_account_info(),
        &ctx.accounts.token_program.to_account_info(),
    )
}

pub fn handle_claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
    execute_settlement(
        &mut ctx.accounts.table,
        &ctx.accounts.vault_auth.to_account_info(),
        ctx.bumps.vault_auth,
        &ctx.accounts.table_vault.to_account_info(),
        &ctx.accounts.authority_a_ata.to_account_info(),
        &ctx.accounts.authority_b_ata.to_account_info(),
        &ctx.accounts.token_program.to_account_info(),
    )
}
