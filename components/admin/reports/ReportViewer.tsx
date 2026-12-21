"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, FileSpreadsheet, FileText, Printer, RefreshCw, Inbox } from "lucide-react";
import { RANGE_PRESETS, resolvePreset, type RangePreset } from "@/lib/reports/ist";
import { formatCell } from "@/lib/reports/format";
import type { ReportFilterDef, ReportResult } from "@/lib/reports/types";
import Heatmap from "./Heatmap";
import StatementView from "./StatementView";

interface Meta {
  id: string;
  title: string;
  description: string;
  viewer: "table" | "heatmap" | "statement";
  filters: ReportFilterDef[];
  columnCount: number;
}

const field = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800";

export default function ReportViewer({ meta }: { meta: Meta }) {
  const [preset, setPreset] = useState<RangePreset>("this_month");
  const [range, setRange] = useState(() => resolvePreset("this_month"));
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [data, setData] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to });
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p;
  }, [range, filters]);

  useEffect(() => {
    if (range.from > range.to) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/admin/reports/v2/${meta.id}?${qs}`, { signal: ctrl.signal })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
        setData(j as ReportResult);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [meta.id, qs, range, tick]);

  const choosePreset = useCallback((p: RangePreset) => {
    setPreset(p);
    if (p !== "custom") setRange(resolvePreset(p));
  }, []);

  const exportUrl = (format: string) => `/api/admin/reports/v2/${meta.id}?${qs}&format=${format}`;
  const isHeat = meta.viewer === "heatmap";
  const invalidRange = range.from > range.to;

  return (
    <div className="space-y-5">
      <style>{`@media print{aside,header{display:none!important}.h-dvh,.overflow-hidden,main{height:auto!important;overflow:visible!important}main{padding:0!important}@page{size:A4 landscape;margin:10mm}}`}</style>

      <div className="print:hidden">
        <Link href="/admin/reports/v2" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800">
          <ArrowLeft size={14} /> All reports
        </Link>
        <h1 className="mt-1 text-2xl font-extrabold text-slate-900">{meta.title}</h1>
        <p className="text-sm text-slate-500">{meta.description}</p>
      </div>
      <div className="hidden print:block">
        <h1 className="text-lg font-bold">{meta.title}</h1>
        <p className="text-xs">{range.from} to {range.to} (IST)</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm print:hidden">
        <div className="flex flex-wrap gap-1">
          {RANGE_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => choosePreset(p.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                preset === p.id ? "bg-orange-500 text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input type="date" aria-label="From" className={field} value={range.from}
            onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, from: e.target.value })); }} />
          <span className="text-slate-400">→</span>
          <input type="date" aria-label="To" className={field} value={range.to}
            onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, to: e.target.value })); }} />
        </div>
        {meta.filters.map((f) =>
          f.type === "text" ? (
            <input
              key={f.key}
              type="text"
              aria-label={f.label}
              placeholder={f.placeholder ?? f.label}
              className={field}
              value={filters[f.key] ?? ""}
              onChange={(e) => setFilters((s) => ({ ...s, [f.key]: e.target.value }))}
            />
          ) : (
            <select
              key={f.key}
              aria-label={f.label}
              className={field}
              value={filters[f.key] ?? ""}
              onChange={(e) => setFilters((s) => ({ ...s, [f.key]: e.target.value }))}
            >
              {(f.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button onClick={() => setTick((t) => t + 1)} title="Refresh" aria-label="Refresh"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50">
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          </button>
          <a href={exportUrl("xlsx")} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
            <FileSpreadsheet size={15} /> Excel
          </a>
          <a href={exportUrl("pdf")} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800">
            <FileText size={15} /> PDF
          </a>
          <a href={exportUrl("csv")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <Download size={15} /> CSV
          </a>
          <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <Printer size={15} /> Print
          </button>
        </div>
      </div>

      {invalidRange ? (
        <Notice tone="warn">“From” date must be on or before “To” date.</Notice>
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : loading && !data ? (
        <TableSkeleton cols={meta.columnCount} />
      ) : data && data.rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center">
          <Inbox size={28} className="text-slate-300" />
          <div className="font-bold text-slate-700">No data for this period</div>
          <div className="text-sm text-slate-500">Try a wider date range or clear the filters.</div>
        </div>
      ) : data ? (
        <div className={loading ? "opacity-60 transition" : "transition"}>
          {isHeat ? (
            <Heatmap rows={data.rows} />
          ) : meta.viewer === "statement" ? (
            <StatementView rows={data.rows} />
          ) : (
            <DataTable data={data} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "error"; children: React.ReactNode }) {
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm font-semibold ${tone === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      {children}
    </div>
  );
}

function TableSkeleton({ cols }: { cols: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" aria-busy="true">
      <div className="h-10 animate-pulse bg-slate-100" />
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex gap-4 border-t border-slate-100 px-4 py-3">
          {Array.from({ length: Math.min(cols, 6) }).map((_, j) => (
            <div key={j} className="h-4 flex-1 animate-pulse rounded bg-slate-100" />
          ))}
        </div>
      ))}
    </div>
  );
}

function DataTable({ data }: { data: ReportResult }) {
  const align = (c: ReportResult["columns"][number]) =>
    c.align ?? (c.type === "text" || c.type === "date" ? "left" : "right");
  const cls = (a: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  return (
    <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-white shadow-sm print:max-h-none print:overflow-visible print:shadow-none">
      <table className="w-full border-separate border-spacing-0 text-sm tabular-nums">
        <thead>
          <tr>
            {data.columns.map((c) => (
              <th key={c.key} className={`sticky top-0 z-10 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-extrabold uppercase tracking-wide text-slate-500 ${cls(align(c))}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="hover:bg-orange-50/40">
              {data.columns.map((c) => (
                <td key={c.key} className={`whitespace-nowrap border-b border-slate-100 px-3 py-2 text-slate-800 ${cls(align(c))}`}>
                  {formatCell(r[c.key], c.type, (r[`${c.key}Uom`] as string | undefined) ?? c.uom)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {data.totals && (
          <tfoot>
            <tr>
              {data.columns.map((c) => (
                <td key={c.key} className={`sticky bottom-0 whitespace-nowrap border-t-2 border-slate-300 bg-slate-100 px-3 py-2.5 font-extrabold text-slate-900 ${cls(align(c))}`}>
                  {formatCell(data.totals![c.key], c.type, c.uom)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
