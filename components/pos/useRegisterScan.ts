"use client";

import { useRef, useState } from "react";
import { computeLine } from "@/lib/billing/totals";
import { parseScaleBarcode } from "@/lib/pos/scaleBarcode";
import { getScalePrefixes, posApi, qty, type ScanMatch } from "./register";
import { lineRate, type Batch, type CartLine } from "./usePosCart";

export type ScanPrompt =
  | { kind: "product"; entries: ScanMatch[] }
  | { kind: "batch"; entry: ScanMatch; batches: Batch[] }
  | { kind: "quantity"; entry: ScanMatch; batch?: Batch };

export function useRegisterScan({ codes, lines, active, allowNegativeStock = false, add, notify, focus }: {
  codes: Map<string, ScanMatch[]>; lines: CartLine[]; active: boolean; allowNegativeStock?: boolean;
  add: (line: CartLine) => void; notify: (message: string) => void; focus: () => void;
}) {
  const [prompt, setPrompt] = useState<ScanPrompt | null>(null);
  const [multiplier, setMultiplier] = useState(1);
  const [busy, setBusy] = useState(false);
  const prefix = useRef(1);
  const lock = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const batchCache = useRef(new Map<string, { at: number; lots: Batch[] }>());
  const latestLines = useRef(lines);
  const latestActive = useRef(active);
  latestLines.current = lines;
  latestActive.current = active;

  function setPrefix(value: number) { prefix.current = value; setMultiplier(value); }
  function beep() {
    try {
      const context = audio.current ??= new AudioContext();
      void context.resume().catch(() => {});
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      oscillator.frequency.value = 880;
      volume.gain.setValueAtTime(0.035, context.currentTime);
      volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.09);
      oscillator.connect(volume).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.1);
    } catch {}
  }

  function close() { setPrompt(null); focus(); }
  function commit(entry: ScanMatch, batch: Batch | undefined, qtyMilli: number) {
    if (!latestActive.current) return false;
    const { product, barcode } = entry;
    const current = latestLines.current.filter(line => line.product.id === product.id);
    const currentQty = current.reduce((sum, line) => sum + line.qtyMilli, 0);
    const batchQty = current.filter(line => line.batch?.id === batch?.id).reduce((sum, line) => sum + line.qtyMilli, 0);
    const step = product.isLoose ? product.qtyStepMilli : 1000;
    if (qtyMilli <= 0 || qtyMilli % step || (barcode && qtyMilli % barcode.unitMultiplierMilli)) {
      notify(`Quantity must match the item’s increment (${qty(step)}).`);
      return false;
    }
    if (!allowNegativeStock && (currentQty + qtyMilli > product.stockMilli || (batch && batchQty + qtyMilli > batch.qtyMilli))) {
      notify(`${product.name} · Stock khatam / insufficient stock`);
      return false;
    }
    const line = { id: [product.id, barcode?.id, batch?.id].filter(Boolean).join(":"), product, barcode, batch, qtyMilli };
    // Preserve two scans arriving before React commits the updated list.
    const previous = current.find(item => item.id === line.id);
    latestLines.current = previous
      ? latestLines.current.map(item => item.id === line.id ? { ...item, qtyMilli: item.qtyMilli + qtyMilli } : item)
      : [...latestLines.current, line];
    add(line);
    setPrefix(1);
    beep();
    close();
    return true;
  }

  function chooseBatch(entry: ScanMatch, batch?: Batch) {
    const { product, barcode, scale } = entry;
    if (scale?.qtyMilli) { commit(entry, batch, scale.qtyMilli * prefix.current); return; }
    if (scale?.amount) {
      const rate = lineRate({ id: "", product, batch, qtyMilli: 1000 });
      const step = product.qtyStepMilli;
      const derived = rate.unitPrice ? Math.round(scale.amount * 1000 / rate.unitPrice / step) * step : 0;
      if (derived < step || computeLine({ ...rate, qtyMilli: derived }).gross !== scale.amount) {
        notify("Scale price does not match the current item rate. Weigh the item again.");
        return;
      }
      commit(entry, batch, derived * prefix.current);
      return;
    }
    if (product.isLoose && !barcode) { setPrompt({ kind: "quantity", entry, batch }); return; }
    commit(entry, batch, (barcode?.unitMultiplierMilli ?? 1000) * prefix.current);
  }

  async function choose(entry: ScanMatch) {
    if (!active || lock.current) return;
    if (!entry.product.trackBatch) { chooseBatch(entry); return; }
    lock.current = true;
    setBusy(true);
    try {
      const cached = batchCache.current.get(entry.product.id);
      let batches: Batch[];
      if (cached && Date.now() - cached.at < 8000) {
        batches = cached.lots;
      } else {
        try {
          batches = (await posApi<{ batches: Batch[] }>(`products/${entry.product.id}/batches`)).batches;
        } catch (err) {
          const localBatches = (entry.product as { batches?: Batch[] }).batches;
          if (window.quickcartDesktop?.offline && Array.isArray(localBatches)) {
            batches = localBatches;
          } else {
            throw err;
          }
        }
      }
      batchCache.current.set(entry.product.id, { at: Date.now(), lots: batches });
      const eligible = batches.filter(batch => latestLines.current
        .filter(line => line.batch?.id === batch.id).reduce((sum, line) => sum + line.qtyMilli, 0) < batch.qtyMilli);
      if (!latestActive.current) return;
      if (!eligible.length) {
        if (allowNegativeStock && batches.length > 0) {
          chooseBatch(entry, batches[0]);
          return;
        }
        notify("No unexpired stock for this item.");
        return;
      }
      if (eligible.length > 1) setPrompt({ kind: "batch", entry, batches: eligible });
      else chooseBatch(entry, eligible[0]);
    } catch (error) { notify((error as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }

  function scan(raw: string) {
    let matches = codes.get(raw.toLowerCase());
    if (!matches?.length) {
      const scale = parseScaleBarcode(raw, getScalePrefixes());
      if (scale) {
        const candidates = codes.get(scale.plu) ?? codes.get(String(Number(scale.plu)));
        matches = candidates?.filter(entry => entry.product.isLoose && entry.product.uom === "KG")
          .map(({ product }) => ({ product, scale }));
      }
    }
    if (matches?.length === 1) void choose(matches[0]);
    else if (matches?.length) setPrompt({ kind: "product", entries: matches });
    else if (window.quickcartDesktop?.offline) {
      void window.quickcartDesktop.offline.findByBarcode(raw).then((found) => {
        if (found?.product) {
          void choose({ product: found.product, barcode: found.barcode ?? undefined });
          return;
        }
        notify("Unknown barcode");
      }).catch(() => {});
      return true;
    }
    return Boolean(matches?.length);
  }

  return { prompt, close, multiplier, setPrefix, busy, choose, chooseBatch, scan, commit, clearBatches: () => batchCache.current.clear() };
}
