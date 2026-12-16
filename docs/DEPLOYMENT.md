# BLIND CALL — Public Staging & Production Deployment Runbook (Phase 2C)

## 1. Architecture Overview

`/api/sponsor-session` and `/api/health` are fully decoupled from Vite via a zero-Vite, Node/Bun-compatible shared server core (`apps/web/server/sponsorCore.ts`):

- **Standalone Production Staging Server (`apps/web/server/prodServer.ts`):**
  - Zero Vite dependency. Serves compiled static SPA assets from `apps/web/dist/` alongside `POST /api/sponsor-session` and `GET /api/health`.
  - Pre-warms the Demo USDC SPL mint asynchronously on boot (`ensureDemoMint()`) so the first fresh browser session hits `0ms` cold-start mint latency.
  - Combines all 10 sponsorship instructions (4 SOL transfers + 2 MagicBlock L1 Magic Action escrow top-ups + 2 idempotent ATA creations + 2 Demo USDC mints) into **1 atomic Devnet L1 transaction** (~`718–995ms`).
  - Hardened with strict Pubkey validation (`400` on invalid input), `4 KB` request body cap (`413`), security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`), per-IP rate limiting, daily session spend cap (`MAX_DAILY_SPONSOR_SESSIONS`), and optional `STAGING_ACCESS_TOKEN` gate.
- **Container Deployment (`Dockerfile` + `.dockerignore`):**
  - Multi-stage Bun Alpine container with built-in `HEALTHCHECK` against `GET /api/health`. Ready for Fly.io, Railway, Render, Cloud Run, or any Docker host.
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

## 5. Remaining Requirements Before External Public Deployment

The following external operational items require project-owner credentials / accounts outside this engineering worktree:

1. **Hosting Account & CLI Authentication:** Authenticate to the chosen host (`vercel login`, `fly auth login`, or Railway/Render dashboard) and provision the public staging URL + TLS domain.
2. **Dedicated Devnet-Only Sponsor Wallet + Refill Budget:** Generate a dedicated Devnet-only sponsor keypair (`DEVNET_SPONSOR_SECRET_JSON`) funded with `>= 20–50 Devnet SOL` (~`0.89 SOL` per 2-seat bot session; ~`0.49 SOL` per 1-seat PvP session) and monitor `GET /api/health` (`estimatedSessionsRemaining`). *(Current local Devnet CLI keypair `CbRBA...` has `~0.76 SOL` remaining after Phase 2C live verification runs — top up via Devnet faucet before running additional E2E suites or staging demos.)*
3. **Pre-Created Demo USDC Mint (`BLIND_CALL_DEMO_MINT`):** Run a one-time `spl-token create-token --decimals 6` with the dedicated staging sponsor keypair and pin the mint address in env vars.
4. **Dedicated Devnet RPC Provider (`SOLANA_DEVNET_RPC`):** Provision a Helius / QuickNode / Triton Devnet API key so public Devnet `429` rate limits never impact external playtesters.
5. **Frontend Integration Milestone:** Merge Astra 6.3's `creative/ghost` branch with `engineering/phase-2c` following [ASTRA_SDK_INTEGRATION_CONTRACT.md](./ASTRA_SDK_INTEGRATION_CONTRACT.md) before cutting the public Ghost staging URL.
