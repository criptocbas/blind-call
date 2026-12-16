use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct SeatSecret {
    pub table: Pubkey,
    pub seat_idx: u8,
    pub authority: Pubkey,
    pub approved_signer: Pubkey,
    pub sealed: bool,
    pub side: i8,               // +1 = LONG, -1 = SHORT (HIDDEN in Intel TDX TEE)
    pub leverage: u16,          // 50 | 250 | 1000 (HIDDEN in Intel TDX TEE)
    pub entry_price_e8: i64,    // Shared table.start_price_e8 on deal, updated on Flip
    pub liq_price_e8: i64,      // Recomputed with cumulative realized_pnl_bps headroom
    pub realized_pnl_bps: i64,  // Locked pre-flip PnL
    pub marked_pnl_bps: i64,    // Total PnL in bps (10_000 = +100%)
    pub flip_used: bool,        // Max 1x per hand
    pub counter_flipped: bool,  // True if flipped inside 3s Counter-Scan Trap window
    pub liquidated: bool,       // SILENT IN-TEE LIQUIDATION (Ghost State — never leaks to Table!)
    pub liquidated_at_ms: i64,  // Second-resolution unix ms timestamp at liquidation
    pub liquidated_at_slot: u64, // ~10ms ER slot resolution for deterministic double-liq ordering
    pub bump: u8,
}
