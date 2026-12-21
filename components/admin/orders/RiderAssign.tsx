"use client";
import { useEffect, useState } from "react";
import { Bike } from "lucide-react";
import { useToast } from "@/components/toast";

interface Rider { id: string; name: string | null; email: string | null }

/** Admin assigns a rider once the order is PACKED and dispatches it (OUT_FOR_DELIVERY). */
export function RiderAssign({ orderId, status, onChanged }: { orderId: string; status: string; onChanged: () => void }) {
  const toast = useToast((s) => s.show);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [riderId, setRiderId] = useState("");
  const [assigned, setAssigned] = useState<{ riderName: string; deliveredAt: string | null; codCollected: number; codMethod: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const active = status === "PACKED" || status === "OUT_FOR_DELIVERY";

  useEffect(() => {
    fetch("/api/admin/riders").then((r) => (r.ok ? r.json() : { riders: [] })).then((d) => setRiders(d.riders ?? []));
    fetch(`/api/admin/orders/${orderId}/pick`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      const a = d?.delivery;
      setAssigned(a ? { riderName: a.rider?.name ?? a.rider?.email ?? a.riderId, deliveredAt: a.deliveredAt, codCollected: a.codCollected, codMethod: a.codMethod } : null);
      if (a) setRiderId(a.riderId);
    });
  }, [orderId, status]);

  if (!active && !assigned) return null;

  async function assign(dispatch: boolean) {
    if (!riderId) return toast("Choose a rider");
    setBusy(true);
    const res = await fetch(`/api/admin/orders/${orderId}/assign`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ riderId, dispatch }),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return toast(d.error ?? "Could not assign");
    toast(dispatch ? "Assigned and out for delivery" : "Rider assigned");
    onChanged();
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-500"><Bike size={14} /> Delivery rider</h3>
      {assigned && <p className="text-xs font-semibold text-slate-600">
        Assigned to {assigned.riderName}
        {assigned.deliveredAt ? ` · delivered, ${assigned.codMethod ?? "prepaid"} ₹${(assigned.codCollected / 100).toFixed(2)} collected` : ""}
      </p>}
      {active && !assigned?.deliveredAt && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={riderId} onChange={(e) => setRiderId(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
            <option value="">Select rider…</option>
            {riders.map((r) => <option key={r.id} value={r.id}>{r.name ?? r.email}</option>)}
          </select>
          <button disabled={busy} onClick={() => assign(status === "PACKED")} className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50">
            {status === "PACKED" ? "Assign & dispatch" : "Re-assign"}
          </button>
          {status === "PACKED" && <button disabled={busy} onClick={() => assign(false)} className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">Assign only</button>}
          {!riders.length && <span className="text-xs text-amber-700">No riders yet. Add staff with role RIDER.</span>}
        </div>
      )}
    </div>
  );
}
