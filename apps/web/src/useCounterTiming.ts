import { useLayoutEffect, useRef } from "react";
import type { CounterFlipTelemetry, SynchronizedMarketTelemetry } from "@blind-call/sdk";

declare global {
  interface Window {
    __BLIND_CALL_TELEMETRY__?: SynchronizedMarketTelemetry & { lastMismatch?: {slot: number | null; reason: string} };
    __BLIND_CALL_COUNTER_FLIP_TELEMETRY__?: CounterFlipTelemetry & {
      uiNotificationAtMs: number | null;
      uiActionableAtMs: number | null;
      usableWindowMs: number | null;
      uiReactionMs: number | null;
    };
  }
}

// Sample the first visible animation frame. The chain clock is quantized to
// seconds, so the remaining window is an estimate, even with a local ms clock.
export function useCounterTiming(
  data: CounterFlipTelemetry | undefined,
  visible: boolean,
  enabled: boolean,
  deadline: number,
) {
  const banner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const prev = window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__;
    if (!data) {
      delete window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__;
      return;
    }
    const same = prev?.scanDetectedAtMs === data.scanDetectedAtMs;
    const sample = (window.__BLIND_CALL_COUNTER_FLIP_TELEMETRY__ = {
      ...data,
      uiNotificationAtMs: same ? prev.uiNotificationAtMs : null,
      uiActionableAtMs: same ? prev.uiActionableAtMs : null,
      usableWindowMs: same ? prev.usableWindowMs : null,
      uiReactionMs:
        same && prev.uiActionableAtMs && data.flipSubmittedAtMs
          ? data.flipSubmittedAtMs - prev.uiActionableAtMs
          : null,
    });
    if (!visible || sample.uiActionableAtMs) return;
    const frame = requestAnimationFrame(() => {
      if (!banner.current?.getClientRects().length || document.hidden) return;
      const now = Date.now();
      sample.uiNotificationAtMs ??= now;
      if (enabled) {
        sample.uiActionableAtMs = now;
        sample.usableWindowMs = Math.max(0, deadline - now);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [data, visible, enabled, deadline]);
  return banner;
}
