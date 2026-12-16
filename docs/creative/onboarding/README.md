# BLIND CALL · First hand

[Watch the interactive lesson with game sound](practice.mp4)

The first lesson has nine stops and no timer. A second five-step lesson covers Scan, Counter-Flip and showdown. The video follows LONG, previews the cost of waiting, rewinds to bluff and continues through the bonus. Choosing Guided Ghost at the end returns to the lobby. The player must start the timed hand separately.

## What changed after the playtest

| Before | In Phase 2D |
| --- | --- |
| The first bright button started a timed hand. | Learn to Play opens local practice. The Devnet choice stays visible. |
| A new player had to infer what the two cards meant. | Pick a direction, compare 50× and 1000× on the same price change and seal. The position score changes while the chip stack stays fixed. |
| Liquidation looked like a defeat. | Switch to the rival’s view to see exactly what stayed hidden. Preview a showdown loss, rewind and make the rival fold. |
| The guide said to wait for green on a chart that turned ivory after liquidation. | The SDK’s confirmed recovery changes the instruction and unlocks one full-width Bluff control. No color interpretation is required. |
| The hand clock had five seconds left when raising closed. | A separate estimate on the Bluff button counts down to the raise cutoff. Pressing early leaves time for confirmation. The SDK still decides whether a raise is allowed. |
| A missed bluff ended with little explanation. | The actual loss stays on the receipt, with a next-hand cue and a path to practice. |
| The receipt only offered rematch and proof. | Every result offers a lobby exit, a lesson, rematch and proof. The funded session survives the return to lobby. |
| Leaving a stalled settlement stopped the controller. | The lobby warns about the running clock. Its resume screen keeps the current controller and recovery path available and blocks new hands until settlement. Reloading or closing the tab can still lose the in-memory session. |

The founder’s reported loss is consistent with missing the raise window. The report alone cannot establish whether timing, a failed action or delayed synchronization was responsible. Compare the archived Phase 2C [liquidation](../../evidence/ghost-integration/desktop-ghost.webp) and [bluff](../../evidence/ghost-integration/desktop-bluff.webp) frames.

## Local practice · actual interactive walkthrough

| Moment | Desktop | Mobile |
|---|---|---|
| Lobby | [1440×900](desktop-lobby.webp) | [390×844](mobile-lobby.webp) |
| Pot and starting stacks | [1440×900](desktop-00-ante.webp) | [390×844](mobile-00-ante.webp) |
| Direction | [1440×900](desktop-01-choose.webp) | [390×844](mobile-01-choose.webp) |
| Leverage | [1440×900](desktop-02-risk.webp) | [390×844](mobile-02-risk.webp) |
| Price and score | [1440×900](desktop-03-gain.webp) | [390×844](mobile-03-gain.webp) |
| Liquidation | [1440×900](desktop-04-crash.webp) | [390×844](mobile-04-crash.webp) |
| What VEX-09 sees | [1440×900](desktop-05-secret.webp) | [390×844](mobile-05-secret.webp) |
| Bluff opportunity | [1440×900](desktop-06-recovery.webp) | [390×844](mobile-06-recovery.webp) |
| What if I wait? | [1440×900](desktop-what-if.webp) | [390×844](mobile-what-if.webp) |
| VEX-09 folds | [1440×900](desktop-07-fold.webp) | [390×844](mobile-07-fold.webp) |
| Count the winnings | [1440×900](desktop-08-win.webp) | [390×844](mobile-08-win.webp) |

## Optional local lesson

| Moment | Desktop | Mobile |
|---|---|---|
| Scan fee | [1440×900](desktop-09-bonus.webp) | [390×844](mobile-09-bonus.webp) |
| Direction only | [1440×900](desktop-10-scan.webp) | [390×844](mobile-10-scan.webp) |
| Incoming scan | [1440×900](desktop-11-counter.webp) | [390×844](mobile-11-counter.webp) |
| Outdated read | [1440×900](desktop-12-flip.webp) | [390×844](mobile-12-flip.webp) |
| Showdown and payouts | [1440×900](desktop-13-showdown.webp) | [390×844](mobile-13-showdown.webp) |

## Guided Ghost · isolated presentation fixtures

| Moment | Desktop | Mobile |
|---|---|---|
| Locked seal | [1440×900](desktop-guided-seal.webp) | [390×844](mobile-guided-seal.webp) |
| Waiting for the drop | [1440×900](desktop-guided-drop.webp) | [390×844](mobile-guided-drop.webp) |
| Waiting for recovery | [1440×900](desktop-guided-wait.webp) | [390×844](mobile-guided-wait.webp) |
| Raise available | [1440×900](desktop-guided-ready.webp) | [390×844](mobile-guided-ready.webp) |
| Raise cutoff | [1440×900](desktop-guided-closed.webp) | [390×844](mobile-guided-closed.webp) |
| Missed bluff | [1440×900](desktop-guided-missed.webp) | [390×844](mobile-guided-missed.webp) |
| Completed hand | [1440×900](desktop-guided-win.webp) | [390×844](mobile-guided-win.webp) |

## Verification boundaries

Chromium exercised the real local lesson before any fixture injection. The runner permits local GETs for application assets and blocks external requests. It fails on sponsor or other API attempts, non-GET requests or external RPC connections. The complete lesson, both direction choices, rewinding, replay, sound and exits produced zero such requests across 1440×900, 1280×720, 390×844 and 360×740. The smallest viewport used reduced motion. No sponsored Devnet funds were requested or spent.

A separate page load reuses the Phase 2C browser fixture with an in-memory controller client. These checks cover gating, results, navigation and retry presentation. There are no live signatures, sponsor calls or network settlements in these previews. The production SDK, program and sponsor service are unchanged. This review does not certify live Devnet behavior.

### Reproduce

From `apps/web`, start `bun run dev --host 127.0.0.1`. In a second terminal in the same directory run the following with Chromium and Playwright Core available. Set `PLAYWRIGHT_CORE` and `CHROMIUM` to local paths if needed.

```sh
bun run build
bun test scripts/handFrames.test.ts
REVIEW_DIR=/tmp/first-hand node scripts/onboarding.cjs
MOVIE=1 REVIEW_DIR=/tmp/first-hand-film node scripts/onboarding.cjs
```

Movie mode records the client and its Web Audio output to separate WebM tracks. It exits on the lobby without starting Devnet play.

### Next human test

Give a new player the lobby without instructions. Ask them to explain who knows they were liquidated, what the rebound changed, when betting closes and how many chips they gained. Watch whether they start Guided Ghost voluntarily and submit the bluff before the cutoff. If a confirmed rebound leaves too little actionable time, send Neon the hand identifier, confirmed snapshot time, cutoff and action error. No extension or automatic wager is implemented here.
