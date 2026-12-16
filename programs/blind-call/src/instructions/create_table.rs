use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::TableCreated;
use crate::state::{OutcomeCode, Phase, PriceFeed, ScanIntel, SeatSecret, Table};

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct CreateTable<'info> {
    #[account(mut)]
    pub authority_a: Signer<'info>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = authority_a_ata.owner == authority_a.key(),
        constraint = authority_a_ata.mint == mint.key(),
    )]
    pub authority_a_ata: Box<Account<'info, TokenAccount>>,

    #[account(
        init,
        payer = authority_a,
        space = 8 + Table::INIT_SPACE,
        seeds = [TABLE_SEED, &table_id.to_le_bytes()],
        bump
    )]
    pub table: Box<Account<'info, Table>>,

    /// CHECK: PDA authority signing L1 SPL vault transfers
    #[account(
        seeds = [VAULT_AUTH_SEED, table.key().as_ref()],
        bump
    )]
    pub vault_auth: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority_a,
        token::mint = mint,
        token::authority = vault_auth,
        seeds = [VAULT_SEED, table.key().as_ref()],
        bump
    )]
    pub table_vault: Box<Account<'info, TokenAccount>>,

    #[account(
        init,
        payer = authority_a,
        space = 8 + SeatSecret::INIT_SPACE,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[SEAT_A]],
        bump
    )]
    pub seat_secret_a: Box<Account<'info, SeatSecret>>,

    #[account(
        init,
        payer = authority_a,
        space = 8 + ScanIntel::INIT_SPACE,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[SEAT_A]],
        bump
    )]
    pub scan_intel_a: Box<Account<'info, ScanIntel>>,

    #[account(
        init,
        payer = authority_a,
        space = 8 + PriceFeed::INIT_SPACE,
        seeds = [PRICE_FEED_SEED, table.key().as_ref()],
        bump
    )]
    pub price_feed: Box<Account<'info, PriceFeed>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_table(
    ctx: Context<CreateTable>,
    table_id: u64,
    approved_signer_a: Pubkey,
    deposit: u64,
    ante: u64,
    scan_fee: u64,
    is_turbo_replay: bool,
    is_bot_table: bool,
    initial_price_e8: i64,
) -> Result<()> {
    require!(
        deposit > 0 && ante > 0 && deposit > ante && scan_fee > 0 && deposit - ante >= scan_fee,
        BlindCallError::InvalidTableParams
    );

    // Transfer full table stack from authority_a into L1 TableVault
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.authority_a_ata.to_account_info(),
                to: ctx.accounts.table_vault.to_account_info(),
                authority: ctx.accounts.authority_a.to_account_info(),
            },
        ),
        deposit,
    )?;

    // Pre-fund SeatSecret[0] and ScanIntel[0] with lamports so they can self-pay
    // `CreateEphemeralPermissionCpi` rent once delegated inside the ER!
    for target in [
        ctx.accounts.seat_secret_a.to_account_info(),
        ctx.accounts.scan_intel_a.to_account_info(),
    ] {
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                system_program::Transfer {
                    from: ctx.accounts.authority_a.to_account_info(),
                    to: target,
                },
            ),
            PERMISSION_RENT_PREFUND_LAMPORTS,
        )?;
    }

    let table_key = ctx.accounts.table.key();
    let table = &mut ctx.accounts.table;
    table.table_id = table_id;
    table.mint = ctx.accounts.mint.key();
    table.authority_a = ctx.accounts.authority_a.key();
    table.authority_b = Pubkey::default();
    table.approved_signer_a = approved_signer_a;
    table.approved_signer_b = Pubkey::default();
    table.deposit_a = deposit;
    table.deposit_b = 0;
    table.ante = ante;
    table.scan_fee = scan_fee;
    table.remaining_stack_a = deposit;
    table.remaining_stack_b = 0;
    table.committed_a = 0;
    table.committed_b = 0;
    table.pot = 0;
    table.pending_raise = 0;
    table.raiser_seat = SEAT_NONE;
    table.phase = Phase::WaitingForPlayerB;
    table.hand_started_at_ms = 0;
    table.phase_ends_at_ms = 0;
    table.start_price_e8 = initial_price_e8.max(0);
    table.last_price_e8 = initial_price_e8.max(0);
    table.last_tick_at_ms = 0;
    table.is_turbo_replay = is_turbo_replay;
    table.is_bot_table = is_bot_table;
    table.perms_ready_a = false;
    table.perms_ready_b = false;
    table.a_scanned_b_at_ms = 0;
    table.b_scanned_a_at_ms = 0;
    table.a_sealed = false;
    table.b_sealed = false;
    table.winner_seat = SEAT_NONE;
    table.payout_a = 0;
    table.payout_b = 0;
    table.outcome_code = OutcomeCode::None;
    table.settled = false;
    table.bump = ctx.bumps.table;

    let seat_a = &mut ctx.accounts.seat_secret_a;
    seat_a.table = table_key;
    seat_a.seat_idx = SEAT_A;
    seat_a.authority = ctx.accounts.authority_a.key();
    seat_a.approved_signer = approved_signer_a;
    seat_a.sealed = false;
    seat_a.bump = ctx.bumps.seat_secret_a;

    let scan_a = &mut ctx.accounts.scan_intel_a;
    scan_a.table = table_key;
    scan_a.target_seat_idx = SEAT_A;
    scan_a.scanned = false;
    scan_a.bump = ctx.bumps.scan_intel_a;

    let feed = &mut ctx.accounts.price_feed;
    feed.table = table_key;
    feed.price_e8 = initial_price_e8.max(0);
    feed.publish_time_ms = Clock::get()?.unix_timestamp.saturating_mul(1_000);
    feed.is_turbo_replay = is_turbo_replay;
    feed.bump = ctx.bumps.price_feed;

    emit!(TableCreated {
        table: table_key,
        table_id,
        authority_a: ctx.accounts.authority_a.key(),
        deposit,
        ante,
        scan_fee,
        is_turbo_replay,
    });

    Ok(())
}
