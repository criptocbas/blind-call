import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  BlindCallClient,
  CHIP_UNIT,
  SIDE_LONG,
  SIDE_SHORT,
  createAttestedTeeSession,
} from "../src/index";

const DEVNET_RPC_HTTP = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";

const STAGING_URL = process.env.STAGING_URL || "http://127.0.0.1:18789";
const TARGET_HANDS = Number(process.env.TARGET_HANDS || "2");
const EXPECTED_PROFILE = process.env.EXPECTED_PROFILE || "compact";
const OUT_FILE = process.env.OUT_FILE || "";

async function verifyL1Tx(sig: string): Promise<{ slot: number; err: unknown; hasSettleLog: boolean }> {
  for (let n = 1; n <= 6; n++) {
    const resp = await fetch(DEVNET_RPC_HTTP, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: n,
        method: "getTransaction",
        params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }],
      }),
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        result?: { slot: number; meta?: { err: unknown; logMessages?: string[] } };
      };
      if (json.result) {
        const logs = json.result.meta?.logMessages ?? [];
        return {
          slot: json.result.slot,
          err: json.result.meta?.err ?? null,
          hasSettleLog: logs.some(
            (l) => l.includes("Instruction: SettlePayoutsL1") || l.includes("Instruction: ClaimPayout")
          ),
        };
      }
    }
    await new Promise((r) => setTimeout(r, 1000 * n));
  }
  throw new Error(`Unable to confirm L1 settlement tx ${sig} on Solana Devnet RPC`);
}

async function main() {
  const healthResp = await fetch(`${STAGING_URL}/api/health`);
  assert.equal(healthResp.ok, true, "Staging /api/health must be reachable");
  const health = (await healthResp.json()) as Record<string, unknown>;
  assert.equal(health.ok, true, `Staging unhealthy: ${JSON.stringify(health)}`);
  assert.equal(health.fundingProfile, EXPECTED_PROFILE, `Expected profile ${EXPECTED_PROFILE}, got ${health.fundingProfile}`);

  const authA = Keypair.generate();
  const authB = Keypair.generate();
  const burnerA = Keypair.generate();
  const burnerB = Keypair.generate();

  console.log(`\n=== Verifying '${EXPECTED_PROFILE}' Sponsorship Profile (${TARGET_HANDS} consecutive live Devnet + TEE hands) ===`);
  const [sponsorResp, sessionA, sessionB] = await Promise.all([
    fetch(`${STAGING_URL}/api/sponsor-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authorityA: authA.publicKey.toBase58(),
        authorityB: authB.publicKey.toBase58(),
        burnerA: burnerA.publicKey.toBase58(),
        burnerB: burnerB.publicKey.toBase58(),
      }),
    }),
    createAttestedTeeSession(burnerA),
    createAttestedTeeSession(burnerB, { skipAttestation: true }),
  ]);
  const rawSponsorBody = await sponsorResp.text();
  assert.equal(sponsorResp.ok, true, `Sponsor failed (${sponsorResp.status}): ${rawSponsorBody}`);
  const funded = JSON.parse(rawSponsorBody) as {
    mint: string;
    ataA: string;
    ataB: string;
    fundSig: string;
    initialChips: number;
    fundingProfile: string;
    allocatedSol: number;
  };
  assert.equal(funded.fundingProfile, EXPECTED_PROFILE);

  const clientA = new BlindCallClient({ authority: authA, burner: burnerA, session: sessionA });
  const clientB = new BlindCallClient({ authority: authB, burner: burnerB, session: sessionB });
  const l1 = new Connection(DEVNET_RPC_HTTP, "confirmed");
  const mint = new PublicKey(funded.mint);
  const ataA = new PublicKey(funded.ataA);
  const ataB = new PublicKey(funded.ataB);

  const authABefore = await l1.getBalance(authA.publicKey, "confirmed");
  const authBBefore = await l1.getBalance(authB.publicKey, "confirmed");
  const burnerABefore = await l1.getBalance(burnerA.publicKey, "confirmed");
  const burnerBBefore = await l1.getBalance(burnerB.publicKey, "confirmed");

  const hands: Array<Record<string, unknown>> = [];
  for (let i = 1; i <= TARGET_HANDS; i++) {
    const t0 = Date.now();
    const tableId = BigInt(Date.now()) * 100n + BigInt(i);
    const isLive = i % 2 === 0;
    const { bundle, timings } = await clientA.setupBotHand({
      tableId,
      mint,
      ataA,
      ataB,
      botAuthority: authB,
      botBurner: burnerB,
      botTeeClient: clientB,
      isTurboReplay: !isLive,
    });

    // Both seats seal cleanly on TEE
    await Promise.all([
      clientA.sealHand(bundle, 0, SIDE_LONG, 50, !isLive),
      clientB.sealHand(bundle, 1, SIDE_SHORT, 50, !isLive),
    ]);

    // On hand 2 (Live Pyth), also test live onchain Flip + immediate dual-seat atomic parity!
    let flipVerified = false;
    if (isLive && i === 2) {
      await clientB.flipSides(bundle, 1, false);
      const snapA = await clientA.fetchAtomicHandState(bundle, 0);
      assert(snapA.table && snapA.seat, "Atomic read after opponent Flip must succeed");
      flipVerified = true;
    }

    // Seat A raises +$10, Seat B folds -> fast deterministic settlement via Automatic Magic Action!
    await clientA.raise(bundle, 10 * CHIP_UNIT);
    const tSettleStart = Date.now();
    await clientB.fold(bundle);
    const { table: settled, proof } = await clientA.waitForL1Settlement(bundle, tSettleStart);

    assert.equal(settled.settled, true, `Hand ${i}: table.settled must be true`);
    assert.equal(proof.vaultAfter, 0, `Hand ${i}: vaultAfter must be 0`);
    assert.equal(
      proof.balAAfter + proof.balBAfter,
      funded.initialChips * 2,
      `Hand ${i}: total chips must conserve to ${funded.initialChips * 2}`
    );
    assert(proof.l1Signature, `Hand ${i}: missing L1 settlement signature`);
    const l1Check = await verifyL1Tx(proof.l1Signature);
    assert.equal(l1Check.err, null, `Hand ${i}: L1 tx error`);
    assert.equal(l1Check.hasSettleLog, true, `Hand ${i}: L1 tx missing settlement log`);

    const remA = await l1.getBalance(authA.publicKey, "confirmed");
    const remB = await l1.getBalance(authB.publicKey, "confirmed");
    console.log(
      `✅ [${EXPECTED_PROFILE}] Hand ${i}/${TARGET_HANDS} (${isLive ? "live" : "turbo"}) settled via ${proof.settledVia} in ${Date.now() - t0}ms | authA=${(remA / 1e9).toFixed(4)} SOL | authB=${(remB / 1e9).toFixed(4)} SOL | tx=${proof.l1Signature.slice(0, 12)}...`
    );

    hands.push({
      hand: i,
      mode: isLive ? "live" : "turbo",
      tablePda: bundle.tablePda.toBase58(),
      prepMs: timings.totalMs,
      totalMs: Date.now() - t0,
      flipVerified,
      settledVia: proof.settledVia,
      l1Signature: proof.l1Signature,
      l1Slot: l1Check.slot,
      balAAfter: proof.balAAfter,
      balBAfter: proof.balBAfter,
      vaultAfter: proof.vaultAfter,
      authARemainingLamports: remA,
      authBRemainingLamports: remB,
    });
  }

  const authAAfter = await l1.getBalance(authA.publicKey, "confirmed");
  const authBAfter = await l1.getBalance(authB.publicKey, "confirmed");
  const burnerAAfter = await l1.getBalance(burnerA.publicKey, "confirmed");
  const burnerBAfter = await l1.getBalance(burnerB.publicKey, "confirmed");

  const summary = {
    executedAt: new Date().toISOString(),
    profile: EXPECTED_PROFILE,
    targetHands: TARGET_HANDS,
    completedHands: hands.length,
    allocatedSol: funded.allocatedSol,
    sponsorTx: funded.fundSig,
    lamportsConsumed: {
      authABefore,
      authAAfter,
      authAPerHandAvg: Math.round((authABefore - authAAfter) / TARGET_HANDS),
      authBBefore,
      authBAfter,
      authBPerHandAvg: Math.round((authBBefore - authBAfter) / TARGET_HANDS),
      burnerABefore,
      burnerAAfter,
      burnerBBefore,
      burnerBAfter,
    },
    allAutomaticMagicActions: hands.every((h) => h.settledVia === "magic_action"),
    allVaultsZero: hands.every((h) => h.vaultAfter === 0),
    hands,
  };

  if (OUT_FILE) {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(summary, null, 2));
    console.log(`Saved ${EXPECTED_PROFILE} verification evidence to ${OUT_FILE}`);
  }
  console.log(
    `🏆 PROFILE '${EXPECTED_PROFILE}' PASSED ${TARGET_HANDS}/${TARGET_HANDS} HANDS! Avg burn: authA=${(summary.lamportsConsumed.authAPerHandAvg / 1e9).toFixed(5)} SOL/hand, authB=${(summary.lamportsConsumed.authBPerHandAvg / 1e9).toFixed(5)} SOL/hand | Remaining: authA=${(authAAfter / 1e9).toFixed(4)} SOL, authB=${(authBAfter / 1e9).toFixed(4)} SOL`
  );
}

main().catch((err) => {
  console.error("❌ Sponsorship profile verification failed:", err);
  process.exit(1);
});
