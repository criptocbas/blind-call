# BLIND CALL — Architecture & 7-Day Plan

> **⚠️ Canonical Source of Truth Moved:** To eliminate doc drift across agents and sessions, all canonical PDA schemas, Rust structs, solvency invariants, anti-griefing rules, and instruction specs now live exclusively in **[SPEC.md](./SPEC.md)**, and the verified late-2026 toolchain/monorepo layout lives in **[PROJECT_STRUCTURE_AND_STACK.md](./PROJECT_STRUCTURE_AND_STACK.md)**.

---

## 7-Day Solo Execution Roadmap (Dec 16 – Dec 22, 2026)

| Day | Milestone | Concrete Deliverable & Gate |
| :--- | :--- | :--- |
| **Day 1 (Dec 16)** | **Pre-Flight + Devnet PER Spike + Repo Scaffold** | 1. Fix local toolchain (`cargo install cargo-build-sbf --force --locked`, repair `avm`/`anchor`, install `magicblock-dev-skill` + `ephemeral-validator@1.1.1`).<br>2. Scaffold `blind-call` monorepo (`programs/blind-call`, `tests/litesvm`, `packages/sdk`, `apps/web`).<br>3. Run 2-hour `devnet-tee` spike verifying `ephemeral-rollups-sdk = "0.18"` compilation, `Create/UpdateEphemeralPermissionCpi`, `ENYwebB...` colocation check, and `#[action]` L1 settlement. |
| **Day 2 (Dec 17)** | **Full Anchor Program + LiteSVM Invariant Suite** | Implement all instructions from [SPEC.md](./SPEC.md) (`50x/250x/1000x` leverage, full-stack escrow solvency, 5s Raise lock, 3s Scan lock + Counter-Flip Trap, Silent Liquidation Ghost State, `SettlePayoutsL1` + `claim_payout`). 100% passing LiteSVM test suite. |
| **Day 3 (Dec 18)** | **Live Devnet TEE End-to-End Hand** | Deploy to Solana Devnet. Run automated Bun CLI test executing a full 30s hand on `devnet-tee.magicblock.app` verifying denied public RPC read, live Scan selective disclosure, and Solscan L1 Magic Action payout. |
| **Day 4 (Dec 19)** | **"Backroom Terminal" UI + 60fps Canvas + Bot** | Build Vite + React 19 + Tailwind v4 SPA using [02-brand-identity.md](../brand/02-brand-identity.md) tokens, 60fps 2D Canvas live SOL/USD chart (`LIVE PYTH SOL/USD` + `⚡ TURBO VOL REPLAY`), 1-click Devnet burner onboarding, and In-Browser Onchain Bot. |
| **Day 5 (Dec 20)** | **Signature Juice + `● TDX ENCLAVE` Proof Drawer + Audio** | Wire 3s `EYES ON YOUR HAND` Counter-Scan heartbeat, `SILENTLY LIQUIDATED` Ghost card fracture, 8 procedural WebAudio cues, and collapsible `● TDX ENCLAVE` Live Proof Drawer (`XXms | $0 Gas` + Public RPC vs TEE comparison). |
| **Day 6 (Dec 21)** | **Viral Showdown Receipt + PvP Room Codes + Stress Test** | Implement `1200×630` downloadable/X-shareable Showdown Card (`GHOST POT`, `COUNTER-FLIPPED`, `BLEEDING BLUFF`, `DEAD-READ SCAN`, `WICK EXECUTION`), 1v1 PvP room link mode, and 20-hand zero-hang Devnet stress test. |
| **Day 7 (Dec 22)** | **60s Demo Video, Submission & Launch** | Record 60s demo following [03-copy-and-viral-kit.md](../brand/03-copy-and-viral-kit.md), publish live URL + GitHub README, submit to `https://build.magicblock.app/?stage=blitz#submit`, and post CT launch thread. |
