import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parsePartyWorkbook, summarize } from "@/lib/parties/import";

function book(rows: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Parties");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("party import parser (Vyapar aliases)", () => {
  it("maps Vyapar headers, rupees to paise and balance direction", () => {
    const { rows } = parsePartyWorkbook(book([
      ["Party Name", "Contact Number", "Opening Balance", "Balance Type", "Address"],
      ["Ramesh Store", "+91 98000 12345", "1,250.50", "To Collect", "Siliguri"],
      ["Gupta Traders", "9800022222", "5000", "To Pay", ""],
      ["Walk Khata", "", "-300", "", ""],
    ]));
    expect(rows[0]).toMatchObject({ name: "Ramesh Store", phone: "9800012345", openingBalance: 125050, type: "CUSTOMER", status: "new" });
    expect(rows[1]).toMatchObject({ openingBalance: -500000, type: "SUPPLIER" });
    expect(rows[2]).toMatchObject({ phone: null, openingBalance: -30000, type: "SUPPLIER" });
    expect(summarize(rows)).toMatchObject({ total: 3, new: 3, toReceive: 125050, toPay: 530000 });
  });

  it("reads explicit type and payable-balance columns", () => {
    const { rows } = parsePartyWorkbook(book([
      ["name", "phone", "type", "payable balance"],
      ["Agro Supplier", "9811111111", "Supplier", "750"],
      ["Both Ltd", "9822222222", "Both", ""],
    ]));
    expect(rows[0]).toMatchObject({ type: "SUPPLIER", openingBalance: -75000 });
    expect(rows[1]).toMatchObject({ type: "BOTH", openingBalance: 0 });
  });

  it("flags invalid rows and in-file duplicate phones; requires a name column", () => {
    const { rows } = parsePartyWorkbook(book([
      ["Name", "Phone", "Opening Balance"],
      ["A", "12345", "10"],
      ["B", "9833333333", "abc"],
      ["C", "9844444444", "10"],
      ["D", "9844444444", "20"],
      ["", "9855555555", "5"],
    ]));
    expect(rows.map((r) => r.status)).toEqual(["error", "error", "new", "error", "error"]);
    expect(rows[3].error).toMatch(/Same phone as row 4/);
    expect(parsePartyWorkbook(book([["Foo"], ["x"]])).missingColumns).toEqual(["name"]);
  });
});
