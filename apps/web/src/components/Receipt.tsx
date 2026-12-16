import { useState } from "react";
import { CHIP_UNIT, type GameMode, type SettlementProof, type TableState } from "@blind-call/sdk";

export const chips = (units: number) => String(units / CHIP_UNIT);
export const modeName = (mode: GameMode) =>
  ({
    guided_ghost: "GUIDED GHOST · SCRIPTED DEMO",
    turbo: "TURBO · MARKET REPLAY",
    live: "LIVE PYTH · SOL/USD",
  })[mode];

export function Receipt({
  table,
  settlement,
  mode,
}: {
  table: TableState;
  settlement: SettlementProof;
  mode: GameMode;
}) {
  const [error, setError] = useState(false);
  async function download() {
    setError(false);
    try {
      const art = new Image();
      art.src = "/crown.webp";
      await Promise.all([art.decode(), document.fonts.load("100px Anton")]);
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 630;
      const ctx = canvas.getContext("2d")!;
      const lime = "#deff16",
        paper = "#fff7de";
      ctx.fillStyle = "#090a08";
      ctx.fillRect(0, 0, 1200, 630);
      ctx.globalCompositeOperation = "screen";
      ctx.drawImage(art, 12, 35, 560, 560);
      ctx.globalCompositeOperation = "source-over";
      const type = (s: string, x: number, y: number, font: string, color = paper, width = 550) => {
        ctx.fillStyle = color;
        ctx.font = font;
        ctx.fillText(s, x, y, width);
      };
      type("♠  BLIND CALL    /    SOLANA DEVNET", 595, 79, "bold 23px monospace", lime);
      type("GHOST POT", 590, 223, "145px Anton");
      ctx.fillStyle = "#47483d";
      for (const y of [259, 469]) ctx.fillRect(595, y, 540, 2);
      type("−100%", 593, 388, "108px Anton", "#ff5344", 237);
      type("+" + chips(table.payoutA - table.depositA), 880, 388, "108px Anton", lime, 246);
      type("POSITION", 595, 432, "bold 26px monospace");
      type("CHIPS WON", 885, 432, "bold 26px monospace");
      type(modeName(mode) + "  /  DEMO CHIPS", 595, 520, "bold 21px monospace");
      const tx = settlement.l1Signature;
      type(
        tx ? "L1 TX  " + tx.slice(0, 16) + "…" + tx.slice(-12) : "VEX-09 FOLDED",
        595,
        568,
        "18px monospace",
        "#bfbfb1",
      );
      const a = document.createElement("a");
      a.download = "blind-call-ghost-pot.png";
      a.href = canvas.toDataURL();
      a.click();
    } catch {
      setError(true);
    }
  }
  return (
    <button className="download" onClick={download}>
      {error ? "Retry PNG" : "↓ Save receipt"}
    </button>
  );
}
