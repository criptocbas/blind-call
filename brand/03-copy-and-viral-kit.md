# 03 — In-Game Microcopy Dictionary, Viral CT Card Kit & Blitz v11 Demo Script

> **Voice & Tone:** Cold-blooded casino floor meets quant desk brevity. Terse, high-stakes, zero hand-holding. Buttons are 1–3 words. Alerts hit like a defibrillator. Showdown copy begs to be screenshot and quote-tweeted.

---

## 1. In-Game UI Microcopy Dictionary

### A. Landing & Lobby
| UI Element | Copy | Notes / Micro-Context |
| :--- | :--- | :--- |
| **Hero Headline** | `30 SECONDS. 1000X LEVERAGE. HIDDEN HANDS.` | Stacked uppercase `Barlow Condensed`. |
| **Hero Subhead** | `Live SOL/USD is the board. Your position is sealed in hardware TEE. Bluff the tape—or fold before you bleed.` | Max 2 lines, `--ink-secondary`. |
| **Primary CTA** | `SIT AT THE TABLE` | Warm `--pot-gold` button, dark `#060809` ink. |
| **Stake Selector** | `$10` · `$25` · `$100` · `CUSTOM` | Real SPL buy-in pills (`USDC` / `SOL`). |
| **Session Key Status** | `SESSION ARMED · 0 GAS` | Tiny `--long-core` status dot after one-time deposit signature. |
| **Matchmaking State** | `DEALING OPPONENT...` / `SEAT LOCKED — EYES DOWN` | Instant transition (<1s) into Deal phase. |

### B. Deal & Position Seal Phase (`5s` Pre-Flop)
| UI Element | Copy | Notes |
| :--- | :--- | :--- |
| **Header Prompt** | `PICK YOUR HOLE CARD` | Centered above felt before clock starts. |
| **Direction Buttons** | `▲ LONG` / `▼ SHORT` | Side-by-side oversized tactile cards. |
| **Leverage Pills** | `50X` · `250X` · `1000X` | Displays live liq distance beneath (`LIQ -1.90%` / `-0.38%` / `-0.095%`). |
| **Lock CTA** | `SEAL IN TEE` | Turns into `LOCKED IN TDX ✓` once committed. |
| **Waiting Toast** | `OPPONENT SEALING...` | Shown only if you lock before rival. |

### C. Live 30-Second Action Bar
| Button / Control | Primary Label | Secondary Sub-Label | Color Token |
| :--- | :--- | :--- | :--- |
| **Raise** | `RAISE` | `+$10` / `+$25` / `ALL-IN` | `--pot-gold` |
| **Call / Check** | `CALL $10` or `CHECK` | `MATCH POT` / `FREE` | `--ink-primary` |
| **Fold** | `FOLD` | `FORFEIT POT` | `--ink-secondary` (muted rail) |
| **Flip Sides** | `FLIP SIDES` | `1 LEFT` → `USED` | `--long-core` / `--short-core` split |
| **TEE Scan** | `SCAN HAND` | `+$5 TO POT` | `--tee-cyan` |

### D. Signature Tension States *(The Money Moments)*
| Trigger | Headline / Banner | Sub-Copy | Visual Cue |
| :--- | :--- | :--- | :--- |
| **You Scanned Opponent** | `TEE DECRYPTED: OPPONENT IS ▲ LONG` | `LEVERAGE MASKED · THEY KNOW YOU LOOKED` | Cyan laser sweep across opponent card. |
| **Counter-Scan Trap Alert *(3s Window)*** | `EYES ON YOUR HAND` | `OPPONENT SCANNED YOU — SLAM FLIP TO TRAP` | Pulsing `--danger-scarlet` screen vignette + `2.8s` countdown ring directly on `FLIP SIDES`. |
| **Counter-Flip Executed** | `TRAP SPRUNG` | `FLIPPED TO ▼ SHORT — THEIR INTEL IS DEAD` | Crisp mechanical relay audio + gold flash. |
| **Silent In-TEE Liquidation *(Ghost State)*** | `SILENTLY LIQUIDATED` | `YOU ARE A GHOST. OPPONENT CAN'T SEE IT — BLUFF A FOLD BEFORE 00:00.` | Card fractures + desaturates; `RAISE` stays hot; `CHECK` warns `SHOWDOWN = INSTANT LOSS`. |

### E. MagicBlock TEE Proof Drawer *(Collapsible Top-Right Pill)*
- **Collapsed Pill:** `● TDX ENCLAVE · 16ms` (clicking slides open a clean dark terminal drawer)
- **Drawer Rows:**
  - `EXECUTION LAYER:` `MagicBlock Private Ephemeral Rollup (Intel TDX)`
  - `PRICE ORACLE:` `Pyth Lazer SOL/USD · 50ms Stream`
  - `ENCLAVE LATENCY:` `16ms (0 Gas · Session Key Active)`
  - `SCAN PERMISSION:` `UpdateEphemeralPermission CPI · Verified`
  - `LIQ CRANK:` `100ms In-TEE Silent Monitor`
  - `L1 SETTLEMENT:` `Magic Actions → Solana L1 [View Solscan ↗]`

### F. Showdown Banners (`00:00` or Fold)
| Outcome | Winner Banner | Loser Banner |
| :--- | :--- | :--- |
| **Standard PnL Win** | `POT TAKEN · +$80.00` | `OUT-TRADED · -$40.00` |
| **Opponent Folded (Normal)** | `THEY BLINKED · +$60.00` | `FOLDED · -$30.00` |
| **Ghost Pot Win (Liquidated Bluff)** | `GHOST POT · WON AT -100%` | `FOLDED TO A CORPSE` |
| **Counter-Flip Trap Win** | `COUNTER-FLIPPED · +$110.00` | `BOUGHT FAKE INTEL` |
| **Showdown While Liquidated** | `CLEAN EXECUTION · +$80.00` | `EXPOSED AS A GHOST` |

---

## 2. Viral CT Showdown Card System

Every finished hand auto-renders a crisp, downloadable & one-click X-shareable **`1200×630` Showdown Receipt** styled like a physical high-roller casino payout slip crossed with a Bloomberg trade ticket.

### Card Layout Blueprint (`1200×630`)
```text
┌──────────────────────────────────────────────────────────────────────┐
│ [BRAND LOGO]     SOL/USD 30S HAND #4821       [BADGE STAMP: GHOST POT]│
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│   [YOUR REVEALED CARD]       [LIVE 30S CHART SPARKLINE]   [RIVAL CARD]│
│    ▼ SHORT · 1000X            • Entry  ⚡ Scan  ↻ Flip     ▲ LONG · 250X│
│    PnL: -100.0% (GHOST)       ────────────────────────     PnL: +38.4%│
│    STATUS: LIQUIDATED                                      FOLDED 0:04│
│                                                                      │
├──────────────────────────────────────────────────────────────────────┤
│   POT WON: +$140.00 USDC         PEAK MOVE: -0.98%         26.2s HAND │
│   VERIFIED ON SOLANA × MAGICBLOCK TDX · PYTH LAZER 50MS   [QR / LINK]│
└──────────────────────────────────────────────────────────────────────┘
```

### The 5 Collectible / Triggerable Outcome Badges

#### 1. `GHOST POT` *(Legendary — Crimson/Ash Foil Stamp)*
- **Trigger Condition:** Player is silently liquidated in-TEE (`-100%` PnL) and wins the pot by forcing the opponent to fold before `00:00`.
- **Card Sub-Stamp:** `DEAD ON MARGIN. ALIVE ON THE FELT.`
- **One-Click X Share Text:**
  > Got silently liquidated at 0:11 on 1000x.  
  > Opponent didn't know.  
  > Shoved +$50 into the pot and made him fold a +38% Long with 4 seconds left.  
  >   
  > 👻 GHOST POT (+$140 USDC) on [BrandHandle]  
  > Settled on @solana via @magicblock TEE.

#### 2. `COUNTER-FLIPPED` *(Epic — Sovereign Gold Stamp)*
- **Trigger Condition:** Opponent pays to `SCAN` you, you slam `FLIP SIDES` inside the 3-second trap window, and you win the hand.
- **Card Sub-Stamp:** `PAID FOR INTEL. BOUGHT A TRAP.`
- **One-Click X Share Text:**
  > He paid $20 to decrypt my hole card inside the TEE.  
  > Saw I was Long. Raised me.  
  > Hit FLIP SIDES inside the 3-second trap window and rode the 50ms Pyth wick straight through his stack.  
  >   
  > ⚡ COUNTER-FLIPPED (+$110 USDC) on [BrandHandle]

#### 3. `BLEEDING BLUFF` *(Rare — Vermilion Stamp)*
- **Trigger Condition:** You win by opponent fold while holding `-40%` to `-99%` PnL against an opponent who was in positive PnL.
- **Card Sub-Stamp:** `NEGATIVE PNL. POSITIVE BALANCE.`
- **One-Click X Share Text:**
  > Down -74% on 50x SOL Short while his Long was printing.  
  > Raised him twice on the River until he folded the winning trade.  
  >   
  > 🩸 BLEEDING BLUFF (+$90 USDC) — poker beats TA.  
  > Play 30s hands on [BrandHandle]

#### 4. `DEAD-READ SCAN` *(Rare — Tungsten Cyan Stamp)*
- **Trigger Condition:** You pay to `SCAN` the opponent, they fail to counter-flip, you `RAISE`, and you beat them at Showdown.
- **Card Sub-Stamp:** `DECRYPTED. SIZED UP. COLLECTED.`
- **One-Click X Share Text:**
  > Paid $15 to run a MagicBlock TEE Permission CPI mid-hand, saw he was trapped Short into a Pyth Lazer god-candle, and slammed the pot.  
  >   
  > 👁️ DEAD-READ SCAN (+$120 USDC) on [BrandHandle]

#### 5. `WICK EXECUTION` *(Rare — Emerald Phosphor Stamp)*
- **Trigger Condition:** You win at `00:00` Showdown on `1000x` leverage either by `< 0.15%` PnL delta or after surviving within `0.02%` of your liquidation line.
- **Card Sub-Stamp:** `SURVIVED THE WICK BY MILLISECONDS.`
- **One-Click X Share Text:**
  > 0.01% away from silent liquidation on 1000x leverage.  
  > Held my nerve through the last 5 seconds of a 50ms SOL wick and took the pot at 00:00.  
  >   
  > 🕯️ WICK EXECUTION (+$100 USDC) on @blindcallgg

---

## 3. 60-Second MagicBlock Blitz v11 Demo Video Beat Sheet

**Pacing Rule:** Zero slide deck. Zero wallet-install filler. Open directly on live gameplay, let the 30-second hand tell the story, and show real Solana L1 settlement before second 60.

| Time | Visual on Screen | Voiceover / On-Screen Text Beat |
| :--- | :--- | :--- |
| **0:00 – 0:06** | Tight crop on dark midnight felt. Two $100 Demo USDC stacks lock in ($10 ante each). Zero wallet popups. | **"I just won a trading game after getting liquidated. This is BLIND CALL — 30-second leveraged Hold'em on Solana."** |
| **0:06 – 0:13** | Split screen (Player A & Player B). Both secretly pick positions (`SHORT 250x` vs. `LONG 1000x`) and hit `SEAL IN TEE`. Opponent cards lock behind cyan `TDX SEALED` seals. | **"The live SOL/USD chart is the community board. Your leveraged position is your hole card—sealed inside a MagicBlock Private Ephemeral Rollup."** |
| **0:13 – 0:24** | Clock hits `0:24`. A sharp `-0.11%` red wick hits! **Player B (`LONG 1000x`) fractures into `SILENTLY LIQUIDATED — GHOST STATE`**, while Player A sees *nothing changed*. Then SOL violently rips GREEN! | **"An initial red wick silently liquidates Player B inside the Intel TDX enclave. Player A has no idea they're playing a ghost—and now SOL starts pumping."** |
| **0:24 – 0:34** | Player A pays `$5` to `SCAN HAND`. Cyan laser sweeps across: `TEE DECRYPTED: ▲ LONG`. Seeing `LONG` into a green pump, Player A thinks Player B is printing! Player B can't flip (ghost), so they slam `RAISE +$50` straight into the green candle! | **"Player A pays to run a live `UpdateEphemeralPermission` CPI—revealing ONLY direction (`LONG`), never liquidation history. Seeing a Long during a green pump, Player B's huge raise looks terrifying."** |
| **0:34 – 0:44** | Timer hits `0:04`. Player A panics and clicks `FOLD`. Showdown reveals Player B was `-100% LIQUIDATED`. **`GHOST POT` Showdown Card pops!** | **"Player A folds a live hand to a liquidated corpse. Settlement commits back to Solana L1 via Magic Actions."** |
| **0:44 – 0:53** | Click `● TDX ENCLAVE` proof drawer—flash real measured ER latency (`0 Gas`), Public RPC encrypted vs. Attested TDX view, `UpdateEphemeralPermission CPI`, and Solscan L1 settlement link. | **"Zero gas mid-hand. Real hardware TEE privacy. Real onchain L1 settlement—with a 3-second Counter-Flip Trap whenever you're still alive."** |
| **0:53 – 0:60** | Hard cut to `BLIND CALL` lockup + Showdown Card + Devnet play URL. | **"Play the chart. Bluff the margin. Live on Solana Devnet."** |

---

## 4. X / Twitter Launch Hook Ideas

1. **The Ghost Pot Hook (Highest Viral Ceiling):**
   > I just won $140 USDC after getting liquidated.  
   >   
   > Built a 30-second 1v1 poker game on Solana where the live 50ms SOL chart is the board and your 100x perp position is your hole cards—sealed inside a @magicblock TEE.  
   >   
   > If you get liquidated, the game doesn't tell your opponent.  
   > Your only way out is to bluff them into folding before 00:00. 🧵👇

2. **The Counter-Scan Trap Hook (Tech × Gameplay Flex):**
   > Poker has tells. Perps have liquidations.  
   > We combined both—and added cryptographic espionage.  
   >   
   > Mid-hand, you can pay into the pot to decrypt your opponent's direction inside an Intel TDX enclave.  
   > The twist: their screen flashes red for 3 seconds so they can FLIP SIDES and turn your paid intel into a trap.  
   >   
   > Meet [BrandName]. 30-second leveraged Hold'em on @solana.

3. **The "Poker Beats TA" One-Liner (Short & Punchy):**
   > Your technical analysis doesn't matter if you fold a +40% Long with 3 seconds left on the clock.  
   >   
   > Live 50ms @PythNetwork chart = the board.  
   > Hidden 100x leverage = your hole cards.  
   > 0 gas. 16ms latency. Real USDC pots.  
   >   
   > Sit down for 30 seconds: [link]

4. **The Builder / MagicBlock Blitz v11 Judge Hook:**
   > Most onchain games bolt crypto onto poker.  
   > We turned Solana's fastest financial primitives *into* poker:  
   >   
   > • @PythNetwork Lazer 50ms SOL/USD = Community Board  
   > • @magicblock Private ER (Intel TDX) = Hidden 100x Hole Cards  
   > • Permission Program CPI = Mid-hand Scan & 3s Counter-Flip Trap  
   > • 100ms In-TEE Crank = Silent Ghost Liquidations  
   > • Magic Actions = Instant L1 SPL Settlement  
   >   
   > 60-second demo below ↓

5. **The Challenge / Reply-Guy Bait:**
   > Tag a perp trader who thinks they have ice in their veins and let's see if they fold a winning trade in 30 seconds.  
   >   
   > $25 heads-up tables are live right now on [BrandHandle] 👇
