"use client";
import { useEffect } from "react";
import { useToast } from "@/components/toast";

function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.start(t);
      osc.stop(t + 0.18);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* audio blocked until the user interacts with the page */
  }
}

/**
 * Subscribes to /api/admin/orders/stream and alerts (toast + beep + desktop notification) on each new
 * online order. EventSource reconnects on its own and resends Last-Event-ID, so no order is skipped.
 */
export function useNewOrderAlerts(enabled: boolean) {
  const show = useToast((s) => s.show);
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof EventSource === "undefined") return;
    if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission().catch(() => {});
    const source = new EventSource("/api/admin/orders/stream");
    source.addEventListener("order", (event) => {
      try {
        const o = JSON.parse((event as MessageEvent).data) as { orderNumber: string; customerName: string; total: number };
        const text = `New app order ${o.orderNumber}: ${o.customerName}, ₹${(o.total / 100).toFixed(0)}`;
        show(text);
        beep();
        if ("Notification" in window && Notification.permission === "granted") new Notification("New order", { body: text });
      } catch { /* ignore malformed event */ }
    });
    return () => source.close();
  }, [enabled, show]);
}
