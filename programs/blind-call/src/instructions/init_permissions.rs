use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::access_control::instructions::CreateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, Member, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};

use crate::constants::*;
use crate::state::{ScanIntel, SeatSecret, Table};

/// Creates ER-native `EphemeralPermission` accounts on `devnet-tee` for a seat's
/// `SeatSecret` and `ScanIntel` PDAs, locking both strictly to `owner_approved_signer`
/// (`is_private = true`). Idempotent if already initialized.
#[derive(Accounts)]
#[instruction(seat_idx: u8)]
pub struct InitSeatPermissions<'info> {
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[seat_idx]],
        bump = seat_secret.bump,
        constraint = seat_secret.table == table.key(),
    )]
    pub seat_secret: Account<'info, SeatSecret>,

    #[account(
        mut,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[seat_idx]],
        bump = scan_intel.bump,
        constraint = scan_intel.table == table.key(),
    )]
    pub scan_intel: Account<'info, ScanIntel>,

    /// CHECK: Permission PDA for `seat_secret` under `ACLseo...`
    #[account(mut)]
    pub seat_permission: UncheckedAccount<'info>,

    /// CHECK: Permission PDA for `scan_intel` under `ACLseo...`
    #[account(mut)]
    pub scan_permission: UncheckedAccount<'info>,

    /// CHECK: MagicBlock ephemeral vault account required by Permission Program
    #[account(mut)]
    pub ephemeral_vault: UncheckedAccount<'info>,

    /// CHECK: MagicBlock magic program
    pub magic_program: UncheckedAccount<'info>,

    /// CHECK: MagicBlock Permission Program (`ACLseo...`)
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
}

pub fn handle_init_seat_permissions(ctx: Context<InitSeatPermissions>, seat_idx: u8) -> Result<()> {
    let table_key = ctx.accounts.table.key();
    let owner_signer = ctx.accounts.table.approved_signer(seat_idx)?;
    let full_flags = AUTHORITY_FLAG | TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG;

    // 1. Lock SeatSecret strictly to owner_signer (NEVER opened to opponent mid-hand!)
    if ctx.accounts.seat_permission.lamports() == 0 {
        let seat_seeds: &[&[u8]] = &[
            SEAT_SECRET_SEED,
            table_key.as_ref(),
            &[seat_idx],
            &[ctx.accounts.seat_secret.bump],
        ];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.seat_secret.to_account_info(),
            permissioned_account: ctx.accounts.seat_secret.to_account_info(),
            permission: ctx.accounts.seat_permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member {
                    flags: full_flags,
                    pubkey: owner_signer,
                }],
            },
        }
        .invoke_signed(&[seat_seeds])?;
    }

    // 2. Lock ScanIntel initially to owner_signer (scanner is added dynamically on `scan_opponent`)
    if ctx.accounts.scan_permission.lamports() == 0 {
        let scan_seeds: &[&[u8]] = &[
            SCAN_INTEL_SEED,
            table_key.as_ref(),
            &[seat_idx],
            &[ctx.accounts.scan_intel.bump],
        ];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.scan_intel.to_account_info(),
            permissioned_account: ctx.accounts.scan_intel.to_account_info(),
            permission: ctx.accounts.scan_permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member {
                    flags: full_flags,
                    pubkey: owner_signer,
                }],
            },
        }
        .invoke_signed(&[scan_seeds])?;
    }

    Ok(())
}
