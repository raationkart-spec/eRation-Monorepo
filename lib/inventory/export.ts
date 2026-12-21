import * as XLSX from "xlsx";

export interface ExportProduct {
  name: string; itemCode: string | null; barcode: string | null; category: string; brand: string | null; unit: string;
  uom: string; isLoose: boolean; mrp: number; price: number; costPrice: number | null; avgCost: number | null;
  wholesalePrice: number | null; wholesaleMinQtyMilli: number | null; stockMilli: number; reorderLevelMilli: number | null;
  reorderQtyMilli: number | null; rackLocation: string | null; supplier: string | null; trackBatch: boolean; isActive: boolean;
  extraBarcodes: string[];
}

const rupees = (paise: number | null) => (paise === null ? "" : paise / 100);
const qty = (milli: number | null) => (milli === null ? "" : milli / 1000);

/** Item master workbook. Headers are all accepted by the importer (EXCEL_IMPORT_SPEC v2), so it round-trips. */
export function buildItemMasterWorkbook(products: ExportProduct[]): Buffer {
  const header = [
    "Item name*", "Item code", "Barcodes", "Category", "Brand", "Unit", "Loose", "Default MRP", "Sale price",
    "Purchase price", "Average cost", "Wholesale price", "Wholesale min qty", "Current stock quantity", "Reorder level",
    "Reorder qty", "Rack", "Preferred supplier", "Track batch", "Active",
  ];
  const rows = products.map((p) => [
    p.name, p.itemCode ?? "", p.extraBarcodes.join(", "), p.category, p.brand ?? "", p.uom, p.isLoose ? "Yes" : "No",
    rupees(p.mrp), rupees(p.price), rupees(p.costPrice), rupees(p.avgCost), rupees(p.wholesalePrice),
    qty(p.wholesaleMinQtyMilli), qty(p.stockMilli), qty(p.reorderLevelMilli), qty(p.reorderQtyMilli), p.rackLocation ?? "",
    p.supplier ?? "", p.trackBatch ? "Yes" : "No", p.isActive ? "Yes" : "No",
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  // Keep item codes as text so leading zeros survive.
  rows.forEach((r, i) => {
    for (const col of [1]) {
      const ref = XLSX.utils.encode_cell({ r: i + 1, c: col });
      if (ws[ref] && r[col] !== "") ws[ref] = { t: "s", v: String(r[col]) };
    }
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Export Items");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
