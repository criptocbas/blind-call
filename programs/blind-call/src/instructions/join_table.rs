use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{Phase, ScanIntel, SeatSecret, Table};

#[derive(Accounts)]
pub struct JoinTable<'info> {
    #[account(mut)]
    pub authority_b: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::WaitingForPlayerB @ BlindCallError::InvalidPhase,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        constraint = authority_b_ata.owner == authority_b.key(),
        constraint = authority_b_ata.mint == table.mint,
    )]
    pub authority_b_ata: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [VAULT_SEED, table.key().as_ref()],
        bump
    )]
    pub table_vault: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = authority_b,
        space = 8 + SeatSecret::INIT_SPACE,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_B]],
        bump
    )]
    pub seat_secret_b: Account<'info, SeatSecret>,

    #[account(
        init,
        payer = authority_b,
        space = 8 + ScanIntel::INIT_SPACE,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[SEAT_B]],
        bump
    )]
    pub scan_intel_b: Account<'info, ScanIntel>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_join_table(ctx: Context<JoinTable>, approved_signer_b: Pubkey) -> Result<()> {
    let table = &mut ctx.accounts.table;
    if !table.is_bot_table {
        require_keys_neq!(
            ctx.accounts.authority_b.key(),
            table.authority_a,
            BlindCallError::InvalidOpponent
        );
    }
    require_keys_neq!(
        approved_signer_b,
        table.approved_signer_a,
        BlindCallError::InvalidOpponent
    );

    let deposit = table.deposit_a;

    // Transfer matching full stack from authority_b into L1 TableVault
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.authority_b_ata.to_account_info(),
                to: ctx.accounts.table_vault.to_account_info(),
                authority: ctx.accounts.authority_b.to_account_info(),
            },
        ),
        deposit,
    )?;

    // Pre-fund SeatSecret[1] and ScanIntel[1] for ER EphemeralPermission rent
    for target in [
        ctx.accounts.seat_secret_b.to_account_info(),
        ctx.accounts.scan_intel_b.to_account_info(),
    ] {
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                system_program::Transfer {
                    from: ctx.accounts.authority_b.to_account_info(),
                    to: target,
                },
            ),
            PERMISSION_RENT_PREFUND_LAMPORTS,
        )?;
    }

    let table_key = table.key();
    let ante = table.ante;

    table.authority_b = ctx.accounts.authority_b.key();
    table.approved_signer_b = approved_signer_b;
    table.deposit_b = deposit;
    table.remaining_stack_b = deposit;

    // Post opening antes from both full stacks into pot
    table.debit_to_pot(SEAT_A, ante)?;
    table.debit_to_pot(SEAT_B, ante)?;
    table.assert_in_hand_solvency()?;

    // Enter Preparing phase: 5s Sealing timer ONLY starts once both seats finish ER permission setup!
    table.phase = Phase::Preparing;
    table.phase_ends_at_ms = 0;

    let seat_b = &mut ctx.accounts.seat_secret_b;
    seat_b.table = table_key;
    seat_b.seat_idx = SEAT_B;
    seat_b.authority = ctx.accounts.authority_b.key();
    seat_b.approved_signer = approved_signer_b;
    seat_b.sealed = false;
    seat_b.bump = ctx.bumps.seat_secret_b;

    let scan_b = &mut ctx.accounts.scan_intel_b;
    scan_b.table = table_key;
    scan_b.target_seat_idx = SEAT_B;
    scan_b.scanned = false;
    scan_b.bump = ctx.bumps.scan_intel_b;

    Ok(())
}
