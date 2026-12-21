import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { formatMoneyINR, formatQtyMilli, formatRupees } from "@/lib/reports/format";
import { toCsv } from "@/lib/reports/exporters/csv";
import { toXlsx } from "@/lib/reports/exporters/xlsx";
import { toPdf } from "@/lib/reports/exporters/pdf";
import { computeTotals } from "@/lib/reports/totals";
import type { ReportColumn, ReportRow } from "@/lib/reports/types";

describe("Indian money formatting", () => {
  it.each([
    [0, "₹0.00"],
    [5, "₹0.05"],
    [99900, "₹999.00"],
    [123456, "₹1,234.56"],
    [12345600, "₹1,23,456.00"],
    [1234567800, "₹1,23,45,678.00"],
    [-12345600, "-₹1,23,456.00"],
  ])("%i paise -> %s", (p, s) => expect(formatMoneyINR(p)).toBe(s));

  it("formatRupees without decimals", () => {
    expect(formatRupees(12345600, { decimals: false })).toBe("1,23,456");
  });
});

describe("qty formatting", () => {
  it("measured units get 3 decimals", () => {
    expect(formatQtyMilli(1250, "kg")).toBe("1.250 kg");
    expect(formatQtyMilli(500, "g")).toBe("0.500 g");
  });
  it("counts show pcs", () => {
    expect(formatQtyMilli(3000, "pcs")).toBe("3 pcs");
    expect(formatQtyMilli(3000)).toBe("3 pcs");
  });
});

const columns: ReportColumn[] = [
  { key: "name", label: "Name", type: "text" },
  { key: "bills", label: "Bills", type: "int", total: "sum" },
  { key: "amt", label: "Amount", type: "money", total: "sum" },
];
const rows: ReportRow[] = [
  { name: 'Milk, "toned"', bills: 2, amt: 12345 },
  { name: "=SUM(A1)", bills: 3, amt: 100 },
];
const totals = computeTotals(columns, rows);

describe("totals", () => {
  it("sums and labels", () => {
    expect(totals).toEqual({ name: "Total", bills: 5, amt: 12445 });
  });
});

describe("exporters", () => {
  it("csv escapes, converts paise to rupees and neutralises formulas", () => {
    const csv = toCsv(columns, rows, totals).replace(/^﻿/, "");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("Name,Bills,Amount");
    expect(lines[1]).toBe('"Milk, ""toned""",2,123.45');
    expect(lines[2]).toBe("'=SUM(A1),3,1.00");
    expect(lines[3]).toBe("Total,5,124.45");
  });

  it("xlsx round-trips with numeric rupees, number formats and a totals row", () => {
    const buf = toXlsx(
      { title: "Test report", storeName: "Semart", from: "2026-12-01", to: "2026-12-21", generatedAt: "now" },
      columns,
      rows,
      totals
    );
    const wb = XLSX.read(buf, { type: "buffer", cellNF: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    expect(ws["A1"].v).toBe("Semart — Test report");
    expect(ws["A2"].v).toContain("2026-12-01 to 2026-12-21");
    const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, blankrows: true });
    expect(aoa[3]).toEqual(["Name", "Bills", "Amount"]);
    expect(aoa[4]).toEqual(['Milk, "toned"', 2, 123.45]);
    expect(aoa[6]).toEqual(["Total", 5, 124.45]);
    expect(typeof ws["C5"].v).toBe("number");
    expect(ws["C5"].z).toContain("0.00");
  });

  it("pdf produces a valid multi-page A4 document", async () => {
    const many: ReportRow[] = Array.from({ length: 80 }, (_, i) => ({ name: `Item ${i}`, bills: i, amt: i * 100 }));
    const buf = await toPdf(
      { title: "Test report", storeName: "Semart", from: "2026-12-01", to: "2026-12-21", generatedAt: "now" },
      columns,
      many,
      computeTotals(columns, many)
    );
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect((buf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
