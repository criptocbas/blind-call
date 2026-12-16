import type { GameMode } from "@blind-call/sdk";

const modes = [
  ["guided_ghost", "guided", "Guided Ghost", "Scripted demo · Learn the bluff against VEX-09."],
  ["live", "live", "Live Pyth", "Competitive · Live SOL/USD against VEX-09."],
  ["turbo", "turbo", "Turbo", "Competitive · High-volatility replay against VEX-09."],
] as const;

export function Lobby({
  mode,
  select,
  play,
}: {
  mode: GameMode;
  select: (mode: GameMode) => void;
  play: () => void;
}) {
  return (
    <main className="lobby">
      <div className="poster">
        <img src="/ghost.webp" alt="" />
        <div className="hook">
          <div className="kicker">
            <i /> SOL/USD POKER　 /　 1V1　 /　 30 SEC
          </div>
          <h1>
            GET LIQUIDATED.
            <br />
            <em>WIN ANYWAY.</em>
          </h1>
          <p>Your position is your hand. Even at −100%, you can bluff your rival into folding.</p>
        </div>
        <div className="entry">
          <nav aria-label="Game mode">
            {modes.map(([id, test, name]) => (
              <button
                key={id}
                data-testid={"mode-" + test}
                aria-pressed={id === mode}
                onClick={() => select(id)}
              >
                {name}
              </button>
            ))}
          </nav>
          <small>{modes.find(([id]) => id === mode)?.[3]}</small>
          <button className="deal" data-testid="play-hand-btn" onClick={play}>
            {mode === "guided_ghost" ? "PLAY GUIDED GHOST HAND" : "PLAY A HAND"} <span>⟶</span>
          </button>
        </div>
      </div>
      <footer>
        <span>♦　DEMO CHIPS ONLY</span>
        <span>SOLANA DEVNET　 /　 MAGICBLOCK</span>
      </footer>
    </main>
  );
}
