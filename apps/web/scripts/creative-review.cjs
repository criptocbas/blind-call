// Local Vite response interception only. No production entry point or provider calls.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const out = process.env.REVIEW_DIR;
assert(out, "Set REVIEW_DIR to a scratch directory");
fs.mkdirSync(out, { recursive: true });

const fixture = `
window.review = async (cue, n = 1, code = "ghostPot", winner = 0) => {
  const duel = [
    "delayed",
    "duel",
    "scan",
    "seen",
    "trap",
    "raise",
    "call",
    "river",
    "liveRiver",
    "resolve",
  ].includes(cue);
  const mode =
    duel || (cue === "result" && (code !== "ghostPot" || winner === 1)) ? "turbo" : "guided_ghost";
  const stage =
    cue === "result"
      ? "finished"
      : cue === "resolve" || cue === "retry"
        ? "settling"
        : ["landing", "preparing", "sealing", "settling"].includes(cue)
          ? cue
          : "live";
  const now = Date.now(),
    u = CHIP_UNIT,
    bet = cue === "bluff",
    scan = duel && cue !== "duel";
  const seen = scan && cue !== "scan",
    flipped = seen && cue !== "seen";
  if (cue === "duel" || cue === "active") {
    window.end = now + 30000;
    setSnapshot(null);
  }
  if (cue === "river") window.end = now + 5000;
  if (cue === "scan") window.scanned = now;
  if (cue === "seen") window.seen = now;
  const kind = ["raise", "call", "river", "liveRiver", "resolve"].includes(cue)
    ? "raise"
    : seen
      ? "scan"
      : cue === "settling"
        ? "fold"
        : "seal";
  const action = { seal: "HAND SEALED", scan: "SCANNED YOUR HAND", raise: "RAISED +$20", fold: "FOLDED" }[
    kind
  ];
  setBotActivity({ kind, action });
  if (kind !== window.kind) setBotActivityKey((k) => k + 1);
  window.kind = kind;
  setGameMode(mode);
  setStage(stage);
  setErrorMsg(cue === "error" ? "Connection interrupted. Please try again." : null);
  if (cue === "error") setStage("landing");

  setStatusText("Creative preview · No transaction sent");

  const price = (i) => 150 * (1 + i / 10000);
  const curve = duel
    ? [0, 3, 7, 12, 8, 2, -4, -10, -15, -19, -14, -22, -18, -25, -21]
    : [0, -3.5,-14.5,-13,-3.5,6.5,15.5,22,26,28.5,27,30.5,29,32,30.5];
  const chartTicks = curve.slice(0, n).map((x,sequence) => ({ priceUsd: price(x), sequence, authoritative:true }));
  const ghost = !duel && n >= 3,
    called = ["call", "river", "liveRiver", "resolve"].includes(cue);
  const costA = (scan ? 5 : 0) + (bet ? 40 : called ? 20 : 0),
    costB = (seen ? 5 : 0) + (called || cue === "raise" ? 20 : 0);
  const fold = ["ghostPot", "foldWin", "autoFoldTimeout"].includes(code);
  const net = winner === 2 ? -2.5 : (winner === 0 ? 1 : -1) * (code === "counterFlipTrap" ? 35 : 10);
  const result = stage === "finished" || stage === "settling";
  const revealA = !fold || (code === "ghostPot" && winner === 0),
    revealB = !fold || (code === "ghostPot" && winner === 1);
  const deadA = (code === "ghostPot" && winner === 0) || (code === "exposedGhost" && winner === 1);
  const deadB = (code === "ghostPot" && winner === 1) || (code === "exposedGhost" && winner === 0);
  const pot = result
    ? code === "counterFlipTrap"
      ? 70
      : code === "deadReadScan" || winner === 2
        ? 25
        : fold
          ? 60
          : 20
    : 20 + costA + costB;
  const table = {
    startPriceE8:150e8, lastPriceE8:Math.round(chartTicks.at(-1).priceUsd*1e8),
    committedA:(10+costA)*u, committedB:(10+costB)*u,
    bSealed: true,
    aSealed: stage !== "sealing",
    phase: result ? "settled" : stage === "sealing" ? "sealing" : ["river", "liveRiver"].includes(cue) ? "street2" : "street1",
    phaseEndsAtMs: cue === "delayed" ? now - 6000 : stage === "sealing" ? now + 5000 : window.end || now + 30000,
    remainingStackA: (90 - costA) * u,
    remainingStackB: (90 - costB) * u,
    pot: pot * u,
    pendingRaise: bet ? 40 * u : cue === "raise" ? 20 * u : 0,
    raiserSeat: cue === "raise" || cue === "seen" ? 1 : 0,
    aScannedBAtMs: scan ? window.scanned : 0,
    bScannedAAtMs: seen ? window.seen : 0,
    scanFee: 5 * u,
    winnerSeat: winner,
    outcomeCode: result ? code : "none",
    payoutA: (100 + net) * u,
    payoutB: (100 - net) * u,
    depositA: 100 * u,
    depositB: 100 * u,
    revealedSideA: revealA ? (code === "counterFlipTrap" ? -1 : 1) : 0,
    revealedLevA: deadA ? 1000 : 250,
    revealedSideB: revealB ? (code === "counterFlipTrap" ? 1 : -1) : 0,
    revealedLevB: deadB ? 1000 : 50,
    revealedLiqA: deadA,
    revealedLiqB: deadB,
    revealedPnlBpsA: deadA
      ? -10000
      : winner === 2
        ? 0
        : winner === 0
          ? code === "counterFlipTrap"
            ? 7250
            : 2750
          : -2750,
    revealedPnlBpsB: deadB
      ? -10000
      : winner === 2
        ? 0
        : winner === 1
          ? 550
          : code === "counterFlipTrap"
            ? -1250
            : -550,
  };
  const seat =
    stage === "sealing"
      ? null
      : {
          side: flipped ? -1 : 1,
          leverage: duel ? 250 : 1000,
          sealed: true,
          entryPriceE8: flipped ? 15003000000 : 150e8,
          liqPriceE8: duel ? (flipped ? 15063012000 : 14943000000) : 14985750000,
          realizedPnlBps: flipped ? 500 : 0,
          markedPnlBps: ghost ? -10000 : flipped ? (4 - curve[n - 1]) * 250 : curve[n - 1] * (duel ? 250 : 1000),
          liquidated: ghost,
          flipUsed: flipped,
          counterFlipped: flipped,
        };
  const engine = new GameplaySessionController({
    mode,
    initialPythUsd: 150,
    client: {
      fetchAtomicHandState: async () => ({
        table, seat, slot: n, fetchedAtMs: now,
        rivalScan: scan ? { scanned: true, revealedSide: -1, scannedAtMs: window.scanned } : null,
      }),
      waitForL1Settlement: async () => {
        throw new Error("Settlement confirmation delayed. Check the table again.");
      },
      reconcileSettlement: async () => {
        window.retries++;
        await new Promise(resolve => setTimeout(resolve, 100));
        return { table, proof: { l1Signature: "", vaultAfter: 0 } };
      },
    },
  });
  const snap = await engine.start();
  if (cue === "retry") {
    window.retries = 0;
    controller.current = engine;
    unsubscribe.current = engine.subscribe(next => {
      setSnapshot(next);
      setStage(next.stage);
    });
    await engine.runTickOnce();
    return;
  }
  engine.stop();
  setNowMs(now);
  setSnapshot({ ...snap, chartTicks, stage,
    settlement: stage === "finished" ? { l1Signature: "" } : null });

};
`;
async function run(browser, name, width, height) {
  const movie = !!process.env.MOVIE;
  const p = await browser.newPage({
    viewport: { width, height },
    ...(movie ? { recordVideo: { dir: out, size: { width, height } } } : {}),
  });
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  await p.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.origin !== "http://127.0.0.1:" + (process.env.PORT || 5173) || r.request().method() !== "GET") return r.abort();
    if (url.pathname !== "/src/App.tsx") return r.continue();
    const response = await r.fetch();
    const body = (await response.text()).replace(
      "const remainingMs =",
      () => fixture + "const remainingMs =",
    );
    await r.fulfill({ response, body });
  });
  await p.goto("http://127.0.0.1:" + (process.env.PORT || 5173) + "/");
  await p.waitForSelector(".poster");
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
  const wait = (ms) => p.waitForTimeout(ms);
  const show = (...args) => p.evaluate((args) => window.review(...args), args);
  const snap = async (label, delay = 650) => {
    const receipt = await p.locator(".receipt").count();
    await wait(
      movie ? delay : receipt ? 1250 : label === "05-liquidation" || label === "11-scan" ? 1100 : 750,
    );
    if (movie) return;
    const issues = await p.evaluate(() => {
      const bad = [];
      for (const e of document.querySelectorAll(
        ".receipt,.waiting,.dock,.table-play>section,.counter,.intel,body",
      )) {
        if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
          bad.push([e.className, e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]);
      }
      for (const e of document.querySelectorAll(".dock button,.receipt button")) {
        if (
          e.offsetWidth &&
          (e.offsetWidth < 44 || e.offsetHeight < 44 || e.getBoundingClientRect().bottom > innerHeight)
        )
          bad.push([e.innerText, e.offsetWidth, e.offsetHeight]);
      }
      return bad;
    });
    assert.deepEqual(issues, [], name + " " + label + " " + JSON.stringify(issues));
    if ((name === "desktop" || name === "mobile" || process.env.ALL) && !process.env.CHECK_ONLY)
      await p.screenshot({ path: out + "/" + name + "-" + label + ".png" });
  };
  await snap("01-lobby", 1400);
  await show("preparing");
  await snap("02-prepare", 2200);
  await show("sealing");
  await snap("03-seal", 1800);
  for (const id of ["pick-short", "pick-long", "pick-lev-50", "pick-lev-250", "pick-lev-1000"])
    assert(await p.getByTestId(id).isDisabled());
  assert(await p.getByTestId("seal-hand-btn").isEnabled());
  await show("active", 2);
  await snap("04-active", 1500);
  await show("live", 3);
  await snap("05-liquidation", 1700);
  assert.equal(await p.locator(".dock button:enabled").count(), 0);
  assert(await p.evaluate(() => {
    const { price, liq, liquidated } = document.querySelector("canvas").dataset;
    return +price < +liq && liquidated === "true" && !!document.querySelector("[data-testid=ghost-banner]");
  }).then(Boolean));
  if (movie)
    for (let i = 4; i < 10; i++) {
      await show("live", i);
      await wait(440);
    }
  await show("live", 10);
  await snap("06-recovery", 1250);
  assert(await p.getByTestId("btn-raise").isEnabled());
  await show("bluff", 11);
  await snap("07-bluff", 1150);
  await show("settling", 11);
  await snap("08-fold", 1250);
  await show("result", 11);
  await snap("09-victory", 2300);
  if (!movie) {
    await p.getByTestId("rematch-mode-live").click();
    assert.match(await p.locator(".origin").innerText(), /GUIDED/);
    if (name === "desktop") {
      const down = p.waitForEvent("download");
      await p.locator(".download").click();
      await (await down).saveAs(out + "/receipt.png");
    }
  }
  await show("duel", 4);
  await snap("10-duel", 1600);
  await show("scan", 5);
  await snap("11-scan", 1900);
  assert.match(await p.getByTestId("opponent-direction-card").innerText(), /SHORT/);
  assert.match(await p.getByTestId("opponent-leverage-card").innerText(), /\?\?X/);
  await show("seen", 6);
  await snap("12-counter", 2100);
  assert(await p.getByTestId("counter-scan-banner").isVisible());
  await show("trap", 7);
  await snap("13-flip", 1550);
  assert.match(await p.getByTestId("player-direction-card").innerText(), /SHORT/);
  await show("raise", 8);
  await snap("14-raise", 1400);
  await show("call", 9);
  await snap("15-call", 1150);
  await show("river", 10);
  await snap("16-river", 900);
  if (movie)
    for (let i = 11; i < 15; i++) {
      await show("liveRiver", i);
      await wait(1020);
    }
  await show("resolve", 14, "counterFlipTrap");
  await snap("17-showdown", 1100);
  await show("result", 14, "counterFlipTrap");
  await snap("18-trap-win", 2400);
  if (movie) {
    fs.writeFileSync(
      out + "/audio.webm",
      Buffer.from(await p.evaluate(() => window.finishAudio()), "base64"),
    );
  } else {
    for (const [code, winner] of [
      ["deadReadScan", 0],
      ["standardPnlWin", 0],
      ["standardPnlWin", 1],
      ["splitPotTie", 2],
      ["ghostPot", 1],
      ["exposedGhost", 1],
      ["foldWin", 0],
      ["autoFoldTimeout", 1],
      ["counterFlipTrap", 1],
      ["deadReadScan", 1],
    ]) {
      await show("result", 1, code, winner);
      await snap(code + "-" + winner);
      if (winner === 2) assert.match(await p.locator(".score").innerText(), /2.5/);
      if (code === "foldWin") assert.equal(await p.getByText("HAND HIDDEN").count(), 2);
    }
    await show("delayed", 2);
    await snap("delayed");
    assert(await p.getByTestId("sync-delayed").isVisible());
    assert.equal(await p.locator(".dock button:enabled").count(), 0);
    await show("retry");
    await snap("retry");
    await p.getByTestId("retry-settlement-btn").evaluate(button => {
      button.click();
      button.click();
    });
    await p.getByTestId("showdown-modal").waitFor();
    assert.equal(await p.evaluate(() => window.retries), 1);
    await show("error");
    await snap("error");
    await p.getByText("dismiss").click();
    await p.getByTestId("open-proof-drawer").click();
    await snap("proof");
    assert.doesNotMatch(await p.locator("aside").innerText(), /NaN|undefined|Verified ✓/);
  }
  assert.deepEqual(errors, []);
  console.log("PASS", name);
  await p.context().close();
}
module.exports = { fixture };
if (require.main === module) (async () => {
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
    const results = await Promise.allSettled(
      sizes.slice(0, process.env.MOVIE ? 1 : 4).map((s) => run(browser, ...s)),
    );
    for (const result of results) if (result.status === "rejected") throw result.reason;
  } finally {
    await browser.close();
  }
})();
