"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Banknote } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { useToast } from "@/components/toast";

interface Rider { id: string; name: string | null; email: string | null; phone: string | null; collected: number; deposited: number; pending: number }

export default function RidersPage() {
  const toast = useToast((s) => s.show);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/riders");
    const d = res.ok ? await res.json() : { riders: [] };
    setRiders(d.riders);
    setAmounts(Object.fromEntries(d.riders.map((r: Rider) => [r.id, r.pending > 0 ? String(r.pending / 100) : ""])));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function deposit(r: Rider) {
    const amount = Math.round(Number(amounts[r.id]) * 100);
    if (!Number.isInteger(amount) || amount <= 0) return toast("Enter the amount deposited");
    setBusy(r.id);
    const res = await fetch(`/api/admin/riders/${r.id}/deposit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount }) });
    const d = await res.json();
    setBusy(null);
    if (!res.ok) return toast(d.error ?? "Could not record deposit");
    toast(`Deposit of ${formatMoney(amount)} recorded${d.shiftId ? " on the open shift" : " (no open shift)"}`);
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Riders &amp; COD cash</h1>
          <p className="text-sm text-slate-500">Cash the riders collected on delivery and what they have handed over at the counter.</p>
        </div>
        <Link href="/admin/reports/v2/rider-cod" className="rounded-lg bg-white px-3 py-2 text-sm font-bold ring-1 ring-slate-200">COD report</Link>
      </div>
      <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-2xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">Rider</th><th className="text-right">Cash collected</th><th className="text-right">Deposited</th><th className="text-right">Pending</th><th className="px-4 text-right">Record deposit (₹)</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {riders.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-bold">{r.name ?? r.email}</td>
                <td className="text-right tabular-nums">{formatMoney(r.collected)}</td>
                <td className="text-right tabular-nums">{formatMoney(r.deposited)}</td>
                <td className="text-right font-bold tabular-nums text-amber-700">{formatMoney(r.pending)}</td>
                <td className="px-4 text-right">
                  <div className="flex justify-end gap-2">
                    <input value={amounts[r.id] ?? ""} onChange={(e) => setAmounts((a) => ({ ...a, [r.id]: e.target.value }))} disabled={r.pending <= 0}
                      className="w-24 rounded-md border border-slate-200 px-2 py-1.5 text-right tabular-nums disabled:bg-slate-50" />
                    <button disabled={busy === r.id || r.pending <= 0} onClick={() => deposit(r)}
                      className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"><Banknote size={14} /> Deposited</button>
                  </div>
                </td>
              </tr>
            ))}
            {!riders.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No riders. Add staff with the RIDER role.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
