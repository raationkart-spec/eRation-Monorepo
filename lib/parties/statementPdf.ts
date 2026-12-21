import PDFDocument from "pdfkit";
import type { StatementRow } from "./service";

const rs = (paise: number) =>
  `Rs. ${(Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const bal = (paise: number) => (paise === 0 ? "Rs. 0.00" : `${rs(paise)} ${paise > 0 ? "Dr" : "Cr"}`);
const ist = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso));

export function statementPdf(meta: {
  storeName: string; partyName: string; phone: string | null; from?: string; to?: string;
  opening: number; closing: number; rows: StatementRow[];
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (d: Buffer) => chunks.push(d));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = 36;
    const width = doc.page.width - 72;
    const cols = [
      { label: "Date", w: 0.14, align: "left" as const },
      { label: "Details", w: 0.34, align: "left" as const },
      { label: "Debit", w: 0.16, align: "right" as const },
      { label: "Credit", w: 0.16, align: "right" as const },
      { label: "Balance", w: 0.2, align: "right" as const },
    ];
    doc.font("Helvetica-Bold").fontSize(15).text(meta.storeName, left, 36);
    doc.fontSize(11).text(`Account statement: ${meta.partyName}${meta.phone ? ` (${meta.phone})` : ""}`);
    doc.font("Helvetica").fontSize(9).fillColor("#555")
      .text(`Period: ${meta.from ?? "start"} to ${meta.to ?? "today"}    Opening: ${bal(meta.opening)}`).fillColor("#000");
    let y = doc.y + 10;

    const draw = (cells: string[], style: "head" | "body" | "foot") => {
      if (y > doc.page.height - 70) { doc.addPage(); y = 36; drawHead(); }
      if (style === "head") doc.rect(left, y, width, 16).fill("#1e293b").fillColor("#fff");
      else if (style === "foot") doc.rect(left, y, width, 16).fill("#f1f5f9").fillColor("#000");
      else doc.fillColor("#000");
      doc.font(style === "body" ? "Helvetica" : "Helvetica-Bold").fontSize(8.5);
      let x = left;
      cols.forEach((c, i) => {
        doc.text(cells[i] ?? "", x + 4, y + 4, { width: width * c.w - 8, align: c.align, lineBreak: false, ellipsis: true });
        x += width * c.w;
      });
      y += 16;
    };
    const drawHead = () => draw(cols.map((c) => c.label), "head");
    drawHead();
    for (const r of meta.rows) {
      draw([ist(r.at), [r.type.replace("_", " "), r.note].filter(Boolean).join(" - "),
        r.debit ? rs(r.debit) : "", r.credit ? rs(r.credit) : "", bal(r.balance)], "body");
    }
    const debit = meta.rows.reduce((s, r) => s + r.debit, 0);
    const credit = meta.rows.reduce((s, r) => s + r.credit, 0);
    draw(["", "Total", rs(debit), rs(credit), bal(meta.closing)], "foot");
    doc.font("Helvetica").fontSize(8).fillColor("#555").text(
      "Dr = party owes the store (to receive). Cr = the store owes the party (to pay).", left, y + 8);
    doc.end();
  });
}
