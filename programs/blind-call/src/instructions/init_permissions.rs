use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::access_control::instructions::CreateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, Member, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::{Phase, ScanIntel, SeatSecret, Table};

/// Creates ER-native `EphemeralPermission` accounts on `devnet-tee` for a seat's
/// `SeatSecret` and `ScanIntel` PDAs, locking both strictly to `owner_approved_signer`
/// (`is_private = true`).
///
/// Once BOTH seats complete permission initialization inside the TEE, transitions
/// `Phase::Preparing -> Phase::Sealing` and starts the full 5-second position-selection countdown!
#[derive(Accounts)]
#[instruction(seat_idx: u8)]
pub struct InitSeatPermissions<'info> {
    #[account(
        mut,
        constraint = table.phase == Phase::Preparing || table.phase == Phase::Sealing @ BlindCallError::InvalidPhase,
    )]
    pub table: Box<Account<'info, Table>>,

    #[account(
        mut,
        seeds = [SEAT_SECRET_SEED, table.key().as_ref(), &[seat_idx]],
        bump = seat_secret.bump,
        constraint = seat_secret.table == table.key(),
    )]
    pub seat_secret: Box<Account<'info, SeatSecret>>,

    #[account(
        mut,
        seeds = [SCAN_INTEL_SEED, table.key().as_ref(), &[seat_idx]],
        bump = scan_intel.bump,
        constraint = scan_intel.table == table.key(),
    )]
    pub scan_intel: Box<Account<'info, ScanIntel>>,

    /// CHECK: Optional Permission PDA for `seat_secret` under `ACLseo...` (mandatory on ER)
    #[account(mut)]
    pub seat_permission: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional Permission PDA for `scan_intel` under `ACLseo...` (mandatory on ER)
    #[account(mut)]
    pub scan_permission: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock ephemeral vault account required by Permission Program
    #[account(mut)]
    pub ephemeral_vault: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock magic program
    pub magic_program: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock Permission Program (`ACLseo...`)
    pub permission_program: Option<UncheckedAccount<'info>>,
}

pub fn handle_init_seat_permissions(ctx: Context<InitSeatPermissions>, seat_idx: u8) -> Result<()> {
    require!(
        seat_idx == SEAT_A || seat_idx == SEAT_B,
        BlindCallError::InvalidSeatIndex
    );

    let table_key = ctx.accounts.table.key();
    let owner_signer = ctx.accounts.table.approved_signer(seat_idx)?;
    let full_flags = AUTHORITY_FLAG | TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG;

    if let (
        Some(seat_permission),
        Some(scan_permission),
        Some(ephemeral_vault),
        Some(magic_program),
        Some(permission_program),
    ) = (
        &ctx.accounts.seat_permission,
        &ctx.accounts.scan_permission,
        &ctx.accounts.ephemeral_vault,
        &ctx.accounts.magic_program,
        &ctx.accounts.permission_program,
    ) {
        require_keys_eq!(
            permission_program.key(),
            PERMISSION_PROGRAM_ID,
            BlindCallError::UnauthorizedSigner
        );

        // 1. Lock SeatSecret strictly to owner_signer (NEVER opened to opponent mid-hand!)
        if seat_permission.data_is_empty() {
            let seat_seeds: &[&[u8]] = &[
                SEAT_SECRET_SEED,
                table_key.as_ref(),
                &[seat_idx],
                &[ctx.accounts.seat_secret.bump],
            ];
            CreateEphemeralPermissionCpi {
                payer: ctx.accounts.seat_secret.to_account_info(),
                permissioned_account: ctx.accounts.seat_secret.to_account_info(),
                permission: seat_permission.to_account_info(),
                vault: ephemeral_vault.to_account_info(),
                magic_program: magic_program.to_account_info(),
                permission_program: permission_program.to_account_info(),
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
        if scan_permission.data_is_empty() {
            let scan_seeds: &[&[u8]] = &[
                SCAN_INTEL_SEED,
                table_key.as_ref(),
                &[seat_idx],
                &[ctx.accounts.scan_intel.bump],
            ];
            CreateEphemeralPermissionCpi {
                payer: ctx.accounts.scan_intel.to_account_info(),
                permissioned_account: ctx.accounts.scan_intel.to_account_info(),
                permission: scan_permission.to_account_info(),
                vault: ephemeral_vault.to_account_info(),
                magic_program: magic_program.to_account_info(),
                permission_program: permission_program.to_account_info(),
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
    }

    let table = &mut ctx.accounts.table;
    if seat_idx == SEAT_A {
        table.perms_ready_a = true;
    } else {
        table.perms_ready_b = true;
    }

    // Start the full 5-second Sealing countdown ONLY once BOTH players' TEE permissions are active!
    if table.phase == Phase::Preparing && table.perms_ready_a && table.perms_ready_b {
        let now_ms = Clock::get()?.unix_timestamp.saturating_mul(1_000);
        table.phase = Phase::Sealing;
        table.phase_ends_at_ms = now_ms.saturating_add(SEAL_WINDOW_MS);
    }

    Ok(())
}
