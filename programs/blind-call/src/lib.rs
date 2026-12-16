use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::ephemeral;

pub mod constants;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;
pub mod utils;

use instructions::*;
use state::ActionKind;

declare_id!("3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h");

#[ephemeral]
#[program]
pub mod blind_call {
    use super::*;

    pub fn create_table(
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
        handle_create_table(
            ctx,
            table_id,
            approved_signer_a,
            deposit,
            ante,
            scan_fee,
            is_turbo_replay,
            is_bot_table,
            initial_price_e8,
        )
    }

    pub fn cancel_table(ctx: Context<CancelTable>) -> Result<()> {
        handle_cancel_table(ctx)
    }

    pub fn join_table(ctx: Context<JoinTable>, approved_signer_b: Pubkey) -> Result<()> {
        handle_join_table(ctx, approved_signer_b)
    }

    pub fn delegate_pda(
        ctx: Context<DelegatePda>,
        kind: DelegateKind,
        table_id: u64,
        table_key: Pubkey,
        validator: Option<Pubkey>,
    ) -> Result<()> {
        handle_delegate_pda(ctx, kind, table_id, table_key, validator)
    }

    pub fn init_seat_permissions(ctx: Context<InitSeatPermissions>, seat_idx: u8) -> Result<()> {
        handle_init_seat_permissions(ctx, seat_idx)
    }

    pub fn seal_hand(ctx: Context<SealHand>, side: i8, leverage: u16) -> Result<()> {
        handle_seal_hand(ctx, side, leverage)
    }

    pub fn tick_market(ctx: Context<TickMarket>, turbo_price_e8: Option<i64>) -> Result<()> {
        handle_tick_market(ctx, turbo_price_e8)
    }

    pub fn player_action(ctx: Context<PlayerAction>, action: ActionKind) -> Result<()> {
        handle_player_action(ctx, action)
    }

    pub fn scan_opponent(ctx: Context<ScanOpponent>) -> Result<()> {
        handle_scan_opponent(ctx)
    }

    pub fn flip_sides(ctx: Context<FlipSides>) -> Result<()> {
        handle_flip_sides(ctx)
    }

    pub fn showdown(ctx: Context<Showdown>) -> Result<()> {
        handle_showdown(ctx)
    }

    pub fn finalize_undelegate(ctx: Context<FinalizeUndelegate>) -> Result<()> {
        handle_finalize_undelegate(ctx)
    }

    pub fn settle_payouts_l1(ctx: Context<SettlePayoutsL1>) -> Result<()> {
        handle_settle_payouts_l1(ctx)
    }

    pub fn claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
        handle_claim_payout(ctx)
    }
}
