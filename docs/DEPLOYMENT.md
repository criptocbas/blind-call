# BLIND CALL — Public Staging & Production Deployment Runbook (Phase 2C)

## 1. Architecture Overview

`/api/sponsor-session` and `/api/health` are fully decoupled from Vite via a zero-Vite, Node/Bun-compatible shared server core (`apps/web/server/sponsorCore.ts`):

- **Standalone Production Staging Server (`apps/web/server/prodServer.ts`):**
  - Zero Vite dependency. Serves compiled static SPA assets from `apps/web/dist/` alongside `POST /api/sponsor-session` and `GET /api/health`.
  - Pre-warms the Demo USDC SPL mint asynchronously on boot (`ensureDemoMint()`) so the first fresh browser session hits `0ms` cold-start mint latency.
  - Combines all 10 sponsorship instructions (4 SOL transfers + 2 MagicBlock L1 Magic Action escrow top-ups + 2 idempotent ATA creations + 2 Demo USDC mints) into **1 atomic Devnet L1 transaction** (~`718–995ms`).
  - Hardened with strict Pubkey validation (`400` on invalid input), `4 KB` request body cap (`413`), security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`), per-IP rate limiting, daily session spend cap (`MAX_DAILY_SPONSOR_SESSIONS`), and optional `STAGING_ACCESS_TOKEN` gate.
- **Container Deployment (`Dockerfile` + `.dockerignore`):**
  - Multi-stage Bun Alpine container preserving Bun's workspace symlink layout (`/app/node_modules`, `/app/packages/sdk`, `/app/apps/web/node_modules`, `/app/apps/web/dist`, `/app/apps/web/server`) with built-in `HEALTHCHECK` against `GET /api/health`.
  - Clean `--no-cache` Docker build and live runtime container (`blind-call-staging:phase2c`) verified end-to-end with startup, `/api/health`, `/api/sponsor-session`, and fresh Desktop + Mobile browser onboarding (`docs/evidence/phase2c-staging-onboarding.json`).
- **Vercel Serverless Functions (`apps/web/api/sponsor-session.ts`, `apps/web/api/health.ts`, `apps/web/vercel.json`):**
  - Drop-in serverless deployment sharing the exact same `sponsorCore.ts` module and security controls.
- **Key Security:**
  - The Devnet sponsor keypair is loaded strictly server-side from `DEVNET_SPONSOR_SECRET_JSON` (or `SOLANA_KEYPAIR_PATH` locally) and **never** enters browser bundles or Git.

---

## 2. Environment Configuration (`.env.example`)

| Variable | Required? | Purpose |
| :--- | :---: | :--- |
| `DEVNET_SPONSOR_SECRET_JSON` | **Required (hosted)** | JSON byte array of a **Devnet-only** sponsor wallet funded with `>= 10 SOL` (`solana-keygen new --no-bip39-passphrase`). |
| `SOLANA_DEVNET_RPC` | **Strongly Recommended** | Dedicated Devnet RPC (Helius / QuickNode / Triton) to eliminate public `api.devnet.solana.com` `429` limits under concurrent staging users. |
| `BLIND_CALL_DEMO_MINT` | **Strongly Recommended** | Pre-created 6-decimal SPL mint owned by the sponsor wallet. Eliminates cold-start `createMint` latency on Vercel serverless cold starts and guarantees all staging instances share one mint (required for Phase 3 PvP). |
| `STAGING_ACCESS_TOKEN` | Optional | When set, requires `Authorization: Bearer <token>` or `X-Staging-Token: <token>` on `POST /api/sponsor-session`. Leave unset for open public staging demos. |
| `CORS_ALLOW_ORIGIN` | Optional | Set only if serving frontend and API from separate origins. |
| `SPONSOR_FUNDING_PROFILE` | Optional | SOL allocation profile per fresh browser session: `compact` (`~0.115 SOL`, 2 hands), `standard` (`~0.240 SOL`, 5+ hands — **default**), `extended` (`~0.614 SOL`, 15+ hands). |
| `SPONSOR_RATE_LIMIT_MAX` / `SPONSOR_RATE_WINDOW_MS` | Optional | Per-IP rate limit (default `12` requests / `60,000ms`). |
| `MAX_DAILY_SPONSOR_SESSIONS` | Optional | Rolling UTC daily session circuit-breaker protecting the sponsor wallet (default `500` sessions/day). |
| `PORT` / `HOST` | Optional | Standalone server bind address (defaults: `8787`, `0.0.0.0`). |

---

## 3. Local Standalone Staging & Health Check Verification

```bash
bun run build:web
PORT=8787 bun run start:staging
```

Verify comprehensive staging health (`200 OK` when healthy, `503` if sponsor SOL `< 1.0`, program undeployed, TEE unreachable, or daily cap reached):

```bash
curl -s http://127.0.0.1:8787/api/health | jq
```

Expected health fields verified in Phase 2C (`docs/evidence/phase2c-staging-onboarding.json`):
- `ok: true`, `runtime: "standalone-staging"`
- `programDeployed: true` (`3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h`)
- `teeReachable: true`, `pythFeedFresh: true`, `pythPriceUsd`
- `sponsorBalanceSol`, `estimatedSessionsRemaining`, `demoMint`, `rpcLatencyMs`

Reproduce fresh-browser Desktop + Mobile onboarding verification against the running staging server:

```bash
bun run test:phase2c-staging
```

---

## 4. External Hosting Options

### Option A: Container Host (Recommended for Stateful Mint Cache & Zero Cold Starts — Fly.io / Railway / Render)

```bash
docker build -t blind-call-staging .
docker run -p 8787:8787 \
  -e DEVNET_SPONSOR_SECRET_JSON='[...]' \
  -e SOLANA_DEVNET_RPC='https://devnet.helius-rpc.com/?api-key=...' \
  -e BLIND_CALL_DEMO_MINT='<mint-pubkey>' \
  blind-call-staging
```

### Option B: Vercel

1. Set `DEVNET_SPONSOR_SECRET_JSON`, `SOLANA_DEVNET_RPC`, and `BLIND_CALL_DEMO_MINT` in Vercel Project Settings.
2. Deploy from `apps/web`:
   ```bash
   cd apps/web && vercel --prod
   ```

---

## 4B. Sponsorship Efficiency, Actual Onchain Consumption & Operational Capacity

### Actual Onchain Consumption per Hand (Solana Devnet Rent + Fees)

| Actor | Onchain Accounts / Fees per Hand | Actual Net Consumption / Hand | Peak Balance Needed (1st Hand) |
| :--- | :--- | :---: | :---: |
| **`authorityA`** | `Table` (`~0.00352`) + `TableVault` (`0.00204`) + `SeatSecretA` (`0.00207`) + `ScanIntelA` (`0.00125`) + `PriceFeed` (`0.00129`) + 2× ER permission rent prefund (`0.01000`) + L1 fees (`0.00003`) | **`~0.0202 SOL`** | `~0.035 SOL` *(incl. delegation buffer)* |
| **`authorityB`** | `SeatSecretB` (`0.00207`) + `ScanIntelB` (`0.00125`) + 2× ER permission rent prefund (`0.01000`) | **`~0.0133 SOL`** | `~0.015 SOL` |
| **`burnerA` & `burnerB`** | MagicBlock ER txs have **0 SOL gas**; only 1-time rent-exempt system floor (`0.00089 SOL` each) | **`0.0000 SOL`** | `0.003–0.005 SOL` each *(1-time)* |
| **`escrowA` & `escrowB`** | MagicBlock L1 Magic Action escrow (`SettlePayoutsL1`, 200k CU ≈ `0.00005–0.0001 SOL`/settlement + 1-time `~0.001 SOL` rent) | **`~0.0001 SOL`** | `0.005–0.008 SOL` each *(1-time)* |
| **Sponsor-paid ATAs** | 2× SPL Token ATA creation (`2 × 0.00204 SOL`) + atomic tx fee (1-time per session) | **`0.0000 SOL`** *(rematches reuse ATAs!)* | `0.0041 SOL` *(1-time)* |

### Funding Profiles & Session Capacity (`-73%` to `-87%` Reduction vs. Phase 2B's `0.89 SOL`)

| Profile (`SPONSOR_FUNDING_PROFILE`) | Target Hands / Session | Allocated SOL / Fresh Session | 20 Fresh Sessions (+10% buffer) | 50 Fresh Sessions (+10% buffer) | 100 Fresh Sessions (+10% buffer) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`compact`** *(min reliable public demo)* | `2` hands | **`0.1151 SOL`** | `2.53 SOL` | `6.33 SOL` | `12.66 SOL` |
| **`standard`** *(default — verified live in Docker at `0.2382 SOL` actual!)* | `5+` hands | **`0.2401 SOL`** | `5.28 SOL` | `13.21 SOL` | `26.41 SOL` |
| **`extended`** *(soak / 10+ hand E2E)* | `15+` hands | **`0.6141 SOL`** | `13.51 SOL` | `33.78 SOL` | `67.55 SOL` |
| *Previous Phase 2B baseline* | *~20 hands* | *`0.8900 SOL`* | *`19.58 SOL`* | *`48.95 SOL`* | *`97.90 SOL`* |

*(Absolute theoretical 1-hand minimum floor is `~0.068 SOL`; `compact` at `0.1151 SOL` provides safe 2-hand margin for Guided Ghost + 1 Live/Turbo rematch.)*

### Resource Reuse & Account Lifecycle Recovery

1. **Zero-Cost Rematch Reuse (Active Today):** Within a browser session, rematches reuse the existing `authorityA`, `authorityB`, `ataA`, `ataB`, `burnerA`, `burnerB`, and `escrowA/B` — requiring **0 additional `/api/sponsor-session` calls**.
2. **Account Lifecycle Rent Recovery (Recommended Phase 3 Program Instruction):** Adding a permissionless `close_settled_table` instruction once `table.settled == true` and `table_vault.amount == 0` closes `Table`, `TableVault`, `SeatSecretA/B`, `ScanIntelA/B`, and `PriceFeed`, reclaiming `~0.030 SOL`/hand (including unused ER permission rent) back to `authorityA`/`authorityB` (or a sponsor treasury). That reduces steady-state net SOL consumption per hand from `~0.0335 SOL` down to **`~0.0002 SOL`** (150× reduction).

### Recommended Deployment Funding & Health Monitoring

- **Public Staging Launch Funding:** Fund the dedicated Devnet sponsor wallet with **`15–30 Devnet SOL`** (`standard` profile = `60–125` fresh sessions; `compact` profile = `130–260` fresh sessions).
- **Automated Health Monitoring (`GET /api/health`):** Monitor `capacityStatus`:
  - `"healthy"`: `estimatedSessionsRemaining >= 10` (HTTP `200`)
  - `"low"`: `2 <= estimatedSessionsRemaining < 10` (HTTP `200`, alert ops to top up Devnet SOL!)
  - `"critical"`: `estimatedSessionsRemaining < 2` (HTTP `503`, fail readiness probe before users hit funding errors)
- **Current Local Devnet Funding Dependency:** Local CLI test keypair `CbRBAijxZrSre8TZWX1VWeEJSsD4Z2foEpsn1rbAJCdZ` currently holds **`0.3015 SOL`** (`1` remaining `standard` session / `2` `compact` sessions) after completing Phase 2C live Devnet + Docker staging E2E runs. **Top up via Devnet faucet before running additional multi-session live Devnet suites.**

---

## 5. Remaining Requirements Before External Public Deployment

The following external operational items require project-owner credentials / accounts outside this engineering worktree:

1. **Hosting Account & CLI Authentication:** Authenticate to the chosen host (`vercel login`, `fly auth login`, or Railway/Render dashboard) and provision the public staging URL + TLS domain.
2. **Dedicated Devnet-Only Sponsor Wallet + Refill Budget:** Generate a dedicated Devnet-only sponsor keypair (`DEVNET_SPONSOR_SECRET_JSON`) funded with `>= 15–30 Devnet SOL` (`standard` profile = `0.2401 SOL`/session -> `60–125` fresh sessions; `compact` profile = `0.1151 SOL`/session -> `130–260` fresh sessions) and alert on `GET /api/health` `capacityStatus === "low"`. *(Local CLI keypair `CbRBA...` currently has `0.3015 SOL` remaining after Phase 2C Docker + Devnet verification runs — refill before additional live Devnet test runs.)*
3. **Pre-Created Demo USDC Mint (`BLIND_CALL_DEMO_MINT`):** Run a one-time `spl-token create-token --decimals 6` with the dedicated staging sponsor keypair and pin the mint address in env vars.
4. **Dedicated Devnet RPC Provider (`SOLANA_DEVNET_RPC`):** Provision a Helius / QuickNode / Triton Devnet API key so public Devnet `429` rate limits never impact external playtesters.
5. **Frontend Integration Milestone:** Merge Astra 6.3's `creative/ghost` branch with `engineering/phase-2c` following [ASTRA_SDK_INTEGRATION_CONTRACT.md](./ASTRA_SDK_INTEGRATION_CONTRACT.md) before cutting the public Ghost staging URL.
