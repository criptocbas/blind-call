use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::delegate;
use ephemeral_rollups_sdk::cpi::DelegateConfig;

use crate::constants::*;

/// Generic PDA delegation kind so every gameplay PDA delegates cleanly with
/// MagicBlock's `#[delegate]` macro without exceeding the 1232-byte legacy tx limit.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum DelegateKind {
    Table,
    SeatSecretA,
    SeatSecretB,
    ScanIntelA,
    ScanIntelB,
    PriceFeed,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegatePda<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// CHECK: The PDA to delegate (seeds validated inside handler via DelegateKind)
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
}

pub fn handle_delegate_pda(
    ctx: Context<DelegatePda>,
    kind: DelegateKind,
    table_id: u64,
    table_key: Pubkey,
    validator: Option<Pubkey>,
) -> Result<()> {
    let config = DelegateConfig {
        validator: Some(validator.unwrap_or(DEVNET_TEE_VALIDATOR)),
        ..Default::default()
    };

    let table_id_bytes = table_id.to_le_bytes();
    match kind {
        DelegateKind::Table => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[TABLE_SEED, &table_id_bytes],
                config,
            )?;
        }
        DelegateKind::SeatSecretA => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[SEAT_SECRET_SEED, table_key.as_ref(), &[SEAT_A]],
                config,
            )?;
        }
        DelegateKind::SeatSecretB => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[SEAT_SECRET_SEED, table_key.as_ref(), &[SEAT_B]],
                config,
            )?;
        }
        DelegateKind::ScanIntelA => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[SCAN_INTEL_SEED, table_key.as_ref(), &[SEAT_A]],
                config,
            )?;
        }
        DelegateKind::ScanIntelB => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[SCAN_INTEL_SEED, table_key.as_ref(), &[SEAT_B]],
                config,
            )?;
        }
        DelegateKind::PriceFeed => {
            ctx.accounts.delegate_pda(
                &ctx.accounts.payer,
                &[PRICE_FEED_SEED, table_key.as_ref()],
                config,
            )?;
        }
    }

    Ok(())
}
