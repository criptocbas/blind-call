import { useEffect, useRef, type MutableRefObject } from "react";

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
  isTurboReplay: boolean;
}

/**
 * 60fps 2D HTML5 Canvas chart driven by a mutable `useRef` ring buffer +
 * `requestAnimationFrame` exponential auto-zoom lerp (zero React re-renders per tick).
 */
export function LiveChartCanvas({
  ticksRef,
  entryPriceUsd,
  liqPriceUsd,
  side,
  liquidated,
  isTurboReplay,
}: LiveChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boundsRef = useRef<{ min: number; max: number } | null>(null);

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

      // Subtle background grid
      ctx.strokeStyle = "rgba(29, 42, 38, 0.45)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        const y = (h / 4) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      // Street 1 | River vertical dashed brass seam at 50%
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = "rgba(140, 111, 46, 0.35)";
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 8);
      ctx.lineTo(w * 0.5, h - 8);
      ctx.stroke();
      ctx.restore();

      const pts = ticksRef.current;
      if (pts.length === 0) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      // Compute auto-zoom bounds including entry & liquidation lines when within reasonable view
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
      if (liqPriceUsd && liqPriceUsd > 0) {
        const latest = pts[pts.length - 1].priceUsd;
        if (Math.abs(liqPriceUsd - latest) / latest < 0.008) {
          rawMin = Math.min(rawMin, liqPriceUsd);
          rawMax = Math.max(rawMax, liqPriceUsd);
        }
      }

      const span = Math.max(rawMax - rawMin, rawMax * 0.0006, 0.02);
      const targetMin = rawMin - span * 0.22;
      const targetMax = rawMax + span * 0.22;

      if (!boundsRef.current) {
        boundsRef.current = { min: targetMin, max: targetMax };
      } else {
        boundsRef.current.min += (targetMin - boundsRef.current.min) * 0.14;
        boundsRef.current.max += (targetMax - boundsRef.current.max) * 0.14;
      }

      const minP = boundsRef.current.min;
      const maxP = boundsRef.current.max;
      const toY = (price: number) =>
        h - 16 - ((price - minP) / Math.max(1e-9, maxP - minP)) * (h - 32);

      const latest = pts[pts.length - 1].priceUsd;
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

      // Entry horizontal hairline
      if (entryPriceUsd && entryPriceUsd > 0) {
        const ey = toY(entryPriceUsd);
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "rgba(150, 163, 158, 0.5)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, ey);
        ctx.lineTo(w, ey);
        ctx.stroke();
        ctx.fillStyle = "#96A39E";
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillText(`ENTRY $${entryPriceUsd.toFixed(4)}`, 8, Math.max(12, ey - 5));
        ctx.restore();
      }

      // Private Liquidation laser line (visible ONLY to you!)
      if (liqPriceUsd && liqPriceUsd > 0 && liqPriceUsd >= minP && liqPriceUsd <= maxP) {
        const ly = toY(liqPriceUsd);
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = liquidated ? "#FF1E38" : "rgba(255, 59, 92, 0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, ly);
        ctx.lineTo(w, ly);
        ctx.stroke();
        ctx.fillStyle = "#FF3B5C";
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(
          `LIQ $${liqPriceUsd.toFixed(4)}`,
          w - 116,
          Math.max(12, ly - 5)
        );
        ctx.restore();
      }

      // Price area gradient + razor line
      const padRight = 24;
      const plotW = Math.max(10, w - padRight);
      const stepX = pts.length > 1 ? plotW / Math.max(pts.length - 1, 1) : plotW;

      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = idx * stepX;
        const y = toY(p.priceUsd);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });

      // Area fill
      const lastX = (pts.length - 1) * stepX;
      const lastY = toY(latest);
      ctx.lineTo(lastX, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(
        0,
        liquidated
          ? "rgba(122, 133, 130, 0.14)"
          : isWinning
            ? "rgba(0, 229, 153, 0.18)"
            : entryPriceUsd === null
              ? "rgba(100, 210, 255, 0.14)"
              : "rgba(255, 59, 92, 0.18)"
      );
      grad.addColorStop(1, "rgba(6, 8, 9, 0)");
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      // Main luminous line
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = idx * stepX;
        const y = toY(p.priceUsd);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.stroke();

      // Comet head dot
      ctx.beginPath();
      ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.shadowColor = lineColor;
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.restore();

      // Mode watermark
      ctx.fillStyle = "rgba(150, 163, 158, 0.45)";
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(
        isTurboReplay ? "TURBO VOL REPLAY" : "LIVE PYTH LAZER · SOL/USD",
        8,
        h - 8
      );

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [ticksRef, entryPriceUsd, liqPriceUsd, side, liquidated, isTurboReplay]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block rounded-lg"
      aria-label="Live SOL/USD Market Chart"
    />
  );
}
