use anchor_lang::prelude::*;

/// Selective-disclosure PDA revealed to the scanner on `scan_opponent`.
/// Intentionally stores ONLY direction + timestamp so scanning NEVER leaks
/// leverage, entry price, liquidation price, or Silent Liquidation Ghost status!
#[account]
#[derive(InitSpace)]
pub struct ScanIntel {
    pub table: Pubkey,
    pub target_seat_idx: u8,
    pub scanned: bool,
    pub revealed_side: i8, // +1 = LONG, -1 = SHORT (snapshot at scan time)
    pub scanned_at_ms: i64,
    pub bump: u8,
}
