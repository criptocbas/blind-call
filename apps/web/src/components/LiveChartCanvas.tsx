import { useLayoutEffect, useRef } from "react";
import type { GameMode } from "@blind-call/sdk";

export interface PricePoint {
  t: number;
  priceUsd: number;
}

interface LiveChartCanvasProps {
  ticks: PricePoint[];
  entryPriceUsd: number | null;
  liqPriceUsd: number | null;
  side: number; // +1 LONG, -1 SHORT, 0 unsealed
  liquidated: boolean;
  markedPnlBps: number;
  gameMode: GameMode;
}

/**
 * 60fps 2D HTML5 Canvas market battlefield driven by confirmed snapshot ticks +
 * `requestAnimationFrame` exponential auto-zoom lerp.
 * Renders right-axis scale, shaded liquidation danger zone, entry/liq callouts,
 * and floating live price tag aligned to the comet head.
 */
export function LiveChartCanvas({
  ticks,
  entryPriceUsd,
  liqPriceUsd,
  side,
  liquidated,
  markedPnlBps,
  gameMode,
}: LiveChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boundsRef = useRef<{ min: number; max: number } | null>(null);

  useLayoutEffect(() => {
    boundsRef.current = null;
  }, [entryPriceUsd, gameMode]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);

      const axisW = w < 460 ? 58 : 74;
      const plotW = Math.max(20, w - axisW);
      const padTop = 22;
      const padBot = 22;

      // Subtle background grid lines
      ctx.strokeStyle = "rgba(29, 42, 38, 0.75)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = padTop + ((h - padTop - padBot) / 4) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
      }

      const pts = ticks;
      if (!pts.length) return;

      let rawMin = Infinity;
      let rawMax = -Infinity;
      for (const p of pts) {
        if (p.priceUsd < rawMin) rawMin = p.priceUsd;
        if (p.priceUsd > rawMax) rawMax = p.priceUsd;
      }
      if (entryPriceUsd && entryPriceUsd > 0) {
        rawMin = Math.min(rawMin, entryPriceUsd);
        rawMax = Math.max(rawMax, entryPriceUsd);
      }
      const latest = pts[pts.length - 1].priceUsd;
      const showLiqInView =
        liqPriceUsd !== null &&
        liqPriceUsd > 0 &&
        Math.abs(liqPriceUsd - latest) / Math.max(1e-6, latest) < 0.012;
      if (showLiqInView && liqPriceUsd) {
        rawMin = Math.min(rawMin, liqPriceUsd);
        rawMax = Math.max(rawMax, liqPriceUsd);
      }

      const span = Math.max(rawMax - rawMin, rawMax * 0.0005, 0.018);
      const targetMin = rawMin - span * 0.24;
      const targetMax = rawMax + span * 0.24;

      if (reduced || !boundsRef.current) {
        boundsRef.current = { min: targetMin, max: targetMax };
      } else {
        boundsRef.current.min += (targetMin - boundsRef.current.min) * 0.14;
        boundsRef.current.max += (targetMax - boundsRef.current.max) * 0.14;
      }

      const minP = Math.min(boundsRef.current.min, rawMin);
      const maxP = Math.max(boundsRef.current.max, rawMax);
      const toY = (price: number) =>
        h - padBot - ((price - minP) / Math.max(1e-9, maxP - minP)) * (h - padTop - padBot);

      // Right-hand Y-axis divider & tabular price ticks
      ctx.save();
      ctx.strokeStyle = "rgba(29, 42, 38, 0.8)";
      ctx.beginPath();
      ctx.moveTo(plotW, 0);
      ctx.lineTo(plotW, h);
      ctx.stroke();

      ctx.fillStyle = "rgba(150, 163, 158, 0.65)";
      ctx.font = '500 10px "JetBrains Mono", monospace';
      for (let i = 0; i <= 4; i++) {
        const ratio = i / 4;
        const pVal = maxP - ratio * (maxP - minP);
        const y = padTop + ratio * (h - padTop - padBot);
        if (Math.abs(y - toY(latest)) < 16) continue;
        ctx.fillText(`$${pVal.toFixed(3)}`, plotW + 6, y + 3);
      }
      ctx.restore();

      // After a Flip, include the realized leg when coloring the position.
      const isWinning = !liquidated && entryPriceUsd !== null && markedPnlBps >= 0;

      const lineColor = liquidated
        ? "#fff6d8"
        : entryPriceUsd === null
          ? "#64D2FF"
          : isWinning
            ? "#ddff18"
            : "#ff5348";

      // Shaded Liquidation Danger Zone (visible ONLY to you!)
      if (liqPriceUsd && liqPriceUsd > 0 && liqPriceUsd >= minP && liqPriceUsd <= maxP) {
        const ly = toY(liqPriceUsd);
        const dangerTop = side === -1 ? 0 : ly;
        const dangerHeight = side === -1 ? ly : h - ly;

        ctx.save();
        const dangerGrad = ctx.createLinearGradient(0, dangerTop, 0, dangerTop + dangerHeight);
        if (side === -1) {
          dangerGrad.addColorStop(0, "rgba(255, 30, 56, 0.22)");
          dangerGrad.addColorStop(1, "rgba(255, 30, 56, 0.06)");
        } else {
          dangerGrad.addColorStop(0, "rgba(255, 30, 56, 0.07)");
          dangerGrad.addColorStop(1, "rgba(255, 30, 56, 0.24)");
        }
        ctx.fillStyle = dangerGrad;
        ctx.fillRect(0, dangerTop, plotW, Math.max(0, dangerHeight));

        // Subtle diagonal danger stripes inside zone
        ctx.beginPath();
        ctx.rect(0, dangerTop, plotW, Math.max(0, dangerHeight));
        ctx.clip();
        ctx.strokeStyle = "rgba(255, 30, 56, 0.14)";
        ctx.lineWidth = 1;
        for (let sx = -h; sx < plotW + h; sx += 16) {
          ctx.beginPath();
          ctx.moveTo(sx, dangerTop);
          ctx.lineTo(sx + dangerHeight, dangerTop + dangerHeight);
          ctx.stroke();
        }
        ctx.restore();

        // Laser dashed liquidation line + pill label
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = liquidated ? "#FF1E38" : "rgba(255, 59, 92, 0.92)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, ly);
        ctx.lineTo(plotW, ly);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.restore();
      }

      // Entry horizontal hairline + crisp pill tag
      if (entryPriceUsd && entryPriceUsd > 0 && entryPriceUsd >= minP && entryPriceUsd <= maxP) {
        const ey = toY(entryPriceUsd);
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "rgba(242, 239, 233, 0.42)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, ey);
        ctx.lineTo(plotW, ey);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.restore();
      }

      // Price area gradient + razor luminous tape line
      const innerRightPad = 14;
      const lineW = Math.max(10, plotW - innerRightPad);
      const stepX = pts.length > 1 ? lineW / Math.max(pts.length - 1, 1) : lineW;
      const lastX = (pts.length - 1) * stepX;
      const lastY = toY(latest);

      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = idx * stepX;
        const y = toY(p.priceUsd);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.lineTo(lastX, h);
      ctx.lineTo(0, h);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(
        0,
        liquidated
          ? "rgba(122, 133, 130, 0.16)"
          : isWinning
            ? "rgba(218, 255, 16, 0.22)"
            : entryPriceUsd === null
              ? "rgba(100, 210, 255, 0.16)"
              : "rgba(255, 59, 92, 0.22)",
      );
      grad.addColorStop(1, "rgba(6, 8, 9, 0)");
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      // Main price stroke
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = idx * stepX;
        const y = toY(p.priceUsd);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2.6;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();

      // Horizontal guide from comet head to right Y-axis live tag
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = `${lineColor}88`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(plotW, lastY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Luminous leading comet dot
      ctx.beginPath();
      ctx.arc(lastX, lastY, 4.8, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.shadowColor = lineColor;
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Floating Live Price Pill on right Y-axis
      const pillH = 19;
      const pillY = Math.max(3, Math.min(h - pillH - 3, lastY - pillH / 2));
      ctx.fillStyle = lineColor;
      ctx.beginPath();
      ctx.roundRect(plotW + 2, pillY, axisW - 4, pillH, 4);
      ctx.fill();
      ctx.fillStyle = "#060809";
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText(w < 460 ? latest.toFixed(2) : `$${latest.toFixed(3)}`, plotW + 6, pillY + 13);
      ctx.restore();

      if (liqPriceUsd && liqPriceUsd >= minP && liqPriceUsd <= maxP) {
        ctx.save();
        const ly = toY(liqPriceUsd);
        const liqLabel = liquidated
          ? `LIQ HIT $${liqPriceUsd.toFixed(4)}`
          : `LIQ $${liqPriceUsd.toFixed(4)}`;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(liqLabel).width + 12;
        const lx = Math.max(6, plotW - tw - 6);
        const lyBox = side === -1 ? Math.max(4, ly - 20) : Math.min(h - 20, ly + 4);
        ctx.fillStyle = "rgba(47, 12, 20, 0.94)";
        ctx.strokeStyle = "#ff5348";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, lyBox, tw, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ff5348";
        ctx.fillText(liqLabel, lx + 6, lyBox + 11.5);
        ctx.restore();
      }

      // Paint text last so a crossing wick cannot strike through the entry price.
      if (entryPriceUsd && entryPriceUsd > 0 && entryPriceUsd >= minP && entryPriceUsd <= maxP) {
        ctx.save();
        const ey = toY(entryPriceUsd);
        const label = `ENTRY $${entryPriceUsd.toFixed(4)}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width + 10;
        const eyBox = Math.max(4, Math.min(h - 20, ey + (side === 1 ? -20 : 4)));
        ctx.fillStyle = "rgba(17, 22, 25, 0.92)";
        ctx.strokeStyle = "rgba(150, 163, 158, 0.45)";
        ctx.beginPath();
        ctx.roundRect(6, eyBox, tw, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#F2EFE9";
        ctx.fillText(label, 11, eyBox + 11.5);
        ctx.restore();
      }

      // Mode watermark bottom-left
      ctx.fillStyle = "rgba(150, 163, 158, 0.75)";
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const watermark =
        gameMode === "guided_ghost"
          ? "GUIDED GHOST DEMO · SCRIPTED VOL CURVE"
          : gameMode === "turbo"
            ? "TURBO VOL REPLAY · SOL/USD"
            : "LIVE PYTH LAZER · SOL/USD";
      ctx.fillText(watermark, 8, h - 7);

      if (Math.abs(targetMin - minP) + Math.abs(targetMax - maxP) > span * 0.001)
        rafId = requestAnimationFrame(draw);
    };

    const repaint = () => {
      cancelAnimationFrame(rafId);
      resize();
      draw();
    };
    repaint();
    const ro = new ResizeObserver(repaint);
    ro.observe(canvas);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [ticks, entryPriceUsd, liqPriceUsd, side, liquidated, markedPnlBps, gameMode]);

  return (
    <canvas
      ref={canvasRef}
      data-price={ticks.at(-1)?.priceUsd}
      data-entry={entryPriceUsd}
      data-liq={liqPriceUsd}
      data-liquidated={liquidated}
      className="w-full h-full block rounded-lg"
      aria-label={`SOL/USD ${ticks.at(-1)?.priceUsd.toFixed(4) ?? "pending"}. Entry ${entryPriceUsd?.toFixed(4) ?? "pending"}. Liquidation ${liqPriceUsd?.toFixed(4) ?? "pending"}.`}
    />
  );
}
