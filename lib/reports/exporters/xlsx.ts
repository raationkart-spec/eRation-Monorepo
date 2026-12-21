import * as XLSX from "xlsx";
import type { ReportColumn, ReportRow } from "../types";

export interface ExportMeta {
  title: string;
  storeName: string;
  from: string;
  to: string;
  generatedAt: string;
}

// Indian lakh/crore grouping in Excel number-format syntax.
const MONEY_FMT = "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00";

/** Build an .xlsx buffer: title + range header, column headers, rows, totals row. Money is numeric rupees. */
export function toXlsx(
  meta: ExportMeta,
  columns: ReportColumn[],
  rows: ReportRow[],
  totals: ReportRow | null
): Buffer {
  const aoa: (string | number | null)[][] = [
    [`${meta.storeName} — ${meta.title}`],
    [`Period: ${meta.from} to ${meta.to} (IST)`, `Generated: ${meta.generatedAt}`],
    [],
    columns.map((c) => c.label),
  ];
  const headerRow = aoa.length - 1;
  const conv = (c: ReportColumn, v: unknown): string | number | null => {
    if (v === null || v === undefined || v === "") return null;
    if (c.type === "money") return Number(v) / 100;
    if (c.type === "qty") return Number(v) / 1000;
    if (c.type === "int" || c.type === "pct") return Number(v);
    return String(v);
  };
  const body = [...rows, ...(totals ? [totals] : [])];
  for (const r of body) aoa.push(columns.map((c) => conv(c, r[c.key])));

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const firstData = headerRow + 1;
  for (let i = 0; i < body.length; i++) {
    columns.forEach((c, ci) => {
      const cell = ws[XLSX.utils.encode_cell({ r: firstData + i, c: ci })];
      if (!cell || cell.t !== "n") return;
      if (c.type === "money") cell.z = MONEY_FMT;
      else if (c.type === "qty") cell.z = "#,##0.000";
      else if (c.type === "pct") cell.z = '0.0"%"';
      else cell.z = "#,##0";
    });
  }
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(columns.length - 1, 0) } }];
  ws["!cols"] = columns.map((c, ci) => {
    const longest = Math.max(
      c.label.length,
      ...body.slice(0, 200).map((r) => String(r[c.key] ?? "").length)
    );
    return { wch: Math.min(Math.max(c.type === "text" ? longest : 14, 10), 40) + (ci === 0 ? 2 : 0) };
  });
  ws["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, meta.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Report");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
