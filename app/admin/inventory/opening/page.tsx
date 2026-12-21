"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronLeft, Search } from "lucide-react";
import { useToast } from "@/components/toast";

interface Row { qty: string; cost: string; batchNo: string; expiry: string; mrp: string }
const blank: Row = { qty: "", cost: "", batchNo: "", expiry: "", mrp: "" };

export default function OpeningStockPage() {
  const show = useToast((s) => s.show);
  const [q, setQ] = useState("");
  const [products, setProducts] = useState<any[]>([]);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [confirm, setConfirm] = useState(false);
  const [posting, setPosting] = useState(false);

  const load = (query = q) => {
    fetch(`/api/admin/inventory/opening?q=${encodeURIComponent(query)}`).then((r) => r.json())
      .then((d) => setProducts(d.products ?? [])).catch(() => show("Failed to load items"));
  };
  useEffect(() => {
    const t = setTimeout(() => load(q), 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const get = (id: string) => rows[id] ?? blank;
  const set = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...get(id), ...patch } }));

  const items = useMemo(() => {
    const out: any[] = [];
    for (const [id, r] of Object.entries(rows)) {
      if (r.qty.trim() === "" || parseFloat(r.qty) < 0 || isNaN(parseFloat(r.qty))) continue;
      const p = products.find((x) => x.id === id);
      out.push({
        productId: id, qtyMilli: Math.round(parseFloat(r.qty) * 1000), cost: Math.round((parseFloat(r.cost) || 0) * 100),
        ...(p?.trackBatch && {
          batchNo: r.batchNo.trim() || undefined, expiryDate: r.expiry || undefined,
          mrp: r.mrp ? Math.round(parseFloat(r.mrp) * 100) : undefined,
        }),
      });
    }
    return out;
  }, [rows, products]);

  const post = async () => {
    setPosting(true);
    try {
      const res = await fetch("/api/admin/inventory/opening", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to post opening stock");
      show(`Opening stock posted for ${data.count ?? items.length} item(s)`);
      setConfirm(false); setRows({}); load();
    } catch (e: any) { show(e.message); setConfirm(false); } finally { setPosting(false); }
  };

  const dec = (v: string) => v.replace(/[^0-9.]/g, "");
  return (
    <div className="space-y-4">
      <Link href="/admin/inventory" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500">
        <ChevronLeft size={16} /> Inventory
      </Link>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Opening stock</h1>
          <p className="text-xs text-slate-500">One-time go-live count with cost. Items already opened are hidden.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items"
              className="w-56 rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-orange-500" />
          </div>
          <button disabled={!items.length} onClick={() => setConfirm(true)}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2 text-xs font-bold text-white shadow-md disabled:opacity-40">
            Post opening stock ({items.length})
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-2xs font-extrabold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Item</th>
              <th className="px-2 py-2.5 text-right">Current</th>
              <th className="px-2 py-2.5 text-right">Opening qty</th>
              <th className="px-2 py-2.5 text-right">Cost ₹ / unit</th>
              <th className="px-2 py-2.5">Batch / expiry / MRP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {products.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">No items awaiting opening stock.</td></tr>}
            {products.map((p) => {
              const r = get(p.id);
              const cls = "w-full rounded border border-slate-200 px-2 py-1.5 text-right tabular-nums outline-none focus:border-orange-500";
              return (
                <tr key={p.id}>
                  <td className="px-3 py-1.5 font-medium text-slate-800">{p.name}
                    {p.itemCode && <span className="ml-2 font-mono text-2xs text-slate-400">{p.itemCode}</span>}
                  </td>
                  <td className="px-2 text-right tabular-nums text-slate-500">{p.stockMilli / 1000}</td>
                  <td className="w-32 p-1"><input inputMode="decimal" className={cls} value={r.qty} onChange={(e) => set(p.id, { qty: dec(e.target.value) })} /></td>
                  <td className="w-32 p-1"><input inputMode="decimal" className={cls} value={r.cost} onChange={(e) => set(p.id, { cost: dec(e.target.value) })} /></td>
                  <td className="p-1">
                    {p.trackBatch ? (
                      <div className="flex gap-1">
                        <input placeholder="Batch" className="w-24 rounded border border-slate-200 px-2 py-1.5 outline-none" value={r.batchNo} onChange={(e) => set(p.id, { batchNo: e.target.value })} />
                        <input type="date" className="rounded border border-slate-200 px-2 py-1.5 outline-none" value={r.expiry} onChange={(e) => set(p.id, { expiry: e.target.value })} />
                        <input placeholder="MRP" inputMode="decimal" className="w-20 rounded border border-slate-200 px-2 py-1.5 text-right tabular-nums outline-none" value={r.mrp} onChange={(e) => set(p.id, { mrp: dec(e.target.value) })} />
                      </div>
                    ) : <span className="text-2xs text-slate-300">n/a</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-2 flex items-center gap-2 text-amber-600"><AlertTriangle size={20} /><h2 className="text-lg font-bold text-slate-900">Post opening stock?</h2></div>
            <p className="text-sm text-slate-600">
              This is one-time per item. It sets stock to the quantity you entered, sets the average cost, and writes an OPENING
              movement for {items.length} item(s). Later corrections must use stock adjustments.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setConfirm(false)} className="btn-secondary px-4 py-2">Cancel</button>
              <button onClick={post} disabled={posting} className="btn-primary px-4 py-2 disabled:opacity-60">{posting ? "Posting..." : "Post"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
