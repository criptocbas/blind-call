use anchor_lang::prelude::*;
use anchor_lang::InstructionData;
use ephemeral_rollups_sdk::access_control::instructions::CloseEphemeralPermissionCpi;
use ephemeral_rollups_sdk::ephem::{
    CallHandler, FoldableIntentBuilder, MagicIntentBundleBuilder,
};
use ephemeral_rollups_sdk::{ActionArgs, ShortAccountMeta};

use crate::constants::*;

pub struct ErCleanupAccounts<'info> {
    pub payer: AccountInfo<'info>,
    pub table: AccountInfo<'info>,
    pub seat_secret_a: AccountInfo<'info>,
    pub seat_secret_b: AccountInfo<'info>,
    pub scan_intel_a: AccountInfo<'info>,
    pub scan_intel_b: AccountInfo<'info>,
    pub price_feed: AccountInfo<'info>,
    pub magic_context: AccountInfo<'info>,
    pub magic_program: AccountInfo<'info>,
    pub table_vault: AccountInfo<'info>,
    pub vault_auth: AccountInfo<'info>,
    pub authority_a_ata: AccountInfo<'info>,
    pub authority_b_ata: AccountInfo<'info>,
    // Optional ER permission cleanup accounts (reclaims permission rent before undelegation)
    pub ephemeral_vault: Option<AccountInfo<'info>>,
    pub permission_program: Option<AccountInfo<'info>>,
    pub seat_perm_a: Option<AccountInfo<'info>>,
    pub seat_perm_b: Option<AccountInfo<'info>>,
    pub scan_perm_a: Option<AccountInfo<'info>>,
    pub scan_perm_b: Option<AccountInfo<'info>>,
    pub seat_a_bump: u8,
    pub seat_b_bump: u8,
    pub scan_a_bump: u8,
    pub scan_b_bump: u8,
}

fn close_single_permission<'info>(
    permissioned_account: AccountInfo<'info>,
    permission: AccountInfo<'info>,
    ephemeral_vault: AccountInfo<'info>,
    magic_program: AccountInfo<'info>,
    permission_program: AccountInfo<'info>,
    signer_seeds: &[&[u8]],
) -> Result<()> {
    if permission.lamports() == 0 {
        return Ok(());
    }
    CloseEphemeralPermissionCpi {
        permissioned_account: permissioned_account.clone(),
        permission,
        payer: permissioned_account.clone(),
        authority: permissioned_account,
        vault: ephemeral_vault,
        magic_program,
        permission_program,
        authority_is_signer: false,
    }
    .invoke_signed(&[signer_seeds])?;
    Ok(())
}

/// Unified ER teardown called identically by `Fold`, `Showdown`, and `FinalizeUndelegate`:
/// 1. Closes all 4 open `EphemeralPermission` accounts on ER (reclaiming rent).
/// 2. Commits & undelegates ALL 6 delegated PDAs (`Table`, `SeatSecretA/B`, `ScanIntelA/B`, `PriceFeed`).
/// 3. Schedules post-undelegate Magic Action `SettlePayoutsL1` on Solana L1.
pub fn close_permissions_and_undelegate<'info>(accts: ErCleanupAccounts<'info>) -> Result<()> {
    let table_key = *accts.table.key;

    if let (Some(ephemeral_vault), Some(permission_program)) =
        (&accts.ephemeral_vault, &accts.permission_program)
    {
        if let Some(perm) = &accts.seat_perm_a {
            let seeds: &[&[u8]] = &[
                SEAT_SECRET_SEED,
                table_key.as_ref(),
                &[SEAT_A],
                &[accts.seat_a_bump],
            ];
            close_single_permission(
                accts.seat_secret_a.clone(),
                perm.clone(),
                ephemeral_vault.clone(),
                accts.magic_program.clone(),
                permission_program.clone(),
                seeds,
            )?;
        }
        if let Some(perm) = &accts.seat_perm_b {
            let seeds: &[&[u8]] = &[
                SEAT_SECRET_SEED,
                table_key.as_ref(),
                &[SEAT_B],
                &[accts.seat_b_bump],
            ];
            close_single_permission(
                accts.seat_secret_b.clone(),
                perm.clone(),
                ephemeral_vault.clone(),
                accts.magic_program.clone(),
                permission_program.clone(),
                seeds,
            )?;
        }
        if let Some(perm) = &accts.scan_perm_a {
            let seeds: &[&[u8]] = &[
                SCAN_INTEL_SEED,
                table_key.as_ref(),
                &[SEAT_A],
                &[accts.scan_a_bump],
            ];
            close_single_permission(
                accts.scan_intel_a.clone(),
                perm.clone(),
                ephemeral_vault.clone(),
                accts.magic_program.clone(),
                permission_program.clone(),
                seeds,
            )?;
        }
        if let Some(perm) = &accts.scan_perm_b {
            let seeds: &[&[u8]] = &[
                SCAN_INTEL_SEED,
                table_key.as_ref(),
                &[SEAT_B],
                &[accts.scan_b_bump],
            ];
            close_single_permission(
                accts.scan_intel_b.clone(),
                perm.clone(),
                ephemeral_vault.clone(),
                accts.magic_program.clone(),
                permission_program.clone(),
                seeds,
            )?;
        }
    }

    let ix_data = crate::instruction::SettlePayoutsL1 {}.data();
    let action_call = CallHandler {
        destination_program: crate::ID,
        accounts: vec![
            ShortAccountMeta {
                pubkey: *accts.table.key,
                is_writable: true,
            },
            ShortAccountMeta {
                pubkey: *accts.vault_auth.key,
                is_writable: false,
            },
            ShortAccountMeta {
                pubkey: *accts.table_vault.key,
                is_writable: true,
            },
            ShortAccountMeta {
                pubkey: *accts.authority_a_ata.key,
                is_writable: true,
            },
            ShortAccountMeta {
                pubkey: *accts.authority_b_ata.key,
                is_writable: true,
            },
            ShortAccountMeta {
                pubkey: anchor_spl::token::ID,
                is_writable: false,
            },
        ],
        args: ActionArgs::new(ix_data),
        escrow_authority: accts.payer.clone(),
        compute_units: SETTLE_ACTION_COMPUTE_UNITS,
    };

    MagicIntentBundleBuilder::new(accts.payer, accts.magic_context, accts.magic_program)
        .commit_and_undelegate(&[
            accts.table,
            accts.seat_secret_a,
            accts.seat_secret_b,
            accts.scan_intel_a,
            accts.scan_intel_b,
            accts.price_feed,
        ])
        .add_post_undelegate_actions([action_call])
        .build_and_invoke()?;

    Ok(())
}
