import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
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
const INITIAL_DEMO_CHIPS = 2_000_000_000; // 2,000 Demo USDC (6 dec) -> supports 15+ consecutive hands!

let cachedMint: PublicKey | null = null;
let sponsorKeypair: Keypair | null = null;

function getSponsor(): Keypair {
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

/**
 * Devnet-only server-side sponsor middleware (`/api/sponsor-session`) for 1-click
 * zero-friction hackathon judging: funds ephemeral browser player + bot Devnet wallets
 * with Devnet SOL, Demo USDC chips, and MagicBlock L1 Magic Action Escrows.
 * Sponsor private key NEVER enters the browser bundle.
 */
export function devnetSponsorPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      route: string,
      handler: (
        req: { method?: string; on: (ev: string, cb: (chunk?: Buffer) => void) => void },
        res: {
          statusCode: number;
          setHeader: (k: string, v: string) => void;
          end: (body: string) => void;
        }
      ) => void
    ) => void;
  }) => {
    middlewares.use("/api/sponsor-session", (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Method Not Allowed" }));
        return;
      }

      const chunks: Buffer[] = [];
      req.on("data", (chunk?: Buffer) => {
        if (chunk) chunks.push(chunk);
      });
      req.on("end", async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            authorityA: string;
            authorityB: string;
            burnerA: string;
            burnerB: string;
          };
          const authA = new PublicKey(body.authorityA);
          const authB = new PublicKey(body.authorityB);
          const burnerA = new PublicKey(body.burnerA);
          const burnerB = new PublicKey(body.burnerB);

          const sponsor = getSponsor();
          const conn = new Connection(DEVNET_RPC, "confirmed");

          if (!cachedMint) {
            cachedMint = await createMint(conn, sponsor, sponsor.publicKey, null, 6);
          }
          const mint = cachedMint;

          // Fund SOL for L1 table/delegation rent + top up MagicBlock L1 Magic Action Escrows
          // Enough for 10+ consecutive hands in one session!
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

          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              mint: mint.toBase58(),
              ataA: ataA.toBase58(),
              ataB: ataB.toBase58(),
              fundSig,
              initialChips: INITIAL_DEMO_CHIPS,
            })
          );
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      });
    });
  };

  return {
    name: "blind-call-devnet-sponsor",
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}
