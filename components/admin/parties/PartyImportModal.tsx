"use client";
import { useRef, useState } from "react";
import { FileSpreadsheet, X } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";

interface Row {
  row: number; name: string; phone: string | null; type: string; openingBalance: number;
  status: "new" | "exists" | "error"; error?: string;
}
interface Summary { total: number; new: number; exists: number; errors: number; toReceive: number; toPay: number }
interface CommitResult { created: number; skipped: number; invalid: number; failures: { row: number; error: string }[] }

const STATUS_STYLE = {
  new: "bg-emerald-50 text-emerald-700",
  exists: "bg-slate-100 text-slate-600",
  error: "bg-red-50 text-red-700",
} as const;

/** Upload an xlsx of parties, review a dry-run preview (errors flagged per row), then commit. */
export default function PartyImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ summary: Summary; rows: Row[] } | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [filter, setFilter] = useState<"all" | "problems">("problems");

  async function send(mode: "preview" | "commit", f: File) {
    const body = new FormData();
    body.set("mode", mode);
    body.set("file", f);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/parties/import", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Import failed (${res.status})`);
      return data;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Import failed");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function onPick(f: File | null) {
    setFile(f);
    setPreview(null);
    setResult(null);
    if (!f) return;
    const data = await send("preview", f);
    if (data) setPreview({ summary: data.summary, rows: data.rows });
  }

  async function commit() {
    if (!file) return;
    const data = await send("commit", file);
    if (data) {
      setResult({ created: data.created, skipped: data.skipped, invalid: data.invalid, failures: data.failures ?? [] });
      onDone();
    }
  }

  const rows = preview ? (filter === "all" ? preview.rows : preview.rows.filter((r) => r.status !== "new")) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Import parties">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Import parties from Excel</h2>
            <p className="text-xs font-medium text-slate-500">
              Columns: Party Name, Phone, Opening Balance (₹, positive = they owe you). Nothing is saved until you confirm.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-3">
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden"
              onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
            <button onClick={() => fileRef.current?.click()} disabled={busy || !!result}
              className="flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <FileSpreadsheet size={16} /> {file ? "Choose another file" : "Choose .xlsx file"}
            </button>
            {file && <span className="text-sm font-medium text-slate-600">{file.name}</span>}
            {busy && <span className="text-xs font-semibold text-slate-400">Working…</span>}
          </div>

          {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}

          {result && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              Imported {result.created} parties. {result.skipped} already existed (skipped), {result.invalid} invalid rows skipped.
              {result.failures.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-red-700">
                  {result.failures.map((f) => <li key={f.row}>Row {f.row}: {f.error}</li>)}
                </ul>
              )}
            </div>
          )}

          {preview && !result && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {([
                  ["Rows", preview.summary.total], ["New", preview.summary.new],
                  ["Already exist", preview.summary.exists], ["Errors", preview.summary.errors],
                ] as const).map(([l, v]) => (
                  <div key={l} className="rounded-xl border border-slate-200 p-3">
                    <div className="text-2xs font-extrabold uppercase tracking-wider text-slate-500">{l}</div>
                    <div className="text-xl font-extrabold tabular-nums text-slate-900">{v}</div>
                  </div>
                ))}
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-2xs font-extrabold uppercase tracking-wider text-slate-500">To receive / pay</div>
                  <div className="text-xs font-bold tabular-nums text-emerald-700">{formatMoney(preview.summary.toReceive)}</div>
                  <div className="text-xs font-bold tabular-nums text-red-700">{formatMoney(preview.summary.toPay)}</div>
                </div>
              </div>
              <p className="text-xs font-medium text-slate-500">
                Check that “To receive” and “To pay” match Vyapar’s totals before importing. Rows marked error or already existing are skipped.
              </p>

              <div className="flex gap-1 rounded-lg bg-slate-100 p-1 w-fit">
                {(["problems", "all"] as const).map((f) => (
                  <button key={f} onClick={() => setFilter(f)}
                    className={clsx("rounded-md px-3 py-1.5 text-xs font-bold", filter === f ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>
                    {f === "problems" ? "Errors & duplicates" : "All rows"}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-2xs font-extrabold uppercase tracking-wider text-slate-500">
                    <tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Phone</th>
                      <th className="px-3 py-2">Type</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2">Status</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center font-medium text-slate-400">No rows to show</td></tr>}
                    {rows.slice(0, 500).map((r) => (
                      <tr key={r.row}>
                        <td className="px-3 py-2 tabular-nums text-slate-500">{r.row}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{r.name}</td>
                        <td className="px-3 py-2 tabular-nums">{r.phone ?? "—"}</td>
                        <td className="px-3 py-2">{r.type.toLowerCase()}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.openingBalance)}</td>
                        <td className="px-3 py-2">
                          <span className={clsx("rounded-full px-2 py-0.5 font-bold", STATUS_STYLE[r.status])}>{r.status}</span>
                          {r.error && <div className="mt-0.5 text-red-600">{r.error}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 500 && <p className="text-xs text-slate-400">Showing the first 500 rows.</p>}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">
            {result ? "Close" : "Cancel"}
          </button>
          {!result && (
            <button onClick={commit} disabled={busy || !preview || preview.summary.new === 0}
              className="rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2 text-sm font-bold text-white shadow-md disabled:opacity-40">
              {preview ? `Import ${preview.summary.new} parties` : "Import"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
