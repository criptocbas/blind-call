import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  createTopUpEscrowInstruction,
  escrowPdaFromEscrowAuthority,
} from "@magicblock-labs/ephemeral-rollups-sdk";

const DEVNET_RPC = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const INITIAL_DEMO_CHIPS = 2_000_000_000; // 2,000 Demo USDC (6 dec) -> supports 15+ consecutive hands
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQ = 12;

let cachedMint: PublicKey | null = null;
let sponsorKeypair: Keypair | null = null;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export interface SponsorRequestBody {
  authorityA: string;
  authorityB: string;
  burnerA: string;
  burnerB: string;
}

export interface SponsorResult {
  mint: string;
  ataA: string;
  ataB: string;
  fundSig: string;
  initialChips: number;
  sponsorMode: "standalone" | "vercel" | "vite-dev";
}

export function getSponsorKeypair(): Keypair {
  if (sponsorKeypair) return sponsorKeypair;
  if (process.env.DEVNET_SPONSOR_SECRET_JSON) {
    const arr = JSON.parse(process.env.DEVNET_SPONSOR_SECRET_JSON) as number[];
    sponsorKeypair = Keypair.fromSecretKey(Uint8Array.from(arr));
    return sponsorKeypair;
  }
  const kpPath =
    process.env.SOLANA_KEYPAIR_PATH ||
    path.join(os.homedir(), ".config/solana/id.json");
  const raw = JSON.parse(fs.readFileSync(kpPath, "utf8")) as number[];
  sponsorKeypair = Keypair.fromSecretKey(Uint8Array.from(raw));
  return sponsorKeypair;
}

export function checkRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(clientKey);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(clientKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQ) return false;
  bucket.count++;
  return true;
}

export async function getSponsorHealth(): Promise<{
  ok: boolean;
  cluster: string;
  sponsorPubkey: string;
  sponsorBalanceSol: number;
  demoMint: string | null;
}> {
  const sponsor = getSponsorKeypair();
  const conn = new Connection(DEVNET_RPC, "confirmed");
  const lamports = await conn.getBalance(sponsor.publicKey);
  return {
    ok: lamports >= 1_000_000_000, // >= 1 SOL healthy floor
    cluster: "solana-devnet",
    sponsorPubkey: sponsor.publicKey.toBase58(),
    sponsorBalanceSol: Number((lamports / 1e9).toFixed(4)),
    demoMint: cachedMint?.toBase58() ?? null,
  };
}

/**
 * Core server-side Devnet Demo Session Sponsor:
 * Funds fresh ephemeral browser player + bot Devnet wallets with SOL rent,
 * MagicBlock L1 Magic Action Escrows, and Demo USDC chips.
 * Sponsor private key stays strictly server-side and NEVER enters client bundles.
 */
export async function executeSponsorSession(
  body: SponsorRequestBody,
  sponsorMode: "standalone" | "vercel" | "vite-dev"
): Promise<SponsorResult> {
  if (!body?.authorityA || !body?.authorityB || !body?.burnerA || !body?.burnerB) {
    throw new Error("Missing required session public keys (authorityA, authorityB, burnerA, burnerB)");
  }

  const authA = new PublicKey(body.authorityA);
  const authB = new PublicKey(body.authorityB);
  const burnerA = new PublicKey(body.burnerA);
  const burnerB = new PublicKey(body.burnerB);

  const sponsor = getSponsorKeypair();
  const conn = new Connection(DEVNET_RPC, "confirmed");

  if (!cachedMint) {
    if (process.env.BLIND_CALL_DEMO_MINT) {
      cachedMint = new PublicKey(process.env.BLIND_CALL_DEMO_MINT);
    } else {
      cachedMint = await createMint(conn, sponsor, sponsor.publicKey, null, 6);
    }
  }
  const mint = cachedMint;

  const escrowA = escrowPdaFromEscrowAuthority(burnerA);
  const escrowB = escrowPdaFromEscrowAuthority(burnerB);
  const fundTx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: authA, lamports: 450_000_000 }),
    SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: authB, lamports: 300_000_000 }),
    SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: burnerA, lamports: 25_000_000 }),
    SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: burnerB, lamports: 25_000_000 }),
    createTopUpEscrowInstruction(escrowA, burnerA, sponsor.publicKey, 40_000_000),
    createTopUpEscrowInstruction(escrowB, burnerB, sponsor.publicKey, 40_000_000)
  );
  const fundSig = await sendAndConfirmTransaction(conn, fundTx, [sponsor]);

  const ataA = (await getOrCreateAssociatedTokenAccount(conn, sponsor, mint, authA)).address;
  const ataB = (await getOrCreateAssociatedTokenAccount(conn, sponsor, mint, authB)).address;
  await mintTo(conn, sponsor, mint, ataA, sponsor, INITIAL_DEMO_CHIPS);
  await mintTo(conn, sponsor, mint, ataB, sponsor, INITIAL_DEMO_CHIPS);

  return {
    mint: mint.toBase58(),
    ataA: ataA.toBase58(),
    ataB: ataB.toBase58(),
    fundSig,
    initialChips: INITIAL_DEMO_CHIPS,
    sponsorMode,
  };
}
