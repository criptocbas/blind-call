/**
 * BLIND CALL — Phase 2C Fresh-Browser Onboarding & Staging Readiness Verification
 *
 * Verifies the standalone production staging server (`PORT=8787 bun run start:staging`,
 * zero Vite dependency) from a completely fresh browser context (empty cookies/storage,
 * zero wallet extensions) on both Desktop (1366x860) and Mobile (390x844):
 *  - Enhanced `/api/health` readiness & security headers
 *  - Bad-input `400` validation on `/api/sponsor-session`
 *  - Fresh-browser end-to-end onboarding timing (`Play click` -> `Sealing ready`)
 *  - Complete Guided Ghost hand -> L1 `SettlePayoutsL1` Devnet RPC verification
 *  - 0 uncaught page errors, 0 console errors, 0 popups, 0 dialogs, 0px overflow
 */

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

const BASE_URL = process.env.BLIND_CALL_URL || "http://127.0.0.1:8787";
const DEVNET_RPC = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const ROOT_DIR = path.resolve(import.meta.dirname, "../../..");
const OUT_PATH = path.join(ROOT_DIR, "docs/evidence/phase2c-staging-onboarding.json");

function assert(cond, msg) {
  if (!cond) throw new Error(`STAGING ONBOARDING ASSERTION FAILED: ${msg}`);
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

async function verifyL1Tx(solscanHref) {
  const match = solscanHref?.match(/solscan\.io\/tx\/([1-9A-HJ-NP-Za-km-z]{64,96})/);
  assert(match, `Invalid Solscan link: ${solscanHref}`);
  const sig = match[1];
  for (let i = 0; i < 6; i++) {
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
      if (json?.result) {
        assert(json.result.meta?.err === null, `L1 tx ${sig} failed onchain`);
        return { signature: sig, slot: json.result.slot, txVersion: json.result.version ?? 0, err: null };
      }
    } catch {
      // retry transient RPC
    }
    await new Promise((r) => setTimeout(r, 900));
  }
  throw new Error(`Could not confirm L1 tx ${sig} on Devnet RPC`);
}

async function runFreshBrowserOnboarding(browser, label, viewport, isMobile = false) {
  const consoleErrors = [];
  const pageErrors = [];
  let popups = 0;
  let dialogs = 0;

  const ctx = await browser.newContext({
    viewport,
    ...(isMobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("popup", () => popups++);
  page.on("dialog", async (d) => {
    dialogs++;
    await d.dismiss();
  });

  const tNavStart = Date.now();
  await page.goto(BASE_URL, { waitUntil: "networkidle", timeout: 30_000 });
  await page.locator('[data-testid="play-hand-btn"]').waitFor({ state: "visible", timeout: 15_000 });
  const landingLoadMs = Date.now() - tNavStart;

  const landingOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  assert(!landingOverflow, `${label} landing horizontal overflow detected`);

  await page.click('[data-testid="mode-guided"]');
  const tPlayClick = Date.now();
  await page.click('[data-testid="play-hand-btn"]');
  await page.locator('[data-testid="seal-hand-btn"]').waitFor({ state: "visible", timeout: 60_000 });
  const timeToPlayableHandMs = Date.now() - tPlayClick;

  await page.click('[data-testid="seal-hand-btn"]');
  await page.locator('[data-testid="ghost-banner"]').waitFor({ state: "visible", timeout: 35_000 });
  // Wait for green V-recovery ticks before slamming Ghost Bluff Raise
  await page.waitForTimeout(3_000);

  const liveOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  assert(!liveOverflow, `${label} live arena horizontal overflow detected`);

  await page.click('[data-testid="btn-raise"]');
  await page.locator('[data-testid="showdown-modal"]').waitFor({ state: "visible", timeout: 60_000 });

  const headline = ((await page.locator('[data-testid="showdown-headline"]').textContent()) ?? "").trim();
  const netPnl = ((await page.locator('[data-testid="showdown-net-pnl"]').textContent()) ?? "").trim();
  const solscanHref = await page.locator('[data-testid="solscan-settlement-link"]').getAttribute("href");
  const totalHandMs = Date.now() - tPlayClick;

  assert(headline.includes("GHOST POT VICTORY"), `${label} expected GHOST POT VICTORY, got ${headline}`);
  const l1Proof = await verifyL1Tx(solscanHref);

  await ctx.close();

  assert(pageErrors.length === 0, `${label} uncaught page errors: ${pageErrors.join(" | ")}`);
  assert(consoleErrors.length === 0, `${label} console errors: ${consoleErrors.join(" | ")}`);
  assert(popups === 0 && dialogs === 0, `${label} unexpected popups/dialogs`);

  return {
    viewport: `${viewport.width}x${viewport.height}`,
    landingLoadMs,
    timeToPlayableHandMs,
    totalHandMs,
    headline,
    netPnl,
    horizontalOverflow: false,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    popups,
    dialogs,
    l1Proof,
  };
}

async function main() {
  console.log(`=== BLIND CALL Phase 2C Staging Readiness & Fresh-Browser Onboarding (${BASE_URL}) ===`);

  // 1. Verify enhanced /api/health + security headers
  const healthResp = await fetch(`${BASE_URL}/api/health`);
  assert(healthResp.ok, `/api/health returned ${healthResp.status}`);
  assert(
    healthResp.headers.get("x-content-type-options") === "nosniff",
    "Missing X-Content-Type-Options: nosniff header"
  );
  assert(healthResp.headers.get("x-frame-options") === "DENY", "Missing X-Frame-Options: DENY header");

  const health = await healthResp.json();
  assert(health.ok === true, `Health not ok: ${JSON.stringify(health)}`);
  assert(health.runtime === "standalone-staging", `Unexpected runtime: ${health.runtime}`);
  assert(health.programDeployed === true, "Program not marked deployed on Devnet");
  assert(health.teeReachable === true, "TEE not reachable");
  assert(health.pythFeedFresh === true, "Pyth feed not fresh");
  assert(
    health.estimatedSessionsRemaining >= 2,
    `Insufficient sponsor session capacity: ${health.estimatedSessionsRemaining} (${health.sponsorBalanceSol} SOL)`
  );
  console.log("✅ /api/health & security headers verified:", {
    sponsorBalanceSol: health.sponsorBalanceSol,
    fundingProfile: health.fundingProfile,
    estimatedSolPerSession: health.estimatedSolPerSession,
    estimatedSessionsRemaining: health.estimatedSessionsRemaining,
    capacityStatus: health.capacityStatus,
    rpcLatencyMs: health.rpcLatencyMs,
    pythPriceUsd: health.pythPriceUsd,
    demoMint: health.demoMint,
  });

  // 2. Verify invalid sponsor payload returns clean 400
  const badResp = await fetch(`${BASE_URL}/api/sponsor-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ authorityA: "not-a-pubkey", authorityB: "x", burnerA: "y", burnerB: "z" }),
  });
  assert(badResp.status === 400, `Expected 400 on invalid pubkey, got ${badResp.status}`);
  console.log("✅ /api/sponsor-session input validation verified (400 on malformed keys)");

  // 3. Fresh-browser onboarding verification (Desktop + Mobile)
  const executablePath = findChromium();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const desktop = await runFreshBrowserOnboarding(browser, "Desktop", { width: 1366, height: 860 }, false);
  console.log("✅ Fresh Desktop Onboarding passed:", desktop);

  const mobile = await runFreshBrowserOnboarding(browser, "Mobile", { width: 390, height: 844 }, true);
  console.log("✅ Fresh Mobile Onboarding passed:", mobile);

  await browser.close();

  const report = {
    executedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    health,
    securityHeadersVerified: true,
    invalidInputValidationStatus: badResp.status,
    desktopFreshBrowser: desktop,
    mobileFreshBrowser: mobile,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n🏆 STAGING READINESS & FRESH-BROWSER ONBOARDING VERIFIED! Saved to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error("\n❌ STAGING ONBOARDING VERIFICATION FAILED:", err);
  process.exit(1);
});
