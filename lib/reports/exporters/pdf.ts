import PDFDocument from "pdfkit";
import type { ReportColumn, ReportRow } from "../types";
import { formatCell } from "../format";
import type { ExportMeta } from "./xlsx";

// Core PDF fonts have no ₹ glyph, so PDFs print "Rs." instead.
const pdfCell = (v: unknown, c: ReportColumn, uom?: string | null) =>
  formatCell(v, c.type, uom ?? c.uom).replace(/₹/g, "Rs.");

/** A4 landscape table PDF with store header, repeated column headers and page numbers. */
export function toPdf(
  meta: ExportMeta,
  columns: ReportColumn[],
  rows: ReportRow[],
  totals: ReportRow | null
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 30, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (d: Buffer) => chunks.push(d));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom - 14;

    // Column widths: text columns get weight 2, numeric 1.
    const weights = columns.map((c) => (c.type === "text" ? 2 : 1));
    const wsum = weights.reduce((a, b) => a + b, 0);
    const colW = weights.map((w) => (w / wsum) * width);
    const padX = 4;
    const rowH = 16;

    doc.font("Helvetica-Bold").fontSize(15).text(meta.storeName, left, 30);
    doc.font("Helvetica-Bold").fontSize(11).text(meta.title);
    doc
      .font("Helvetica")
      .fontSize(8.5)
      .fillColor("#555")
      .text(`Period: ${meta.from} to ${meta.to} (IST)    Generated: ${meta.generatedAt}`)
      .fillColor("#000");

    let y = doc.y + 8;

    const drawRow = (r: ReportRow | null, header: boolean, bold: boolean) => {
      if (header) doc.rect(left, y, width, rowH).fill("#1e293b").fillColor("#fff");
      else if (bold) doc.rect(left, y, width, rowH).fill("#f1f5f9").fillColor("#000");
      else doc.fillColor("#000");
      doc.font(header || bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
      let x = left;
      columns.forEach((c, i) => {
        const text = header ? c.label : pdfCell(r?.[c.key], c, r?.[`${c.key}Uom`] as string | undefined);
        const align = c.align ?? (c.type === "text" || c.type === "date" ? "left" : "right");
        doc.text(text, x + padX, y + 4, { width: colW[i] - padX * 2, align, lineBreak: false, ellipsis: true });
        x += colW[i];
      });
      if (!header) {
        doc.moveTo(left, y + rowH).lineTo(left + width, y + rowH).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
      }
      doc.fillColor("#000");
      y += rowH;
    };

    const newPage = () => {
      doc.addPage();
      y = doc.page.margins.top;
      drawRow(null, true, false);
    };

    drawRow(null, true, false);
    for (const r of rows) {
      if (y + rowH > bottom) newPage();
      drawRow(r, false, false);
    }
    if (rows.length === 0) {
      doc.font("Helvetica-Oblique").fontSize(9).fillColor("#666").text("No data for this period.", left + padX, y + 6);
      y += rowH + 6;
      doc.fillColor("#000");
    }
    if (totals) {
      if (y + rowH > bottom) newPage();
      drawRow(totals, false, true);
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      doc.font("Helvetica").fontSize(8).fillColor("#666");
      // Keep the footer inside the margin box so pdfkit doesn't auto-add pages.
      const m = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 24, {
        width,
        align: "right",
        lineBreak: false,
      });
      doc.page.margins.bottom = m;
    }
    doc.end();
  });
}
