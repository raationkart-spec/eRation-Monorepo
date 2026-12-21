"use client";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { useCatalog } from "@/lib/store";

/**
 * Header switch to open/close the store for online orders (PUT /api/admin/config {isStoreOpen}).
 * ADMIN only (the API enforces it too). Always asks for confirmation; the initial state is read from
 * the authoritative admin config, not the cached public one.
 */
export default function StoreOpenToggle() {
  const setConfig = useCatalog((s) => s.setConfig);
  const [open, setOpen] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/admin/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.config) setOpen(d.config.isStoreOpen !== false); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (open === null) return null;
  const next = !open;

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isStoreOpen: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update store status");
      setOpen(next);
      setConfig({ isStoreOpen: next } as never);
      setConfirming(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not update store status");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        role="switch"
        aria-checked={open}
        aria-label={open ? "Store is open. Click to close" : "Store is closed. Click to open"}
        onClick={() => { setError(null); setConfirming(true); }}
        className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
      >
        <span className={clsx("relative h-5 w-9 rounded-full transition", open ? "bg-emerald-500" : "bg-slate-300")}>
          <span className={clsx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", open ? "left-[18px]" : "left-0.5")} />
        </span>
        {open ? "Store open" : "Store closed"}
      </button>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="alertdialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-extrabold text-slate-900">{next ? "Open the store?" : "Close the store?"}</h3>
            <p className="mt-1 text-sm font-medium text-slate-600">
              {next
                ? "Customers will be able to place online orders again."
                : "Customers will not be able to place new online orders until you open it again. POS billing is not affected."}
            </p>
            {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setConfirming(false)} disabled={busy}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={apply} disabled={busy}
                className={clsx("rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50", next ? "bg-emerald-600" : "bg-red-600")}>
                {busy ? "Saving…" : next ? "Yes, open store" : "Yes, close store"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
