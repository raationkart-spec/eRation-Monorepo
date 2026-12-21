"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Search, Upload } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";
import BalanceChip from "@/components/admin/parties/BalanceChip";
import PartyForm from "@/components/admin/parties/PartyForm";
import PartyImportModal from "@/components/admin/parties/PartyImportModal";

interface Party {
  id: string; name: string; phone: string | null; type: "CUSTOMER" | "SUPPLIER" | "BOTH"; balance: number;
}
interface Totals { toReceive: number; toReceiveCount: number; toPay: number; toPayCount: number }

const TYPES = [["", "All"], ["CUSTOMER", "Customers"], ["SUPPLIER", "Suppliers"]] as const;
const BALANCES = [["", "Any balance"], ["receive", "To receive"], ["pay", "To pay"]] as const;

export default function PartiesPage() {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [balance, setBalance] = useState("");
  const [parties, setParties] = useState<Party[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async (more = false, after?: string | null) => {
    const my = ++seq.current;
    setLoading(true);
    const sp = new URLSearchParams({ limit: "50" });
    if (q.trim()) sp.set("q", q.trim());
    if (type) sp.set("type", type);
    if (balance) sp.set("balance", balance);
    if (more && after) sp.set("cursor", after);
    try {
      const res = await fetch(`/api/admin/parties?${sp}`);
      const data = await res.json();
      if (my !== seq.current || !res.ok) return;
      setParties((p) => (more ? [...p, ...data.parties] : data.parties));
      setCursor(data.nextCursor);
      setTotals(data.totals);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [q, type, balance]);

  useEffect(() => {
    const t = setTimeout(() => load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Parties</h1>
          <p className="text-sm font-medium text-slate-500">Customer khata and supplier accounts</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setImporting(true)}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
            <Upload size={16} /> Import Excel
          </button>
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2.5 text-sm font-bold text-white shadow-md">
            <Plus size={16} /> Add party
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
          <div className="text-2xs font-extrabold uppercase tracking-wider text-emerald-700">To receive</div>
          <div className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-700">{formatMoney(totals?.toReceive ?? 0)}</div>
          <div className="text-xs font-medium text-emerald-700/70">{totals?.toReceiveCount ?? 0} parties</div>
        </div>
        <div className="rounded-2xl border border-red-100 bg-red-50/60 p-4">
          <div className="text-2xs font-extrabold uppercase tracking-wider text-red-700">To pay</div>
          <div className="mt-1 text-2xl font-extrabold tabular-nums text-red-700">{formatMoney(totals?.toPay ?? 0)}</div>
          <div className="text-xs font-medium text-red-700/70">{totals?.toPayCount ?? 0} parties</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone…"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm font-medium outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100" />
        </div>
        {[TYPES, BALANCES].map((group, gi) => (
          <div key={gi} className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {group.map(([v, l]) => {
              const active = (gi === 0 ? type : balance) === v;
              return (
                <button key={v} onClick={() => (gi === 0 ? setType(v) : setBalance(v))}
                  className={clsx("rounded-md px-3 py-1.5 text-xs font-bold transition",
                    active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>{l}</button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {parties.length === 0 && !loading && (
          <div className="p-10 text-center text-sm font-medium text-slate-400">No parties found</div>
        )}
        <ul className="divide-y divide-slate-100">
          {parties.map((p) => (
            <li key={p.id}>
              <Link href={`/admin/parties/${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-900">{p.name}</div>
                  <div className="text-xs font-medium tabular-nums text-slate-500">
                    {p.phone ?? "No phone"} · {p.type === "BOTH" ? "Customer & supplier" : p.type.toLowerCase()}
                  </div>
                </div>
                <BalanceChip balance={p.balance} />
              </Link>
            </li>
          ))}
        </ul>
        {loading && <div className="p-4 text-center text-xs font-semibold text-slate-400">Loading…</div>}
        {cursor && !loading && (
          <button onClick={() => load(true, cursor)} className="w-full border-t border-slate-100 py-3 text-xs font-bold text-orange-600 hover:bg-orange-50">
            Load more
          </button>
        )}
      </div>

      {importing && <PartyImportModal onClose={() => setImporting(false)} onDone={() => load()} />}
      {adding && <PartyForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </div>
  );
}
