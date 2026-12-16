use anchor_lang::prelude::*;
use crate::state::OutcomeCode;

#[event]
pub struct TableCreated {
    pub table: Pubkey,
    pub table_id: u64,
    pub authority_a: Pubkey,
    pub deposit: u64,
    pub ante: u64,
    pub scan_fee: u64,
    pub is_turbo_replay: bool,
}

#[event]
pub struct HandStarted {
    pub table: Pubkey,
    pub start_price_e8: i64,
    pub hand_started_at_ms: i64,
    pub phase_ends_at_ms: i64,
}

#[event]
pub struct PlayerActed {
    pub table: Pubkey,
    pub seat_idx: u8,
    pub action: u8, // 0=Raise, 1=Call, 2=Check, 3=Fold
    pub amount: u64,
    pub pot: u64,
}

#[event]
pub struct OpponentScanned {
    pub table: Pubkey,
    pub scanner_seat: u8,
    pub target_seat: u8,
    pub scanned_at_ms: i64,
    pub pot: u64,
}

#[event]
pub struct HandResolved {
    pub table: Pubkey,
    pub winner_seat: u8,
    pub outcome_code: OutcomeCode,
    pub payout_a: u64,
    pub payout_b: u64,
    pub final_price_e8: i64,
}

#[event]
pub struct PayoutsSettledL1 {
    pub table: Pubkey,
    pub authority_a: Pubkey,
    pub payout_a: u64,
    pub authority_b: Pubkey,
    pub payout_b: u64,
}
