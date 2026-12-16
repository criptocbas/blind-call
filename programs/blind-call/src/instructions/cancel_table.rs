use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{Phase, Table};

#[derive(Accounts)]
pub struct CancelTable<'info> {
    #[account(mut)]
    pub authority_a: Signer<'info>,

    #[account(
        mut,
        constraint = table.authority_a == authority_a.key() @ BlindCallError::UnauthorizedSigner,
        constraint = table.phase == Phase::WaitingForPlayerB @ BlindCallError::InvalidPhase,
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
        constraint = authority_a_ata.owner == authority_a.key(),
        constraint = authority_a_ata.mint == table.mint,
    )]
    pub authority_a_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

pub fn handle_cancel_table(ctx: Context<CancelTable>) -> Result<()> {
    let table_key = ctx.accounts.table.key();
    let refund = ctx.accounts.table.deposit_a;

    let seeds: &[&[u8]] = &[VAULT_AUTH_SEED, table_key.as_ref(), &[ctx.bumps.vault_auth]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.table_vault.to_account_info(),
                to: ctx.accounts.authority_a_ata.to_account_info(),
                authority: ctx.accounts.vault_auth.to_account_info(),
            },
            &[seeds],
        ),
        refund,
    )?;

    let table = &mut ctx.accounts.table;
    table.remaining_stack_a = 0;
    table.payout_a = refund;
    table.phase = Phase::Settled;
    table.settled = true;

    Ok(())
}
