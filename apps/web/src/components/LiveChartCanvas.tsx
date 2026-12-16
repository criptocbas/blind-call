import { useEffect, useRef, type MutableRefObject } from "react";
import type { GameMode } from "@blind-call/sdk";

export interface PricePoint {
  t: number;
  priceUsd: number;
}

interface LiveChartCanvasProps {
  ticksRef: MutableRefObject<PricePoint[]>;
  entryPriceUsd: number | null;
  liqPriceUsd: number | null;
  side: number; // +1 LONG, -1 SHORT, 0 unsealed
  liquidated: boolean;
  gameMode: GameMode;
}

/**
 * 60fps 2D HTML5 Canvas market battlefield driven by a mutable `useRef` ring buffer +
 * `requestAnimationFrame` exponential auto-zoom lerp (zero React re-renders per tick).
 * Renders right-axis scale, shaded liquidation danger zone, entry/liq callouts,
 * Street 1 | River brass divider, and floating live price tag aligned to the comet head.
 */
export function LiveChartCanvas({
  ticksRef,
  entryPriceUsd,
  liqPriceUsd,
  side,
  liquidated,
  gameMode,
}: LiveChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boundsRef = useRef<{ min: number; max: number } | null>(null);

  useEffect(() => {
    boundsRef.current = null;
  }, [entryPriceUsd, gameMode]);

  useEffect(() => {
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
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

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
      ctx.strokeStyle = "rgba(29, 42, 38, 0.5)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = padTop + ((h - padTop - padBot) / 4) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
      }

      // Street 1 | River vertical dashed brass seam at 50%
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = "rgba(140, 111, 46, 0.42)";
      ctx.beginPath();
      ctx.moveTo(plotW * 0.5, 16);
      ctx.lineTo(plotW * 0.5, h - 10);
      ctx.stroke();
      ctx.fillStyle = "rgba(150, 163, 158, 0.48)";
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.fillText("STREET 1", Math.max(8, plotW * 0.5 - 56), 13);
      ctx.fillText("RIVER", plotW * 0.5 + 8, 13);
      ctx.restore();

      const pts = ticksRef.current;
      if (pts.length === 0) {
        rafId = requestAnimationFrame(draw);
        return;
      }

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

      if (!boundsRef.current) {
        boundsRef.current = { min: targetMin, max: targetMax };
      } else {
        boundsRef.current.min += (targetMin - boundsRef.current.min) * 0.14;
        boundsRef.current.max += (targetMax - boundsRef.current.max) * 0.14;
      }

      const minP = boundsRef.current.min;
      const maxP = boundsRef.current.max;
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
        ctx.fillText(`$${pVal.toFixed(3)}`, plotW + 6, y + 3);
      }
      ctx.restore();

      const isWinning =
        !liquidated &&
        entryPriceUsd !== null &&
        ((side === 1 && latest >= entryPriceUsd) ||
          (side === -1 && latest <= entryPriceUsd));

      const lineColor = liquidated
        ? "#7A8582"
        : entryPriceUsd === null
          ? "#64D2FF"
          : isWinning
            ? "#00E599"
            : "#FF3B5C";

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

        const liqLabel = liquidated ? `LIQ HIT $${liqPriceUsd.toFixed(4)}` : `LIQ $${liqPriceUsd.toFixed(4)}`;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(liqLabel).width + 12;
        const lx = Math.max(6, plotW - tw - 6);
        const lyBox = side === -1 ? Math.min(h - 20, ly + 4) : Math.max(4, ly - 18);
        ctx.fillStyle = "rgba(47, 12, 20, 0.94)";
        ctx.strokeStyle = "#FF3B5C";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, lyBox, tw, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#FF3B5C";
        ctx.fillText(liqLabel, lx + 6, lyBox + 11.5);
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

        const label = `ENTRY $${entryPriceUsd.toFixed(4)}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width + 10;
        const eyBox = Math.max(4, ey - 18);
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
            ? "rgba(0, 229, 153, 0.22)"
            : entryPriceUsd === null
              ? "rgba(100, 210, 255, 0.16)"
              : "rgba(255, 59, 92, 0.22)"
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
      ctx.fillText(
        w < 460 ? latest.toFixed(2) : `$${latest.toFixed(3)}`,
        plotW + 6,
        pillY + 13
      );
      ctx.restore();

      // Mode watermark bottom-left
      ctx.fillStyle = "rgba(150, 163, 158, 0.5)";
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const watermark =
        gameMode === "guided_ghost"
          ? "GUIDED GHOST DEMO · SCRIPTED VOL CURVE"
          : gameMode === "turbo"
            ? "TURBO VOL REPLAY · SOL/USD"
            : "LIVE PYTH LAZER · SOL/USD";
      ctx.fillText(watermark, 8, h - 7);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [ticksRef, entryPriceUsd, liqPriceUsd, side, liquidated, gameMode]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block rounded-lg"
      aria-label="Live SOL/USD Market Chart"
    />
  );
}
