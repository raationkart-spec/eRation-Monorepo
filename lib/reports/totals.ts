import type { ReportColumn, ReportRow } from "./types";

/** Totals row for a report, or null if no column has a total. First text column is labelled "Total". */
export function computeTotals(columns: ReportColumn[], rows: ReportRow[]): ReportRow | null {
  if (!columns.some((c) => c.total)) return null;
  const totals: ReportRow = {};
  let labelled = false;
  for (const c of columns) {
    if (c.total === "sum") {
      totals[c.key] = rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0);
    } else if (typeof c.total === "function") {
      totals[c.key] = c.total(rows);
    } else if (!labelled && (c.type === "text" || c.type === "date")) {
      totals[c.key] = "Total";
      labelled = true;
    } else {
      totals[c.key] = null;
    }
  }
  return totals;
}
