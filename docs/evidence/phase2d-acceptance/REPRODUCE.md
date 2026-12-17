# Reproduction

Run from the acceptance worktree with installed workspace dependencies, a private writable Cargo home with offline registry, Solana SBF v1.52 tools, Bun, Node, Chromium and Playwright Core. Set PLAYWRIGHT_CORE to the existing module path if outside the workspace. Set CHROMIUM if different from /usr/sbin/chromium. Use separate output directories to keep committed evidence unchanged.

```sh
export PORT=19284
export REVIEW_DIR="$PWD/target/recheck"
export BUN_INSTALL_CACHE_DIR="$REVIEW_DIR/bun"
export CARGO_NET_OFFLINE=true
mkdir -p "$REVIEW_DIR"
bun run test:math
bun run test:litesvm
bun run test:sdk
bun test apps/web/scripts/handFrames.test.ts
(cd apps/web && bun run build)
```

Start each server in a separate shell with the same environment. Stop it before starting the next one. For the Vite fixture checks run the following server.

```sh
(cd apps/web && node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$PORT" --strictPort)
```

Run the two suites in the original shell.

```sh
REVIEW_DIR="$REVIEW_DIR/lesson" node apps/web/scripts/onboarding.cjs
REVIEW_DIR="$REVIEW_DIR/creative" node apps/web/scripts/creative-review.cjs
```

For production isolation serve the bundle with `python -m http.server "$PORT" --bind 127.0.0.1 --directory apps/web/dist` and run `node apps/web/scripts/phase2d-acceptance.cjs`. No sponsor credentials are needed.

To recheck the stored signatures against Devnet without spending SOL, run the following while historical transactions remain available.

```sh
for run in guided competitive; do
  cp "docs/evidence/phase2d-acceptance/$run.json" "$REVIEW_DIR/"
  node apps/web/scripts/phase2d-verify.cjs "$REVIEW_DIR/$run.json"
  diff -u "docs/evidence/phase2d-acceptance/$run.json.proof.json" "$REVIEW_DIR/$run.json.proof.json"
done
```

## Optional paid rerun

Only with a funded Devnet CLI sponsor and its existing demo mint, start standalone staging.

```sh
HOST=127.0.0.1 MAX_DAILY_SPONSOR_SESSIONS=1 SPONSOR_FUNDING_PROFILE=extended \
  BLIND_CALL_DEMO_MINT=BBmywE7SZdgWuEydttT8eSQg38CLmmnMfpbxcFZhVPke \
  bun run apps/web/server/prodServer.ts
```

Run once. Default plan is Guided bluff, Guided miss, Turbo fold attempt, Live and Turbo with a simulated TEE failure. Adding --competitive-only skips both Guided hands. Each fresh browser with --devnet spends a new sponsorship. Rival decisions and market samples vary.

```sh
node apps/web/scripts/phase2d-acceptance.cjs --devnet
node apps/web/scripts/phase2d-verify.cjs "$REVIEW_DIR/live.json"
```
