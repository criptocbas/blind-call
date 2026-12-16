# BLIND CALL — Production & Staging Deployment Architecture

## Architecture Overview

`/api/sponsor-session` and `/api/health` are completely decoupled from Vite's development server via a shared server-only module (`apps/web/server/sponsorCore.ts`):

- **Standalone Production Server (`apps/web/server/prodServer.ts`):** Zero Vite dependency. Serves the compiled static bundle from `apps/web/dist/` alongside `POST /api/sponsor-session` (with per-IP rate limiting) and `GET /api/health` (reporting live Devnet sponsor SOL balance). Runs on any Node/Bun host, Fly.io, Railway, Render, or Docker container.
- **Vercel Serverless Functions (`apps/web/api/sponsor-session.ts`, `apps/web/api/health.ts`, `apps/web/vercel.json`):** Drop-in serverless deployment sharing the exact same `sponsorCore.ts` module.
- **Key Security:** The Devnet sponsor keypair is loaded strictly server-side from `DEVNET_SPONSOR_SECRET_JSON` (or `SOLANA_KEYPAIR_PATH` for local staging) and **never** enters browser bundles or git.

---

## Run Standalone Staging Locally (Zero Vite Dependency)

```bash
bun run build:web
PORT=8787 bun run start:staging
```

Verify health & onboarding independently:

```bash
curl -s http://127.0.0.1:8787/api/health | jq
```

---

## Deploy to Vercel

1. Set environment variable in Vercel Project Settings:
   - `DEVNET_SPONSOR_SECRET_JSON` = JSON byte array of a Devnet-only sponsor wallet (`solana-keygen new --no-bip39-passphrase`, funded with Devnet SOL).
   - Optional: `SOLANA_DEVNET_RPC` = Helius / QuickNode Devnet RPC URL to avoid public Devnet 429 limits.
   - Optional: `BLIND_CALL_DEMO_MINT` = Pre-created Demo USDC mint owned by the sponsor wallet (avoids mint creation on cold starts).
2. Deploy from `apps/web`:
   ```bash
   cd apps/web && vercel --prod
   ```
