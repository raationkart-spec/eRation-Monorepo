"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MessageCircle, Printer, Save, Send, Trash2, Truck, X } from "lucide-react";
import clsx from "clsx";
import { useToast } from "@/components/toast";
import { formatMoney } from "@/lib/format";

interface Product { id: string; name: string; unit: string; itemCode: string | null; costPrice: number | null }
interface Supplier { id: string; name: string; phone?: string | null }
interface Line { key: string; productId: string; name: string; unit: string; qty: string; rate: string; received: number }
type Status = "DRAFT" | "SENT" | "PARTIAL" | "RECEIVED" | "CANCELLED";
const num = (s: string) => (s.trim() === "" || isNaN(Number(s)) ? 0 : Number(s));
const cell = "w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm tabular-nums outline-none focus:border-orange-400 disabled:bg-slate-50";

export function PurchaseOrderEditor({ poId }: { poId?: string }) {
  const router = useRouter();
  const toast = useToast((s) => s.show);
  const [loading, setLoading] = useState(!!poId);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>("DRAFT");
  const [docNumber, setDocNumber] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [wa, setWa] = useState<string | null>(null);
  const [purchases, setPurchases] = useState<{ id: string; docNumber: string | null; status: string }[]>([]);
  const editable = (status === "DRAFT" || status === "SENT") && !lines.some((l) => l.received > 0);

  useEffect(() => {
    fetch("/api/admin/parties?type=SUPPLIER&limit=200").then((r) => (r.ok ? r.json() : { parties: [] })).then((d) => setSuppliers(d.parties ?? []));
    fetch("/api/admin/products").then((r) => (r.ok ? r.json() : { products: [] })).then((d) => setCatalog(d.products ?? []));
  }, []);

  const load = useCallback(async () => {
    if (!poId) return;
    const res = await fetch(`/api/admin/purchase-orders/${poId}`);
    const d = await res.json();
    if (!res.ok) { toast(d.error ?? "Not found"); setLoading(false); return; }
    const po = d.purchaseOrder;
    setStatus(po.status); setDocNumber(po.docNumber); setSupplierId(po.supplierId);
    setExpected(po.expectedDate ? po.expectedDate.slice(0, 10) : ""); setNotes(po.notes ?? "");
    setWa(d.whatsappUrl); setPurchases(po.purchases);
    setLines(po.items.map((i: any) => ({
      key: i.id, productId: i.productId, name: i.product.name, unit: i.product.unit,
      qty: String(i.qtyMilli / 1000), rate: i.rate ? String(i.rate / 100) : "", received: i.receivedQtyMilli,
    })));
    setLoading(false);
  }, [poId, toast]);
  useEffect(() => { load(); }, [load]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? catalog.filter((p) => p.name.toLowerCase().includes(q) || p.itemCode?.toLowerCase() === q).slice(0, 8) : [];
  }, [search, catalog]);
  const total = lines.reduce((s, l) => s + Math.round(num(l.rate) * 100 * num(l.qty)), 0);

  function add(p: Product) {
    setSearch("");
    setLines((ls) => ls.some((l) => l.productId === p.id) ? ls : [...ls, {
      key: crypto.randomUUID(), productId: p.id, name: p.name, unit: p.unit, qty: "1", rate: p.costPrice ? String(p.costPrice / 100) : "", received: 0,
    }]);
  }

  const body = () => ({
    supplierId, expectedDate: expected || null, notes: notes || null,
    items: lines.map((l) => ({ productId: l.productId, qtyMilli: Math.round(num(l.qty) * 1000), rate: Math.round(num(l.rate) * 100) })),
  });

  async function save() {
    if (!supplierId) return toast("Choose a supplier");
    if (!lines.length) return toast("Add at least one item");
    setBusy(true);
    const res = await fetch(poId ? `/api/admin/purchase-orders/${poId}` : "/api/admin/purchase-orders", {
      method: poId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return toast(d.error ?? "Save failed");
    toast("Saved");
    if (!poId) router.replace(`/admin/purchase-orders/${d.purchaseOrder.id}`); else load();
  }

  async function setPoStatus(next: "SENT" | "CANCELLED") {
    setBusy(true);
    const res = await fetch(`/api/admin/purchase-orders/${poId}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return toast(d.error ?? "Failed");
    load();
  }

  async function receive() {
    setBusy(true);
    const res = await fetch(`/api/admin/purchase-orders/${poId}/receive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return toast(d.error ?? "Failed");
    router.push(`/admin/purchases/${d.purchase.id}`);
  }

  if (loading) return <p className="text-sm text-slate-500">Loading…</p>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
          {docNumber ?? "New purchase order"} {poId && <span className="ml-2 rounded-md bg-slate-100 px-2 py-0.5 align-middle text-xs font-bold">{status}</span>}
        </h1>
        <div className="flex flex-wrap gap-2">
          {poId && <a href={`/api/admin/purchase-orders/${poId}/pdf`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-bold ring-1 ring-slate-200"><Printer size={15} /> PDF</a>}
          {poId && wa && <a href={wa} target="_blank" rel="noreferrer" onClick={() => status === "DRAFT" && setPoStatus("SENT")} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white"><MessageCircle size={15} /> WhatsApp</a>}
          {poId && !wa && <span className="self-center text-xs text-amber-700">Supplier has no phone for WhatsApp</span>}
          {poId && status === "DRAFT" && <button disabled={busy} onClick={() => setPoStatus("SENT")} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-bold ring-1 ring-slate-200"><Send size={15} /> Mark sent</button>}
          {poId && (status === "DRAFT" || status === "SENT" || status === "PARTIAL") && <button disabled={busy} onClick={receive} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white"><Truck size={15} /> Receive</button>}
          {poId && editable && <button disabled={busy} onClick={() => confirm("Cancel this PO?") && setPoStatus("CANCELLED")} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-bold text-red-600 ring-1 ring-red-200"><X size={15} /> Cancel PO</button>}
          {(editable || !poId) && <button disabled={busy} onClick={save} className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2 text-sm font-bold text-white">{busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save</button>}
        </div>
      </div>

      <div className="grid gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200 md:grid-cols-3">
        <label className="text-xs font-bold uppercase text-slate-500">Supplier
          <select disabled={!editable && !!poId} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={clsx(cell, "mt-1")}>
            <option value="">Select…</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold uppercase text-slate-500">Expected date
          <input type="date" disabled={!editable && !!poId} value={expected} onChange={(e) => setExpected(e.target.value)} className={clsx(cell, "mt-1")} />
        </label>
        <label className="text-xs font-bold uppercase text-slate-500">Notes
          <input disabled={!editable && !!poId} value={notes} onChange={(e) => setNotes(e.target.value)} className={clsx(cell, "mt-1")} />
        </label>
      </div>

      {(editable || !poId) && (
        <div className="relative">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item to add…" className={clsx(cell, "max-w-md")} />
          {matches.length > 0 && (
            <div className="absolute z-10 mt-1 w-full max-w-md overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200">
              {matches.map((p) => <button key={p.id} onClick={() => add(p)} className="block w-full px-3 py-2 text-left text-sm hover:bg-orange-50">{p.name} <span className="text-xs text-slate-400">{p.unit}</span></button>)}
            </div>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-2xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">Item</th><th className="w-28">Qty</th><th className="w-32">Rate (₹)</th><th className="w-28 text-right">Received</th><th className="w-12"></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, i) => (
              <tr key={l.key}>
                <td className="px-4 py-2 font-semibold">{l.name} <span className="text-xs text-slate-400">{l.unit}</span></td>
                <td><input disabled={!editable && !!poId} value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} className={cell} /></td>
                <td><input disabled={!editable && !!poId} value={l.rate} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, rate: e.target.value } : x))} className={cell} /></td>
                <td className="text-right tabular-nums">{l.received / 1000}</td>
                <td>{(editable || !poId) && <button onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="p-1 text-slate-400 hover:text-red-600"><Trash2 size={15} /></button>}</td>
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No items yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-right text-sm font-bold">Estimated total: {formatMoney(total)}</p>
      {purchases.length > 0 && (
        <div className="rounded-xl bg-white p-4 text-sm ring-1 ring-slate-200">
          <p className="mb-1 text-xs font-bold uppercase text-slate-500">Linked purchases</p>
          {purchases.map((p) => <a key={p.id} href={`/admin/purchases/${p.id}`} className="mr-3 font-semibold text-orange-600 hover:underline">{p.docNumber ?? "Draft"} ({p.status})</a>)}
        </div>
      )}
    </div>
  );
}
