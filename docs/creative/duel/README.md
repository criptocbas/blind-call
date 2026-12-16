# BLIND CALL · Ghost edition

[Watch both hands with game audio](duel.mp4) · [Open the 1200×630 receipt](receipt.png) · [Artwork and generation records](../../../brand/masters/README.md)

This gallery is a creative preview. Chromium renders the React client with local hand data. The review script intercepts the development module in the browser and blocks external requests. Preparation, price changes and settlement use shortened timings. The first hand uses the guided curve. The second illustrates a Turbo duel with a scan in each direction. The preview supplies no signatures or verified attestation. Live verification from Phase 2B remains [separate](../../evidence/VERIFICATION_SUMMARY.md).

The receipt is the PNG downloaded from the app after selecting a different rematch mode. It retains the completed hand’s guided disclosure. With a real signature the PNG includes a shortened reference and the in-game receipt links to Solscan.

![Ghost Pot sample](receipt.png)


## Guided hand

| Moment | Desktop | Mobile |
| --- | --- | --- |
| Landing | [1440×900](desktop-01-lobby.webp) | [390×844](mobile-01-lobby.webp) |
| Meet VEX-09 | [1440×900](desktop-02-prepare.webp) | [390×844](mobile-02-prepare.webp) |
| Seal the position | [1440×900](desktop-03-seal.webp) | [390×844](mobile-03-seal.webp) |
| Active hand | [1440×900](desktop-04-active.webp) | [390×844](mobile-04-active.webp) |
| Silent liquidation | [1440×900](desktop-05-liquidation.webp) | [390×844](mobile-05-liquidation.webp) |
| Market recovery | [1440×900](desktop-06-recovery.webp) | [390×844](mobile-06-recovery.webp) |
| Bluff committed | [1440×900](desktop-07-bluff.webp) | [390×844](mobile-07-bluff.webp) |
| VEX-09 folds | [1440×900](desktop-08-fold.webp) | [390×844](mobile-08-fold.webp) |
| Ghost Pot | [1440×900](desktop-09-victory.webp) | [390×844](mobile-09-victory.webp) |

## Scan and Counter-Flip

| Moment | Desktop | Mobile |
| --- | --- | --- |
| Turbo replay | [1440×900](desktop-10-duel.webp) | [390×844](mobile-10-duel.webp) |
| Direction scan | [1440×900](desktop-11-scan.webp) | [390×844](mobile-11-scan.webp) |
| Incoming scan | [1440×900](desktop-12-counter.webp) | [390×844](mobile-12-counter.webp) |
| Counter-Flip | [1440×900](desktop-13-flip.webp) | [390×844](mobile-13-flip.webp) |
| Facing a raise | [1440×900](desktop-14-raise.webp) | [390×844](mobile-14-raise.webp) |
| Call | [1440×900](desktop-15-call.webp) | [390×844](mobile-15-call.webp) |
| Last five seconds | [1440×900](desktop-16-river.webp) | [390×844](mobile-16-river.webp) |
| Showdown | [1440×900](desktop-17-showdown.webp) | [390×844](mobile-17-showdown.webp) |
| Counter-Flip victory | [1440×900](desktop-18-trap-win.webp) | [390×844](mobile-18-trap-win.webp) |

## Other results

| Moment | Desktop | Mobile |
| --- | --- | --- |
| Showdown win | [1440×900](desktop-standardPnlWin-0.webp) | [390×844](mobile-standardPnlWin-0.webp) |
| Showdown loss | [1440×900](desktop-standardPnlWin-1.webp) | [390×844](mobile-standardPnlWin-1.webp) |
| Winning scan | [1440×900](desktop-deadReadScan-0.webp) | [390×844](mobile-deadReadScan-0.webp) |
| Losing to a scan | [1440×900](desktop-deadReadScan-1.webp) | [390×844](mobile-deadReadScan-1.webp) |
| Countered | [1440×900](desktop-counterFlipTrap-1.webp) | [390×844](mobile-counterFlipTrap-1.webp) |
| Fold win | [1440×900](desktop-foldWin-0.webp) | [390×844](mobile-foldWin-0.webp) |
| Losing to a Ghost | [1440×900](desktop-ghostPot-1.webp) | [390×844](mobile-ghostPot-1.webp) |
| Exposed Ghost | [1440×900](desktop-exposedGhost-1.webp) | [390×844](mobile-exposedGhost-1.webp) |
| Timeout | [1440×900](desktop-autoFoldTimeout-1.webp) | [390×844](mobile-autoFoldTimeout-1.webp) |
| Split pot | [1440×900](desktop-splitPotTie-2.webp) | [390×844](mobile-splitPotTie-2.webp) |

## Support

| Moment | Desktop | Mobile |
| --- | --- | --- |
| Settlement recovery | [1440×900](desktop-retry.webp) | [390×844](mobile-retry.webp) |
| Connection error | [1440×900](desktop-error.webp) | [390×844](mobile-error.webp) |
| Proof drawer | [1440×900](desktop-proof.webp) | [390×844](mobile-proof.webp) |

## Reproduce the visual checks

Start Vite in `apps/web` with `bun run dev --host 127.0.0.1`. Run the following from that directory with Chromium, Playwright Core and Playwright’s FFmpeg installed. Provide the absolute path of the Playwright Core module via `PLAYWRIGHT_CORE` if it is outside Node's search path.

```sh
REVIEW_DIR=/tmp/ghost-shots ALL=1 node scripts/creative-review.cjs
REVIEW_DIR=/tmp/ghost-film MOVIE=1 node scripts/creative-review.cjs
```

The first command checks 1440×900, 390×844, 1280×720 and 360×740, including overflow, action button dimensions, Scan privacy, hidden hands, fractional payouts, proof placeholders and the rematch disclosure. The second records desktop video and a separate Web Audio track. The sound engine’s cues are triggered by rendered states and scripted substitutes for action callbacks. No music or stock effects were added.
