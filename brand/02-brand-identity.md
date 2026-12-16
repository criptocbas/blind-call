# 02 — `BLIND CALL` Brand Identity & Developer-Ready Visual System

> **Locked Brand:** **`BLIND CALL`** — *30-Second Margin Bluff on Solana*  
> **Tagline:** *Play the chart. Bluff the margin.*  
> **Design Philosophy:** *Backroom Terminal* — Underground high-roller poker felt meets Bloomberg/Pyth millisecond precision and Balatro's tactile mechanical juice.

---

## 1. Brand Positioning

- **One-Liner:**  
  *1v1 leveraged Hold'em where the live 50ms SOL/USD chart is the board, your hidden up-to-1000x position is your hole cards, and you can win the pot even after getting silently liquidated.*
- **The Blitz v11 Judge Hook (*"Teexas × Flash Trade"*):**  
  *Think **Teexas Hold'em** meets **Flash Trade** inside a 30-second pressure cooker: MagicBlock Private Ephemeral Rollups (Intel TDX) seal every leveraged position, `UpdateEphemeralPermissionCpi` powers a live mid-hand Scan & 3-second Counter-Flip trap, a 100ms in-TEE crank runs silent ghost liquidations, and Magic Actions settle real SPL pots back to Solana L1—all gasless via ephemeral approved signers.*
- **Emotional Pillars:**
  1. **Ice-Cold Precision** — Tabular monospace ticks, zero chart clutter, hardware-enclave credibility.
  2. **Predatory Tension** — You are never just trading a chart; you are trading the pulse of the person sitting across the felt.
  3. **Tactile Juice** — Every raise slams like heavy clay chips; every Scan cuts like a laser; every flip snaps like a mechanical relay.

---

## 2. Ready-to-Code Visual Design System

### A. Exact CSS Custom Properties (`tokens.css`)

```css
:root {
  /* === SURFACES & FELT === */
  --bg-void:          #060809;  /* Outer viewport / chassis */
  --bg-chassis:       #0C1012;  /* Side panels, HUD rails, proof drawer */
  --bg-felt-center:   #0D211B;  /* High-roller midnight baize felt center */
  --bg-felt-edge:     #07110E;  /* Vignetted dark felt rail edge */
  --bg-card-obsidian: #111619;  /* Hole card front/back body */
  --bg-card-elevated: #171E22;  /* Active hover / modal card */

  /* === BORDERS & HAIRLINES === */
  --border-rail:      #1D2A26;  /* Table felt seam & subtle dividers */
  --border-steel:     #2A3633;  /* Card beveled edge & secondary buttons */
  --border-brass:     #8C6F2E;  /* Highlighted pot rim / active seat */

  /* === TYPOGRAPHY INK === */
  --ink-primary:      #F2EFE9;  /* Warm ivory card-stock white (never harsh #FFF) */
  --ink-secondary:    #96A39E;  /* Muted pewter labels & secondary metrics */
  --ink-muted:        #54615D;  /* Disabled actions & background grid ticks */

  /* === SEMANTIC MARKET & POKER ACCENTS === */
  --long-core:        #00E599;  /* Bull / Long phosphor mint-emerald */
  --long-dim:         #072C20;  /* Long badge & card tint fill */
  --long-glow:        rgba(0, 229, 153, 0.24);

  --short-core:       #FF3B5C;  /* Bear / Short razor vermilion-crimson */
  --short-dim:        #2F0C14;  /* Short badge & card tint fill */
  --short-glow:       rgba(255, 59, 92, 0.24);

  --pot-gold:         #E5B84B;  /* Real SPL pot, chips, Raise CTA, winning hand */
  --pot-gold-bright:  #F8D982;  /* Chip specular highlight */
  --pot-gold-dim:     #2B220E;  /* Gold badge fill */

  --tee-cyan:         #64D2FF;  /* Intel TDX lock, Scan laser, verifiable proof */
  --tee-dim:          #0A222E;  /* Enclave badge background */
  --tee-glow:         rgba(100, 210, 255, 0.22);

  --danger-scarlet:   #FF1E38;  /* Counter-Scan 3s alarm & Silent Liq fracture */
  --danger-glow:      rgba(255, 30, 56, 0.38);

  --ghost-ash:        #7A8582;  /* Desaturated Ghost State liquidated card */

  /* === GRADIENTS === */
  --felt-radial: radial-gradient(
    ellipse 78% 68% at 50% 48%,
    var(--bg-felt-center) 0%,
    var(--bg-felt-edge) 72%,
    var(--bg-void) 100%
  );
  --card-sheen: linear-gradient(
    135deg,
    rgba(242, 239, 233, 0.08) 0%,
    rgba(242, 239, 233, 0.00) 45%,
    rgba(229, 184, 75, 0.05) 100%
  );

  /* === RADII & ELEVATION === */
  --radius-card:      12px;
  --radius-btn:       8px;
  --radius-chip:      9999px;
  --shadow-card:      0 14px 36px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(242, 239, 233, 0.08);
  --shadow-pot:       0 0 28px rgba(229, 184, 75, 0.18);
}
```

### B. Tailwind CSS Extension Snippet (`tailwind.config.ts`)

```ts
colors: {
  void: '#060809',
  chassis: '#0C1012',
  felt: { center: '#0D211B', edge: '#07110E' },
  obsidian: { DEFAULT: '#111619', elevated: '#171E22' },
  ink: { primary: '#F2EFE9', secondary: '#96A39E', muted: '#54615D' },
  long: { DEFAULT: '#00E599', dim: '#072C20' },
  short: { DEFAULT: '#FF3B5C', dim: '#2F0C14' },
  pot: { DEFAULT: '#E5B84B', bright: '#F8D982', dim: '#2B220E' },
  tee: { DEFAULT: '#64D2FF', dim: '#0A222E' },
  danger: '#FF1E38',
  ghost: '#7A8582',
}
```

---

## 3. Typography System

All three fonts load cleanly via `next/font/google` or self-hosted `.woff2` with zero layout shift.

| Role | Font Family | Weights | Usage Rules |
| :--- | :--- | :--- | :--- |
| **Display / Stamp / Clock** | **`Barlow Condensed`** | `700`, `800` | Brand wordmark, `00:29.40` table clock, Showdown stamps (`GHOST POT`, `COUNTER-FLIPPED`), big leverage numerals (`1000X`). Always `uppercase`, `letter-spacing: 0.04em`. |
| **Market Data & TEE Mono** | **`JetBrains Mono`** | `500`, `700` | Live Pyth SOL/USD price ticks, real-time PnL (`+42.8%`), pot USDC totals, liquidation prices, TDX enclave hashes. **Mandatory:** `font-variant-numeric: tabular-nums;` to eliminate horizontal jitter at 50ms updates. |
| **UI Controls & Microcopy** | **`Inter`** (or **`Geist`**) | `500`, `600`, `700` | Action buttons (`RAISE`, `FLIP SIDES`, `SCAN`), lobby settings, Proof Drawer labels, toast alerts. Clean `13px–15px` crisp legibility. |

---

## 4. Card, Table & Ghost-State Visual Language

### The Arena (Felt Table)
- **Layout:** Full-viewport (`100dvh`, zero scroll) horizontal poker table centered in `--felt-radial`, framed by a 2px subtle inner rail (`--border-rail`) and subtle `3%` opacity woven SVG noise overlay so the felt has physical grain.
- **Top Seat (Opponent):** Compact obsidian rail showing wallet/handle, chip stack, action pill (`RAISED +$20`, `SCANNED YOU`), and their **Sealed Hole Card** locked behind a tungsten `--tee-cyan` padlock reticle.
- **Center Board (Pyth Lazer 50ms Chart):** Replaces the 5 community cards. A razor-sharp `2.5px` live price line with a luminous leading comet dot (`8px` radial glow). Two vertical dashed brass hairlines divide the 30s hand into **STREET 1 (`0:30–0:15`)** and **RIVER (`0:15–0:00`)**.
  - *Your Private Overlay:* A crisp horizontal dashed **Entry Line** (`--ink-muted`) and a glowing dotted **Liquidation Line** (`--short-core` or `--danger-scarlet`)—visible *only* to you.
  - *Pot Centerpiece:* Floating pill above the chart rail displaying total real SPL pot in `--pot-gold` (`$80.00 USDC`) with stacked micro-chip icons.
- **Bottom Seat (You):** Your revealed **Obsidian Hole Card** (left), live leveraged PnL badge + `1x FLIP` indicator (center), and tactile arcade-sized Action Bar (right).

### The Hole Cards (3 States)
1. **Sealed Opponent Card:** Matte `#111619` with subtle diagonal micro-hatch, centered Intel TDX geometric seal in `--tee-cyan`, label `SEALED // TDX`. When you trigger **SCAN**, a `--tee-cyan` horizontal laser sweeps top-to-bottom (`280ms`), fracturing the seal to reveal ONLY their direction (`▲ LONG` or `▼ SHORT`) while leverage stays masked (`??x`).
2. **Active Player Card:** High-contrast corner indices (`▲ 250X` in `--long-core` or `▼ 1000X` in `--short-core`), large central geometric directional emblem, live streaming PnL bar along the bottom edge, and `--card-sheen` metallic bevel.
3. **Ghost State Card (Silent In-TEE Liquidation):** The instant the 100ms in-TEE crank liquidates your margin:
   - *Opponent sees:* **Zero change.** Your card remains calmly sealed.
   - *You see:* A jagged crimson SVG crack splits across your obsidian card, color drains to `--ghost-ash` (`filter: saturate(0.15)`), PnL locks at `-100.0%`, and a pulsing crimson stamp overlays the center: **`LIQUIDATED // BLUFF ONLY`**.

---

## 5. Motion & Tactile Feel Rules

Inspired by *Balatro*'s snappy weight and institutional trading terminals' zero-lag responsiveness:

| Interaction | Animation Spec | Feel Goal |
| :--- | :--- | :--- |
| **Card Deal / Showdown Flip** | 3D CSS `rotateY(180deg)` inside `perspective: 900px`, spring `stiffness: 380, damping: 28` (`260ms`) | Crisp cardboard snap, never floaty. |
| **Raise / Chip Slam** | Chip slides from stack to pot (`180ms`, `cubic-bezier(0.16, 1, 0.3, 1)`) + `2px` Y-axis table micro-shake (`90ms`) | Physical clay-chip weight hitting felt. |
| **Live 50ms Price Line** | Canvas/WebGL linear interpolation across `50ms` ticks; color dynamically shifts `--long-core` / `--short-core` relative to your entry | Butter-smooth tape energy with zero React re-render jank. |
| **Scan Laser Sweep** | `1px` `--tee-cyan` glow bar translates `Y: 0% → 100%` over opponent card (`280ms`), followed by directional glitch-snap reveal | Surgical cryptographic decryption feel. |
| **Counter-Scan Trap (3s Window)** | Full-screen `48px` inset crimson vignette (`--danger-glow`) pulsing at `120 BPM` (`0.5s` ease-in-out) + `FLIP SIDES` button scales `1.04x` with bright border pulse | Instant adrenaline spike—demands a split-second reflex. |
| **Silent Liquidation** | Single `4px` horizontal impact jitter (`120ms`) + SVG glass-fracture stroke draw (`180ms`) + smooth desaturation (`300ms`) | Gut-punch realization that you must now bluff to survive. |

---

## 6. Procedural WebAudio Sound Design Cues

Zero external `.mp3` dependencies—synthesize directly via WebAudio API (`AudioContext`) for sub-5ms latency and tiny bundle size:

1. **Card Snap (Deal / Showdown):** `45ms` white-noise burst through a bandpass filter (`1400Hz`, `Q: 2.2`), fast exponential decay.
2. **Chip Slam (Raise / Call):** Layered ceramic clack—two short sine pings (`2650Hz` + `4100Hz`, `35ms` decay) + low felt thud (`115Hz → 60Hz` sine sweep, `70ms`).
3. **Liquidation Proximity Tick:** Subtle Geiger-style tick (`900Hz`, `8ms` pulse) that speeds up only when live price enters within `15%` of your liquidation line.
4. **TEE Scan Laser:** `260ms` sawtooth sweep (`320Hz → 1950Hz`) routed through a resonant low-pass filter (`Q: 6`), ending in a sharp `1200Hz` crystal lock chime.
5. **Counter-Scan Heartbeat (3s Alarm):** Low chest-thump double pulse (`64Hz` followed `140ms` later by `52Hz`) repeating every `500ms` until you Flip or the 3s timer expires.
6. **Flip Sides Relay:** Crisp mechanical toggle—`18ms` high-pass click (`3200Hz`) + fast pitch-inverted triangle chirp (`440Hz → 880Hz` if flipping Long; `880Hz → 440Hz` if flipping Short).
7. **Silent Liquidation Crack *(Private Audio Only)*:** Short crunchy high-pass noise burst (`4200Hz`, `90ms`) + hollow sub-bass drop (`110Hz → 38Hz`, `320ms`).
8. **Pot Sweep & Victory:** Warm brass-like fifth chord (`220Hz` + `330Hz` + `440Hz`, soft triangle wave with `400ms` swell) + 4 staggered ceramic chip-clack echoes (`60ms` apart).

---

## 7. Three SVG-Friendly Logo / Emblem Concepts

All three marks work in single-color (`#F2EFE9` or `#E5B84B`), scale crisply down to a `16×16` favicon, and double as a subtle `4%` opacity felt table watermark.

### Concept A: **The Candlestick Spade** *(Best for `BLIND CALL` or `DARK FELT`)*
A razor-sharp geometric spade whose upper blade and lower stem double as a volatile candlestick with extended liquidation wicks.
```svg
<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <!-- Upper & Lower Candlestick Wicks -->
  <line x1="32" y1="4" x2="32" y2="14" stroke="#E5B84B" stroke-width="3" stroke-linecap="square"/>
  <line x1="32" y1="50" x2="32" y2="60" stroke="#E5B84B" stroke-width="3" stroke-linecap="square"/>
  <!-- Geometric Spade Body -->
  <path d="M32 13L50 31C53 34 51 42 44 42C39 42 36 39 34 36V48H30V36C28 39 25 42 20 42C13 42 11 34 14 31L32 13Z" fill="#F2EFE9"/>
  <!-- Inner TEE Slit -->
  <rect x="29" y="25" width="6" height="9" fill="#0D211B"/>
</svg>
```

### Concept B: **The Split-Flip Chevron** *(Best for `SQUEEZE` or `MARGIN BLUFF`)*
Two opposing angled hole cards sliced by a diagonal tension seam—forming an unmistakable `LONG ▲` / `SHORT ▼` dual arrow that reads instantly at small sizes.
```svg
<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <!-- Long Upper Half -->
  <polygon points="10,42 32,8 46,24 22,42" fill="#00E599"/>
  <!-- Short Lower Half -->
  <polygon points="54,22 32,56 18,40 42,22" fill="#FF3B5C"/>
  <!-- Center Enclave Cut -->
  <line x1="12" y1="50" x2="52" y2="14" stroke="#060809" stroke-width="4"/>
</svg>
```

### Concept C: **The Enclave Chip** *(Best for `BLIND CALL` or `DEAD MONEY`)*
An octagonal high-roller chip framing a centered cryptographic eye-slit + candlestick dot (hardware TEE meets casino table).
```svg
<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <!-- Octagonal Casino Chip -->
  <polygon points="22,6 42,6 58,22 58,42 42,58 22,58 6,42 6,22" stroke="#E5B84B" stroke-width="3.5" fill="#111619"/>
  <!-- Horizontal Blind/Scan Eye Slit -->
  <path d="M16 32C21 24 43 24 48 32C43 40 21 40 16 32Z" stroke="#64D2FF" stroke-width="2.5"/>
  <!-- Live Price Wick Core -->
  <line x1="32" y1="18" x2="32" y2="46" stroke="#F2EFE9" stroke-width="2.5"/>
  <rect x="29" y="27" width="6" height="10" fill="#E5B84B"/>
</svg>
```

---

## 8. Anti-Slop "Do / Don't" Guardrails

| DO | DON'T |
| :--- | :--- |
| **DO** use deep midnight baize felt (`#0D211B`) + warm ivory ink (`#F2EFE9`) + brushed gold (`#E5B84B`). | **DON'T** use purple-magenta-cyan Web3 gradients, neon drop-shadows, or `#000000` flat black voids. |
| **DO** render a pure, minimalist 50ms Pyth line with ONLY entry + liquidation levels. | **DON'T** embed a cluttered TradingView iframe with RSI indicators, drawing toolbars, or orderbook noise. |
| **DO** enforce `tabular-nums` on every price, PnL, chip count, and timer. | **DON'T** let numbers wobble left-to-right at 20 updates per second. |
| **DO** make every action 1-click gasless via MagicBlock Session Keys after lobby deposit. | **DON'T** pop a Phantom/Backpack signing modal mid-hand—ever. |
| **DO** keep the TEE Proof Drawer 1 click away as an expandable technical badge (`TDX VERIFIED · 18ms`). | **DON'T** bury players in blockchain jargon ("Delegate PDA", "Commit Ephemeral State") during a 30-second hand. |
| **DO** use sharp geometric emblems and bespoke tactile cards. | **DON'T** slap AI-generated cyber-ape mascots, rocket emojis, or generic clipart onto the felt. |
