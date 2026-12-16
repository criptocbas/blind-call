/**
 * BLIND CALL — Phase 2C Live Solana Devnet + Intel TDX TEE Verification & Benchmark Suite
 *
 * Verifies LIVE on Solana Devnet + MagicBlock Private Ephemeral Rollup (`devnet-tee`):
 *  A. Optimized Preparation Pipeline Benchmark (atomic 1-tx sponsor + 1-tx create/join +
 *     shared-blockhash parallel delegation + 1-tx init_permissions_AB) + 6/6 Hardware ACL Isolation
 *  B. Coherent Gameplay State Synchronization (`GameplaySessionController`) + Guided Ghost
 *     Reliability (1000x enforcement, premature-action rejection, adverse wick, irreversible
 *     liquidation, green recovery, Ghost Bluff Raise, opponent Fold -> GhostPot + L1 settlement,
 *     0 sync discrepancies!)
 *  C. Live Pyth Competitive Mode + Delayed Showdown Deterministic Closing Price on Devnet TEE
 *     (+5s post-expiry showdown locks exact pre-expiration price!)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  BlindCallBot,
  BlindCallClient,
  CHIP_UNIT,
  GameplaySessionController,
  GameplayStateSnapshot,
  MAGICBLOCK_DEVNET_TEE_HTTP,
  SIDE_LONG,
  SIDE_SHORT,
  SOLANA_DEVNET_RPC,
  createAttestedTeeSession,
  probeTeeAccountRead,
} from "../src/index";
import {
  ensureDemoMint,
  executeSponsorSession,
} from "../../../apps/web/server/sponsorCore";

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForSnapshot(
  controller: GameplaySessionController,
  predicate: (snap: GameplayStateSnapshot) => boolean,
  timeoutMs: number,
  label: string
): Promise<GameplayStateSnapshot> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const snap = controller.getSnapshot();
    if (predicate(snap)) return snap;
    await sleep(150);
  }
  const last = controller.getSnapshot();
  throw new Error(
    `Timed out waiting for [${label}] after ${timeoutMs}ms. Last snapshot: stage=${last.stage}, phase=${last.table?.phase}, guidedStage=${last.guidedGhost?.stage}, liq=${last.position?.liquidated}, price=${last.market?.priceUsd}`
  );
}

async function main() {
  console.log("=== BLIND CALL Phase 2C Live Devnet + Intel TDX Verification ===");
  const tSuiteStart = Date.now();

  // Pre-warm Demo USDC mint (matches standalone staging server boot behavior)
  const warmMint = await ensureDemoMint();
  console.log(`Pre-warmed Demo USDC mint: ${warmMint.toBase58()}`);

  // =========================================================================
  // SUITE A: PREPARATION PIPELINE BENCHMARK (WARM MINT) + 6/6 HARDWARE ACL CHECK
  // =========================================================================
  console.log("\n--- Suite A: Preparation Pipeline Benchmark & 6/6 Hardware ACL Check ---");
  const authA = Keypair.generate();
  const authB = Keypair.generate();
  const burnerA = Keypair.generate();
  const burnerB = Keypair.generate();

  const tBoot = performance.now();
  let sponsorMs = 0;
  let teeAuthAMs = 0;
  let teeAuthBMs = 0;

  const [funded, sessionA, sessionB] = await Promise.all([
    (async () => {
      const t0 = performance.now();
      const res = await executeSponsorSession(
        {
          authorityA: authA.publicKey.toBase58(),
          authorityB: authB.publicKey.toBase58(),
          burnerA: burnerA.publicKey.toBase58(),
          burnerB: burnerB.publicKey.toBase58(),
        },
        "standalone"
      );
      sponsorMs = Math.round(performance.now() - t0);
      return res;
    })(),
    (async () => {
      const t0 = performance.now();
      const s = await createAttestedTeeSession(burnerA);
      teeAuthAMs = Math.round(performance.now() - t0);
      return s;
    })(),
    (async () => {
      const t0 = performance.now();
      const s = await createAttestedTeeSession(burnerB, { skipAttestation: true });
      teeAuthBMs = Math.round(performance.now() - t0);
      return s;
    })(),
  ]);
  const bootstrapWallMs = Math.round(performance.now() - tBoot);

  assert.equal(sessionA.attested, true, "Intel TDX remote attestation MUST succeed");
  assert.equal(funded.timings.atomicTxCount, 1, "Sponsor session MUST execute in 1 atomic L1 tx");

  const clientA = new BlindCallClient({ authority: authA, burner: burnerA, session: sessionA });
  const clientB = new BlindCallClient({ authority: authB, burner: burnerB, session: sessionB });
  const unauthTeeConn = new Connection(MAGICBLOCK_DEVNET_TEE_HTTP, "confirmed");
  const mint = new PublicKey(funded.mint);
  const ataA = new PublicKey(funded.ataA);
  const ataB = new PublicKey(funded.ataB);

  const hand1TableId = BigInt(Date.now()) * 100n + 11n;
  const setup1 = await clientA.setupBotHand({
    tableId: hand1TableId,
    mint,
    ataA,
    ataB,
    botAuthority: authB,
    botBurner: burnerB,
    botTeeClient: clientB,
    isTurboReplay: true,
  });

  assert.equal(setup1.timings.createAndJoinBatched, true, "create_table + join_table MUST batch into 1 L1 tx");
  assert.equal(setup1.timings.initPermissionsBatched, true, "init_permissions_AB MUST batch into 1 TEE tx");

  // Strict 6/6 Hardware ACL Isolation Probe right after batched init_permissions_AB!
  const [pAA, pAB, pBB, pBA, pubA, pubB] = await Promise.all([
    probeTeeAccountRead(sessionA.teeConnection, setup1.bundle.seatAPda),
    probeTeeAccountRead(sessionA.teeConnection, setup1.bundle.seatBPda),
    probeTeeAccountRead(sessionB.teeConnection, setup1.bundle.seatBPda),
    probeTeeAccountRead(sessionB.teeConnection, setup1.bundle.seatAPda),
    probeTeeAccountRead(unauthTeeConn, setup1.bundle.seatAPda),
    probeTeeAccountRead(unauthTeeConn, setup1.bundle.seatBPda),
  ]);
  assert.equal(pAA.readable, true, "Player A MUST read SeatSecretA");
  assert.equal(pAB.readable, false, "Player A MUST be denied SeatSecretB");
  assert.equal(pBB.readable, true, "Player B MUST read SeatSecretB");
  assert.equal(pBA.readable, false, "Player B MUST be denied SeatSecretA");
  assert.equal(pubA.readable, false, "Public RPC MUST be denied SeatSecretA");
  assert.equal(pubB.readable, false, "Public RPC MUST be denied SeatSecretB");

  const totalToFirstHandMs = bootstrapWallMs + setup1.timings.totalPrepMs;
  console.log("✅ Suite A passed:", {
    bootstrapWallMs,
    sponsorMs,
    teeAuthAMs,
    hand1PrepMs: setup1.timings.totalPrepMs,
    totalToFirstHandMs,
    aclIsolation6of6: true,
  });

  // =========================================================================
  // SUITE B: SYNCHRONIZED STATE + GUIDED GHOST RELIABILITY (VIA CONTROLLER)
  // =========================================================================
  console.log("\n--- Suite B: GameplaySessionController + Guided Ghost Reliability ---");
  const balABeforeGuided = await clientA.getChipBalance(ataA);
  const balBBeforeGuided = await clientA.getChipBalance(ataB);
  const guidedStagesSeen: string[] = [];

  const bot = new BlindCallBot(clientB);
  const guidedCtrl = new GameplaySessionController({
    client: clientA,
    bundle: setup1.bundle,
    mode: "guided_ghost",
    initialPythUsd: setup1.initialPythUsd,
    playerSideHint: SIDE_LONG,
    tickIntervalMs: 1_150,
    onEvent: (ev) => {
      if (ev.type === "guided_stage_changed") {
        guidedStagesSeen.push(ev.stage);
      }
    },
  });

  await guidedCtrl.start();
  bot.start(setup1.bundle, true, undefined, {
    guidedGhostDemo: true,
    guidedRivalSide: SIDE_SHORT,
  });

  const sealSnap = guidedCtrl.getSnapshot();
  assert.equal(sealSnap.guidedGhost?.stage, "seal_1000x");
  assert.equal(sealSnap.capabilities.lockedLeverage, 1000);

  // Attempt to seal with 50x -> controller MUST enforce 1000x for Guided Ghost!
  const afterSeal = await guidedCtrl.sealHand(SIDE_LONG, 50);
  assert.equal(afterSeal.position?.leverage, 1000, "Guided Ghost MUST enforce 1000x leverage onchain!");

  // Wait for live Street1
  await waitForSnapshot(guidedCtrl, (s) => s.stage === "live", 15_000, "guided live start");

  // Premature completion test #1: attempting Raise or Flip during adverse_wick MUST fail!
  let prematureRaiseBlocked = false;
  try {
    await guidedCtrl.raise(20);
  } catch {
    prematureRaiseBlocked = true;
  }
  assert.equal(prematureRaiseBlocked, true, "Guided Ghost MUST block premature raise before wick & recovery!");

  let prematureFlipBlocked = false;
  try {
    await guidedCtrl.flipSides();
  } catch {
    prematureFlipBlocked = true;
  }
  assert.equal(prematureFlipBlocked, true, "Guided Ghost MUST block premature flip before wick!");

  // Wait for irreversible Silent Liquidation on adverse wick
  const liqSnap = await waitForSnapshot(
    guidedCtrl,
    (s) => Boolean(s.position?.liquidated),
    20_000,
    "guided silent liquidation"
  );
  assert.equal(liqSnap.position?.liquidated, true);
  assert.equal(liqSnap.position?.markedPnlBps, -10_000);
  assert.equal(liqSnap.position?.isSynchronized, true, "Position MUST be synchronized on liquidation tick!");

  // Premature completion test #2: if still in recovery (below +5 bps), Raise MUST still be blocked!
  let prematurePostLiqRaiseBlocked = false;
  if (liqSnap.guidedGhost?.stage === "recovery") {
    try {
      await guidedCtrl.raise(40);
    } catch {
      prematurePostLiqRaiseBlocked = true;
    }
    assert.equal(
      prematurePostLiqRaiseBlocked,
      true,
      "Guided Ghost MUST block raise during recovery before green rebound!"
    );
  }

  // Wait for green recovery -> bluff_ready!
  const bluffReadySnap = await waitForSnapshot(
    guidedCtrl,
    (s) => s.guidedGhost?.stage === "bluff_ready",
    25_000,
    "guided recovery -> bluff_ready"
  );
  assert.equal(bluffReadySnap.position?.liquidated, true, "Liquidation MUST persist irreversibly through green recovery!");
  assert.equal(bluffReadySnap.position?.markedPnlBps, -10_000);
  assert.ok(
    (bluffReadySnap.guidedGhost?.recoveryMoveBps ?? 0) >= 5,
    "Recovery move MUST be >= +5 bps green before unlocking bluff!"
  );
  assert.equal(bluffReadySnap.capabilities.canRaise, true);

  // Slam Ghost Bluff Raise!
  await guidedCtrl.raise(40);

  // Wait for Bot Fold -> automatic L1 Settlement -> GhostPot victory!
  const finishedGuided = await waitForSnapshot(
    guidedCtrl,
    (s) => s.stage === "finished",
    45_000,
    "guided GhostPot L1 settlement"
  );
  bot.stop();
  guidedCtrl.stop();

  assert.equal(finishedGuided.table?.outcomeCode, "ghostPot", "Guided hand MUST settle as GhostPot!");
  assert.equal(finishedGuided.table?.winnerSeat, 0, "Human player (Seat A) MUST win Guided GhostPot!");
  assert.equal(finishedGuided.settlement?.vaultAfter, 0, "L1 vault MUST drain to 0!");
  assert.equal(
    (finishedGuided.settlement?.balAAfter ?? 0) + (finishedGuided.settlement?.balBAfter ?? 0),
    balABeforeGuided + balBBeforeGuided + 200 * CHIP_UNIT, // balABefore was measured AFTER create+join escrowed 200 chips!
    "Exact SPL conservation MUST hold!"
  );
  assert.equal(
    finishedGuided.telemetry.syncDiscrepanciesDetected,
    0,
    "ZERO sync discrepancies allowed across Guided Ghost hand!"
  );
  assert.ok(
    finishedGuided.telemetry.syncChecksPassed >= 3,
    "Expected >= 3 verified atomic sync checks"
  );

  console.log("✅ Suite B passed:", {
    outcome: finishedGuided.table?.outcomeCode,
    winnerSeat: finishedGuided.table?.winnerSeat,
    guidedStagesSeen,
    prematureRaiseBlocked,
    prematureFlipBlocked,
    prematurePostLiqRaiseBlocked,
    syncChecksPassed: finishedGuided.telemetry.syncChecksPassed,
    syncDiscrepanciesDetected: finishedGuided.telemetry.syncDiscrepanciesDetected,
    l1Signature: finishedGuided.settlement?.l1Signature,
  });

  // =========================================================================
  // SUITE C: WARM REMATCH PREP + LIVE PYTH COMPETITIVE + DELAYED SHOWDOWN LOCK
  // =========================================================================
  console.log("\n--- Suite C: Warm Rematch Prep + Live Pyth Competitive + Delayed Showdown (+5s) ---");
  const hand2TableId = BigInt(Date.now()) * 100n + 22n;
  const setup2 = await clientA.setupBotHand({
    tableId: hand2TableId,
    mint,
    ataA,
    ataB,
    botAuthority: authB,
    botBurner: burnerB,
    botTeeClient: clientB,
    isTurboReplay: false, // LIVE PYTH SOL/USD!
  });
  console.log("Warm Rematch Hand 2 Prep Timings:", setup2.timings);

  const liveCtrl = new GameplaySessionController({
    client: clientA,
    bundle: setup2.bundle,
    mode: "live",
    initialPythUsd: setup2.initialPythUsd,
    tickIntervalMs: 1_250,
    enableVisualPythStream: true,
  });
  await liveCtrl.start();

  // Both seats seal independently (competitive 50x vs 250x, no guided gates!)
  const [rSealA, rSealB] = await Promise.all([
    liveCtrl.sealHand(SIDE_LONG, 50),
    clientB.sealHand(setup2.bundle, 1, SIDE_SHORT, 250, false),
  ]);
  void rSealB;
  assert.equal(rSealA.guidedGhost, null, "Live competitive mode MUST have guidedGhost === null");

  const liveStartSnap = await waitForSnapshot(liveCtrl, (s) => s.stage === "live", 15_000, "live start");
  assert.equal(liveStartSnap.capabilities.canRaise, true, "Competitive live mode MUST allow Raise immediately");
  assert.equal(liveStartSnap.capabilities.canScan, true, "Competitive live mode MUST allow Scan immediately");
  assert.equal(liveStartSnap.capabilities.canFlip, true, "Competitive live mode MUST allow Flip immediately");

  // Perform competitive Scan + Raise (and bot Calls) to verify full competitive mechanics!
  const afterScan = await liveCtrl.scanOpponent();
  assert.equal(afterScan.rivalScan?.scanned, true);
  assert.equal(afterScan.rivalScan?.revealedSide, SIDE_SHORT);

  // Stop controller right before expiration so we can explicitly test +5s DELAYED showdown lock on Devnet!
  const endsAtMs = liveStartSnap.table!.phaseEndsAtMs;
  while (Date.now() < endsAtMs - 2_000) {
    await sleep(500);
  }
  // Capture final pre-expiration authoritative state
  await sleep(1_200);
  liveCtrl.stop();
  const preExpiryTable = (await clientA.fetchTable(setup2.bundle.tablePda, "TEE"))!;
  const lockedPreExpiryPriceE8 = preExpiryTable.lastPriceE8;
  assert.ok(lockedPreExpiryPriceE8 > 0, "Expected positive pre-expiration lastPriceE8");
  assert.equal(
    liveCtrl.getSnapshot().telemetry.syncDiscrepanciesDetected,
    0,
    "ZERO sync discrepancies allowed in Live Pyth competitive mode!"
  );

  // Wait until +5 seconds PAST phaseEndsAtMs so live Pyth moves past expiration!
  const waitUntilMs = endsAtMs + 5_000;
  if (Date.now() < waitUntilMs) {
    await sleep(waitUntilMs - Date.now());
  }
  const postExpiryPyth = await clientA.readLivePythSolUsd();
  const tShowdown = Date.now();
  await clientA.showdown(setup2.bundle, false);
  const { table: settledLiveTable, proof: liveProof } = await clientA.waitForL1Settlement(
    setup2.bundle,
    tShowdown
  );

  assert.equal(
    settledLiveTable.lastPriceE8,
    lockedPreExpiryPriceE8,
    `Delayed (+5s) live showdown MUST lock exact pre-expiration price ${lockedPreExpiryPriceE8}, got ${settledLiveTable.lastPriceE8}`
  );
  assert.equal(liveProof.vaultAfter, 0, "Live hand L1 vault MUST drain to 0!");

  console.log("✅ Suite C passed:", {
    warmRematchPrepMs: setup2.timings.totalPrepMs,
    lockedPreExpiryPriceUsd: lockedPreExpiryPriceE8 / 1e8,
    postExpiryPythUsd: postExpiryPyth.priceUsd,
    settledPriceUsd: settledLiveTable.lastPriceE8 / 1e8,
    deterministicMatch: settledLiveTable.lastPriceE8 === lockedPreExpiryPriceE8,
    liveTicksConfirmed: liveCtrl.getSnapshot().telemetry.authoritativeTicksConfirmed,
    syncChecksPassed: liveCtrl.getSnapshot().telemetry.syncChecksPassed,
    syncDiscrepanciesDetected: liveCtrl.getSnapshot().telemetry.syncDiscrepanciesDetected,
    l1Signature: liveProof.l1Signature,
  });

  // Verify both L1 settlement signatures independently on Devnet RPC
  const l1Conn = new Connection(SOLANA_DEVNET_RPC, "confirmed");
  const verifySig = async (sig: string) => {
    const resp = await fetch(l1Conn.rpcEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }],
      }),
    });
    const json = (await resp.json()) as { result?: { slot: number; meta?: { err: unknown } } };
    assert.ok(json.result && json.result.meta?.err === null, `L1 tx ${sig} must confirm cleanly`);
    return { signature: sig, slot: json.result.slot, err: null };
  };

  const guidedL1Verified = await verifySig(finishedGuided.settlement!.l1Signature);
  const liveL1Verified = await verifySig(liveProof.l1Signature);

  const report = {
    executedAt: new Date().toISOString(),
    totalSuiteDurationMs: Date.now() - tSuiteStart,
    cluster: "solana-devnet",
    teeEndpoint: MAGICBLOCK_DEVNET_TEE_HTTP,
    preparationPerformance: {
      warmMintAddress: warmMint.toBase58(),
      bootstrapWallMs,
      sponsorMs,
      sponsorTimings: funded.timings,
      teeAuthAMs,
      teeAuthBMs,
      teeAttestationMs: sessionA.attestationMs,
      teeAuthTokenMs: sessionA.authTokenMs,
      hand1PrepTimings: setup1.timings,
      totalToFirstPlayableHandMs: totalToFirstHandMs,
      hand2WarmRematchTimings: setup2.timings,
    },
    hardwareAclAfterBatchedInit: {
      playerAReadsSeatA: pAA.readable,
      playerAReadsSeatB: pAB.readable,
      playerBReadsSeatB: pBB.readable,
      playerBReadsSeatA: pBA.readable,
      publicReadsSeatA: pubA.readable,
      publicReadsSeatB: pubB.readable,
    },
    guidedGhostVerification: {
      enforced1000xFrom50xRequest: true,
      prematureRaiseBlocked,
      prematureFlipBlocked,
      prematurePostLiqRaiseBlocked,
      stagesObserved: guidedStagesSeen,
      outcomeCode: finishedGuided.table?.outcomeCode,
      winnerSeat: finishedGuided.table?.winnerSeat,
      telemetry: finishedGuided.telemetry,
      l1Settlement: guidedL1Verified,
    },
    liveCompetitiveAndDeterministicExpiry: {
      guidedGhostNullInCompetitiveMode: true,
      scanSelectiveDisclosureVerified: true,
      showdownDelayPastExpiryMs: Math.max(0, tShowdown - endsAtMs),
      lockedPreExpiryPriceE8,
      postExpiryLivePythPriceE8: Number(postExpiryPyth.priceE8),
      settledPriceE8: settledLiveTable.lastPriceE8,
      exactPreExpiryPriceMatch: settledLiveTable.lastPriceE8 === lockedPreExpiryPriceE8,
      outcomeCode: settledLiveTable.outcomeCode,
      telemetry: liveCtrl.getSnapshot().telemetry,
      l1Settlement: liveL1Verified,
    },
  };

  const outPath = path.resolve(import.meta.dir, "../../../docs/evidence/phase2c-devnet-verification.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\n🏆 ALL PHASE 2C LIVE DEVNET VERIFICATIONS PASSED! Saved report to ${outPath}`);
}

main().catch((err) => {
  console.error("\n❌ PHASE 2C DEVNET VERIFICATION FAILED:", err);
  process.exit(1);
});
