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
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  createTopUpEscrowInstruction,
  escrowPdaFromEscrowAuthority,
} from "@magicblock-labs/ephemeral-rollups-sdk";

const BLIND_CALL_PROGRAM_ID = new PublicKey("3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h");
const SOL_USD_PYTH_LAZER_FEED = new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
const MAGICBLOCK_DEVNET_TEE_HTTP = "https://devnet-tee.magicblock.app";

function decodePythLazerSolUsd(data: Uint8Array): { priceUsd: number; publishTimeSec: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const priceE8 = view.getBigInt64(73, true);
  const publishTimeSec = Number(view.getBigInt64(93, true));
  return { priceUsd: Number(priceE8) / 1e8, publishTimeSec };
}

const DEVNET_RPC = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const TEE_HTTP = process.env.MAGICBLOCK_TEE_HTTP || MAGICBLOCK_DEVNET_TEE_HTTP;
const INITIAL_DEMO_CHIPS = 2_000_000_000; // 2,000 Demo USDC (6 dec) -> supports 15+ consecutive hands
const RATE_LIMIT_WINDOW_MS = Number(process.env.SPONSOR_RATE_WINDOW_MS || 60_000);
const RATE_LIMIT_MAX_REQ = Number(process.env.SPONSOR_RATE_LIMIT_MAX || 12);
const MAX_DAILY_SPONSOR_SESSIONS = Number(process.env.MAX_DAILY_SPONSOR_SESSIONS || 500);
const ATA_PAIR_AND_FEE_LAMPORTS = 4_085_000; // 2x SPL ATA rent (2,039,280 each) + ~5k L1 tx fee
const STARTED_AT_MS = Date.now();

export type SponsorFundingProfileName = "compact" | "standard" | "extended";

export interface SponsorAllocationProfile {
  name: SponsorFundingProfileName;
  targetHandsPerSession: number;
  authALamports: number;
  authBLamports: number;
  burnerALamports: number;
  burnerBLamports: number;
  escrowALamports: number;
  escrowBLamports: number;
  estimatedTotalSol: number;
}

const FUNDING_PROFILES: Record<SponsorFundingProfileName, SponsorAllocationProfile> = {
  // Minimum reliable 2-hand public demo profile (~0.115 SOL/session -> 7.7x capacity vs 0.89 SOL!)
  compact: {
    name: "compact",
    targetHandsPerSession: 2,
    authALamports: 60_000_000,
    authBLamports: 35_000_000,
    burnerALamports: 3_000_000,
    burnerBLamports: 3_000_000,
    escrowALamports: 5_000_000,
    escrowBLamports: 5_000_000,
    estimatedTotalSol: Number(((60e6 + 35e6 + 3e6 + 3e6 + 5e6 + 5e6 + ATA_PAIR_AND_FEE_LAMPORTS) / 1e9).toFixed(4)),
  },
  // Default public staging profile: comfortably supports 5+ consecutive hands (~0.240 SOL/session -> 3.7x capacity!)
  standard: {
    name: "standard",
    targetHandsPerSession: 5,
    authALamports: 130_000_000,
    authBLamports: 80_000_000,
    burnerALamports: 5_000_000,
    burnerBLamports: 5_000_000,
    escrowALamports: 8_000_000,
    escrowBLamports: 8_000_000,
    estimatedTotalSol: Number(((130e6 + 80e6 + 5e6 + 5e6 + 8e6 + 8e6 + ATA_PAIR_AND_FEE_LAMPORTS) / 1e9).toFixed(4)),
  },
  // Extended soak/regression profile: 15+ consecutive hands (~0.614 SOL/session)
  extended: {
    name: "extended",
    targetHandsPerSession: 15,
    authALamports: 340_000_000,
    authBLamports: 220_000_000,
    burnerALamports: 10_000_000,
    burnerBLamports: 10_000_000,
    escrowALamports: 15_000_000,
    escrowBLamports: 15_000_000,
    estimatedTotalSol: Number(((340e6 + 220e6 + 10e6 + 10e6 + 15e6 + 15e6 + ATA_PAIR_AND_FEE_LAMPORTS) / 1e9).toFixed(4)),
  },
};

export function getActiveFundingProfile(): SponsorAllocationProfile {
  const raw = (process.env.SPONSOR_FUNDING_PROFILE || "standard").trim().toLowerCase();
  if (raw === "compact" || raw === "extended" || raw === "standard") {
    return FUNDING_PROFILES[raw];
  }
  return FUNDING_PROFILES.standard;
}

let cachedMint: PublicKey | null = null;
let mintInitPromise: Promise<PublicKey> | null = null;
let sponsorKeypair: Keypair | null = null;
let sharedConn: Connection | null = null;
let sharedTeeConn: Connection | null = null;

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
let dailyBudget = { dayKey: currentUtcDayKey(), used: 0 };

function currentUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getL1Connection(): Connection {
  if (!sharedConn) {
    sharedConn = new Connection(DEVNET_RPC, "confirmed");
  }
  return sharedConn;
}

function getTeeConnection(): Connection {
  if (!sharedTeeConn) {
    sharedTeeConn = new Connection(TEE_HTTP, "confirmed");
  }
  return sharedTeeConn;
}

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
  fundingProfile: SponsorFundingProfileName;
  allocatedSol: number;
  timings: {
    mintInitMs: number;
    atomicFundAndMintMs: number;
    totalMs: number;
    atomicTxCount: 1;
  };
}

export interface SponsorHealthReport {
  ok: boolean;
  capacityStatus: "healthy" | "low" | "critical";
  cluster: string;
  rpcEndpointType: "custom" | "public-devnet";
  rpcLatencyMs: number;
  programId: string;
  programDeployed: boolean;
  sponsorPubkey: string;
  sponsorBalanceSol: number;
  fundingProfile: SponsorFundingProfileName;
  targetHandsPerSession: number;
  estimatedSolPerSession: number;
  estimatedSessionsRemaining: number;
  recommendedFundingSol: {
    for20Sessions: number;
    for50Sessions: number;
    for100Sessions: number;
  };
  demoMint: string | null;
  teeEndpoint: string;
  teeReachable: boolean;
  pythFeedFresh: boolean;
  pythPriceUsd: number | null;
  pythAgeSecs: number | null;
  stagingAuthRequired: boolean;
  dailySessionsUsed: number;
  dailySessionCap: number;
  rateLimitPolicy: { maxRequests: number; windowMs: number };
  uptimeSec: number;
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

export function checkStagingAuth(
  headers?: Record<string, string | string[] | undefined>
): boolean {
  const required = process.env.STAGING_ACCESS_TOKEN?.trim();
  if (!required) return true;
  const rawAuth = headers?.authorization ?? headers?.["x-staging-token"];
  const val = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (!val) return false;
  const cleaned = val.startsWith("Bearer ") ? val.slice(7).trim() : val.trim();
  return cleaned === required;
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

function consumeDailySessionQuota(): boolean {
  const today = currentUtcDayKey();
  if (dailyBudget.dayKey !== today) {
    dailyBudget = { dayKey: today, used: 0 };
  }
  if (dailyBudget.used >= MAX_DAILY_SPONSOR_SESSIONS) {
    return false;
  }
  dailyBudget.used++;
  return true;
}

/**
 * Concurrency-safe Demo USDC mint initializer.
 * Pre-warming this on standalone server startup removes cold-start `createMint` latency
 * from the very first browser session!
 */
export async function ensureDemoMint(): Promise<PublicKey> {
  if (cachedMint) return cachedMint;
  if (process.env.BLIND_CALL_DEMO_MINT) {
    cachedMint = new PublicKey(process.env.BLIND_CALL_DEMO_MINT);
    return cachedMint;
  }
  if (!mintInitPromise) {
    mintInitPromise = (async () => {
      const sponsor = getSponsorKeypair();
      const conn = getL1Connection();
      const mint = await createMint(conn, sponsor, sponsor.publicKey, null, 6);
      cachedMint = mint;
      return mint;
    })().finally(() => {
      mintInitPromise = null;
    });
  }
  return mintInitPromise;
}

export async function getSponsorHealth(): Promise<SponsorHealthReport> {
  const sponsor = getSponsorKeypair();
  const conn = getL1Connection();
  const teeConn = getTeeConnection();

  const tRpc = performance.now();
  const [lamports, progInfo, pythInfo] = await Promise.all([
    conn.getBalance(sponsor.publicKey, "confirmed"),
    conn.getAccountInfo(BLIND_CALL_PROGRAM_ID, "confirmed").catch(() => null),
    teeConn.getAccountInfo(SOL_USD_PYTH_LAZER_FEED, "confirmed").catch(() => null),
  ]);
  const rpcLatencyMs = Math.round(performance.now() - tRpc);

  const sponsorBalanceSol = Number((lamports / 1e9).toFixed(4));
  const programDeployed = Boolean(progInfo?.executable);
  let teeReachable = false;
  let pythFeedFresh = false;
  let pythPriceUsd: number | null = null;
  let pythAgeSecs: number | null = null;

  if (pythInfo?.data && pythInfo.data.length >= 101) {
    teeReachable = true;
    try {
      const decoded = decodePythLazerSolUsd(pythInfo.data);
      pythPriceUsd = Number(decoded.priceUsd.toFixed(4));
      pythAgeSecs = Math.max(0, Math.floor(Date.now() / 1000) - decoded.publishTimeSec);
      pythFeedFresh = pythAgeSecs <= 30;
    } catch {
      pythFeedFresh = false;
    }
  }

  const profile = getActiveFundingProfile();
  const estimatedSessionsRemaining = Math.max(
    0,
    Math.floor(sponsorBalanceSol / profile.estimatedTotalSol)
  );
  const capacityStatus: "healthy" | "low" | "critical" =
    estimatedSessionsRemaining >= 10
      ? "healthy"
      : estimatedSessionsRemaining >= 2
        ? "low"
        : "critical";

  const today = currentUtcDayKey();
  const usedToday = dailyBudget.dayKey === today ? dailyBudget.used : 0;
  const ok =
    estimatedSessionsRemaining >= 2 &&
    programDeployed &&
    teeReachable &&
    usedToday < MAX_DAILY_SPONSOR_SESSIONS;

  return {
    ok,
    capacityStatus,
    cluster: "solana-devnet",
    rpcEndpointType:
      process.env.SOLANA_DEVNET_RPC && !DEVNET_RPC.includes("api.devnet.solana.com")
        ? "custom"
        : "public-devnet",
    rpcLatencyMs,
    programId: BLIND_CALL_PROGRAM_ID.toBase58(),
    programDeployed,
    sponsorPubkey: sponsor.publicKey.toBase58(),
    sponsorBalanceSol,
    fundingProfile: profile.name,
    targetHandsPerSession: profile.targetHandsPerSession,
    estimatedSolPerSession: profile.estimatedTotalSol,
    estimatedSessionsRemaining,
    recommendedFundingSol: {
      for20Sessions: Number((profile.estimatedTotalSol * 20 * 1.1).toFixed(2)),
      for50Sessions: Number((profile.estimatedTotalSol * 50 * 1.1).toFixed(2)),
      for100Sessions: Number((profile.estimatedTotalSol * 100 * 1.1).toFixed(2)),
    },
    demoMint: cachedMint?.toBase58() ?? process.env.BLIND_CALL_DEMO_MINT ?? null,
    teeEndpoint: TEE_HTTP,
    teeReachable,
    pythFeedFresh,
    pythPriceUsd,
    pythAgeSecs,
    stagingAuthRequired: Boolean(process.env.STAGING_ACCESS_TOKEN?.trim()),
    dailySessionsUsed: usedToday,
    dailySessionCap: MAX_DAILY_SPONSOR_SESSIONS,
    rateLimitPolicy: {
      maxRequests: RATE_LIMIT_MAX_REQ,
      windowMs: RATE_LIMIT_WINDOW_MS,
    },
    uptimeSec: Math.floor((Date.now() - STARTED_AT_MS) / 1000),
  };
}

/**
 * Core server-side Devnet Demo Session Sponsor (Phase 2C Atomic 1-TX Optimization):
 *
 * Combines ALL 10 sponsorship instructions (4 SOL transfers + 2 MagicBlock L1 Magic Action
 * escrow top-ups + 2 idempotent ATA creations + 2 Demo USDC mints) into ONE SINGLE ATOMIC
 * Solana Devnet L1 transaction (~740 bytes << 1,232B legacy limit), cutting sponsorship
 * latency from 5-6 sequential L1 txs (~6-12s) down to 1 single L1 confirmation (~1.0-1.6s)!
 */
export async function executeSponsorSession(
  body: SponsorRequestBody,
  sponsorMode: "standalone" | "vercel" | "vite-dev"
): Promise<SponsorResult> {
  const tTotalStart = performance.now();

  if (!body?.authorityA || !body?.authorityB || !body?.burnerA || !body?.burnerB) {
    throw new Error(
      "Missing required session public keys (authorityA, authorityB, burnerA, burnerB)"
    );
  }

  let authA: PublicKey;
  let authB: PublicKey;
  let burnerA: PublicKey;
  let burnerB: PublicKey;
  try {
    authA = new PublicKey(body.authorityA);
    authB = new PublicKey(body.authorityB);
    burnerA = new PublicKey(body.burnerA);
    burnerB = new PublicKey(body.burnerB);
  } catch {
    throw new Error("Invalid base58 Solana public key in sponsor request");
  }

  if (burnerA.equals(burnerB)) {
    throw new Error("burnerA and burnerB must be distinct ephemeral keypairs");
  }

  if (!consumeDailySessionQuota()) {
    throw new Error("Daily staging sponsor cap reached — try again tomorrow or increase MAX_DAILY_SPONSOR_SESSIONS");
  }

  const sponsor = getSponsorKeypair();
  const conn = getL1Connection();

  const tMintStart = performance.now();
  const mint = await ensureDemoMint();
  const mintInitMs = Math.round(performance.now() - tMintStart);

  const ataA = getAssociatedTokenAddressSync(mint, authA, false);
  const ataB = getAssociatedTokenAddressSync(mint, authB, false);
  const escrowA = escrowPdaFromEscrowAuthority(burnerA);
  const escrowB = escrowPdaFromEscrowAuthority(burnerB);

  const profile = getActiveFundingProfile();
  const tTxStart = performance.now();
  const atomicSponsorTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: sponsor.publicKey,
      toPubkey: authA,
      lamports: profile.authALamports,
    }),
    SystemProgram.transfer({
      fromPubkey: sponsor.publicKey,
      toPubkey: authB,
      lamports: profile.authBLamports,
    }),
    SystemProgram.transfer({
      fromPubkey: sponsor.publicKey,
      toPubkey: burnerA,
      lamports: profile.burnerALamports,
    }),
    SystemProgram.transfer({
      fromPubkey: sponsor.publicKey,
      toPubkey: burnerB,
      lamports: profile.burnerBLamports,
    }),
    createTopUpEscrowInstruction(escrowA, burnerA, sponsor.publicKey, profile.escrowALamports),
    createTopUpEscrowInstruction(escrowB, burnerB, sponsor.publicKey, profile.escrowBLamports),
    createAssociatedTokenAccountIdempotentInstruction(
      sponsor.publicKey,
      ataA,
      authA,
      mint
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      sponsor.publicKey,
      ataB,
      authB,
      mint
    ),
    createMintToInstruction(mint, ataA, sponsor.publicKey, INITIAL_DEMO_CHIPS),
    createMintToInstruction(mint, ataB, sponsor.publicKey, INITIAL_DEMO_CHIPS)
  );

  const fundSig = await sendAndConfirmTransaction(conn, atomicSponsorTx, [sponsor], {
    commitment: "confirmed",
  });
  const atomicFundAndMintMs = Math.round(performance.now() - tTxStart);
  const totalMs = Math.round(performance.now() - tTotalStart);

  return {
    mint: mint.toBase58(),
    ataA: ataA.toBase58(),
    ataB: ataB.toBase58(),
    fundSig,
    initialChips: INITIAL_DEMO_CHIPS,
    sponsorMode,
    fundingProfile: profile.name,
    allocatedSol: profile.estimatedTotalSol,
    timings: {
      mintInitMs,
      atomicFundAndMintMs,
      totalMs,
      atomicTxCount: 1,
    },
  };
}
