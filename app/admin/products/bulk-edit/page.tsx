"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Save, Search } from "lucide-react";
import { useToast } from "@/components/toast";

type Col = "price" | "mrp" | "costPrice" | "reorder" | "rack";
const COLS: { key: Col; label: string; num: boolean }[] = [
  { key: "price", label: "Price ₹", num: true },
  { key: "mrp", label: "MRP ₹", num: true },
  { key: "costPrice", label: "Cost ₹", num: true },
  { key: "reorder", label: "Reorder level", num: true },
  { key: "rack", label: "Rack", num: false },
];
const PAGE = 200;

const orig = (p: any, c: Col): string => {
  switch (c) {
    case "price": return String(p.price / 100);
    case "mrp": return String(p.mrp / 100);
    case "costPrice": return p.costPrice == null ? "" : String(p.costPrice / 100);
    case "reorder": return p.reorderLevelMilli == null ? "" : String(p.reorderLevelMilli / 1000);
    case "rack": return p.rackLocation ?? "";
  }
};

export default function BulkEditPage() {
  const show = useToast((s) => s.show);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [page, setPage] = useState(0);
  const [edits, setEdits] = useState<Record<string, Partial<Record<Col, string>>>>({});
  const [saving, setSaving] = useState(false);
  const grid = useRef<HTMLTableElement>(null);

  const load = () => {
    setLoading(true);
    fetch("/api/admin/products").then((r) => r.json()).then((d) => setProducts(d.products ?? []))
      .catch(() => show("Failed to load products")).finally(() => setLoading(false));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(() => [...new Set(products.map((p) => p.categorySlug))].sort(), [products]);
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return products.filter((p) => (!cat || p.categorySlug === cat) &&
      (!t || p.name.toLowerCase().includes(t) || (p.itemCode ?? "").toLowerCase().includes(t)));
  }, [products, q, cat]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const rows = filtered.slice(page * PAGE, page * PAGE + PAGE);
  useEffect(() => setPage(0), [q, cat]);

  const value = (p: any, c: Col) => edits[p.id]?.[c] ?? orig(p, c);
  const changed = (p: any, c: Col) => edits[p.id]?.[c] !== undefined && edits[p.id]![c] !== orig(p, c);
  const setCell = (p: any, c: Col, v: string) =>
    setEdits((e) => {
      const row: Partial<Record<Col, string>> = { ...(e[p.id] ?? {}) };
      if (v === orig(p, c)) delete row[c]; else row[c] = v;
      const next: Record<string, Partial<Record<Col, string>>> = { ...e, [p.id]: row };
      if (!Object.keys(row).length) delete next[p.id];
      return next;
    });

  const diff = useMemo(() => {
    const out: any[] = [];
    for (const p of products) {
      const e = edits[p.id];
      if (!e) continue;
      const ch: any = { id: p.id };
      const n = (v: string) => Math.round(parseFloat(v) * 100);
      if (e.price !== undefined && e.price !== "") ch.price = n(e.price);
      if (e.mrp !== undefined && e.mrp !== "") ch.mrp = n(e.mrp);
      if (e.costPrice !== undefined) ch.costPrice = e.costPrice === "" ? null : n(e.costPrice);
      if (e.reorder !== undefined) ch.reorderLevelMilli = e.reorder === "" ? null : Math.round(parseFloat(e.reorder) * 1000);
      if (e.rack !== undefined) ch.rackLocation = e.rack.trim() || null;
      if (Object.keys(ch).length > 1) out.push(ch);
    }
    return out;
  }, [edits, products]);

  const move = (r: number, c: number, dr: number, dc: number) => {
    const nc = Math.min(COLS.length - 1, Math.max(0, c + dc));
    const nr = Math.max(0, r + dr);
    const el = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${nr}-${nc}"]`);
    el?.focus(); el?.select();
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, r: number, c: number) => {
    if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); move(r, c, 1, 0); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(r, c, -1, 0); }
    else if (e.key === "ArrowRight" && (e.currentTarget.selectionStart ?? 0) >= e.currentTarget.value.length) { e.preventDefault(); move(r, c, 0, 1); }
    else if (e.key === "ArrowLeft" && (e.currentTarget.selectionStart ?? 0) === 0) { e.preventDefault(); move(r, c, 0, -1); }
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/products/bulk-edit", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changes: diff }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save changes");
      show(`Saved ${data.updated ?? diff.length} product(s)`);
      setEdits({});
      load();
    } catch (e: any) { show(e.message); } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4">
      <Link href="/admin/products" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500">
        <ChevronLeft size={16} /> Products
      </Link>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="text-2xl font-black text-slate-900">Bulk edit</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code"
              className="w-56 rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-orange-500" />
          </div>
          <select value={cat} onChange={(e) => setCat(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
          <button onClick={save} disabled={!diff.length || saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2 text-xs font-bold text-white shadow-md disabled:opacity-40">
            <Save size={15} /> {saving ? "Saving..." : `Save ${diff.length} changes`}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table ref={grid} className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-2xs font-extrabold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Item</th>
              {COLS.map((c) => <th key={c.key} className={`px-2 py-2.5 ${c.num ? "text-right" : ""}`}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={6} className="p-6 text-center text-slate-400">Loading…</td></tr>}
            {rows.map((p, r) => (
              <tr key={p.id} className="hover:bg-slate-50/60">
                <td className="max-w-xs truncate px-3 py-1.5 font-medium text-slate-800">{p.name}
                  {p.itemCode && <span className="ml-2 font-mono text-2xs text-slate-400">{p.itemCode}</span>}
                </td>
                {COLS.map((c, ci) => (
                  <td key={c.key} className="p-0.5">
                    <input data-cell={`${r}-${ci}`} value={value(p, c.key)} inputMode={c.num ? "decimal" : "text"}
                      onChange={(e) => setCell(p, c.key, c.num ? e.target.value.replace(/[^0-9.]/g, "") : e.target.value)}
                      onKeyDown={(e) => onKey(e, r, ci)} onFocus={(e) => e.currentTarget.select()}
                      className={`w-full rounded border px-2 py-1.5 outline-none focus:border-orange-500 ${c.num ? "text-right tabular-nums" : ""} ${
                        changed(p, c.key) ? "border-amber-300 bg-amber-50 font-bold" : "border-transparent bg-transparent"}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500">
        <span className="tabular-nums">{filtered.length} items</span>
        <div className="flex items-center gap-2">
          <button disabled={page === 0} onClick={() => setPage((x) => x - 1)} className="rounded border border-slate-200 bg-white px-3 py-1 font-bold disabled:opacity-40">Prev</button>
          <span className="tabular-nums">{page + 1} / {pages}</span>
          <button disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)} className="rounded border border-slate-200 bg-white px-3 py-1 font-bold disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
