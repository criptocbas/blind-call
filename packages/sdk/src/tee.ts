import { Connection, Keypair } from "@solana/web3.js";
import {
  getAuthToken,
  verifyTeeRpcIntegrity,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import {
  MAGICBLOCK_DEVNET_TEE_HTTP,
  MAGICBLOCK_DEVNET_TEE_WS,
  SOLANA_DEVNET_RPC,
  SOLANA_DEVNET_WS,
} from "./constants";

export interface TeeSession {
  l1Connection: Connection;
  teeConnection: Connection;
  token: string;
  expiresAt?: number;
  attested: boolean;
}

/**
 * Verifies Intel TDX remote attestation via DCAP QVL WASM and acquires a
 * tokenized HTTP + WebSocket connection to `devnet-tee.magicblock.app`
 * using the player's silent ephemeral `approved_signer` keypair (ZERO popups!).
 */
export async function createAttestedTeeSession(
  burner: Keypair,
  options?: {
    l1RpcUrl?: string;
    l1WsUrl?: string;
    teeHttpUrl?: string;
    teeWsUrl?: string;
    skipAttestation?: boolean;
  }
): Promise<TeeSession> {
  const teeHttp = options?.teeHttpUrl ?? MAGICBLOCK_DEVNET_TEE_HTTP;
  const teeWs = options?.teeWsUrl ?? MAGICBLOCK_DEVNET_TEE_WS;

  // CRITICAL: verifyTeeRpcIntegrity resolves to `undefined` on success and THROWS on failure!
  let attested = false;
  if (!options?.skipAttestation) {
    await verifyTeeRpcIntegrity(teeHttp);
    attested = true;
  }

  // CRITICAL: getAuthToken returns `{ token, expiresAt }`, NOT a raw string!
  const auth = await getAuthToken(
    teeHttp,
    burner.publicKey,
    async (message: Uint8Array) => nacl.sign.detached(message, burner.secretKey)
  );

  const l1Connection = new Connection(options?.l1RpcUrl ?? SOLANA_DEVNET_RPC, {
    commitment: "confirmed",
    wsEndpoint: options?.l1WsUrl ?? SOLANA_DEVNET_WS,
  });

  const teeConnection = new Connection(`${teeHttp}?token=${auth.token}`, {
    commitment: "confirmed",
    wsEndpoint: `${teeWs}?token=${auth.token}`,
  });

  return {
    l1Connection,
    teeConnection,
    token: auth.token,
    expiresAt: auth.expiresAt,
    attested,
  };
}

/**
 * Decodes MagicBlock's live Pyth Lazer SOL/USD feed PDA (`ENYwebB...`).
 * Verified live on `devnet-tee.magicblock.app`:
 * - Byte 73..81: i64 LE price (hardcoded -8 exponent)
 * - Byte 93..101: i64 LE publish_time (unix seconds)
 */
export function decodePythLazerSolUsd(data: Uint8Array): {
  priceE8: bigint;
  priceUsd: number;
  publishTimeSec: number;
} {
  if (data.length < 101) {
    throw new Error(`Invalid Pyth Lazer account length: ${data.length}`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const priceE8 = view.getBigInt64(73, true);
  const publishTimeSec = Number(view.getBigInt64(93, true));
  return {
    priceE8,
    priceUsd: Number(priceE8) / 1e8,
    publishTimeSec,
  };
}
