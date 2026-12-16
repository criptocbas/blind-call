import { PublicKey } from "@solana/web3.js";

// === PROGRAM & MAGICBLOCK DEVNET IDS ===
export const BLIND_CALL_PROGRAM_ID = new PublicKey(
  "3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h"
);

export const DEVNET_TEE_VALIDATOR = new PublicKey(
  "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo"
);

export const DELEGATION_PROGRAM_ID = new PublicKey(
  "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
);

export const PERMISSION_PROGRAM_ID = new PublicKey(
  "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
);

export const PYTH_LAZER_ORACLE_PROGRAM_ID = new PublicKey(
  "PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd"
);

export const SOL_USD_PYTH_LAZER_FEED = new PublicKey(
  "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"
);

// === ENDPOINTS ===
export const SOLANA_DEVNET_RPC = "https://api.devnet.solana.com";
export const SOLANA_DEVNET_WS = "wss://api.devnet.solana.com";
export const MAGICBLOCK_DEVNET_TEE_HTTP = "https://devnet-tee.magicblock.app";
export const MAGICBLOCK_DEVNET_TEE_WS = "wss://devnet-tee.magicblock.app";
export const MAGICBLOCK_DEVNET_ROUTER = "https://devnet-router.magicblock.app";

// === SEEDS ===
export const TABLE_SEED = Buffer.from("table");
export const VAULT_AUTH_SEED = Buffer.from("vault_auth");
export const VAULT_SEED = Buffer.from("vault");
export const SEAT_SECRET_SEED = Buffer.from("seat_secret");
export const SCAN_INTEL_SEED = Buffer.from("scan_intel");
export const PRICE_FEED_SEED = Buffer.from("price_feed");
export const PERMISSION_SEED = Buffer.from("permission:");

// === GAMEPLAY CONSTANTS (Matches SPEC.md v1.0 & Rust constants.rs) ===
export const SIDE_LONG = 1 as const;
export const SIDE_SHORT = -1 as const;
export type PositionSide = typeof SIDE_LONG | typeof SIDE_SHORT;

export const LEVERAGE_TIERS = [50, 250, 1000] as const;
export type LeverageTier = (typeof LEVERAGE_TIERS)[number];

export const LIQ_THRESHOLD_BPS = -9_500;
export const HAND_DURATION_MS = 30_000;
export const SEAL_WINDOW_MS = 5_000;
export const RAISE_LOCK_REMAINING_MS = 5_000;
export const SCAN_LOCK_REMAINING_MS = 3_000;
export const COUNTER_FLIP_WINDOW_MS = 3_000;

export const DEFAULT_DEPOSIT_CHIPS = 100;
export const DEFAULT_ANTE_CHIPS = 10;
export const DEFAULT_SCAN_FEE_CHIPS = 5;
export const CHIP_DECIMALS = 6;
