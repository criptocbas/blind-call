use anchor_lang::prelude::*;

/// Delegated per-table PriceFeed PDA used for optional `TURBO VOL REPLAY` mode
/// (and as a resilient fallback snapshot if external oracle temporarily stalls).
#[account]
#[derive(InitSpace)]
pub struct PriceFeed {
    pub table: Pubkey,
    pub price_e8: i64,
    pub publish_time_ms: i64,
    pub is_turbo_replay: bool,
    pub bump: u8,
}
