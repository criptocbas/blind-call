// Controlled integrated browser recovery verification on live Solana Devnet + MagicBlock TEE.
// Uses compact sponsorship (1 funding for 2 hands):
//   Hand 1 (Live Pyth): interrupts TEE connectivity mid-hand past 00:00.0, verifies visible delayed/recovery UI,
//                       restores connectivity, reconciles to exactly one L1 settlement & empty vault.
//   Hand 2 (Guided Ghost rematch): runs uninterrupted on the same funded session, verifies clean rematch & L1 settlement.
// Clearly separates simulated Playwright network interruption from real Devnet L1/TEE execution.

const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const outDir =
  process.env.REVIEW_DIR ||
  path.resolve(__dirname, "../../../docs/evidence/phase2c-stabilization/browser-recovery");
const url = "http://127.0.0.1:" + (process.env.PORT || 18792);

fs.mkdirSync(outDir, { recursive: true });

async function main() {
  const browser = await chromium.launch({
    executablePath: "/usr/sbin/chromium",
    headless: true,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const id = (t) => page.getByTestId(t);
    const press = async (t) => {
      await id(t).waitFor({ state: "visible", timeout: 30_000 });
      await id(t).click();
    };

    let fundingCount = 0;
    let interruptionActive = false;
    let abortedTeeRequests = 0;
    const expectedInterruptionErrors = [];
    const unexpectedErrors = [];
    const pageErrors = [];

    page.on("request", (req) => {
      if (req.url().endsWith("/api/sponsor-session")) fundingCount++;
    });
    page.on("pageerror", (err) => pageErrors.push(err.message || err.name));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text().slice(0, 140);
        if (interruptionActive) {
          expectedInterruptionErrors.push(text);
        } else {
          unexpectedErrors.push(text);
        }
      }
    });

    // Track exact showdown modal appearances to guarantee exactly-once terminal settlement per hand.
    await page.addInitScript(() => {
      window.__RECOVERY_AUDIT__ = {
        showdownModalMounts: 0,
        lastModalOpen: false,
      };
      const obs = new MutationObserver(() => {
        const open = Boolean(document.querySelector('[data-testid="showdown-modal"]'));
        if (open && !window.__RECOVERY_AUDIT__.lastModalOpen) {
          window.__RECOVERY_AUDIT__.showdownModalMounts++;
        }
        window.__RECOVERY_AUDIT__.lastModalOpen = open;
      });
      window.addEventListener("DOMContentLoaded", () => {
        obs.observe(document.body, { childList: true, subtree: true });
      });
    });

    const tOpen = Date.now();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await id("play-hand-btn").waitFor({ state: "visible", timeout: 20_000 });
    const landingMs = Date.now() - tOpen;

    // === HAND 1: LIVE PYTH WITH CONTROLLED TEE CONNECTIVITY INTERRUPTION ===
    await press("mode-live");
    const hand1Start = Date.now();
    await press("play-hand-btn");
    await page.waitForSelector('[data-testid="seal-hand-btn"]:enabled,.fault', { timeout: 30_000 });
    if (await page.locator(".fault").count()) {
      throw new Error("Hand 1 setup fault: " + (await page.locator(".fault").innerText()));
    }
    const hand1PrepMs = Date.now() - hand1Start;

    await press("pick-lev-50");
    await press("pick-short");
    await press("seal-hand-btn");

    // Wait for live stage and let at least ~8 seconds of real Live Pyth ticks flow before interrupting!
    await page.waitForSelector('[data-stage="live"]', { timeout: 20_000 });
    await page.waitForTimeout(8_000);

    const clockBeforeInterrupt = await page.locator(".clock, [data-testid='hand-clock']").first().innerText().catch(() => "live");

    // Inject controlled simulated TEE connectivity interruption (HTTP 503 on MagicBlock TEE only)
    const interruptedAtMs = Date.now();
    interruptionActive = true;
    const teeRoutePattern = "**/devnet-tee.magicblock.app/**";
    const teeRouteHandler = async (route) => {
      abortedTeeRequests++;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Simulated TEE connectivity outage (503)" }),
      });
    };
    await page.route(teeRoutePattern, teeRouteHandler);
    console.log("Hand 1: Simulated TEE 503 interruption started at", new Date(interruptedAtMs).toISOString());

    // Wait until hand expires AND visible delayed/recovery UI appears!
    await id("sync-delayed").waitFor({ state: "visible", timeout: 45_000 });
    await id("recover-expired-hand-btn").waitFor({ state: "visible", timeout: 45_000 });
    const delayedObservedAtMs = Date.now();
    const delayedBannerText = await id("sync-delayed").innerText();
    const recoverBtnText = await id("recover-expired-hand-btn").innerText();
    const recoverBtnEnabled = await id("recover-expired-hand-btn").isEnabled();
    const raiseDisabledWhileDelayed = await id("btn-raise").isDisabled();
    const scanDisabledWhileDelayed = await id("btn-scan").isDisabled();

    assert(
      delayedBannerText.includes("HAND EXPIRED"),
      "Expected HAND EXPIRED in sync-delayed banner, got: " + delayedBannerText
    );
    assert.equal(recoverBtnEnabled, true, "Expected recover-expired-hand-btn to be enabled");
    assert.equal(raiseDisabledWhileDelayed, true, "Expected Raise locked while expired/delayed");
    assert.equal(scanDisabledWhileDelayed, true, "Expected Scan locked while expired/delayed");
    console.log("Hand 1: Observed delayed recovery UI:", delayedBannerText.replace(/\n/g, " | "));

    // Restore real MagicBlock TEE connectivity
    await page.unroute(teeRoutePattern, teeRouteHandler);
    const restoredAtMs = Date.now();
    // Brief grace window for any in-flight aborted requests already queued in Chromium before clearing console bucket
    setTimeout(() => {
      interruptionActive = false;
    }, 600);
    console.log("Hand 1: Connectivity restored after", restoredAtMs - interruptedAtMs, "ms (", abortedTeeRequests, "blocked TEE requests)");

    // Trigger manual recovery via the visible recovery button (coordinating cleanly with any watchdog attempt!)
    let recoveryTrigger = "automatic_watchdog";
    if (await id("recover-expired-hand-btn").isVisible().catch(() => false)) {
      await id("recover-expired-hand-btn").click().catch(() => {});
      recoveryTrigger = "manual_button_click";
    }

    // Wait for confirmed L1 settlement modal
    await id("showdown-modal").waitFor({ state: "visible", timeout: 60_000 });
    const hand1SettledAtMs = Date.now();
    await page.waitForTimeout(1_500); // Allow any duplicate modal/event bug to manifest if present

    const hand1Result = await page.evaluate(() => ({
      showdownModalMounts: window.__RECOVERY_AUDIT__.showdownModalMounts,
      ...document.querySelector(".receipt").dataset,
      headline: document.querySelector(".receipt h2").innerText,
      netText: document.querySelector('[data-testid="showdown-net-pnl"]').innerText,
      href: document.querySelector('[data-testid="solscan-settlement-link"]')?.href,
      sync: window.__BLIND_CALL_TELEMETRY__,
    }));

    assert.equal(hand1Result.showdownModalMounts, 1, "Hand 1 must have exactly one terminal settlement modal");
    assert.equal(hand1Result.vault, "0", "Hand 1 vault must be empty (0)");
    assert(hand1Result.href, "Hand 1 must have L1 Solscan receipt link");
    assert.equal(hand1Result.sync.syncDiscrepanciesDetected, 0, "Hand 1 must have 0 sync discrepancies");
    console.log(
      "Hand 1 recovered:",
      hand1Result.headline,
      "| via:",
      hand1Result.via,
      "| trigger:",
      recoveryTrigger,
      "| recoveryMs:",
      hand1SettledAtMs - restoredAtMs,
      "| vault:",
      hand1Result.vault
    );

    // === HAND 2: UNINTERRUPTED REMATCH ON THE SAME FUNDED SESSION ===
    await press("rematch-mode-guided");
    const hand2Start = Date.now();
    await press("rematch-btn");
    await page.waitForSelector('[data-testid="seal-hand-btn"]:enabled,.fault', { timeout: 30_000 });
    if (await page.locator(".fault").count()) {
      throw new Error("Hand 2 rematch setup fault: " + (await page.locator(".fault").innerText()));
    }
    const hand2PrepMs = Date.now() - hand2Start;
    await press("seal-hand-btn");
    await id("ghost-banner").waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForSelector('[data-testid="btn-raise"]:enabled', { timeout: 30_000 });
    await press("btn-raise");
    await id("showdown-modal").waitFor({ state: "visible", timeout: 55_000 });
    const hand2ElapsedMs = Date.now() - hand2Start;
    await page.waitForTimeout(1_000);

    const hand2Result = await page.evaluate(() => ({
      showdownModalMounts: window.__RECOVERY_AUDIT__.showdownModalMounts,
      ...document.querySelector(".receipt").dataset,
      headline: document.querySelector(".receipt h2").innerText,
      netText: document.querySelector('[data-testid="showdown-net-pnl"]').innerText,
      href: document.querySelector('[data-testid="solscan-settlement-link"]')?.href,
      sync: window.__BLIND_CALL_TELEMETRY__,
    }));

    assert.equal(hand2Result.showdownModalMounts, 2, "Total showdown modal mounts across 2 hands must equal 2 (1 per hand)");
    assert.equal(hand2Result.vault, "0", "Hand 2 rematch vault must be empty (0)");
    assert(hand2Result.href, "Hand 2 rematch must have L1 Solscan receipt link");
    assert.equal(hand2Result.sync.syncDiscrepanciesDetected, 0, "Hand 2 rematch must have 0 sync discrepancies");
    assert.equal(fundingCount, 1, "Both hands must share 1 single compact sponsorship");
    assert.deepEqual(pageErrors, [], "Zero uncaught page errors expected");
    assert.deepEqual(unexpectedErrors, [], "Zero unexpected console errors outside simulated outage window");

    // Verify exact running SPL Demo USDC conservation across Hand 1 + Hand 2
    const bal1A = Number(hand1Result.balanceA);
    const bal1B = Number(hand1Result.balanceB);
    const net1 = Number(hand1Result.net);
    assert.equal(bal1A, 2e9 + net1);
    assert.equal(bal1B, 4e9 - bal1A);

    const bal2A = Number(hand2Result.balanceA);
    const bal2B = Number(hand2Result.balanceB);
    const net2 = Number(hand2Result.net);
    assert.equal(bal2A, bal1A + net2);
    assert.equal(bal2B, 4e9 - bal2A);

    const evidence = {
      executedAt: new Date().toISOString(),
      landingMs,
      funding: fundingCount,
      simulatedInterruption: {
        mechanism: "Playwright page.route HTTP 503 interception on MagicBlock TEE endpoint",
        interceptedPattern: teeRoutePattern,
        clockBeforeInterrupt,
        interruptedAtIso: new Date(interruptedAtMs).toISOString(),
        delayedUiObservedAtIso: new Date(delayedObservedAtMs).toISOString(),
        restoredAtIso: new Date(restoredAtMs).toISOString(),
        outageDurationMs: restoredAtMs - interruptedAtMs,
        abortedTeeRequests,
        delayedBannerText: delayedBannerText.replace(/\n+/g, " | "),
        recoverButtonText: recoverBtnText,
        recoverButtonEnabled: recoverBtnEnabled,
        staleActionsLocked: { raiseDisabled: raiseDisabledWhileDelayed, scanDisabled: scanDisabledWhileDelayed },
        expectedOutageConsoleErrorCount: expectedInterruptionErrors.length,
      },
      liveDevnetExecution: {
        recoveryTrigger,
        postRestoreSettlementMs: hand1SettledAtMs - restoredAtMs,
        totalShowdownModalMountsAcross2Hands: hand2Result.showdownModalMounts,
        unexpectedConsoleErrors: unexpectedErrors,
        pageErrors,
      },
      // Compatible with ghost-verify.mjs for independent Solana Devnet L1 verification
      hands: [
        {
          mode: "live_interrupted_recovery",
          prep: hand1PrepMs,
          elapsed: hand1SettledAtMs - hand1Start,
          via: hand1Result.via,
          vault: hand1Result.vault,
          balanceA: hand1Result.balanceA,
          balanceB: hand1Result.balanceB,
          net: hand1Result.net,
          outcome: hand1Result.outcome,
          headline: hand1Result.headline,
          netText: hand1Result.netText,
          href: hand1Result.href,
          sync: hand1Result.sync,
        },
        {
          mode: "guided_rematch",
          prep: hand2PrepMs,
          elapsed: hand2ElapsedMs,
          via: hand2Result.via,
          vault: hand2Result.vault,
          balanceA: hand2Result.balanceA,
          balanceB: hand2Result.balanceB,
          net: hand2Result.net,
          outcome: hand2Result.outcome,
          headline: hand2Result.headline,
          netText: hand2Result.netText,
          href: hand2Result.href,
          sync: hand2Result.sync,
        },
      ],
      issues: [...pageErrors, ...unexpectedErrors],
    };

    const outPath = path.join(outDir, "recovery-hands.json");
    fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
    console.log("Saved browser recovery evidence to", outPath);
    console.log("Hand 2 rematch:", hand2Result.headline, "| via:", hand2Result.via, "| vault:", hand2Result.vault);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
