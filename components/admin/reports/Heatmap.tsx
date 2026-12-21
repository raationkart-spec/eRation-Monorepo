"use client";
import { useState } from "react";
import { formatMoneyINR } from "@/lib/reports/format";
import type { ReportRow } from "@/lib/reports/types";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

/** Weekday x hour (IST) grid; colour intensity = share of the busiest cell. */
export default function Heatmap({ rows }: { rows: ReportRow[] }) {
  const [metric, setMetric] = useState<"sales" | "bills">("sales");
  const grid = new Map<string, ReportRow>();
  for (const r of rows) grid.set(`${r.dow}-${r.hour}`, r);
  const max = Math.max(1, ...rows.map((r) => Number(r[metric])));
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const label = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between print:hidden">
        <div className="text-xs font-bold uppercase text-slate-500">Hour of day (IST)</div>
        <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs font-semibold">
          {(["sales", "bills"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMetric(m)}
              className={`rounded-md px-3 py-1 transition ${metric === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {m === "sales" ? "Sales ₹" : "Bills"}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] gap-1">
            <div />
            {hours.map((h) => (
              <div key={h} className="text-center text-3xs font-semibold text-slate-400">
                {h % 2 === 0 ? label(h) : ""}
              </div>
            ))}
            {ORDER.map((d) => (
              <div key={d} className="contents">
                <div className="flex items-center text-xs font-bold text-slate-500">{DAYS[d]}</div>
                {hours.map((h) => {
                  const cell = grid.get(`${d}-${h}`);
                  const v = cell ? Number(cell[metric]) : 0;
                  const a = v ? 0.12 + 0.88 * (v / max) : 0;
                  return (
                    <div
                      key={h}
                      title={
                        cell
                          ? `${DAYS[d]} ${label(h)}: ${cell.bills} bills, ${formatMoneyINR(Number(cell.sales))}`
                          : `${DAYS[d]} ${label(h)}: no sales`
                      }
                      className="h-8 rounded-sm border border-slate-100"
                      style={{ backgroundColor: v ? `rgba(249,115,22,${a.toFixed(2)})` : "#f8fafc", printColorAdjust: "exact" }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-2xs text-slate-400">
        Less
        {[0.12, 0.35, 0.6, 0.85, 1].map((a) => (
          <span key={a} className="h-3 w-5 rounded-sm" style={{ backgroundColor: `rgba(249,115,22,${a})` }} />
        ))}
        More
      </div>
    </div>
  );
}
