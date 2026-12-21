import PDFDocument from "pdfkit";
import JsBarcode from "jsbarcode";
import { isValidEan13 } from "@/lib/inventory/barcode";

export type LabelTemplate = "38x25" | "50x25" | "a4_65up";

export interface PdfLabelItem {
  name: string;
  mrpPaise: number;
  pricePaise: number;
  barcode: string;
  qty: number;
  packDate?: string;
}

const MM_TO_PT = 72 / 25.4;

function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `Rs.${rupees}` : `Rs.${rupees.toFixed(2)}`;
}

function encodeBarcodeBars(code: string): string {
  const clean = String(code || "").trim() || "0000000000000";
  const format = isValidEan13(clean) ? "EAN13" : "CODE128";
  const out: { encodings?: Array<{ data?: string }> } = {};
  try {
    JsBarcode(out, clean, { format, displayValue: false });
  } catch {
    JsBarcode(out, clean, { format: "CODE128", displayValue: false });
  }
  return (out.encodings || []).map((e) => e.data || "").join("");
}

function drawLabelCell(
  doc: PDFKit.PDFDocument,
  item: PdfLabelItem,
  x: number,
  y: number,
  widthPt: number,
  heightPt: number
) {
  const pad = 4;
  const innerW = widthPt - pad * 2;
  const nameFontSize = widthPt > 120 ? 7.5 : 6.5;
  const priceFontSize = widthPt > 120 ? 7 : 6;

  doc
    .font("Helvetica-Bold")
    .fontSize(nameFontSize)
    .fillColor("#0f172a")
    .text(item.name, x + pad, y + pad, {
      width: innerW,
      height: nameFontSize + 2,
      ellipsis: true,
      lineBreak: false,
    });

  const priceY = y + pad + nameFontSize + 2;
  const priceLine = `MRP ${formatRupees(item.mrpPaise)}  Our ${formatRupees(item.pricePaise)}`;
  doc
    .font("Helvetica-Bold")
    .fontSize(priceFontSize)
    .fillColor("#1e293b")
    .text(priceLine, x + pad, priceY, {
      width: innerW,
      lineBreak: false,
      ellipsis: true,
    });

  let barcodeTop = priceY + priceFontSize + 2;
  if (item.packDate) {
    doc
      .font("Helvetica")
      .fontSize(5)
      .fillColor("#475569")
      .text(`Pk: ${item.packDate}`, x + pad, barcodeTop, {
        width: innerW,
        lineBreak: false,
      });
    barcodeTop += 6.5;
  }

  const bits = encodeBarcodeBars(item.barcode);
  const codeTextH = 6.5;
  const barcodeH = Math.max(10, y + heightPt - pad - codeTextH - barcodeTop);
  if (bits.length > 0) {
    const barW = Math.min(1.4, (innerW - 4) / bits.length);
    const totalBarW = barW * bits.length;
    const startX = x + pad + Math.max(0, (innerW - totalBarW) / 2);

    doc.fillColor("#000000");
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] === "1") {
        doc.rect(startX + i * barW, barcodeTop, barW, barcodeH).fill();
      }
    }
  }

  doc
    .font("Courier")
    .fontSize(5.5)
    .fillColor("#0f172a")
    .text(item.barcode, x + pad, barcodeTop + barcodeH + 1, {
      width: innerW,
      align: "center",
      lineBreak: false,
    });
}

export async function generateLabelsPdf(
  items: PdfLabelItem[],
  template: LabelTemplate
): Promise<Buffer> {
  const expanded: PdfLabelItem[] = [];
  for (const item of items) {
    const count = Math.max(1, Math.min(500, Math.floor(item.qty || 1)));
    for (let i = 0; i < count; i++) {
      expanded.push(item);
    }
  }

  const isSheet = template === "a4_65up";
  const singleW = (template === "50x25" ? 50 : 38) * MM_TO_PT;
  const singleH = 25 * MM_TO_PT;

  const doc = new PDFDocument({
    size: isSheet ? "A4" : [singleW, singleH],
    margin: 0,
    autoFirstPage: false,
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));

  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  if (!isSheet) {
    for (const item of expanded) {
      doc.addPage({ size: [singleW, singleH], margin: 0 });
      drawLabelCell(doc, item, 0, 0, singleW, singleH);
    }
  } else {
    // A4 65-up: 5 cols x 13 rows (38.1mm x 21.2mm cells)
    const cols = 5;
    const rows = 13;
    const perPage = cols * rows;
    const marginLeft = 9.75 * MM_TO_PT;
    const marginTop = 10.7 * MM_TO_PT;
    const cellW = 38.1 * MM_TO_PT;
    const cellH = 21.2 * MM_TO_PT;

    for (let idx = 0; idx < expanded.length; idx++) {
      const slot = idx % perPage;
      if (slot === 0) {
        doc.addPage({ size: "A4", margin: 0 });
      }
      const col = slot % cols;
      const row = Math.floor(slot / cols);
      const x = marginLeft + col * cellW;
      const y = marginTop + row * cellH;
      drawLabelCell(doc, expanded[idx], x, y, cellW, cellH);
    }
  }

  doc.end();
  return done;
}
