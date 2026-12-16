use anchor_lang::prelude::*;

// === PDA SEEDS ===
pub const TABLE_SEED: &[u8] = b"table";
pub const VAULT_AUTH_SEED: &[u8] = b"vault_auth";
pub const VAULT_SEED: &[u8] = b"vault";
pub const SEAT_SECRET_SEED: &[u8] = b"seat_secret";
pub const SCAN_INTEL_SEED: &[u8] = b"scan_intel";
pub const PRICE_FEED_SEED: &[u8] = b"price_feed";

// === VERIFIED MAGICBLOCK DEVNET IDS ===
/// MagicBlock Devnet TEE Validator Identity (`https://devnet-tee.magicblock.app`)
pub const DEVNET_TEE_VALIDATOR: Pubkey = pubkey!("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");

/// MagicBlock Permission Program (PER ACL)
pub const PERMISSION_PROGRAM_ID: Pubkey = pubkey!("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");

/// MagicBlock Pricing Oracle Program (Pyth Lazer on ER/TEE)
pub const PYTH_LAZER_ORACLE_PROGRAM_ID: Pubkey =
    pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

/// Live SOL/USD Pyth Lazer Feed PDA on devnet-tee (`["price_feed", "pyth-lazer", "6"]`)
pub const SOL_USD_PYTH_LAZER_FEED: Pubkey =
    pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");

/// Byte offsets verified live against `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu` on `devnet-tee`
pub const PYTH_LAZER_MIN_DATA_LEN: usize = 101;
pub const PYTH_LAZER_PRICE_OFFSET: usize = 73; // i64 LE, hardcoded -8 exponent
pub const PYTH_LAZER_PUB_TIME_OFFSET: usize = 93; // i64 LE unix seconds
pub const MAX_ORACLE_STALENESS_SECS: i64 = 30;

/// Extra lamports pre-funded on L1 onto each private PDA (`SeatSecret`, `ScanIntel`)
/// so the delegated PDA can self-pay `CreateEphemeralPermissionCpi` rent inside the ER.
pub const PERMISSION_RENT_PREFUND_LAMPORTS: u64 = 5_000_000; // 0.005 SOL

// === BLITZ-CALIBRATED GAMEPLAY CONSTANTS ===
pub const SIDE_LONG: i8 = 1;
pub const SIDE_SHORT: i8 = -1;

pub const LEVERAGE_SAFE: u16 = 50; // -1.90% move to Silent Liquidation
pub const LEVERAGE_SPICY: u16 = 250; // -0.38% move to Silent Liquidation
pub const LEVERAGE_DEGEN: u16 = 1000; // -0.095% move to Silent Liquidation

pub const BPS_SCALE: i64 = 10_000;
pub const LIQ_THRESHOLD_BPS: i64 = -9_500; // -95.00% maintenance margin -> Silent Ghost
pub const LIQUIDATED_PNL_BPS: i64 = -10_000; // -100.00%

pub const SEAL_WINDOW_MS: i64 = 5_000; // 5s pre-flop seal window
pub const HAND_DURATION_MS: i64 = 30_000; // 30s live hand
pub const STREET2_OFFSET_MS: i64 = 15_000; // River starts at 15s elapsed (15s remaining)
pub const RAISE_LOCK_REMAINING_MS: i64 = 5_000; // No new raises in final 5s
pub const SCAN_LOCK_REMAINING_MS: i64 = 3_000; // No scans in final 3s
pub const COUNTER_FLIP_WINDOW_MS: i64 = 3_000; // 3s Counter-Flip Trap window

pub const SEAT_A: u8 = 0;
pub const SEAT_B: u8 = 1;
pub const SEAT_SPLIT_TIE: u8 = 2;
pub const SEAT_NONE: u8 = 255;

/// Default L1 compute units budget for post-commit Magic Action settlement
pub const SETTLE_ACTION_COMPUTE_UNITS: u32 = 200_000;
