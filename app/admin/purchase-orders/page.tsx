"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Sparkles } from "lucide-react";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/toast";

interface Line {
  productId: string; name: string; unit: string; rackLocation: string | null; stockMilli: number; avgDailyMilli: number;
  daysOfCover: number | null; reason: "BELOW_LEVEL" | "LOW_COVER"; suggestedQtyMilli: number; rate: number;
}
interface Group { supplierId: string | null; supplierName: string | null; supplierPhone: string | null; lines: Line[] }
interface PoRow {
  id: string; docNumber: string; status: string; createdAt: string; expectedDate: string | null;
  supplier: { id: string; name: string }; _count: { items: number };
}
const chip: Record<string, string> = {
  DRAFT: "bg-amber-100 text-amber-800", SENT: "bg-blue-100 text-blue-800", PARTIAL: "bg-purple-100 text-purple-800",
  RECEIVED: "bg-emerald-100 text-emerald-800", CANCELLED: "bg-slate-200 text-slate-600",
};
const qty = (m: number) => String(m / 1000);

export default function PurchaseOrdersPage() {
  const toast = useToast((s) => s.show);
  const router = useRouter();
  const [tab, setTab] = useState<"suggest" | "orders">("suggest");
  const [days, setDays] = useState("7");
  const [lead, setLead] = useState("2");
  const [groups, setGroups] = useState<Group[]>([]);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [orders, setOrders] = useState<PoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadSuggestions = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/admin/purchase-orders/suggestions?days=${encodeURIComponent(days)}&lead=${encodeURIComponent(lead)}`);
    const data = res.ok ? await res.json() : { groups: [] };
    setGroups(data.groups);
    setQtys(Object.fromEntries(data.groups.flatMap((g: Group) => g.lines.map((l) => [l.productId, qty(l.suggestedQtyMilli)]))));
    setSkipped(new Set());
    setLoading(false);
  }, [days, lead]);

  const loadOrders = useCallback(async () => {
    const res = await fetch("/api/admin/purchase-orders");
    setOrders(res.ok ? (await res.json()).purchaseOrders : []);
  }, []);

  useEffect(() => {
    const t = setTimeout(loadSuggestions, 250);
    return () => clearTimeout(t);
  }, [loadSuggestions]);
  useEffect(() => { loadOrders(); }, [loadOrders]);

  const payload = useMemo(() =>
    groups.filter((g) => g.supplierId).map((g) => ({
      supplierId: g.supplierId!,
      items: g.lines.filter((l) => !skipped.has(l.productId) && Number(qtys[l.productId]) > 0).map((l) => ({
        productId: l.productId, qtyMilli: Math.round(Number(qtys[l.productId]) * 1000), rate: l.rate,
      })),
    })).filter((g) => g.items.length), [groups, qtys, skipped]);

  async function createPos() {
    if (!payload.length) return toast("Nothing to order");
    setBusy(true);
    const res = await fetch("/api/admin/purchase-orders/from-suggestions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups: payload }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return toast(data.error ?? "Could not create POs");
    toast(`${data.purchaseOrders.length} purchase order(s) created`);
    await loadOrders();
    if (data.purchaseOrders.length === 1) router.push(`/admin/purchase-orders/${data.purchaseOrders[0].id}`);
    else setTab("orders");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Purchase orders</h1>
          <p className="text-sm text-slate-500">Reorder suggestions by preferred supplier, then PDF / WhatsApp to the supplier.</p>
        </div>
        <Link href="/admin/purchase-orders/new" className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2.5 text-sm font-bold text-white shadow-md">
          <Plus size={16} /> New PO
        </Link>
      </div>

      <div className="flex gap-2">
        {([["suggest", "Reorder suggestions"], ["orders", "All purchase orders"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={clsx("rounded-full px-4 py-1.5 text-sm font-bold", tab === k ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200")}>
            {label}
          </button>
        ))}
      </div>

      {tab === "suggest" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200">
            <label className="text-xs font-bold uppercase text-slate-500">Cover days
              <input value={days} onChange={(e) => setDays(e.target.value)} className="mt-1 block w-24 rounded-md border border-slate-200 px-2 py-1.5 text-sm" />
            </label>
            <label className="text-xs font-bold uppercase text-slate-500">Lead days
              <input value={lead} onChange={(e) => setLead(e.target.value)} className="mt-1 block w-24 rounded-md border border-slate-200 px-2 py-1.5 text-sm" />
            </label>
            <p className="flex-1 text-xs text-slate-500">Items at or below reorder level, or with less than {days} days of stock at the last-30-day sales rate.</p>
            <button onClick={createPos} disabled={busy || !payload.length}
              className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Create POs ({payload.length})
            </button>
          </div>
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && !groups.length && <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 ring-1 ring-slate-200">Nothing needs reordering.</p>}
          {groups.map((g) => (
            <div key={g.supplierId ?? "none"} className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
                <span className="font-extrabold text-slate-900">{g.supplierName ?? "No preferred supplier"}</span>
                {!g.supplierId && <span className="text-xs font-semibold text-amber-700">Set a preferred supplier on these items to include them in a PO</span>}
              </div>
              <table className="w-full text-sm">
                <thead className="text-left text-2xs uppercase text-slate-500">
                  <tr><th className="px-4 py-2"></th><th>Item</th><th>Rack</th><th className="text-right">Stock</th><th className="text-right">Avg/day</th><th className="text-right">Cover</th><th>Why</th><th className="px-4 text-right">Order qty</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {g.lines.map((l) => (
                    <tr key={l.productId} className={clsx(skipped.has(l.productId) && "opacity-40")}>
                      <td className="px-4 py-2">
                        {g.supplierId && (
                          <input type="checkbox" checked={!skipped.has(l.productId)}
                            onChange={(e) => setSkipped((s) => { const n = new Set(s); if (e.target.checked) n.delete(l.productId); else n.add(l.productId); return n; })} />
                        )}
                      </td>
                      <td className="py-2 font-semibold text-slate-800">{l.name} <span className="text-xs text-slate-400">{l.unit}</span></td>
                      <td>{l.rackLocation ?? "-"}</td>
                      <td className="text-right tabular-nums">{qty(l.stockMilli)}</td>
                      <td className="text-right tabular-nums">{(l.avgDailyMilli / 1000).toFixed(2)}</td>
                      <td className="text-right tabular-nums">{l.daysOfCover == null ? "-" : `${l.daysOfCover.toFixed(1)} d`}</td>
                      <td className="text-xs">{l.reason === "BELOW_LEVEL" ? "Below reorder level" : "Low cover"}</td>
                      <td className="px-4 text-right">
                        <input value={qtys[l.productId] ?? ""} disabled={!g.supplierId}
                          onChange={(e) => setQtys((q) => ({ ...q, [l.productId]: e.target.value }))}
                          className="w-20 rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums disabled:bg-slate-50" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {tab === "orders" && (
        <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-2xs uppercase text-slate-500">
              <tr><th className="px-4 py-2">PO no</th><th>Supplier</th><th>Items</th><th>Date</th><th>Expected</th><th>Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link className="font-bold text-orange-600 hover:underline" href={`/admin/purchase-orders/${o.id}`}>{o.docNumber}</Link></td>
                  <td>{o.supplier.name}</td><td>{o._count.items}</td>
                  <td>{new Date(o.createdAt).toLocaleDateString("en-IN")}</td>
                  <td>{o.expectedDate ? o.expectedDate.slice(0, 10) : "-"}</td>
                  <td><span className={clsx("rounded-md px-2 py-0.5 text-2xs font-bold", chip[o.status])}>{o.status}</span></td>
                </tr>
              ))}
              {!orders.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No purchase orders yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
