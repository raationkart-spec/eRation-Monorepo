import type { ReportColumn, ReportRow } from "../types";
import { formatCell } from "../format";

function esc(v: string): string {
  // Neutralise spreadsheet formula injection from user-controlled text (item names etc.)
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV with raw machine-readable numbers: money in rupees (2dp), qty in base units. */
export function toCsv(columns: ReportColumn[], rows: ReportRow[], totals: ReportRow | null): string {
  const cell = (c: ReportColumn, v: unknown) => {
    if (v === null || v === undefined) return "";
    if (c.type === "money") return (Number(v) / 100).toFixed(2);
    if (c.type === "qty") return (Number(v) / 1000).toString();
    if (c.type === "pct") return Number(v).toFixed(1);
    if (c.type === "int") return String(Math.round(Number(v)));
    return formatCell(v, c.type);
  };
  const lines = [columns.map((c) => esc(c.label)).join(",")];
  for (const r of [...rows, ...(totals ? [totals] : [])]) {
    lines.push(columns.map((c) => esc(cell(c, r[c.key]))).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8
}
