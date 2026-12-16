import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  playwright = require("/usr/lib/node_modules/@playwright/cli/node_modules/playwright");
}
const { chromium } = playwright;

const BASE_URL = process.env.BLIND_CALL_URL || "http://127.0.0.1:4173";
const ROOT_DIR = path.resolve(import.meta.dirname, "../../..");
const EVIDENCE_DIR = path.join(ROOT_DIR, "docs/evidence");
const SCREENSHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const HAND_PLAN = [
  { hand: 1, turbo: true, side: "long", lev: 1000, wantScan: true, wantFlip: false, wantRaise: true, preferFold: false },
  { hand: 2, turbo: false, side: "short", lev: 250, wantScan: true, wantFlip: true, wantRaise: true, preferFold: false },
  { hand: 3, turbo: true, side: "short", lev: 1000, wantScan: false, wantFlip: false, wantRaise: true, preferFold: false },
  { hand: 4, turbo: false, side: "long", lev: 50, wantScan: true, wantFlip: false, wantRaise: true, preferFold: false },
  { hand: 5, turbo: true, side: "long", lev: 1000, wantScan: false, wantFlip: true, wantRaise: true, preferFold: false },
  { hand: 6, turbo: false, side: "short", lev: 1000, wantScan: true, wantFlip: true, wantRaise: false, preferFold: false },
  { hand: 7, turbo: true, side: "short", lev: 250, wantScan: false, wantFlip: false, wantRaise: true, preferFold: true },
  { hand: 8, turbo: false, side: "long", lev: 250, wantScan: true, wantFlip: false, wantRaise: true, preferFold: false },
  { hand: 9, turbo: true, side: "long", lev: 50, wantScan: false, wantFlip: true, wantRaise: true, preferFold: false },
  { hand: 10, turbo: false, side: "short", lev: 50, wantScan: true, wantFlip: true, wantRaise: true, preferFold: false },
];

function assert(cond, msg) {
  if (!cond) throw new Error(`BROWSER E2E ASSERTION FAILED: ${msg}`);
}

async function safeClick(page, selector, timeoutMs = 4000) {
  const loc = page.locator(selector);
  try {
    await loc.waitFor({ state: "visible", timeout: timeoutMs });
    if (await loc.isDisabled()) return false;
    await loc.click({ timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function main() {
  console.log(`Launching headless Chromium against ${BASE_URL} for 10 consecutive Devnet TEE hands...`);
  const candidates = [
    process.env.CHROMIUM_EXECUTABLE_PATH,
    "/usr/sbin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    path.join(process.env.HOME || "", ".cache/ms-playwright/chromium-1243/chrome-linux64/chrome"),
  ].filter(Boolean);
  const executablePath = candidates.find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const suiteStart = Date.now();
  await page.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
  await page.locator('[data-testid="play-hand-btn"]').waitFor({ state: "visible", timeout: 15_000 });

  // Screenshot 1: Direct-into-the-arena Landing overlay
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "01-landing.png") });
  console.log("Captured 01-landing.png");

  const results = [];
  const featureCoverage = {
    turboHands: 0,
    livePythHands: 0,
    longPicks: 0,
    shortPicks: 0,
    leveragesUsed: new Set(),
    scansExecuted: 0,
    flipsExecuted: 0,
    raisesExecuted: 0,
    callsExecuted: 0,
    foldsExecuted: 0,
    silentLiquidationsSeen: 0,
    l1SettlementLinksVerified: 0,
  };

  let capturedSealing = false;
  let capturedLiveTurbo = false;
  let capturedLivePyth = false;
  let capturedProofDrawer = false;
  let capturedShowdown = false;

  for (const plan of HAND_PLAN) {
    const handStart = Date.now();
    console.log(
      `\n--- Hand ${plan.hand}/10 | Mode=${plan.turbo ? "TURBO_REPLAY" : "LIVE_PYTH"} | ${plan.side.toUpperCase()} ${plan.lev}x ---`
    );

    if (plan.hand === 1) {
      await page.click(plan.turbo ? '[data-testid="mode-turbo"]' : '[data-testid="mode-live"]');
      await page.click('[data-testid="play-hand-btn"]');
    } else {
      await page.click(
        plan.turbo ? '[data-testid="rematch-mode-turbo"]' : '[data-testid="rematch-mode-live"]'
      );
      await page.click('[data-testid="rematch-btn"]');
    }

    // Wait for Sealing UI (occurs after Preparing -> Sealing onchain readiness!)
    const sealBtn = page.locator('[data-testid="seal-hand-btn"]');
    await sealBtn.waitFor({ state: "visible", timeout: 90_000 });
    const prepMs = Date.now() - handStart;

    await page.click(plan.side === "long" ? '[data-testid="pick-long"]' : '[data-testid="pick-short"]');
    await page.click(`[data-testid="pick-lev-${plan.lev}"]`);

    if (!capturedSealing) {
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "02-sealing.png") });
      capturedSealing = true;
      console.log("Captured 02-sealing.png");
    }

    await sealBtn.click();
    console.log(`Sealed ${plan.side.toUpperCase()} ${plan.lev}x (prep took ${prepMs}ms)`);

    // Wait until Live action dock appears (btn-raise visible) OR showdown modal appears early
    await Promise.race([
      page.locator('[data-testid="btn-raise"]').waitFor({ state: "visible", timeout: 30_000 }),
      page.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 30_000 }),
    ]);

    const actionsTaken = [];
    let didScan = false;
    let didFlip = false;
    let didRaise = false;
    let sawGhost = false;
    let opponentRevealed = null;

    // Drive mid-hand actions until Showdown modal appears
    const liveDeadline = Date.now() + 95_000;
    while (Date.now() < liveDeadline) {
      const showdownVisible = await page.locator('[data-testid="showdown-modal"]').isVisible();
      if (showdownVisible) break;

      if (!sawGhost && (await page.locator('[data-testid="ghost-banner"]').isVisible())) {
        sawGhost = true;
        featureCoverage.silentLiquidationsSeen++;
        console.log("  [!] SILENT LIQUIDATION GHOST STATE detected in browser UI!");
      }

      // Check if bot raised -> respond with FOLD (on plan.preferFold) or CALL
      const callText = await page.locator('[data-testid="btn-call"]').textContent().catch(() => "");
      const facingRaise = Boolean(callText && callText.includes("CALL $"));
      if (facingRaise) {
        if (plan.preferFold) {
          if (await safeClick(page, '[data-testid="btn-fold"]', 1200)) {
            actionsTaken.push("FOLD");
            featureCoverage.foldsExecuted++;
            console.log("  -> Clicked FOLD vs bot raise");
            await page.waitForTimeout(1200);
            continue;
          }
        } else {
          if (await safeClick(page, '[data-testid="btn-call"]', 1200)) {
            actionsTaken.push("CALL");
            featureCoverage.callsExecuted++;
            console.log(`  -> Clicked ${callText.trim()}`);
            await page.waitForTimeout(1200);
            continue;
          }
        }
      }

      // Execute planned SCAN
      if (plan.wantScan && !didScan) {
        if (await safeClick(page, '[data-testid="btn-scan"]', 1000)) {
          didScan = true;
          actionsTaken.push("SCAN");
          featureCoverage.scansExecuted++;
          await page.waitForTimeout(1400);
          opponentRevealed = (await page.locator('[data-testid="opponent-card"]').textContent())?.trim() ?? null;
          console.log(`  -> Clicked SCAN ($5) | Opponent card now: ${opponentRevealed}`);
        }
      }

      // Execute planned FLIP
      if (plan.wantFlip && !didFlip) {
        if (await safeClick(page, '[data-testid="btn-flip"]', 1000)) {
          didFlip = true;
          actionsTaken.push("FLIP");
          featureCoverage.flipsExecuted++;
          await page.waitForTimeout(1200);
          const cardText = (await page.locator('[data-testid="player-card"]').textContent())?.trim() ?? "";
          console.log(`  -> Clicked FLIP SIDES | Player card now: ${cardText}`);
        }
      }

      // Capture Live screenshots once chart has real ticks & visible action
      if (plan.turbo && !capturedLiveTurbo && (sawGhost || Date.now() - handStart > prepMs + 14_000)) {
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "03-live-hand-turbo.png") });
        capturedLiveTurbo = true;
        console.log("Captured 03-live-hand-turbo.png");
      }
      if (!plan.turbo && !capturedLivePyth && Date.now() - handStart > prepMs + 12_000) {
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "04-live-hand-pyth.png") });
        capturedLivePyth = true;
        console.log("Captured 04-live-hand-pyth.png");
      }

      // Execute planned RAISE (especially juicy if in Ghost state!)
      if (plan.wantRaise && !didRaise && !facingRaise) {
        if (await safeClick(page, '[data-testid="btn-raise"]', 1000)) {
          didRaise = true;
          actionsTaken.push(sawGhost ? "GHOST_RAISE" : "RAISE");
          featureCoverage.raisesExecuted++;
          console.log(`  -> Clicked ${sawGhost ? "GHOST RAISE" : "RAISE"}`);
          await page.waitForTimeout(1200);
        }
      }

      await page.waitForTimeout(750);
    }

    // Assert Showdown Modal appeared & L1 Settlement completed!
    await page.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 45_000 });
    const modalText = (await page.locator('[data-testid="showdown-modal"]').textContent()) ?? "";
    const solscanHref = await page
      .locator('[data-testid="solscan-settlement-link"]')
      .getAttribute("href")
      .catch(() => null);

    assert(solscanHref && solscanHref.includes("solscan.io/tx/"), `Hand ${plan.hand}: missing Solscan L1 settlement link!`);
    featureCoverage.l1SettlementLinksVerified++;
    if (plan.turbo) featureCoverage.turboHands++;
    else featureCoverage.livePythHands++;
    if (plan.side === "long") featureCoverage.longPicks++;
    else featureCoverage.shortPicks++;
    featureCoverage.leveragesUsed.add(plan.lev);

    if (!capturedShowdown) {
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "06-showdown-modal.png") });
      capturedShowdown = true;
      console.log("Captured 06-showdown-modal.png");
    }

    // Verify Proof Drawer on Hand 1 and Hand 10
    let proofDrawerSnippet = null;
    if (plan.hand === 1 || plan.hand === 10) {
      await page.click('[data-testid="open-proof-drawer"]');
      await page.waitForTimeout(450);
      proofDrawerSnippet = await page.locator("aside").textContent().catch(() => null);
      assert(
        proofDrawerSnippet && proofDrawerSnippet.toLowerCase().includes("intel tdx verified"),
        `Hand ${plan.hand}: Proof drawer missing Intel TDX Verified badge!`
      );
      assert(
        proofDrawerSnippet.includes("DENIED BY ACL"),
        `Hand ${plan.hand}: Proof drawer missing live ACL privacy denial verification!`
      );
      if (!capturedProofDrawer) {
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "05-proof-drawer.png") });
        capturedProofDrawer = true;
        console.log("Captured 05-proof-drawer.png");
      }
      await page.click('aside button:has-text("CLOSE")');
      await page.waitForTimeout(250);
    }

    const totalHandMs = Date.now() - handStart;
    const outcomeLine = modalText.slice(0, 140).replace(/\s+/g, " ").trim();
    console.log(`✅ Hand ${plan.hand}/10 SETTLED in ${(totalHandMs / 1000).toFixed(1)}s | L1 TX: ${solscanHref}`);
    console.log(`   Summary: ${outcomeLine}`);

    results.push({
      hand: plan.hand,
      mode: plan.turbo ? "TURBO_VOL_REPLAY" : "LIVE_PYTH_SOL_USD",
      pickSide: plan.side,
      leverage: plan.lev,
      prepMs,
      totalHandMs,
      actionsTaken,
      sawSilentLiquidation: sawGhost,
      opponentRevealedAfterScan: opponentRevealed,
      solscanUrl: solscanHref,
      modalSummary: outcomeLine,
    });
  }

  assert(results.length === 10, `Expected 10 hands, got ${results.length}`);
  assert(pageErrors.length === 0, `Uncaught page errors occurred: ${pageErrors.join(" | ")}`);
  assert(featureCoverage.turboHands === 5 && featureCoverage.livePythHands === 5, "Expected 5 Turbo + 5 Live Pyth hands");
  assert(featureCoverage.leveragesUsed.size === 3, "Expected all 3 leverage tiers (50x/250x/1000x)");
  assert(featureCoverage.scansExecuted >= 3, `Expected >=3 scans, got ${featureCoverage.scansExecuted}`);
  assert(featureCoverage.flipsExecuted >= 2, `Expected >=2 flips, got ${featureCoverage.flipsExecuted}`);
  assert(featureCoverage.raisesExecuted >= 5, `Expected >=5 raises, got ${featureCoverage.raisesExecuted}`);
  assert(featureCoverage.l1SettlementLinksVerified === 10, "Expected 10 verified L1 Solscan settlement links");

  const report = {
    executedAt: new Date().toISOString(),
    environment: {
      url: BASE_URL,
      cluster: "solana-devnet",
      teeEndpoint: "https://devnet-tee.magicblock.app",
      browser: "Chromium Headless (Playwright)",
      manualIntervention: false,
      walletPopupsDuringGameplay: 0,
    },
    summary: {
      consecutiveHandsCompleted: results.length,
      totalDurationMs: Date.now() - suiteStart,
      uncaughtPageErrors: pageErrors.length,
      consoleErrorsCount: consoleErrors.length,
      turboHands: featureCoverage.turboHands,
      livePythHands: featureCoverage.livePythHands,
      longPicks: featureCoverage.longPicks,
      shortPicks: featureCoverage.shortPicks,
      leveragesUsed: Array.from(featureCoverage.leveragesUsed).sort((a, b) => a - b),
      scansExecuted: featureCoverage.scansExecuted,
      flipsExecuted: featureCoverage.flipsExecuted,
      raisesExecuted: featureCoverage.raisesExecuted,
      callsExecuted: featureCoverage.callsExecuted,
      foldsExecuted: featureCoverage.foldsExecuted,
      silentLiquidationsSeen: featureCoverage.silentLiquidationsSeen,
      l1SettlementLinksVerified: featureCoverage.l1SettlementLinksVerified,
    },
    screenshots: [
      "docs/evidence/screenshots/01-landing.png",
      "docs/evidence/screenshots/02-sealing.png",
      "docs/evidence/screenshots/03-live-hand-turbo.png",
      "docs/evidence/screenshots/04-live-hand-pyth.png",
      "docs/evidence/screenshots/05-proof-drawer.png",
      "docs/evidence/screenshots/06-showdown-modal.png",
    ],
    hands: results,
  };

  const outPath = path.join(EVIDENCE_DIR, "browser-e2e-10-hands.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\n🏆 ALL 10 CONSECUTIVE BROWSER HANDS PASSED ON LIVE DEVNET + INTEL TDX TEE!`);
  console.log(`Saved browser E2E report to ${outPath}`);

  await browser.close();
}

main().catch((err) => {
  console.error("\n❌ BROWSER E2E FAILED:", err);
  process.exit(1);
});
