export function App() {
  return (
    <main className="felt-surface min-h-dvh w-full flex flex-col items-center justify-center p-6 text-ink-primary">
      <div className="max-w-lg w-full text-center space-y-6 bg-obsidian/90 border border-rail rounded-xl p-8 shadow-2xl">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-tee-dim border border-tee/30 text-tee text-xs font-mono tracking-wider">
          <span className="h-2 w-2 rounded-full bg-tee animate-pulse" />
          MAGICBLOCK INTEL TDX · PYTH LAZER 50MS
        </div>

        <h1 className="font-display text-6xl font-extrabold tracking-wider uppercase text-ink-primary">
          BLIND CALL
        </h1>

        <p className="text-ink-secondary text-sm leading-relaxed">
          Play the chart. Bluff the margin. A 30-second leveraged Hold&apos;em game where you can
          win the pot even after getting silently liquidated.
        </p>

        <div className="pt-2 flex flex-col gap-3">
          <button
            type="button"
            className="w-full py-3.5 rounded-lg bg-pot hover:bg-pot-bright text-void font-display text-2xl font-extrabold tracking-widest uppercase transition cursor-pointer"
          >
            PLAY A HAND
          </button>
          <span className="text-xs font-mono text-ink-muted">
            DEMO CHIPS · ZERO GAS MID-HAND · SOLANA DEVNET
          </span>
        </div>
      </div>
    </main>
  );
}
