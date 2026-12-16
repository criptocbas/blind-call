use anchor_lang::prelude::*;
use crate::constants::*;
use crate::errors::BlindCallError;
use crate::state::PriceFeed;

/// Zero-dependency reader for MagicBlock's live Pyth Lazer SOL/USD feed PDA
/// (`ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu`, owned by `PriCems...`).
///
/// Verified live on `devnet-tee.magicblock.app`:
/// - `data[73..81]` = `i64` LE price (hardcoded `-8` exponent; byte 89 reads `+8`, do NOT use it!)
/// - `data[93..101]` = `i64` LE publish_time (unix seconds)
pub fn read_pyth_lazer_sol_usd(oracle_info: &AccountInfo, now_unix_secs: i64) -> Result<(i64, i64)> {
    require_keys_eq!(
        oracle_info.key(),
        SOL_USD_PYTH_LAZER_FEED,
        BlindCallError::InvalidOracleAccount
    );
    require_keys_eq!(
        *oracle_info.owner,
        PYTH_LAZER_ORACLE_PROGRAM_ID,
        BlindCallError::InvalidOracleAccount
    );

    let data = oracle_info.try_borrow_data()?;
    require!(
        data.len() >= PYTH_LAZER_MIN_DATA_LEN,
        BlindCallError::InvalidOracleAccount
    );

    let price_bytes: [u8; 8] = data[PYTH_LAZER_PRICE_OFFSET..PYTH_LAZER_PRICE_OFFSET + 8]
        .try_into()
        .map_err(|_| BlindCallError::InvalidOracleAccount)?;
    let pub_time_bytes: [u8; 8] = data[PYTH_LAZER_PUB_TIME_OFFSET..PYTH_LAZER_PUB_TIME_OFFSET + 8]
        .try_into()
        .map_err(|_| BlindCallError::InvalidOracleAccount)?;

    let price_e8 = i64::from_le_bytes(price_bytes);
    let pub_time_secs = i64::from_le_bytes(pub_time_bytes);

    require!(price_e8 > 0, BlindCallError::InvalidPrice);
    if now_unix_secs > 0 {
        require!(pub_time_secs > 0, BlindCallError::StaleOraclePrice);
        let age = now_unix_secs.saturating_sub(pub_time_secs);
        require!(age <= MAX_ORACLE_STALENESS_SECS, BlindCallError::StaleOraclePrice);
    }

    Ok((price_e8, pub_time_secs.saturating_mul(1_000)))
}

/// Strictly separated authoritative price resolver for active gameplay:
/// - **LIVE MODE (`is_turbo_replay == false`):** REQUIRES valid, fresh `ENYwebB...` Pyth Lazer account.
/// - **TURBO REPLAY MODE (`is_turbo_replay == true`):** Strictly reads table's delegated `PriceFeed` PDA.
pub fn resolve_authoritative_price(
    is_turbo_replay: bool,
    price_feed: &PriceFeed,
    pyth_oracle: Option<&AccountInfo>,
    now_unix_secs: i64,
) -> Result<i64> {
    if is_turbo_replay {
        require!(price_feed.price_e8 > 0, BlindCallError::InvalidPrice);
        return Ok(price_feed.price_e8);
    }

    let oracle_info = pyth_oracle.ok_or(BlindCallError::LiveOracleRequired)?;
    let (price_e8, _) = read_pyth_lazer_sol_usd(oracle_info, now_unix_secs)?;
    Ok(price_e8)
}

/// Deterministic expiration closing price resolver used ONLY at `showdown`
/// (once `now_ms >= phase_ends_at_ms`).
///
/// Strict Delay-Invariance Guarantee (both Live Pyth & Turbo Replay):
/// 1. **Strict Live Oracle Account Verification:**
///    In LIVE mode, `pyth_oracle` MUST still be the genuine `ENYwebB...` account owned by `PriCems...`
///    (missing / wrong key / wrong owner ALWAYS fails — never silently falls back!).
/// 2. **Strict Pre-Expiration Snapshot Lock (0-Discrepancy Across All Delays):**
///    Every active gameplay instruction (`seal_hand`, `tick_market`, `flip_sides`) strictly enforces
///    `now_ms < phase_ends_at_ms`, so `table.last_price_e8` and `table.last_tick_at_ms` are completely
///    immutable the instant the hand clock hits `00:00`.
///    Locking settlement strictly to `last_verified_price_e8` whenever a pre-expiration price was
///    captured guarantees that calling `showdown` at `+0s`, `+1s`, `+4s`, `+25s`, or `+60s` (even
///    during a post-expiration Pyth outage!) produces the EXACT SAME closing price, PnLs, liquidation
///    status, winner, and payouts — with ZERO post-expiry sniping window!
/// 3. **Defensive Fallback:**
///    Only if `last_verified_price_e8 <= 0` or `last_tick_at_ms <= 0` (impossible on any started hand)
///    falls back to `price_feed.price_e8` (Turbo) or fresh `read_pyth_lazer_sol_usd` (Live).
pub fn resolve_showdown_price(
    is_turbo_replay: bool,
    price_feed: &PriceFeed,
    pyth_oracle: Option<&AccountInfo>,
    last_verified_price_e8: i64,
    last_tick_at_ms: i64,
    _phase_ends_at_ms: i64,
    now_unix_secs: i64,
) -> Result<i64> {
    let pre_expiry_snapshot_ready = last_verified_price_e8 > 0 && last_tick_at_ms > 0;

    if is_turbo_replay {
        if pre_expiry_snapshot_ready {
            return Ok(last_verified_price_e8);
        }
        return Ok(if price_feed.price_e8 > 0 {
            price_feed.price_e8
        } else {
            last_verified_price_e8
        });
    }

    // LIVE mode: validate genuine oracle account strictly (never accept forged/missing account!)
    let oracle_info = pyth_oracle.ok_or(BlindCallError::LiveOracleRequired)?;
    require_keys_eq!(
        oracle_info.key(),
        SOL_USD_PYTH_LAZER_FEED,
        BlindCallError::InvalidOracleAccount
    );
    require_keys_eq!(
        *oracle_info.owner,
        PYTH_LAZER_ORACLE_PROGRAM_ID,
        BlindCallError::InvalidOracleAccount
    );

    // Deterministic pre-expiration closing price lock: identical across +0s, +1s, +4s, +25s, +60s!
    if pre_expiry_snapshot_ready {
        return Ok(last_verified_price_e8);
    }

    // Defensive fallback if a hand somehow had no recorded pre-expiry price
    match read_pyth_lazer_sol_usd(oracle_info, now_unix_secs) {
        Ok((price_e8, _)) => Ok(price_e8),
        Err(e) if e == error!(BlindCallError::StaleOraclePrice) && last_verified_price_e8 > 0 => {
            Ok(last_verified_price_e8)
        }
        Err(e) => Err(e),
    }
}
