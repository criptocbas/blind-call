// Requires funded localhost standalone staging. Each invocation sponsors one session.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("node:fs"),
  assert = require("node:assert/strict");
const mobile = process.argv.includes("--mobile");
const out = process.env.REVIEW_DIR;
assert(out && process.argv.includes("--devnet"));
fs.mkdirSync(out, { recursive: true });
const url = "http://127.0.0.1:" + (process.env.PORT || 18789);
const modes = process.argv.includes("--full") ? ["guided", "turbo", "live", "guided", "live", "guided", "turbo", "guided", "live", "guided"] : mobile
  ? ["guided", "guided", "live", "turbo", "guided", "live"]
  : ["guided", "turbo", "live", "guided", "live"];
async function run(browser) {
  const noVideo = process.argv.includes("--no-video");
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const p = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    ...(!mobile && !noVideo ? { recordVideo: { dir: out, size: viewport } } : {}),
  });
  const issues = [],
    hands = [];
  let funding = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/api/sponsor-session")) funding++;
  });
  p.on("pageerror", (e) => issues.push(e.name));
  p.on("console", (m) => {
    if (m.type() === "error") issues.push("console error " + m.text().split("https:")[0].slice(0,90));
  });
  p.on("popup", () => issues.push("popup"));
  p.on("dialog", (d) => {
    issues.push("dialog");
    d.dismiss();
  });
  const id = (x) => p.getByTestId(x);
  const press = (x) => (mobile ? id(x).tap() : id(x).click());
  const shot = (x) => p.screenshot({ path: out + "/" + x + ".png" });
  p.setDefaultTimeout(25000);
  try {
    const health = await (await p.request.get(url + "/api/health")).json();
    assert(health.ok && health.runtime === "standalone-staging" && health.estimatedSessionsRemaining >= 2);
    await p.addInitScript(() => {
      window.audit = { frames: [], overflow: false, mismatch: 0, stages: [], shift: 0 };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) audit.shift += e.value;
      }).observe({ type: "layout-shift", buffered: true });
      let prev;
      requestAnimationFrame(function sample(t) {
        const q = (s) => document.querySelector(s);
        const el = q(".table-play"),
          stage = el?.dataset.guided;
        if (stage && el.dataset.stage !== "finished" && audit.stages.at(-1) !== stage) audit.stages.push(stage);
        audit.overflow ||= document.documentElement.scrollWidth > innerWidth;
        if (el?.dataset.stage === "live") {
          if (prev) audit.frames.push(t - prev);
          prev = t;
          const { price, liq, liquidated, entry } = q("canvas").dataset;
          const ghost = q('[data-testid="player-pnl"]').textContent.includes("GHOST");
          const long = q('[data-testid="player-direction-card"]').textContent.includes("LONG");
          if (
            !entry ||
            !liq ||
            (liquidated === "true") !== ghost ||
            (!ghost && (long ? +price < +liq : +price > +liq)) ||
            q('[data-testid="live-price"]').textContent !== "$" + (+price).toFixed(4)
          )
            audit.mismatch++;
        } else prev = 0;
        requestAnimationFrame(sample);
      });
    });
    await p.goto(url);
    await id("play-hand-btn").waitFor();
    const landingMs = await p.evaluate(() => Math.round(performance.now()));
    console.log("landing", landingMs);
    await p.waitForTimeout(800);
    await shot("landing");
    if (!mobile)
      await p.evaluate(async () => {
        const Native = window.AudioContext,
          ctx = new Native();
        await ctx.resume();
        const dest = ctx.createMediaStreamDestination(),
          connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (target, ...args) {
          if (target === ctx.destination) connect.call(this, dest);
          return connect.call(this, target, ...args);
        };
        window.AudioContext = class {
          constructor() {
            return ctx;
          }
        };
        // Keep the recording clock running through rests between Web Audio cues.
        const silence = ctx.createConstantSource();
        silence.offset.value = 0;
        silence.connect(dest);
        silence.start();
        const rec = new MediaRecorder(dest.stream, { mimeType: "audio/webm;codecs=opus" });
        const parts = [];
        rec.ondataavailable = (e) => parts.push(e.data);
        window.finishAudio = () =>
          new Promise((resolve) => {
            rec.onstop = () => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result.split(",")[1]);
              reader.readAsDataURL(new Blob(parts));
            };
            rec.stop();
          });
        rec.start();
      });
    for (const [i, mode] of modes.entries()) {
      if (i) await press("rematch-mode-" + mode);
      await p.evaluate(() => {
        audit.frames = [];
        audit.stages = [];
      });
      const start = Date.now();
      await press(i ? "rematch-btn" : "play-hand-btn");
      await p.waitForSelector('[data-testid="seal-hand-btn"]:enabled,.fault');
      if (await p.locator(".fault").count())
        throw Error((await p.locator(".fault").innerText()).slice(0, 150));
      const prep = Date.now() - start;
      console.log(i, mode, prep);
      if (!i) await shot("seal");
      if (mode !== "guided") {
        await press("pick-lev-50");
        if (mode === "live") await press("pick-short");
      }
      await press("seal-hand-btn");
      if (mode === "guided") {
        await id("ghost-banner").waitFor();
        if (!i) {
          await p.waitForTimeout(850);
          await shot("ghost");
        }
        await p.waitForSelector('[data-testid="btn-raise"]:enabled');
        if (!i) {
          await p.waitForTimeout(600);
          await shot("bluff");
        }
        await press("btn-raise");
      } else {
        await press("btn-scan");
        await p.waitForSelector(".intel");
        await shot(mode + "-scan");
        const limit = Date.now() + 43000;
        while (Date.now() < limit && (await p.locator('[data-stage="live"]').count())) {
          if ((await p.locator(".counter").count()) && (await id("btn-flip").isEnabled())) {
            await p.waitForTimeout(240);
            await press("btn-flip");
            await p.waitForTimeout(600);
            await shot(mode + "-flip");
          } else if (await id("btn-call").isEnabled()) await press("btn-call");
          await p.waitForTimeout(70);
        }
      }
      await id("showdown-modal").waitFor({ timeout: 55000 });
      const elapsed = Date.now() - start;
      await p.waitForTimeout(1200);
      await shot("result-" + i);
      const result = await p.evaluate(() => {
        const f = audit.frames.sort((a, b) => a - b);
        return {
          ...audit,
          frames: f.length,
          p95: f[Math.floor(f.length * 0.95)],
          slow: f.filter((t) => t > 50).length,
          ...document.querySelector(".receipt").dataset,
          headline: document.querySelector(".receipt h2").innerText,
          netText: document.querySelector('[data-testid="showdown-net-pnl"]').innerText,
          href: document.querySelector('[data-testid="solscan-settlement-link"]')?.href,
          sync: window.__BLIND_CALL_TELEMETRY__,
          counter: window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__,
        };
      });
      hands.push({ mode, prep, elapsed, ...result });
      console.log(
        i,
        result.headline,
        result.counter.classification,
        result.mismatch,
        result.sync.syncDiscrepanciesDetected,
        issues.length,
      );
      fs.writeFileSync(out + "/hands.json", JSON.stringify({ landingMs, funding, hands, issues }, null, 2));
      if (!i && (await p.locator(".download").count())) {
        await press("rematch-mode-live");
        const down = p.waitForEvent("download");
        await p.locator(".download").click();
        await (await down).saveAs(out + "/receipt.png");
      }
      if (!mobile && i === 1)
        fs.writeFileSync(out + "/audio.webm", Buffer.from(await p.evaluate(() => finishAudio()), "base64"));
    }
    assert.equal(funding, 1);
    assert.deepEqual(issues, []);
    let balance = 2e9;
    for (const h of hands) {
      balance += +h.net;
      assert.equal(+h.balanceA, balance);
      assert.equal(+h.balanceB, 4e9 - balance);
      assert(
        h.href &&
          h.via === "magic_action" &&
          +h.vault === 0 &&
          !h.overflow &&
          !h.mismatch &&
          !h.sync.syncDiscrepanciesDetected,
      );
      if (h.mode === "guided") {
        assert.equal(h.outcome, "ghostPot");
        assert.match(h.headline, /VICTORY/);
      }
    }
  } catch (e) {
    const failure = await p.evaluate(() => ({
      stage: document.querySelector(".table-play")?.dataset.stage,
      clock: document.querySelector('[data-testid="hand-clock"]')?.textContent,
      sync: window.__BLIND_CALL_TELEMETRY__,
      counter: window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__,
    }));
    fs.writeFileSync(out + "/failure.json", JSON.stringify({failure, issues}, null, 2));
    await shot("error");
    throw e;
  } finally {
    await p.context().close();
  }
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})();
