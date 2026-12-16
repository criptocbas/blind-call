use anchor_lang::prelude::*;

#[error_code]
pub enum BlindCallError {
    #[msg("Invalid deposit, ante, or scan fee parameters")]
    InvalidTableParams,
    #[msg("Action not allowed in current table phase")]
    InvalidPhase,
    #[msg("Signer is not authorized for this seat")]
    UnauthorizedSigner,
    #[msg("Invalid seat index (must be 0 or 1)")]
    InvalidSeatIndex,
    #[msg("Seat has already sealed its hand")]
    AlreadySealed,
    #[msg("Invalid position side (must be +1 LONG or -1 SHORT)")]
    InvalidSide,
    #[msg("Invalid leverage tier (must be 50, 250, or 1000)")]
    InvalidLeverage,
    #[msg("Invalid or non-positive oracle price")]
    InvalidPrice,
    #[msg("Oracle account owner or key mismatch")]
    InvalidOracleAccount,
    #[msg("Oracle price feed is stale")]
    StaleOraclePrice,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Raise amount must be > 0 and <= min(remaining_stack_a, remaining_stack_b)")]
    InvalidRaiseAmount,
    #[msg("Cannot raise while another raise is already pending")]
    RaiseAlreadyPending,
    #[msg("Raises are locked in the final 5 seconds of the hand")]
    RaiseLockedNearShowdown,
    #[msg("No pending raise to call or fold against")]
    NoPendingRaise,
    #[msg("Raiser cannot call or fold their own pending raise")]
    CannotRespondToOwnRaise,
    #[msg("Scans are locked in the final 3 seconds of the hand")]
    ScanLockedNearShowdown,
    #[msg("Player has already scanned this hand")]
    AlreadyScanned,
    #[msg("Insufficient remaining stack after reserving required call amount")]
    InsufficientStackForScan,
    #[msg("Flip Sides has already been used this hand")]
    FlipAlreadyUsed,
    #[msg("Silently liquidated Ghost hands cannot Flip Sides — bluff a fold instead")]
    GhostCannotFlip,
    #[msg("Hand clock has not expired yet")]
    HandNotExpired,
    #[msg("Hand clock has expired — call showdown to finalize")]
    HandExpired,
    #[msg("Live mode requires authoritative Pyth Lazer SOL/USD oracle account")]
    LiveOracleRequired,
    #[msg("Turbo replay price injection is forbidden on a live Pyth table")]
    TurboPriceNotAllowedInLiveMode,
    #[msg("Only an authorized seat signer or authority may push Turbo Replay prices")]
    UnauthorizedTurboPusher,
    #[msg("Solvency conservation invariant violated")]
    SolvencyViolation,
    #[msg("Table payouts have already been settled on L1")]
    AlreadySettled,
    #[msg("Table is not ready for L1 settlement")]
    NotReadyForSettlement,
    #[msg("Player B cannot be the same authority in PvP mode unless bot flag is set")]
    InvalidOpponent,
    #[msg("Target seat account does not match expected opponent seat")]
    InvalidTargetSeat,
}
