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

/// Deterministic finish-line price resolver used ONLY at `showdown` (once `now_ms >= phase_ends_at_ms`):
///
/// 1. **Anti-Snipe Delayed Showdown Lock (both Live & Turbo):**
///    If `showdown` is called > 2s after `phase_ends_at_ms` AND an authoritative tick was already
///    recorded within the final 3 seconds before `phase_ends_at_ms`, deterministically lock settlement
///    to `last_verified_price_e8` so a losing player cannot stall showdown hoping for a post-expiry bounce!
/// 2. **Strict Live Oracle Account Verification:**
///    In LIVE mode, `pyth_oracle` MUST still be the genuine `ENYwebB...` account owned by `PriCems...`
///    (wrong key / wrong owner ALWAYS fails — never silently falls back!).
/// 3. **Explicit Stale-Oracle Outage Fallback:**
///    If and ONLY IF the genuine Pyth oracle returns `StaleOraclePrice` (live feed outage),
///    safely settle using `last_verified_price_e8` so user funds can NEVER freeze.
pub fn resolve_showdown_price(
    is_turbo_replay: bool,
    price_feed: &PriceFeed,
    pyth_oracle: Option<&AccountInfo>,
    last_verified_price_e8: i64,
    last_tick_at_ms: i64,
    phase_ends_at_ms: i64,
    now_unix_secs: i64,
) -> Result<i64> {
    let now_ms = now_unix_secs.saturating_mul(1_000);
    let delay_ms = now_ms.saturating_sub(phase_ends_at_ms);
    let finish_line_captured = last_verified_price_e8 > 0
        && last_tick_at_ms > 0
        && phase_ends_at_ms.saturating_sub(last_tick_at_ms) <= 3_000;

    if is_turbo_replay {
        if delay_ms > 2_000 && finish_line_captured {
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

    // Delayed showdown anti-snipe lock: if finish-line tick was captured within final 3s, use it!
    if delay_ms > 2_000 && finish_line_captured {
        return Ok(last_verified_price_e8);
    }

    // Fresh live Pyth reading, with fallback STRICTLY limited to StaleOraclePrice outage
    match read_pyth_lazer_sol_usd(oracle_info, now_unix_secs) {
        Ok((price_e8, _)) => Ok(price_e8),
        Err(e) if e == error!(BlindCallError::StaleOraclePrice) && last_verified_price_e8 > 0 => {
            Ok(last_verified_price_e8)
        }
        Err(e) => Err(e),
    }
}
