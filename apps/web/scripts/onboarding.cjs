// Run against the local Vite server. Practice uses the unmodified client.
// Only the second page load injects Phase 2C presentation fixtures.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const movie = !!process.env.MOVIE;
const out = process.env.REVIEW_DIR || require("node:os").tmpdir() + "/blind-call-onboarding";
process.env.REVIEW_DIR = out;
const { fixture } = require("./creative-review.cjs");
const origin = "http://127.0.0.1:" + (process.env.PORT || 5173);
async function test(browser, [name, width, height]) {
  const viewport = { width, height };
  const p = await browser.newPage({
    viewport,
    reducedMotion: name === "mini" ? "reduce" : "no-preference",
    serviceWorkers: "block",
    ...(movie ? { recordVideo: { dir: out, size: viewport } } : {}),
  });
  p.setDefaultTimeout(6500);
  const errors = [],
    blocked = [],
    overflow = [];
  let fixtures = false;
  const id = (x) => p.getByTestId(x),
    wait = (n) => p.waitForTimeout(n);
  p.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  p.on("websocket", (socket) => {
    if (!socket.url().startsWith(origin.replace("http:", "ws:") + "/")) blocked.push(socket.url());
  });
  await p.route("**/*", async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (req.method() !== "GET" || url.pathname.startsWith("/api/") || url.origin !== origin) {
      if (!["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname) || req.method() !== "GET")
        blocked.push(req.method() + " " + url.href);
      return r.abort();
    }
    if (fixtures && url.pathname === "/src/App.tsx") {
      const response = await r.fetch();
      const body = (await response.text()).replace(
        "const remainingMs =",
        () => fixture + 'window.setIntro=()=>setGameMode("guided_ghost");const remainingMs =',
      );
      return r.fulfill({ response, body });
    }
    return r.continue();
  });
  async function snap(label, ms = 4200) {
    await wait(movie ? ms : label.includes("win") ? 1200 : 550);
    const issues = await p.evaluate(() => {
      const bad = [];
      if (document.documentElement.scrollWidth > innerWidth) bad.push("horizontal overflow");
      if (document.querySelector(".lobby") && document.body.scrollHeight > innerHeight + 1) bad.push("lobby vertical overflow");
      for (const el of document.querySelectorAll(
        ".lesson button,.entry button,.dock button,.afterHand button,.afterHand a",
      )) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (
          r.width < 44 ||
          r.height < 44 ||
          r.bottom > innerHeight + 1 ||
          r.left < 0 ||
          r.right > innerWidth + 1
        )
          bad.push([el.innerText, r.width, r.height, r.bottom]);
      }
      return bad;
    });
    if (issues.length) overflow.push([label, ...issues]);
    if (!movie && ["desktop", "mobile"].includes(name))
      await p.screenshot({ path: out + "/" + name + "-" + label + ".png" });
  }
  await p.goto(origin);
  await id("learn").waitFor();
  if (movie)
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
  await snap("lobby", 2400);
  assert.equal(await p.evaluate(() => typeof window.review), "undefined");
  await id("learn").focus();
  await p.keyboard.press("Enter");
  const next = () => id("lesson-next").click();
  const scenes = [
    "ante",
    "choose",
    "risk",
    "gain",
    "crash",
    "secret",
    "recovery",
    "fold",
    "win",
    "bonus",
    "scan",
    "counter",
    "flip",
    "showdown",
  ];
  for (let step = 0; step < scenes.length; step++) {
    const lesson = p.locator(".lesson");
    assert.equal(await lesson.getAttribute("data-step"), String(step));
    assert.doesNotMatch(await lesson.innerText(), /TDX|Solscan|verified/i);
    if (step === 2) {
      assert(await id("lesson-next").isDisabled());
      assert.match(await lesson.innerText(), /\+3%/);
      await wait(movie ? 3400 : 100);
      await p.getByRole("button", { name: "1000×", exact: true }).click();
      assert.match(await lesson.innerText(), /\+60%/);
    }
    if (step === 5) assert.equal(await lesson.getByText("STATUS UNKNOWN").count(), 1);
    if (step === 8) assert.match(await lesson.innerText(), /\+10 CHIPS/);
    if (step === 10) assert.match(await id("opponent-leverage-card").innerText(), /\?\?X/);
    if (step === 12) assert.match(await id("player-direction-card").innerText(), /SHORT/);
    if (step === 13) assert.match(await lesson.innerText(), /−15 CHIPS/);
    await snap(
      String(step).padStart(2, "0") + "-" + scenes[step],
      step === 8 ? 6000 : step < 8 ? 6200 : 5100,
    );
    if (step === 6) {
      await p.getByText("What if I wait for showdown?").click();
      await snap("what-if", 5100);
      assert.match(await lesson.innerText(), /−10 CHIPS/);
      await next();
      await wait(movie ? 2400 : 80);
    }
    if (step === 1) await p.getByRole("button", { name: /LONG · UP/ }).click();
    else if (step === 8) await p.getByRole("button", { name: /Learn Scan/ }).click();
    else await next();
  }
  await id("play-hand-btn").waitFor();
  assert.equal(await id("mode-guided").getAttribute("aria-pressed"), "true");
  if (movie) {
    await wait(2100);
    fs.writeFileSync(
      out + "/audio.webm",
      Buffer.from(await p.evaluate(() => window.finishAudio()), "base64"),
    );
  } else {
    await p.getByRole("button", { name: "How to play" }).click();
    await next();
    await p.getByRole("button", { name: /SHORT · DOWN/ }).click();
    await id("lesson-back").click();
    assert.equal(await p.locator(".lesson").getAttribute("data-step"), "1");
    await p.getByRole("button", { name: /SHORT · DOWN/ }).click();
    await p.getByRole("button", { name: "1000×", exact: true }).click();
    await next();
    assert.match(await p.locator(".tape").innerText(), /99.94/);
    for (let i = 0; i < 5; i++) await next();
    await p.getByText("Replay lesson").click();
    assert.equal(await p.locator(".lesson").getAttribute("data-step"), "0");
    await p.getByRole("button", { name: "Game sound" }).click();
    assert.equal(
      await p.getByRole("button", { name: "Game sound" }).getAttribute("aria-pressed"),
      "false",
    );
    await id("lesson-exit").click();
    await id("learn").click();
    await p.getByRole("button", { name: /Blind Call lobby/ }).click();
    await id("learn").waitFor();
  }
  assert.deepEqual(blocked, []);
  console.log(name, "isolated lesson · sponsor, API, RPC, POST requests: 0");
  if (!movie) {
    fixtures = true;
    await p.reload();
    await id("learn").waitFor();
    const show = (...args) => p.evaluate((args) => window.review(...args), args);
    await show("sealing");
    await snap("guided-seal");
    await show("active", 2);
    await snap("guided-drop");
    await show("live", 3);
    await p.locator('[data-guided="recovery"] [data-testid="btn-raise"]').waitFor();
    assert(await id("btn-raise").isDisabled());
    await snap("guided-wait");
    await show("live", 8);
    await p.locator('[data-guided="bluff_ready"] [data-testid="btn-raise"]').waitFor();
    assert(await id("btn-raise").isEnabled());
    await snap("guided-ready");
    await p.getByRole("button", { name: "Blind Call lobby" }).click();
    await p.getByText("Stay at table").click();
    await p.getByRole("button", { name: "Blind Call lobby" }).click();
    await p.getByText(/Keep hand running/).click();
    assert.equal(await id("play-hand-btn").count(), 0);
    await p.getByText(/Resume hand/).click();
    await p.evaluate(() => (window.end = Date.now() + 4200));
    await show("live", 10);
    await p.locator('[data-final="true"] [data-testid="btn-raise"]').waitFor();
    assert.match(await id("ghost-banner").innerText(), /window closed/i);
    assert(await id("btn-raise").isDisabled());
    await snap("guided-closed");
    await show("result", 12, "exposedGhost", 1);
    await p.evaluate(() => window.setIntro());
    await snap("guided-missed");
    assert.match(await p.getByTestId("showdown-modal").innerText(), /before the final 5 seconds/);
    await id("return-lobby").click();
    await id("learn").waitFor();
    await show("result", 12);
    await snap("guided-win");
    await p.getByRole("button", { name: "Blind Call lobby" }).click();
    await id("learn").waitFor();
    await show("retry", 12);
    await id("abort-settling-btn").click();
    await p.getByText("Stay at table").click();
    await id("retry-settlement-btn").click();
    await id("return-lobby").waitFor();
    assert.equal(await p.evaluate(() => window.retries), 1);
    await id("return-lobby").click();
  }
  await p.context().close();
  console.log(name, JSON.stringify(overflow));
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(overflow, []);
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const sizes = [
      ["desktop", 1440, 900],
      ["mobile", 390, 844],
      ["laptop", 1280, 720],
      ["mini", 360, 740],
    ];
    const res = await Promise.allSettled(
      sizes.slice(0, movie ? 1 : 4).map((size) => test(browser, size)),
    );
    for (const r of res) if (r.status === "rejected") console.error(r.reason);
    if (res.some((r) => r.status === "rejected")) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
