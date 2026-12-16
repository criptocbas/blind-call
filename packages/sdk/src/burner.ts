import { Keypair } from "@solana/web3.js";

const BURNER_STORAGE_KEY = "blind_call_ephemeral_burner_v1";

/**
 * Creates or restores a session-scoped ephemeral `approved_signer` keypair.
 * Used exclusively for zero-popup 14ms ER gameplay actions and silent TEE JWT auth;
 * L1 vault payouts ALWAYS go strictly to the user's real wallet `authority`.
 */
export function getOrCreateSessionBurner(): Keypair {
  if (typeof window !== "undefined" && window.sessionStorage) {
    const saved = window.sessionStorage.getItem(BURNER_STORAGE_KEY);
    if (saved) {
      try {
        const bytes = Uint8Array.from(JSON.parse(saved) as number[]);
        if (bytes.length === 64) {
          return Keypair.fromSecretKey(bytes);
        }
      } catch {
        // Fall through to generate fresh burner
      }
    }
    const fresh = Keypair.generate();
    window.sessionStorage.setItem(
      BURNER_STORAGE_KEY,
      JSON.stringify(Array.from(fresh.secretKey))
    );
    return fresh;
  }
  return Keypair.generate();
}

export function createFreshBotKeypair(): Keypair {
  return Keypair.generate();
}
