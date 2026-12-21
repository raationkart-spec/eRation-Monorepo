"use client";
import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronLeft, PackageCheck, Phone, Printer, ScanLine } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";

interface Item {
  id: string; productId: string | null; name: string; unit: string; emoji: string; qtyMilli: number; pickedQtyMilli: number;
  price: number; subtotal: number; rackLocation: string | null; isLoose: boolean; itemCode: string | null;
}
interface PickData {
  order: { id: string; orderNumber: string; status: string; customerName: string; customerPhone: string; addressLine: string; notes: string | null; total: number };
  items: Item[];
}
type Flash = { kind: "ok" | "error" | "call"; text: string } | null;
const q = (m: number) => String(m / 1000);

function tone(freq: number, ms: number) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    osc.type = freq < 400 ? "sawtooth" : "sine";
    osc.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); void ctx.close(); }, ms);
  } catch { /* no audio */ }
}

export default function PickPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const [data, setData] = useState<PickData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [code, setCode] = useState("");
  const [weightFor, setWeightFor] = useState<{ code: string; name: string } | null>(null);
  const [weight, setWeight] = useState("");
  const [shortFor, setShortFor] = useState<string | null>(null);
  const [availQty, setAvailQty] = useState("0");
  const [busy, setBusy] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/orders/${orderId}/pick`);
    const d = await res.json();
    if (!res.ok) return setError(d.error ?? "Could not load order");
    setData(d);
  }, [orderId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { scanRef.current?.focus(); }, [data, weightFor, flash]);

  const post = async (path: string, body?: unknown) => {
    const res = await fetch(`/api/admin/orders/${orderId}/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    return { ok: res.ok, d: await res.json() };
  };

  async function submitScan(scanned: string, weightMilli?: number) {
    if (!scanned.trim() || busy) return;
    setBusy(true);
    const { ok, d } = await post("pick/scan", { code: scanned.trim(), weightMilli });
    setBusy(false);
    setCode("");
    if (ok) {
      setWeightFor(null); setWeight("");
      setFlash({ kind: "ok", text: `✓ ${d.name}: ${q(d.pickedQtyMilli)} / ${q(d.qtyMilli)}` });
      tone(1000, 90);
      await load();
    } else if (d.code === "WEIGHT_REQUIRED") {
      setWeightFor({ code: scanned.trim(), name: d.error.replace("Enter the weighed quantity for ", "") });
    } else {
      setFlash({ kind: "error", text: d.error ?? "Scan failed" });
      tone(220, 600);
      navigator.vibrate?.([200, 100, 200]);
    }
  }

  async function markShort(item: Item) {
    const available = Math.round(Number(availQty) * 1000);
    if (!Number.isFinite(available) || available < 0) return;
    setBusy(true);
    const { ok, d } = await post("pick/unavailable", { itemId: item.id, availableQtyMilli: available });
    setBusy(false);
    if (!ok) return setFlash({ kind: "error", text: d.error ?? "Failed" });
    setShortFor(null);
    setFlash({ kind: "call", text: `Call the customer on ${d.customerPhone}: ${item.name} ${available === 0 ? "removed" : `reduced to ${availQty}`}. New total ${formatMoney(d.order.total)}` });
    await load();
  }

  async function confirmOrder() {
    setBusy(true);
    const res = await fetch(`/api/admin/orders/${orderId}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CONFIRMED" }) });
    setBusy(false);
    if (!res.ok) return setFlash({ kind: "error", text: (await res.json()).error ?? "Failed" });
    await load();
  }

  async function pack() {
    setBusy(true);
    const { ok, d } = await post("pick/pack");
    setBusy(false);
    if (!ok) return setFlash({ kind: "error", text: d.error ?? "Failed" });
    setFlash({ kind: "ok", text: "Order packed. Assign a rider from the order page." });
    await load();
  }

  if (error) return <p className="rounded-lg bg-red-50 p-4 text-sm font-semibold text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  const { order, items } = data;
  const allPicked = items.length > 0 && items.every((i) => i.pickedQtyMilli >= i.qtyMilli);
  const open = order.status === "PLACED" || order.status === "CONFIRMED";

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href={`/admin/orders/${order.id}`} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 print:hidden"><ChevronLeft size={16} /> Back to order</Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Pick list · #{order.orderNumber}</h1>
          <p className="text-sm font-semibold text-slate-600">{order.customerName} · {order.customerPhone}</p>
          <p className="text-xs text-slate-500">{order.addressLine}</p>
          {order.notes && <p className="mt-1 whitespace-pre-line rounded bg-amber-50 p-2 text-xs text-amber-900">{order.notes}</p>}
        </div>
        <div className="flex gap-2 print:hidden">
          <a href={`tel:${order.customerPhone}`} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold"><Phone size={14} /> Call</a>
          <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold"><Printer size={14} /> Picking slip</button>
        </div>
      </div>

      {flash && (
        <div role="alert" className={clsx("rounded-xl p-4 text-base font-extrabold print:hidden",
          flash.kind === "ok" && "bg-emerald-100 text-emerald-800", flash.kind === "error" && "animate-pulse bg-red-600 text-white", flash.kind === "call" && "bg-amber-100 text-amber-900")}>
          {flash.kind === "error" && <AlertTriangle className="mr-2 inline" size={20} />}{flash.text}
        </div>
      )}

      {open && (
        <div className="space-y-2 rounded-xl bg-white p-4 ring-1 ring-slate-200 print:hidden">
          {order.status === "PLACED" && (
            <button onClick={confirmOrder} disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white">Confirm order to start picking</button>
          )}
          <div className="flex items-center gap-2">
            <ScanLine size={20} className="text-slate-400" />
            <input ref={scanRef} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan item barcode…" autoFocus
              onKeyDown={(e) => e.key === "Enter" && submitScan(code)} className="flex-1 rounded-lg border-2 border-slate-300 px-3 py-2.5 text-lg font-semibold outline-none focus:border-orange-500" />
          </div>
          {weightFor && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-sky-50 p-3">
              <span className="text-sm font-bold text-sky-900">Weight of {weightFor.name} (kg / units):</span>
              <input value={weight} onChange={(e) => setWeight(e.target.value)} autoFocus inputMode="decimal"
                onKeyDown={(e) => e.key === "Enter" && submitScan(weightFor.code, Math.round(Number(weight) * 1000))}
                className="w-28 rounded-md border border-sky-300 px-2 py-1.5 text-right" />
              <button onClick={() => submitScan(weightFor.code, Math.round(Number(weight) * 1000))} className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-bold text-white">Save weight</button>
              <button onClick={() => setWeightFor(null)} className="text-xs font-bold text-slate-500">Cancel</button>
            </div>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
        {items.map((i) => {
          const done = i.pickedQtyMilli >= i.qtyMilli;
          return (
            <div key={i.id} className={clsx("border-b border-slate-100 px-4 py-3 last:border-0", done && "bg-emerald-50")}>
              <div className="flex items-center gap-3">
                <span className="w-14 shrink-0 rounded bg-slate-900 px-1.5 py-1 text-center text-xs font-black text-white">{i.rackLocation ?? "—"}</span>
                <span className="text-xl">{i.emoji}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-slate-900">{i.name} <span className="text-xs font-medium text-slate-400">{i.unit}</span></p>
                  <p className="text-xs text-slate-500">{i.isLoose ? "Loose: weigh it" : "Scan each"} · {formatMoney(i.price)}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-black tabular-nums">{q(i.pickedQtyMilli)} / {q(i.qtyMilli)}</p>
                  {done && <CheckCircle2 size={18} className="ml-auto text-emerald-600" />}
                </div>
                {open && order.status === "CONFIRMED" && (
                  <button onClick={() => { setShortFor(shortFor === i.id ? null : i.id); setAvailQty(String(i.pickedQtyMilli / 1000)); }}
                    className="shrink-0 rounded-md border border-red-200 px-2 py-1 text-2xs font-bold text-red-600 print:hidden">Out of stock / substitute</button>
                )}
              </div>
              {shortFor === i.id && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2 print:hidden">
                  <span className="text-xs font-bold text-red-800">Available qty (0 removes the line):</span>
                  <input value={availQty} onChange={(e) => setAvailQty(e.target.value)} className="w-20 rounded-md border border-red-200 px-2 py-1 text-right" />
                  <button disabled={busy} onClick={() => markShort(i)} className="rounded-md bg-red-600 px-3 py-1 text-xs font-bold text-white">Update order &amp; flag to call customer</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between print:hidden">
        <p className="text-sm font-bold text-slate-600">Order total {formatMoney(order.total)}</p>
        {order.status === "CONFIRMED" && (
          <button disabled={!allPicked || busy} onClick={pack} className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">
            <PackageCheck size={16} /> Mark packed
          </button>
        )}
        {order.status === "PACKED" && <p className="text-sm font-bold text-emerald-700">Packed. Assign a rider on the order page.</p>}
      </div>
    </div>
  );
}
