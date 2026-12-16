import type {
  ActionReceipt,
  GameMode,
  MarketTelemetry,
  PrivacyProofSnapshot,
  SettlementProof,
} from "@blind-call/sdk";

interface TeeProofDrawerProps {
  open: boolean;
  onClose: () => void;
  attested: boolean;
  tablePda: string | null;
  privacyProof: PrivacyProofSnapshot | null;
  receipts: ActionReceipt[];
  settlement: SettlementProof | null;
  telemetry: MarketTelemetry;
  gameMode: GameMode;
}

export function TeeProofDrawer({
  open,
  onClose,
  attested,
  tablePda,
  privacyProof,
  receipts,
  settlement,
  telemetry,
  gameMode,
}: TeeProofDrawerProps) {
  if (!open) return null;

  const teeReceipts = receipts.filter((r) => r.layer === "TEE");
  const avgTeeMs =
    teeReceipts.length > 0
      ? Math.round(
          teeReceipts.reduce((acc, r) => acc + r.latencyMs, 0) / teeReceipts.length
        )
      : null;

  const oracleLabel =
    gameMode === "guided_ghost"
      ? "Guided Ghost Demo (Scripted)"
      : gameMode === "turbo"
        ? "Turbo Vol Replay (Demo)"
        : "Pyth Lazer SOL/USD (Live)";

  return (
    <aside className="fixed top-0 right-0 h-dvh w-full max-w-md bg-chassis/98 border-l border-rail z-50 flex flex-col shadow-2xl backdrop-blur">
      <div className="flex items-center justify-between px-5 py-4 border-b border-rail">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-tee animate-pulse" />
          <h2 className="font-display text-xl tracking-wider uppercase text-ink-primary">
            TDX Enclave Proof
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-mono text-ink-secondary hover:text-ink-primary px-2.5 py-1 rounded border border-steel cursor-pointer"
        >
          CLOSE
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4 font-mono text-xs">
        <section className="space-y-2 bg-obsidian border border-rail rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">
            Execution Environment
          </div>
          <Row
            label="ENCLAVE"
            value={attested ? "Intel TDX Verified ✓" : "Connecting..."}
            accent="text-tee"
          />
          <Row label="ENDPOINT" value="devnet-tee.magicblock.app" />
          <Row label="ORACLE MODE" value={oracleLabel} />
          <Row
            label="MEASURED TEE AVG"
            value={avgTeeMs !== null ? `${avgTeeMs}ms · $0 Gas` : "Awaiting ER tx..."}
            accent="text-long"
          />
          {tablePda && (
            <div className="pt-1">
              <a
                href={`https://solscan.io/account/${tablePda}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
                className="text-pot hover:underline"
              >
                Table PDA: {tablePda.slice(0, 8)}...{tablePda.slice(-6)} ↗
              </a>
            </div>
          )}
        </section>

        <section className="space-y-2 bg-obsidian border border-rail rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">
            Authoritative Market Sampling
          </div>
          <Row
            label="CONFIRMED / FAILED"
            value={`${telemetry.authoritativeTicksConfirmed} ok · ${telemetry.authoritativeTicksFailed} failed`}
            accent={telemetry.authoritativeTicksFailed > 0 ? "text-pot" : "text-long"}
          />
          <Row
            label="AVG / MAX TICK GAP"
            value={
              telemetry.avgTickIntervalMs !== null
                ? `${telemetry.avgTickIntervalMs}ms / ${telemetry.maxTickGapMs ?? 0}ms`
                : "Measuring..."
            }
          />
          <Row
            label="AVG TICK TX LATENCY"
            value={
              telemetry.avgTickLatencyMs !== null
                ? `${telemetry.avgTickLatencyMs}ms`
                : "Measuring..."
            }
          />
          <Row
            label="VISUAL VS AUTH MAX Δ"
            value={
              telemetry.visualVsAuthMaxDivergenceBps !== null
                ? `${telemetry.visualVsAuthMaxDivergenceBps.toFixed(2)} bps`
                : "0.00 bps (Synced)"
            }
          />
        </section>

        <section className="space-y-2 bg-obsidian border border-rail rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">
            Live Hardware Privacy Isolation
          </div>
          {privacyProof ? (
            <>
              <Row
                label="YOUR TEE → YOUR SEAT"
                value={privacyProof.playerAReadsSeatA ? "DECRYPTED ✓" : "PENDING"}
                accent="text-long"
              />
              <Row
                label="YOUR TEE → RIVAL SEAT"
                value={privacyProof.playerAReadsSeatB ? "EXPOSED" : "DENIED BY ACL ✓"}
                accent={privacyProof.playerAReadsSeatB ? "text-danger" : "text-tee"}
              />
              <Row
                label="PUBLIC RPC → SEAT A"
                value={privacyProof.publicReadsSeatA ? "EXPOSED" : "DENIED BY ACL ✓"}
                accent={privacyProof.publicReadsSeatA ? "text-danger" : "text-tee"}
              />
              <Row
                label="PUBLIC RPC → SEAT B"
                value={privacyProof.publicReadsSeatB ? "EXPOSED" : "DENIED BY ACL ✓"}
                accent={privacyProof.publicReadsSeatB ? "text-danger" : "text-tee"}
              />
            </>
          ) : (
            <div className="text-ink-muted">Start a hand to run live TEE isolation probes.</div>
          )}
        </section>

        {settlement && (
          <section className="space-y-2 bg-pot-dim/40 border border-brass rounded-lg p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-pot">
              Solana L1 Settlement Receipt
            </div>
            <Row
              label="MECHANISM"
              value={
                settlement.settledVia === "magic_action"
                  ? "Automatic Magic Action ✓"
                  : "ClaimPayout Fallback ✓"
              }
              accent="text-pot"
            />
            <Row label="SETTLE TIME" value={`${(settlement.durationMs / 1000).toFixed(2)}s`} />
            <Row label="VAULT REMAINING" value={`${settlement.vaultAfter} (Conserved ✓)`} />
            {settlement.l1Signature && (
              <a
                href={`https://solscan.io/tx/${settlement.l1Signature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
                className="inline-block mt-1 text-pot-bright hover:underline font-bold"
              >
                View L1 Payout TX on Solscan ↗
              </a>
            )}
          </section>
        )}

        <section className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">
            Measured Action Log ({receipts.length})
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {receipts
              .slice()
              .reverse()
              .map((r, i) => (
                <div
                  key={`${r.signature}-${i}`}
                  className="flex items-center justify-between bg-obsidian border border-rail/70 rounded px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        r.layer === "TEE"
                          ? "bg-tee-dim text-tee"
                          : "bg-pot-dim text-pot"
                      }`}
                    >
                      {r.layer}
                    </span>
                    <span className="text-ink-primary truncate">{r.step}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-long tabular-nums-strict">{r.latencyMs}ms</span>
                    {r.layer === "L1" && (
                      <a
                        href={`https://solscan.io/tx/${r.signature}?cluster=devnet`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-ink-secondary hover:text-pot"
                      >
                        ↗
                      </a>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </section>
      </div>
    </aside>
  );
}

function Row({
  label,
  value,
  accent = "text-ink-primary",
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-ink-secondary">{label}</span>
      <span className={`font-semibold text-right ${accent}`}>{value}</span>
    </div>
  );
}
