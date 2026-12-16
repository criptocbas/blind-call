use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::access_control::instructions::UpdateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, Member, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};

use crate::constants::*;
use crate::errors::BlindCallError;
use crate::events::OpponentScanned;
use crate::state::{Phase, ScanIntel, SeatSecret, Table};

/// Selective Disclosure TEE Scan:
/// 1. Reserves `required_to_call` so scanning can NEVER break an outstanding Call!
/// 2. Enforces 3-second Scan lock so target ALWAYS gets their full 3s Counter-Flip Trap window!
/// 3. Copies ONLY `target_seat_secret.side` into `target_scan_intel` (never leaks leverage,
///    entry, liquidation price, or Silent Liquidation Ghost status!) and invokes
///    `UpdateEphemeralPermissionCpi` adding `scanner` to `target_scan_intel`'s TEE members!
#[derive(Accounts)]
pub struct ScanOpponent<'info> {
    pub signer: Signer<'info>,

    #[account(
        mut,
        constraint = table.phase == Phase::Street1 || table.phase == Phase::Street2 @ BlindCallError::InvalidPhase,
    )]
    pub table: Account<'info, Table>,

    #[account(
        constraint = target_seat_secret.table == table.key(),
    )]
    pub target_seat_secret: Account<'info, SeatSecret>,

    #[account(
        mut,
        constraint = target_scan_intel.table == table.key(),
        constraint = target_scan_intel.target_seat_idx == target_seat_secret.seat_idx @ BlindCallError::InvalidTargetSeat,
    )]
    pub target_scan_intel: Account<'info, ScanIntel>,

    /// CHECK: Optional Permission PDA for `target_scan_intel` under `ACLseo...` (invoked on ER)
    #[account(mut)]
    pub scan_permission: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock ephemeral vault account (required on ER for UpdateEphemeralPermissionCpi)
    #[account(mut)]
    pub ephemeral_vault: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock magic program
    pub magic_program: Option<UncheckedAccount<'info>>,

    /// CHECK: Optional MagicBlock Permission Program (`ACLseo...`)
    pub permission_program: Option<UncheckedAccount<'info>>,
}

pub fn handle_scan_opponent(ctx: Context<ScanOpponent>) -> Result<()> {
    let now_ms = Clock::get()?.unix_timestamp.saturating_mul(1_000);
    let table = &mut ctx.accounts.table;

    // Enforce hand expiration before checking 3s Scan lock
    require!(now_ms < table.phase_ends_at_ms, BlindCallError::HandExpired);

    let scanner_seat = table.seat_idx_for_signer(&ctx.accounts.signer.key())?;
    let target_seat = if scanner_seat == SEAT_A { SEAT_B } else { SEAT_A };

    require_eq!(
        ctx.accounts.target_seat_secret.seat_idx,
        target_seat,
        BlindCallError::InvalidTargetSeat
    );

    // Enforce 3-second Scan lock so target always gets full Counter-Flip window
    let remaining_ms = table.phase_ends_at_ms.saturating_sub(now_ms);
    require!(
        remaining_ms >= SCAN_LOCK_REMAINING_MS,
        BlindCallError::ScanLockedNearShowdown
    );

    // Max 1 scan per player per hand
    let already_scanned = if scanner_seat == SEAT_A {
        table.a_scanned_b_at_ms > 0
    } else {
        table.b_scanned_a_at_ms > 0
    };
    require!(!already_scanned, BlindCallError::AlreadyScanned);

    // CRITICAL SOLVENCY CHECK: Reserve required_to_call before allowing discretionary Scan spend!
    let required_to_call = table.required_to_call(scanner_seat);
    let needed = table
        .scan_fee
        .checked_add(required_to_call)
        .ok_or(BlindCallError::MathOverflow)?;
    require!(
        table.remaining_stack(scanner_seat)? >= needed,
        BlindCallError::InsufficientStackForScan
    );

    let scan_fee = table.scan_fee;
    table.debit_to_pot(scanner_seat, scan_fee)?;
    table.assert_in_hand_solvency()?;

    if scanner_seat == SEAT_A {
        table.a_scanned_b_at_ms = now_ms;
    } else {
        table.b_scanned_a_at_ms = now_ms;
    }

    // Selective Disclosure: copy ONLY direction snapshot into ScanIntel!
    let scan_intel = &mut ctx.accounts.target_scan_intel;
    scan_intel.scanned = true;
    scan_intel.revealed_side = ctx.accounts.target_seat_secret.side;
    scan_intel.scanned_at_ms = now_ms;

    // Dynamically grant scanner TEE read access to `target_scan_intel` via UpdateEphemeralPermissionCpi
    if let (
        Some(scan_permission),
        Some(ephemeral_vault),
        Some(magic_program),
        Some(permission_program),
    ) = (
        &ctx.accounts.scan_permission,
        &ctx.accounts.ephemeral_vault,
        &ctx.accounts.magic_program,
        &ctx.accounts.permission_program,
    ) {
        if scan_permission.lamports() > 0 {
            let table_key = table.key();
            let target_owner = table.approved_signer(target_seat)?;
            let scanner_owner = table.approved_signer(scanner_seat)?;
            let full_flags =
                AUTHORITY_FLAG | TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG;

            let scan_seeds: &[&[u8]] = &[
                SCAN_INTEL_SEED,
                table_key.as_ref(),
                &[target_seat],
                &[scan_intel.bump],
            ];

            UpdateEphemeralPermissionCpi {
                permissioned_account: scan_intel.to_account_info(),
                permission: scan_permission.to_account_info(),
                payer: scan_intel.to_account_info(),
                authority: scan_intel.to_account_info(),
                vault: ephemeral_vault.to_account_info(),
                magic_program: magic_program.to_account_info(),
                permission_program: permission_program.to_account_info(),
                authority_is_signer: false,
                args: EphemeralMembersArgs {
                    is_private: true,
                    members: vec![
                        Member {
                            flags: full_flags,
                            pubkey: target_owner,
                        },
                        Member {
                            flags: TX_LOGS_FLAG | TX_MESSAGE_FLAG,
                            pubkey: scanner_owner,
                        },
                    ],
                },
            }
            .invoke_signed(&[scan_seeds])?;
        }
    }

    emit!(OpponentScanned {
        table: table.key(),
        scanner_seat,
        target_seat,
        scanned_at_ms: now_ms,
        pot: table.pot,
    });

    Ok(())
}
