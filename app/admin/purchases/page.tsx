"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";

interface Row {
  id: string; docNumber: string | null; billNo: string; billDate: string; total: number; paid: number;
  status: "DRAFT" | "POSTED" | "CANCELLED"; supplier: { id: string; name: string }; _count: { items: number };
}
const STATUSES = ["DRAFT", "POSTED", "CANCELLED"] as const;
const chip: Record<string, string> = {
  DRAFT: "bg-amber-100 text-amber-800", POSTED: "bg-emerald-100 text-emerald-800", CANCELLED: "bg-slate-200 text-slate-600",
};

export default function PurchasesPage() {
  const [status, setStatus] = useState<string>("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (after?: string | null) => {
    setLoading(true);
    const sp = new URLSearchParams();
    if (status) sp.set("status", status);
    if (q.trim()) sp.set("q", q.trim());
    if (after) sp.set("cursor", after);
    const res = await fetch(`/api/admin/purchases?${sp}`);
    const data = res.ok ? await res.json() : { purchases: [], nextCursor: null };
    setRows((prev) => (after ? [...prev, ...data.purchases] : data.purchases));
    setCursor(data.nextCursor);
    setLoading(false);
  }, [status, q]);

  useEffect(() => {
    const t = setTimeout(() => load(null), 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Purchases</h1>
          <p className="text-sm text-slate-500">Supplier bills, stock in and payables.</p>
        </div>
        <Link href="/admin/purchases/new" className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2.5 text-sm font-bold text-white shadow-md">
          <Plus size={16} /> New purchase
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search supplier, bill no, PU no"
            className="w-72 rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-orange-400" />
        </div>
        {["", ...STATUSES].map((s) => (
          <button key={s || "all"} onClick={() => setStatus(s)}
            className={clsx("rounded-full px-3 py-1.5 text-xs font-bold", status === s ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100")}>
            {s || "ALL"}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-2xs font-extrabold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Doc no</th><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Bill no</th>
              <th className="px-4 py-3">Bill date</th><th className="px-4 py-3 text-right">Items</th>
              <th className="px-4 py-3 text-right">Total</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-semibold"><Link href={`/admin/purchases/${r.id}`} className="text-orange-600 hover:underline">{r.docNumber ?? "Draft"}</Link></td>
                <td className="px-4 py-3">{r.supplier.name}</td>
                <td className="px-4 py-3">{r.billNo}</td>
                <td className="px-4 py-3">{r.billDate.slice(0, 10)}</td>
                <td className="px-4 py-3 text-right">{r._count.items}</td>
                <td className="px-4 py-3 text-right font-semibold">{formatMoney(r.total)}</td>
                <td className="px-4 py-3 text-right">{formatMoney(r.paid)}</td>
                <td className="px-4 py-3"><span className={clsx("rounded-full px-2 py-0.5 text-2xs font-bold", chip[r.status])}>{r.status}</span></td>
              </tr>
            ))}
            {!rows.length && !loading && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No purchases found</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {cursor && (
        <button disabled={loading} onClick={() => load(cursor)} className="mx-auto block rounded-lg border border-slate-200 bg-white px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
          {loading ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
