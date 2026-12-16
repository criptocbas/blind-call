# BLIND CALL · Ghost

Creative review of the guided hand on branch `creative/ghost`, based on `2bb6659`. [Watch the motion study](./ghost.mp4).

These Chromium captures use browser-only state fixtures and the SDK’s guided price curve. The recording compresses preparation and market timing. It has no audio. No transaction was submitted, so the receipt has no settlement link. The app still renders the Solscan link when the settlement provides a signature. See the separate [Phase 2B verification record](../../evidence/VERIFICATION_SUMMARY.md) for onchain evidence.

| Moment | Desktop | Laptop | Mobile | Small mobile |
| --- | --- | --- | --- | --- |
| lobby | [1440×900](desktop-1-lobby.png) | [1280×720](laptop-1-lobby.png) | [390×844](mobile-1-lobby.png) | [360×740](mini-1-lobby.png) |
| arena | [1440×900](desktop-2-arena.png) | [1280×720](laptop-2-arena.png) | [390×844](mobile-2-arena.png) | [360×740](mini-2-arena.png) |
| bluff | [1440×900](desktop-3-bluff.png) | [1280×720](laptop-3-bluff.png) | [390×844](mobile-3-bluff.png) | [360×740](mini-3-bluff.png) |
| win | [1440×900](desktop-4-win.png) | [1280×720](laptop-4-win.png) | [390×844](mobile-4-win.png) | [360×740](mini-4-win.png) |

The Ghost on the opening poster is the player. VEX-09 sits across the board in red. When liquidation hits, the cards fracture, the chart goes ivory and the raise becomes a bluff. The recovery message waits for the market to cross back through entry. The receipt pairs the dead position with net winnings in demo chips.

For interactive review run `bun run dev` from `apps/web`. Selecting play starts the existing Devnet flow. Choose Guided Ghost, seal at 1000X, then wait for the private liquidation before bluffing.
