import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { Connection } from "@solana/web3.js";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  playwright = require("/usr/lib/node_modules/@playwright/cli/node_modules/playwright");
}
const { chromium } = playwright;

const BASE_URL = process.env.BLIND_CALL_URL || "http://127.0.0.1:8787";
const DEVNET_RPC = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const ROOT_DIR = path.resolve(import.meta.dirname, "../../..");
const EVIDENCE_DIR = path.join(ROOT_DIR, "docs/evidence");
const DESKTOP_SHOTS = path.join(EVIDENCE_DIR, "screenshots/desktop");
const MOBILE_SHOTS = path.join(EVIDENCE_DIR, "screenshots/mobile");
const RECORDINGS_DIR = path.join(EVIDENCE_DIR, "recordings");
const RAW_VIDEO_DIR = path.join(RECORDINGS_DIR, "_raw");

fs.mkdirSync(DESKTOP_SHOTS, { recursive: true });
fs.mkdirSync(MOBILE_SHOTS, { recursive: true });
fs.mkdirSync(RAW_VIDEO_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`PHASE 2B E2E ASSERTION FAILED: ${msg}`);
}

function findChromium() {
  const candidates = [
    process.env.CHROMIUM_EXECUTABLE_PATH,
    "/usr/sbin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    path.join(process.env.HOME || "", ".cache/ms-playwright/chromium-1243/chrome-linux64/chrome"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

async function safeClick(page, selector, timeoutMs = 2000) {
  const loc = page.locator(selector);
  try {
    await loc.waitFor({ state: "visible", timeout: timeoutMs });
    if (await loc.isDisabled()) return false;
    await loc.click({ timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function verifyL1SettlementReceiptOnchain(_conn, solscanHref) {
  assert(solscanHref && solscanHref.includes("solscan.io/tx/"), `Invalid Solscan link: ${solscanHref}`);
  const match = solscanHref.match(/solscan\.io\/tx\/([1-9A-HJ-NP-Za-km-z]{64,96})/);
  assert(match, `Could not parse signature from ${solscanHref}`);
  const sig = match[1];

  // Query Solana Devnet RPC with maxSupportedTransactionVersion: 1 (Devnet Magic Action txs use v1!)
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const resp = await fetch(DEVNET_RPC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTransaction",
          params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }],
        }),
      });
      const json = await resp.json();
      const tx = json?.result;
      if (tx) {
        assert(tx.meta && tx.meta.err === null, `L1 settlement tx ${sig} failed onchain: ${JSON.stringify(tx.meta?.err)}`);
        const logs = tx.meta.logMessages ?? [];
        const hasSettleLog = logs.some(
          (l) =>
            l.includes("SettlePayoutsL1") ||
            l.includes("ClaimPayout") ||
            l.includes("3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h")
        );
        assert(hasSettleLog, `L1 tx ${sig} missing Blind Call settlement program log`);
        return {
          signature: sig,
          slot: tx.slot,
          blockTime: tx.blockTime ?? null,
          txVersion: tx.version ?? 0,
          confirmedOnDevnetRpc: true,
          err: null,
        };
      }
    } catch {
      // retry transient RPC delay / 429
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Could not verify L1 settlement signature ${sig} on Solana Devnet RPC`);
}

async function startCdpVideoRecorder(context, page, framesDir) {
  fs.mkdirSync(framesDir, { recursive: true });
  const cdp = await context.newCDPSession(page);
  let frameIdx = 0;
  const frameTimestamps = [];

  cdp.on("Page.screencastFrame", async (event) => {
    const idx = frameIdx++;
    frameTimestamps.push(Date.now());
    const filename = path.join(framesDir, `frame_${String(idx).padStart(5, "0")}.jpg`);
    fs.writeFileSync(filename, Buffer.from(event.data, "base64"));
    await cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
  });

  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 88,
    maxWidth: 1280,
    maxHeight: 800,
    everyNthFrame: 2,
  });

  return {
    stopAndEncodeMp4: async (outMp4) => {
      await cdp.send("Page.stopScreencast").catch(() => {});
      await cdp.detach().catch(() => {});
      if (frameIdx < 2) return false;

      // Build ffmpeg concat list with real inter-frame durations for accurate real-time playback!
      const listPath = path.join(framesDir, "frames.txt");
      const lines = [];
      for (let i = 0; i < frameIdx; i++) {
        const fname = path.join(framesDir, `frame_${String(i).padStart(5, "0")}.jpg`);
        const dtSec =
          i < frameTimestamps.length - 1
            ? Math.max(0.04, Math.min(2.0, (frameTimestamps[i + 1] - frameTimestamps[i]) / 1000))
            : 1.5;
        lines.push(`file '${fname}'`);
        lines.push(`duration ${dtSec.toFixed(3)}`);
      }
      // Repeat last frame per ffmpeg concat demuxer spec
      lines.push(`file '${path.join(framesDir, `frame_${String(frameIdx - 1).padStart(5, "0")}.jpg`)}'`);
      fs.writeFileSync(listPath, lines.join("\n"));

      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-vf",
          "scale=trunc(iw/2)*2:trunc(ih/2)*2",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-r",
          "24",
          "-movflags",
          "+faststart",
          "-crf",
          "23",
          outMp4,
        ],
        { stdio: "ignore" }
      );
      return true;
    },
  };
}

async function main() {
  const l1Conn = new Connection(DEVNET_RPC, "confirmed");
  const executablePath = findChromium();

  // 1. Independently verify standalone staging server health (zero Vite dependency!)
  console.log(`Checking standalone staging health at ${BASE_URL}/api/health ...`);
  const healthResp = await fetch(`${BASE_URL}/api/health`);
  assert(healthResp.ok, `Health endpoint failed with status ${healthResp.status}`);
  const health = await healthResp.json();
  assert(health.ok === true, `Staging sponsor unhealthy: ${JSON.stringify(health)}`);
  assert(
    health.runtime === "standalone-staging",
    `Expected standalone-staging runtime, got ${health.runtime}`
  );
  console.log(`✅ Standalone staging healthy:`, health);

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const desktopConsoleErrors = [];
  const desktopPageErrors = [];
  let desktopPopups = 0;
  let desktopDialogs = 0;

  // =========================================================================
  // PART A: DESKTOP SUITE (1366x860) WITH VIDEO RECORDING OF HAND 1
  // =========================================================================
  console.log(`\n=== PART A: Desktop Suite (1366x860) ===`);
  const desktopCtx = await browser.newContext({
    viewport: { width: 1366, height: 860 },
  });
  const page = await desktopCtx.newPage();
  const recorder = await startCdpVideoRecorder(desktopCtx, page, RAW_VIDEO_DIR);
  page.on("pageerror", (e) => desktopPageErrors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") desktopConsoleErrors.push(m.text());
  });
  page.on("popup", () => desktopPopups++);
  page.on("dialog", async (d) => {
    desktopDialogs++;
    await d.dismiss();
  });

  await page.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
  await page.locator('[data-testid="play-hand-btn"]').waitFor({ state: "visible", timeout: 15_000 });
  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  assert(!desktopOverflow, "Desktop landing has horizontal overflow!");
  await page.screenshot({ path: path.join(DESKTOP_SHOTS, "01-landing.png") });
  console.log("Captured desktop/01-landing.png");

  const desktopHands = [];

  // --- HAND 1: EXPLICITLY LABELED GUIDED GHOST POT VICTORY (HUMAN WINS!) ---
  {
    const handStart = Date.now();
    console.log("\n--- Desktop Hand 1: Guided Ghost Bluff Demo (LONG 1000x -> Transient Liq -> Recovery -> Bluff Fold -> Human Ghost Pot Victory) ---");
    await page.click('[data-testid="mode-guided"]');
    await page.click('[data-testid="play-hand-btn"]');

    await page.locator('[data-testid="seal-hand-btn"]').waitFor({ state: "visible", timeout: 90_000 });
    await page.click('[data-testid="pick-long"]');
    await page.click('[data-testid="pick-lev-1000"]');
    await page.screenshot({ path: path.join(DESKTOP_SHOTS, "02-sealing.png") });
    console.log("Captured desktop/02-sealing.png");

    await page.click('[data-testid="seal-hand-btn"]');
    await page.locator('[data-testid="btn-raise"]').waitFor({ state: "visible", timeout: 30_000 });

    // Wait for real in-TEE silent liquidation on the flash wick!
    await page.locator('[data-testid="ghost-banner"]').waitFor({ state: "visible", timeout: 30_000 });
    console.log("  [!] Human player SILENTLY LIQUIDATED on TEE flash wick!");
    // Wait ~2.6s for V-shaped recovery ticks to paint clearly on the chart before capturing & bluffing
    await page.waitForTimeout(2_600);
    await page.screenshot({ path: path.join(DESKTOP_SHOTS, "03-ghost-liquidated.png") });
    console.log("Captured desktop/03-ghost-liquidated.png");

    // Slam Ghost Bluff Raise!
    const raised = await safeClick(page, '[data-testid="btn-raise"]', 4000);
    assert(raised, "Failed to click Ghost Bluff RAISE button!");
    console.log("  -> Human Ghost slammed BLUFF RAISE! Waiting for VEX-09 onchain Fold & L1 Settlement...");

    await page.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 60_000 });
    const headline = ((await page.locator('[data-testid="showdown-headline"]').textContent()) ?? "").trim();
    const netPnl = ((await page.locator('[data-testid="showdown-net-pnl"]').textContent()) ?? "").trim();
    const solscanHref = await page.locator('[data-testid="solscan-settlement-link"]').getAttribute("href");
    const telemetry = await page.evaluate(() => window.__BLIND_CALL_TELEMETRY__ ?? null);

    assert(headline.includes("GHOST POT VICTORY"), `Expected GHOST POT VICTORY headline, got: ${headline}`);
    assert(netPnl.includes("+$") && netPnl.includes("NET PROFIT"), `Expected positive net profit, got: ${netPnl}`);
    await page.screenshot({ path: path.join(DESKTOP_SHOTS, "04-ghost-pot-victory.png") });
    console.log(`Captured desktop/04-ghost-pot-victory.png | ${headline} | ${netPnl}`);

    // Open Proof Drawer & verify TDX + sampling telemetry
    await page.click('[data-testid="open-proof-drawer"]');
    await page.waitForTimeout(450);
    const drawerText = (await page.locator("aside").textContent()) ?? "";
    assert(drawerText.includes("Intel TDX Verified"), "Proof drawer missing Intel TDX Verified");
    assert(drawerText.includes("DENIED BY ACL"), "Proof drawer missing DENIED BY ACL");
    await page.screenshot({ path: path.join(DESKTOP_SHOTS, "05-proof-drawer.png") });
    console.log("Captured desktop/05-proof-drawer.png");
    await page.click('aside button:has-text("CLOSE")');

    const l1Proof = await verifyL1SettlementReceiptOnchain(l1Conn, solscanHref);
    console.log(`✅ Hand 1 L1 Settlement verified on Devnet RPC: ${l1Proof.signature} (slot ${l1Proof.slot})`);

    desktopHands.push({
      hand: 1,
      mode: "guided_ghost",
      humanGhostPotVictory: true,
      headline,
      netPnl,
      durationMs: Date.now() - handStart,
      telemetry,
      l1Proof,
    });
  }

  // Stop CDP screencast cleanly after Hand 1 & encode real-time H.264 MP4!
  const outMp4 = path.join(RECORDINGS_DIR, "guided-ghost-pot-hand.mp4");
  const encoded = await recorder.stopAndEncodeMp4(outMp4);
  fs.rmSync(RAW_VIDEO_DIR, { recursive: true, force: true });
  await desktopCtx.close();
  const recordedVideoMp4 = encoded ? "docs/evidence/recordings/guided-ghost-pot-hand.mp4" : null;
  if (encoded) {
    console.log(`🎬 Saved complete browser hand screen recording to ${outMp4}`);
  }

  // --- PART A2: DESKTOP COMPETITIVE HANDS (LIVE PYTH + TURBO REPLAY) ---
  const compCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const cpage = await compCtx.newPage();
  cpage.on("pageerror", (e) => desktopPageErrors.push(e.message));
  cpage.on("console", (m) => {
    if (m.type() === "error") desktopConsoleErrors.push(m.text());
  });
  cpage.on("popup", () => desktopPopups++);
  cpage.on("dialog", async (d) => {
    desktopDialogs++;
    await d.dismiss();
  });

  await cpage.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
  await cpage.locator('[data-testid="play-hand-btn"]').waitFor({ state: "visible", timeout: 15_000 });

  // Hand 2: Competitive LIVE PYTH SOL/USD — Scan selective disclosure + Flip + Telemetry
  {
    const handStart = Date.now();
    console.log("\n--- Desktop Hand 2: Competitive LIVE PYTH SOL/USD (Scan Selective Disclosure + Flip + Visual-vs-Auth Telemetry) ---");
    await cpage.click('[data-testid="mode-live"]');
    await cpage.click('[data-testid="play-hand-btn"]');
    await cpage.locator('[data-testid="seal-hand-btn"]').waitFor({ state: "visible", timeout: 90_000 });
    await cpage.click('[data-testid="pick-short"]');
    await cpage.click('[data-testid="pick-lev-250"]');
    await cpage.click('[data-testid="seal-hand-btn"]');
    await cpage.locator('[data-testid="btn-raise"]').waitFor({ state: "visible", timeout: 30_000 });

    let didScan = false;
    let didFlip = false;
    let didRaise = false;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (await cpage.locator('[data-testid="showdown-modal"]').isVisible()) break;

      const callText = (await cpage.locator('[data-testid="btn-call"]').textContent().catch(() => "")) ?? "";
      if (callText.includes("CALL $")) {
        await safeClick(cpage, '[data-testid="btn-call"]', 1200);
        await cpage.waitForTimeout(1000);
        continue;
      }

      if (!didScan && (await safeClick(cpage, '[data-testid="btn-scan"]', 1000))) {
        didScan = true;
        await cpage.waitForTimeout(1500);
        const oppDir = ((await cpage.locator('[data-testid="opponent-direction-card"]').textContent()) ?? "").trim();
        const oppLev = ((await cpage.locator('[data-testid="opponent-leverage-card"]').textContent()) ?? "").trim();
        assert(oppDir.includes("LONG") || oppDir.includes("SHORT"), `Scan did not reveal opponent direction card: ${oppDir}`);
        assert(oppLev.includes("??X"), `Scan leaked opponent leverage card: ${oppLev}`);
        await cpage.screenshot({ path: path.join(DESKTOP_SHOTS, "06-live-pyth-scan-reveal.png") });
        console.log(`Captured desktop/06-live-pyth-scan-reveal.png | OppDir=${oppDir} | OppLev=${oppLev}`);
      }

      if (didScan && !didFlip && (await safeClick(cpage, '[data-testid="btn-flip"]', 1000))) {
        didFlip = true;
        await cpage.waitForTimeout(1400);
        const myDir = ((await cpage.locator('[data-testid="player-direction-card"]').textContent()) ?? "").trim();
        assert(myDir.includes("LONG"), `Flip did not reverse SHORT -> LONG: ${myDir}`);
        await cpage.screenshot({ path: path.join(DESKTOP_SHOTS, "07-counter-flip-live.png") });
        console.log(`Captured desktop/07-counter-flip-live.png | MyDir=${myDir}`);
      }

      if (didFlip && !didRaise && Date.now() - handStart > 16_000 && (await safeClick(cpage, '[data-testid="btn-raise"]', 1000))) {
        didRaise = true;
      }
      await cpage.waitForTimeout(750);
    }

    await cpage.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 45_000 });
    const headline = ((await cpage.locator('[data-testid="showdown-headline"]').textContent()) ?? "").trim();
    const netPnl = ((await cpage.locator('[data-testid="showdown-net-pnl"]').textContent()) ?? "").trim();
    const solscanHref = await cpage.locator('[data-testid="solscan-settlement-link"]').getAttribute("href");
    const telemetry = await cpage.evaluate(() => window.__BLIND_CALL_TELEMETRY__ ?? null);
    await cpage.screenshot({ path: path.join(DESKTOP_SHOTS, "08-live-showdown.png") });
    console.log(`Captured desktop/08-live-showdown.png | ${headline} | ${netPnl} | telemetry:`, telemetry);

    assert(
      telemetry && telemetry.authoritativeTicksConfirmed >= (headline.includes("FOLD") ? 3 : 8),
      `Expected sufficient authoritative live Pyth ticks, got ${JSON.stringify(telemetry)}`
    );
    const l1Proof = await verifyL1SettlementReceiptOnchain(l1Conn, solscanHref);
    console.log(`✅ Hand 2 L1 Settlement verified on Devnet RPC: ${l1Proof.signature} (slot ${l1Proof.slot})`);

    desktopHands.push({
      hand: 2,
      mode: "live",
      scanSelectiveDisclosureVerified: didScan,
      flipVerified: didFlip,
      headline,
      netPnl,
      durationMs: Date.now() - handStart,
      telemetry,
      l1Proof,
    });
  }

  // Hand 3: Competitive TURBO REPLAY via Rematch
  {
    const handStart = Date.now();
    console.log("\n--- Desktop Hand 3: Competitive TURBO VOL REPLAY (via Rematch) ---");
    await cpage.click('[data-testid="rematch-mode-turbo"]');
    await cpage.click('[data-testid="rematch-btn"]');
    await cpage.locator('[data-testid="seal-hand-btn"]').waitFor({ state: "visible", timeout: 90_000 });
    await cpage.click('[data-testid="pick-long"]');
    await cpage.click('[data-testid="pick-lev-1000"]');
    await cpage.click('[data-testid="seal-hand-btn"]');
    await cpage.locator('[data-testid="btn-raise"]').waitFor({ state: "visible", timeout: 30_000 });

    let didRaise = false;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (await cpage.locator('[data-testid="showdown-modal"]').isVisible()) break;
      const callText = (await cpage.locator('[data-testid="btn-call"]').textContent().catch(() => "")) ?? "";
      if (callText.includes("CALL $")) {
        await safeClick(cpage, '[data-testid="btn-call"]', 1200);
        await cpage.waitForTimeout(1000);
        continue;
      }
      if (!didRaise && (await safeClick(cpage, '[data-testid="btn-raise"]', 1000))) {
        didRaise = true;
      }
      await cpage.waitForTimeout(750);
    }

    await cpage.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 45_000 });
    const headline = ((await cpage.locator('[data-testid="showdown-headline"]').textContent()) ?? "").trim();
    const netPnl = ((await cpage.locator('[data-testid="showdown-net-pnl"]').textContent()) ?? "").trim();
    const solscanHref = await cpage.locator('[data-testid="solscan-settlement-link"]').getAttribute("href");
    const telemetry = await cpage.evaluate(() => window.__BLIND_CALL_TELEMETRY__ ?? null);
    const l1Proof = await verifyL1SettlementReceiptOnchain(l1Conn, solscanHref);
    console.log(`✅ Hand 3 Settled: ${headline} | ${netPnl} | L1: ${l1Proof.signature}`);

    desktopHands.push({
      hand: 3,
      mode: "turbo",
      headline,
      netPnl,
      durationMs: Date.now() - handStart,
      telemetry,
      l1Proof,
    });
  }
  await compCtx.close();

  // =========================================================================
  // PART B: MOBILE RESPONSIVE SUITE (390x844 iPhone 14 Viewport)
  // =========================================================================
  console.log(`\n=== PART B: Mobile Suite (390x844) ===`);
  const mobileConsoleErrors = [];
  const mobilePageErrors = [];
  let mobilePopups = 0;
  let mobileDialogs = 0;

  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const mpage = await mobileCtx.newPage();
  mpage.on("pageerror", (e) => mobilePageErrors.push(e.message));
  mpage.on("console", (m) => {
    if (m.type() === "error") mobileConsoleErrors.push(m.text());
  });
  mpage.on("popup", () => mobilePopups++);
  mpage.on("dialog", async (d) => {
    mobileDialogs++;
    await d.dismiss();
  });

  await mpage.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
  await mpage.locator('[data-testid="play-hand-btn"]').waitFor({ state: "visible", timeout: 15_000 });
  const mOverflowLanding = await mpage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!mOverflowLanding, "Mobile landing has horizontal overflow!");
  await mpage.screenshot({ path: path.join(MOBILE_SHOTS, "01-landing-mobile.png") });
  console.log("Captured mobile/01-landing-mobile.png");

  await mpage.click('[data-testid="mode-guided"]');
  await mpage.click('[data-testid="play-hand-btn"]');
  await mpage.locator('[data-testid="seal-hand-btn"]').waitFor({ state: "visible", timeout: 90_000 });
  const mOverflowSealing = await mpage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!mOverflowSealing, "Mobile sealing has horizontal overflow!");
  await mpage.screenshot({ path: path.join(MOBILE_SHOTS, "02-sealing-mobile.png") });
  console.log("Captured mobile/02-sealing-mobile.png");

  await mpage.click('[data-testid="seal-hand-btn"]');
  await mpage.locator('[data-testid="ghost-banner"]').waitFor({ state: "visible", timeout: 45_000 });
  await mpage.waitForTimeout(2_000);
  const mOverflowLive = await mpage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!mOverflowLive, "Mobile live hand has horizontal overflow!");
  await mpage.screenshot({ path: path.join(MOBILE_SHOTS, "03-live-hand-mobile.png") });
  console.log("Captured mobile/03-live-hand-mobile.png");

  await safeClick(mpage, '[data-testid="btn-raise"]', 4000);
  await mpage.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 60_000 });
  const mHeadline = ((await mpage.locator('[data-testid="showdown-headline"]').textContent()) ?? "").trim();
  const mNetPnl = ((await mpage.locator('[data-testid="showdown-net-pnl"]').textContent()) ?? "").trim();
  const mSolscanHref = await mpage.locator('[data-testid="solscan-settlement-link"]').getAttribute("href");
  await mpage.screenshot({ path: path.join(MOBILE_SHOTS, "04-showdown-mobile.png") });
  console.log(`Captured mobile/04-showdown-mobile.png | ${mHeadline} | ${mNetPnl}`);

  const mL1Proof = await verifyL1SettlementReceiptOnchain(l1Conn, mSolscanHref);
  console.log(`✅ Mobile Hand L1 Settlement verified on Devnet RPC: ${mL1Proof.signature} (slot ${mL1Proof.slot})`);
  await mobileCtx.close();
  await browser.close();

  assert(desktopPageErrors.length === 0, `Desktop uncaught page errors: ${desktopPageErrors.join(" | ")}`);
  assert(mobilePageErrors.length === 0, `Mobile uncaught page errors: ${mobilePageErrors.join(" | ")}`);
  assert(desktopPopups === 0 && mobilePopups === 0, `Unexpected browser popups observed!`);
  assert(desktopDialogs === 0 && mobileDialogs === 0, `Unexpected browser dialogs observed!`);

  const report = {
    executedAt: new Date().toISOString(),
    stagingServer: {
      url: BASE_URL,
      runtime: health.runtime,
      sponsorPubkey: health.sponsorPubkey,
      sponsorBalanceSol: health.sponsorBalanceSol,
      independentOfVite: true,
    },
    instrumentation: {
      desktopUncaughtPageErrors: desktopPageErrors.length,
      mobileUncaughtPageErrors: mobilePageErrors.length,
      walletPopupsObserved: desktopPopups + mobilePopups,
      browserDialogsObserved: desktopDialogs + mobileDialogs,
      desktopConsoleErrors: desktopConsoleErrors,
      mobileConsoleErrors: mobileConsoleErrors,
    },
    desktopHands,
    mobileHand: {
      viewport: "390x844",
      mode: "guided_ghost",
      horizontalOverflowDetected: false,
      headline: mHeadline,
      netPnl: mNetPnl,
      l1Proof: mL1Proof,
    },
    artifacts: {
      recordingMp4: recordedVideoMp4,
      desktopScreenshots: [
        "docs/evidence/screenshots/desktop/01-landing.png",
        "docs/evidence/screenshots/desktop/02-sealing.png",
        "docs/evidence/screenshots/desktop/03-ghost-liquidated.png",
        "docs/evidence/screenshots/desktop/04-ghost-pot-victory.png",
        "docs/evidence/screenshots/desktop/05-proof-drawer.png",
        "docs/evidence/screenshots/desktop/06-live-pyth-scan-reveal.png",
        "docs/evidence/screenshots/desktop/07-counter-flip-live.png",
        "docs/evidence/screenshots/desktop/08-live-showdown.png",
      ],
      mobileScreenshots: [
        "docs/evidence/screenshots/mobile/01-landing-mobile.png",
        "docs/evidence/screenshots/mobile/02-sealing-mobile.png",
        "docs/evidence/screenshots/mobile/03-live-hand-mobile.png",
        "docs/evidence/screenshots/mobile/04-showdown-mobile.png",
      ],
    },
  };

  const outPath = path.join(EVIDENCE_DIR, "phase2b-browser-e2e.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\n🏆 PHASE 2B DESKTOP + MOBILE + VIDEO + ONCHAIN RECEIPT SUITE PASSED!`);
  console.log(`Console errors captured: desktop=${desktopConsoleErrors.length}, mobile=${mobileConsoleErrors.length}`);
  if (desktopConsoleErrors.length) console.log("Desktop console errors:", desktopConsoleErrors);
  if (mobileConsoleErrors.length) console.log("Mobile console errors:", mobileConsoleErrors);
  console.log(`Saved report to ${outPath}`);
}

main().catch((err) => {
  console.error("\n❌ PHASE 2B BROWSER E2E FAILED:", err);
  process.exit(1);
});
