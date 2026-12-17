// Run against dist on loopback. Only --devnet permits a sponsorship.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const live = process.argv.includes("--devnet");
const origin = "http://127.0.0.1:" + (process.env.PORT || 19284);
const out = process.env.REVIEW_DIR;
assert(out);
fs.mkdirSync(out, { recursive: true });
const desktop = { width: 1440, height: 900 },
  phone = { width: 390, height: 844 };

// Read only committed SDK snapshot fields from the React tree. Avoid serializing
// any client, signer, token, session object or full RPC payload.
function monitor() {
  const audit = (window.audit = { hands: [], overflow: 0 });
  let lastModal;
  function frame() {
    requestAnimationFrame(frame);
    const root = document.getElementById("root");
    if (!root) return;
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    let component = root[key]?.stateNode?.current?.child;
    while (component && component.tag !== 0) component = component.child;
    if (!component) return;
    audit.react = true;
    if (document.documentElement.scrollWidth > innerWidth) audit.overflow++;
    let s, controller;
    for (let h = component.memoizedState; h; h = h.next) {
      const v = h.memoizedState;
      if (v?.current?.getSnapshot && v.current.sealHand) controller = v.current;
      if (v?.capabilities && v?.telemetry && v?.table) s = v;
    }
    const modal = document.querySelector(".receipt");
    if (s && controller) {
      const table = String(s.table.tableId);
      let hand = audit.hands.at(-1);
      if (hand?.table !== table) {
        hand = {
          table,
          mode: controller.getSnapshot().mode,
          turbo: s.table.isTurboReplay,
          stages: [],
          marks: [],
          mounts: 0,
          frames: 0,
          mismatches: 0,
        };
        audit.hands.push(hand);
      }
      if (modal && modal !== lastModal) hand.mounts++;
      const stage = s.guidedGhost?.stage ?? s.stage;
      if (hand.stages.at(-1) !== stage) hand.stages.push(stage);
      const chart = document.querySelector('.table-play[data-stage="live"] canvas');
      if (chart && s.stage === "live" && s.market && s.position) {
        const { price, entry, liq, liquidated } = chart.dataset;
        const pos = s.position;
        const pnl = document.querySelector('[data-testid="player-pnl"]').textContent;
        hand.frames++;
        if (
          +price !== s.market.priceUsd ||
          +entry !== pos.effectiveEntryPriceUsd ||
          +liq !== pos.effectiveLiqPriceUsd ||
          (liquidated === "true") !== pos.liquidated ||
          !pos.isSynchronized ||
          (!pos.liquidated && (+price - +liq) * pos.side < 0) ||
          (pos.liquidated ? !pnl.includes("GHOST") : parseFloat(pnl) !== pos.markedPnlPct)
        )
          hand.mismatches++;
        if (hand.marks.at(-1)?.sequence !== s.market.sequence)
          hand.marks.push({
            sequence: s.market.sequence,
            slot: s.market.slot,
            at: s.market.tickAtMs,
            priceE8: s.market.priceE8,
            side: pos.side,
            leverage: pos.leverage,
            pnlBps: pos.markedPnlBps,
            ghost: pos.liquidated,
          });
      }
      if (s.stage === "finished") {
        hand.revealedSides = [s.table.revealedSideA, s.table.revealedSideB];
        hand.payoutA = s.table.payoutA;
        hand.depositA = s.table.depositA;
      }
    }
    lastModal = modal;
  }
  requestAnimationFrame(frame);
}

async function run(browser, small) {
  const label = live ? "live" : small ? "mobile" : "desktop";
  const p = await browser.newPage({
    viewport: small ? phone : desktop,
    isMobile: small,
    hasTouch: true,
    serviceWorkers: "block",
  });
  const result = {
    label,
    issues: [],
    sponsorships: 0,
    practice: { requests: 0, externalAssets: [], forbidden: [], sockets: 0 },
    hands: [],
  };
  const save = () => fs.writeFileSync(out + "/" + label + ".json", JSON.stringify(result, null, 2) + "\n");
  const id = (x) => p.getByTestId(x);
  let touch = small,
    practice = true,
    interrupted = false;
  const press = (loc) => (touch ? loc.tap() : loc.click());
  const hit = (x) => press(id(x));
  const button = (name) => p.getByRole("button", { name });
  const shot = async (name) => {
    await p.waitForTimeout(450);
    await p.screenshot({ path: out + "/" + label + "-" + name + ".png" });
  };
  const wait = (selector) => p.waitForSelector(selector, { timeout: 45000 });
  p.setDefaultTimeout(15000);
  p.on("popup", () => result.issues.push("popup"));
  p.on("dialog", (d) => {
    result.issues.push(d.type());
    void d.dismiss();
  });
  p.on("pageerror", (e) => result.issues.push("page " + e.name));
  p.on("console", (m) => {
    if (m.type() !== "error") return;
    const host = m.location().url.split("/")[2];
    if (interrupted && host === "devnet-tee.magicblock.app") result.outage.console503++;
    else
      result.issues.push({
        host,
        error: m
          .text()
          .split(/https?:/)[0]
          .slice(0, 100),
      });
  });
  p.on("websocket", () => {
    if (practice) result.practice.sockets++;
  });
  await p.route("**/*", async (route) => {
    const r = route.request(),
      u = new URL(r.url());
    if (practice) {
      result.practice.requests++;
      const font = ["fonts.googleapis.com", "fonts.gstatic.com"].includes(u.hostname);
      if (font) result.practice.externalAssets.push(u.hostname);
      if (r.method() !== "GET" || u.pathname.startsWith("/api/") || (!font && u.origin !== origin)) {
        result.practice.forbidden.push([r.method(), u.hostname]);
        return route.abort();
      }
    }
    if (u.pathname === "/api/sponsor-session") {
      if (!live || ++result.sponsorships > 1) return route.abort();
    }
    if (interrupted && u.hostname === "devnet-tee.magicblock.app") {
      result.outage.blocked++;
      return route.fulfill({ status: 503, json: { error: "controlled acceptance outage" } });
    }
    return route.continue();
  });
  p.on("response", async (response) => {
    if (response.url() === origin + "/api/sponsor-session" && response.ok()) {
      const { fundSig, ataA, ataB, mint } = await response.json();
      result.funding = { fundSig, ataA, ataB, mint };
    }
  });
  await p.addInitScript(monitor);
  try {
    await p.goto(origin);
    await id("learn").waitFor();
    await shot("lobby");
    for (const mode of ["guided", "turbo", "live"]) {
      await hit("mode-" + mode);
      assert.equal(await id("mode-" + mode).getAttribute("aria-pressed"), "true");
    }
    await hit("learn");
    const next = () => hit("lesson-next");
    await next();
    await press(button(small ? /SHORT · DOWN/ : /LONG · UP/));
    for (const power of [1000, 50, 1000]) {
      await press(button(new RegExp("^" + power + "×$")));
      assert.equal(await id("lesson-next").isDisabled(), power === 50);
      assert.equal(await p.locator(".multiplier b").innerText(), power === 50 ? "+3%" : "+60%");
    }
    await shot("risk");
    await next();
    assert.match(await p.locator(".tape").innerText(), small ? /99\.94/ : /100\.06/);
    for (let i = 0; i < 5; i++) await next();
    await shot("lesson");
    if (small) {
      await press(button(/Learn Scan/));
      for (let i = 0; i < 4; i++) await next();
      await shot("optional");
    }
    await next();
    await id("play-hand-btn").waitFor();
    await p.waitForTimeout(600);
    assert.equal(await id("mode-guided").getAttribute("aria-pressed"), "true");
    result.practice.end = await p.evaluate(() => window.audit);
    assert(result.practice.end.react);
    assert.equal(result.practice.end.hands.length, 0);
    assert.equal(result.practice.sockets, 0);
    assert.deepEqual(result.practice.forbidden, []);
    assert.equal(result.sponsorships, 0);
    console.log("practice", label, result.practice);
    if (!live) return;
    practice = false;
    const health = await (await p.request.get(origin + "/api/health")).json();
    assert(
      health.ok &&
        health.pythFeedFresh &&
        health.runtime === "standalone-staging" &&
        health.fundingProfile === "extended",
    );
    result.before = health.sponsorBalanceSol;
    result.program = health.programId;
    result.outage = { blocked: 0, console503: 0 };
    save();
    const plan = [
      ["guided", "bluff", "lobby"],
      ["guided", "miss", "rematch"],
      ["turbo", "fold", "lobby"],
      ["live", "compete", "rematch"],
      ["turbo", "recover", "lobby"],
    ];
    if (process.argv.includes("--competitive-only")) plan.splice(0, 2);
    for (const [i, [mode, action, source]] of plan.entries()) {
      touch = action === "miss" || action === "fold";
      await p.setViewportSize(touch ? phone : desktop);
      if (i && source === "lobby") {
        await hit("return-lobby");
        await id("learn").waitFor();
      }
      const option = (source === "lobby" ? "mode-" : "rematch-mode-") + mode;
      await hit(option);
      assert.equal(await id(option).getAttribute("aria-pressed"), "true");
      const start = Date.now();
      await hit(source === "lobby" ? "play-hand-btn" : "rematch-btn");
      await wait('[data-testid="seal-hand-btn"]:enabled,.fault');
      if (await p.locator(".fault").count()) throw Error("Table setup failed");
      const hand = { mode, action, source, touch, prepMs: Date.now() - start };
      console.log("enabled", action, hand.prepMs);
      if (!i) await shot("locked");
      if (mode !== "guided") {
        await hit("pick-lev-50");
        await hit(mode === "live" ? "pick-short" : "pick-long");
      }
      await hit("seal-hand-btn");
      await p.waitForSelector('[data-stage="live"]', { state: "attached" });
      hand.badge = await id("active-mode-badge").innerText();
      if (action === "miss") {
        await press(button("How to play"));
        await press(button("Stay at table"));
        await press(button("Blind Call lobby"));
        await press(button(/Keep hand running/));
        await shot("away");
        hand.away = await p.locator(".resume").innerText();
        assert.equal(await id("play-hand-btn").count(), 0);
        await p.waitForTimeout(1700);
        hand.later = await p.locator(".resume").innerText();
        await press(p.locator(".resume button"));
      }
      if (mode === "guided") {
        if (action === "bluff") {
          await wait('[data-testid="btn-raise"]:enabled');
          await shot(action);
          await hit("btn-raise");
        } else {
          await wait('[data-final="true"] [data-testid="btn-raise"]:disabled');
          hand.cutoff = await id("ghost-banner").innerText();
          await shot("closed");
        }
      } else if (action === "recover") {
        await p.waitForTimeout(8200);
        interrupted = true;
        const since = Date.now();
        try {
          await wait('[data-testid="recover-expired-hand-btn"]:enabled');
          hand.notice = await id("sync-delayed").innerText();
          hand.enabledWhileDelayed = await p.locator(".dock button:enabled").count();
          await shot("delayed");
        } finally {
          interrupted = false;
          result.outage.durationMs = Date.now() - since;
        }
        hand.clicked = await id("recover-expired-hand-btn")
          .click({ timeout: 1400 })
          .then(
            () => true,
            () => false,
          );
      } else {
        await hit("btn-scan");
        await p.waitForFunction(() =>
          /SHORT|LONG/.test(document.querySelector('[data-testid="opponent-direction-card"]')?.innerText),
        );
        hand.direction = await id("opponent-direction-card").innerText();
        hand.leverage = await id("opponent-leverage-card").innerText();
        await shot(action + "-scan");
        const until = Date.now() + 37000;
        while (Date.now() < until && (await p.locator('[data-stage="live"]').count())) {
          if (await id("btn-fold").isEnabled()) {
            await hit(action === "fold" ? "btn-fold" : "btn-call");
            if (action === "fold") break;
          } else if (
            action === "compete" &&
            (await id("counter-scan-banner").count()) &&
            (await id("btn-flip").isEnabled())
          ) {
            await hit("btn-flip");
          }
          await p.waitForTimeout(100);
        }
      }
      await id("showdown-modal").waitFor({ timeout: 72000 });
      hand.elapsedMs = Date.now() - start;
      await p.waitForTimeout(1150);
      await shot(action + "-receipt");
      Object.assign(
        hand,
        await p.evaluate(() => ({
          ...document.querySelector(".receipt").dataset,
          text: document.querySelector(".win").innerText,
          href: document.querySelector('[data-testid="solscan-settlement-link"]')?.href,
          sync: window.__BLIND_CALL_TELEMETRY__,
          counter: window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__,
        })),
      );
      result.hands.push(hand);
      result.audit = await p.evaluate(() => window.audit);
      console.log(
        "settled",
        action,
        hand.outcome,
        hand.net,
        hand.via,
        hand.sync.syncDiscrepanciesDetected,
        result.audit.hands.at(-1)?.mode,
        result.issues.length,
      );
      save();
    }
    await hit("return-lobby");
    await id("learn").waitFor();
    await shot("return");
    result.after = (await (await p.request.get(origin + "/api/health")).json()).sponsorBalanceSol;
    assert.equal(result.sponsorships, 1);
    assert.equal(result.audit.hands.length, plan.length);
    assert.deepEqual(result.issues, []);
    const tables = new Set();
    for (const [i, h] of result.hands.entries()) {
      const a = result.audit.hands[i];
      tables.add(a.table);
      assert.equal(a.mode, h.mode === "guided" ? "guided_ghost" : h.mode);
      assert.equal(a.turbo, h.mode !== "live");
      assert.equal(a.mounts, 1);
      assert.equal(a.mismatches, 0);
      assert(a.frames > 0 && a.marks.length > 1 && h.sync.syncChecksPassed > 0);
      assert.equal(h.sync.syncDiscrepanciesDetected, 0);
      assert.equal(a.payoutA - a.depositA, +h.net);
      assert.equal(+h.vault, 0);
      if (h.direction) assert.match(h.leverage, /\?\?X/);
      if (h.action === "bluff") assert.equal(h.outcome, "ghostPot");
      if (h.action === "miss") {
        assert.equal(h.outcome, "exposedGhost");
        assert.match(h.cutoff, /window closed/i);
        assert.match(h.text, /before the final 5 seconds/);
        assert.notEqual(h.away, h.later);
      }
      if (h.action === "fold") {
        assert.equal(a.revealedSides[0], 0);
        if (h.outcome === "foldWin") assert.equal(h.text.match(/HAND HIDDEN/g)?.length, 2);
      }
      if (h.action === "recover") assert.equal(h.enabledWhileDelayed, 0);
    }
    assert.equal(tables.size, plan.length);
    result.passed = true;
  } catch (error) {
    await p.screenshot({ path: out + "/" + label + "-failure.png" }).catch(() => {});
    throw error;
  } finally {
    result.audit = await p.evaluate(() => window.audit).catch(() => null);
    save();
    await p.context().close();
  }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/sbin/chromium" });
  try {
    if (!live) await run(browser, true);
    await run(browser, false);
  } finally {
    await browser.close();
  }
})();
