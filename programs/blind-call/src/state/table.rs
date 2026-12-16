use anchor_lang::prelude::*;
use crate::constants::*;
use crate::errors::BlindCallError;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Phase {
    WaitingForPlayerB,
    Preparing, // Delegating PDAs & initializing Intel TDX permissions (5s timer NOT started yet!)
    Sealing,   // Both seats ready on TEE -> 5-second position selection countdown active!
    Street1,
    Street2,
    Settling,
    Settled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum OutcomeCode {
    None,
    StandardPnlWin,
    FoldWin,
    AutoFoldTimeout,
    GhostPot,
    CounterFlipTrap,
    ExposedGhost,
    DeadReadScan,
    SplitPotTie,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum ActionKind {
    Raise { amount: u64 },
    Call,
    Check,
    Fold,
}

#[account]
#[derive(InitSpace)]
pub struct Table {
    pub table_id: u64,
    pub mint: Pubkey,
    pub authority_a: Pubkey,
    pub authority_b: Pubkey,
    pub approved_signer_a: Pubkey,
    pub approved_signer_b: Pubkey,

    // === FULL-STACK L1 ESCROW SOLVENCY ===
    // Hard Invariant: remaining_stack_a + remaining_stack_b + pot == deposit_a + deposit_b
    pub deposit_a: u64,
    pub deposit_b: u64,
    pub ante: u64,
    pub scan_fee: u64,
    pub remaining_stack_a: u64,
    pub remaining_stack_b: u64,
    pub committed_a: u64,
    pub committed_b: u64,
    pub pot: u64,

    // === BETTING & CLOCK STATE ===
    pub pending_raise: u64,
    pub raiser_seat: u8,
    pub phase: Phase,
    pub hand_started_at_ms: i64,
    pub phase_ends_at_ms: i64,
    pub start_price_e8: i64,
    pub last_price_e8: i64,
    pub last_tick_at_ms: i64, // Timestamp of last authoritative tick (for deterministic delayed-showdown lock)
    pub is_turbo_replay: bool,
    pub is_bot_table: bool,

    // === PERMISSION READINESS & SCAN TELEMETRY ===
    pub perms_ready_a: bool,
    pub perms_ready_b: bool,
    pub a_scanned_b_at_ms: i64,
    pub b_scanned_a_at_ms: i64,
    pub a_sealed: bool,
    pub b_sealed: bool,

    // === SETTLEMENT TRUTH (Committed to L1 -> Consumed by SettlePayoutsL1) ===
    pub winner_seat: u8,
    pub payout_a: u64,
    pub payout_b: u64,
    pub outcome_code: OutcomeCode,
    pub revealed_side_a: i8,
    pub revealed_lev_a: u16,
    pub revealed_pnl_bps_a: i64,
    pub revealed_liq_a: bool,
    pub revealed_side_b: i8,
    pub revealed_lev_b: u16,
    pub revealed_pnl_bps_b: i64,
    pub revealed_liq_b: bool,
    pub settled: bool,
    pub bump: u8,
}

impl Table {
    pub fn seat_idx_for_signer(&self, signer: &Pubkey) -> Result<u8> {
        if *signer == self.approved_signer_a || *signer == self.authority_a {
            // Note: In single-wallet Bot mode where authority_a == authority_b,
            // callers MUST sign with their distinct approved_signer_a / approved_signer_b.
            if *signer == self.approved_signer_b {
                return Ok(SEAT_B);
            }
            return Ok(SEAT_A);
        }
        if *signer == self.approved_signer_b || *signer == self.authority_b {
            return Ok(SEAT_B);
        }
        err!(BlindCallError::UnauthorizedSigner)
    }

    pub fn approved_signer(&self, seat_idx: u8) -> Result<Pubkey> {
        match seat_idx {
            SEAT_A => Ok(self.approved_signer_a),
            SEAT_B => Ok(self.approved_signer_b),
            _ => err!(BlindCallError::InvalidSeatIndex),
        }
    }

    pub fn remaining_stack(&self, seat_idx: u8) -> Result<u64> {
        match seat_idx {
            SEAT_A => Ok(self.remaining_stack_a),
            SEAT_B => Ok(self.remaining_stack_b),
            _ => err!(BlindCallError::InvalidSeatIndex),
        }
    }

    pub fn debit_to_pot(&mut self, seat_idx: u8, amount: u64) -> Result<()> {
        match seat_idx {
            SEAT_A => {
                self.remaining_stack_a = self
                    .remaining_stack_a
                    .checked_sub(amount)
                    .ok_or(BlindCallError::MathOverflow)?;
                self.committed_a = self
                    .committed_a
                    .checked_add(amount)
                    .ok_or(BlindCallError::MathOverflow)?;
            }
            SEAT_B => {
                self.remaining_stack_b = self
                    .remaining_stack_b
                    .checked_sub(amount)
                    .ok_or(BlindCallError::MathOverflow)?;
                self.committed_b = self
                    .committed_b
                    .checked_add(amount)
                    .ok_or(BlindCallError::MathOverflow)?;
            }
            _ => return err!(BlindCallError::InvalidSeatIndex),
        }
        self.pot = self
            .pot
            .checked_add(amount)
            .ok_or(BlindCallError::MathOverflow)?;
        Ok(())
    }

    /// Amount `seat_idx` currently owes to Call an opponent's pending raise.
    pub fn required_to_call(&self, seat_idx: u8) -> u64 {
        if self.pending_raise > 0 && self.raiser_seat != seat_idx {
            self.pending_raise
        } else {
            0
        }
    }

    /// Maximum raise allowed so there are NEVER side pots.
    pub fn max_raise_allowed(&self) -> u64 {
        self.remaining_stack_a.min(self.remaining_stack_b)
    }

    /// Timestamp when `seat_idx` was scanned by their opponent (0 if never scanned).
    pub fn scanned_at_ms(&self, target_seat_idx: u8) -> i64 {
        match target_seat_idx {
            SEAT_A => self.b_scanned_a_at_ms,
            SEAT_B => self.a_scanned_b_at_ms,
            _ => 0,
        }
    }

    /// Hard accounting invariant: in-table chips MUST equal L1 escrowed deposits.
    pub fn assert_in_hand_solvency(&self) -> Result<()> {
        let total_deposited = (self.deposit_a as u128)
            .checked_add(self.deposit_b as u128)
            .ok_or(BlindCallError::MathOverflow)?;
        let total_accounted = (self.remaining_stack_a as u128)
            .checked_add(self.remaining_stack_b as u128)
            .ok_or(BlindCallError::MathOverflow)?
            .checked_add(self.pot as u128)
            .ok_or(BlindCallError::MathOverflow)?;
        require_eq!(total_accounted, total_deposited, BlindCallError::SolvencyViolation);
        Ok(())
    }

    /// Hard payout invariant: exact conservation to the last base unit.
    pub fn assert_payout_solvency(&self) -> Result<()> {
        let total_deposited = (self.deposit_a as u128)
            .checked_add(self.deposit_b as u128)
            .ok_or(BlindCallError::MathOverflow)?;
        let total_payouts = (self.payout_a as u128)
            .checked_add(self.payout_b as u128)
            .ok_or(BlindCallError::MathOverflow)?;
        require_eq!(total_payouts, total_deposited, BlindCallError::SolvencyViolation);
        Ok(())
    }
}
