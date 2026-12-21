import PDFDocument from "pdfkit";

const rs = (paise: number) =>
  `Rs. ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (m: number) => (m / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 });

export interface PoPdfInput {
  storeName: string;
  docNumber: string;
  createdAt: Date;
  expectedDate: Date | null;
  notes: string | null;
  supplier: { name: string; phone: string | null; address: string | null };
  items: { name: string; unit: string; qtyMilli: number; rate: number }[];
}

export function purchaseOrderPdf(po: PoPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36 });
    const chunks: Buffer[] = [];
    doc.on("data", (d: Buffer) => chunks.push(d));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const left = 36;
    const width = doc.page.width - 72;
    const fmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

    doc.font("Helvetica-Bold").fontSize(16).text(po.storeName, left, 36);
    doc.fontSize(12).text(`Purchase Order ${po.docNumber}`);
    doc.font("Helvetica").fontSize(9).fillColor("#555")
      .text(`Date: ${fmt.format(po.createdAt)}${po.expectedDate ? `    Expected: ${fmt.format(po.expectedDate)}` : ""}`)
      .fillColor("#000").moveDown(0.5);
    doc.font("Helvetica-Bold").fontSize(10).text(`To: ${po.supplier.name}`);
    doc.font("Helvetica").fontSize(9);
    if (po.supplier.phone) doc.text(`Phone: ${po.supplier.phone}`);
    if (po.supplier.address) doc.text(po.supplier.address);

    const cols = [
      { label: "#", w: 0.06, align: "left" as const },
      { label: "Item", w: 0.46, align: "left" as const },
      { label: "Qty", w: 0.16, align: "right" as const },
      { label: "Rate", w: 0.16, align: "right" as const },
      { label: "Amount", w: 0.16, align: "right" as const },
    ];
    let y = doc.y + 12;
    const row = (cells: string[], head = false) => {
      if (y > doc.page.height - 80) { doc.addPage(); y = 36; }
      if (head) doc.rect(left, y, width, 16).fill("#1e293b").fillColor("#fff");
      else doc.fillColor("#000");
      doc.font(head ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
      let x = left;
      cols.forEach((c, i) => {
        doc.text(cells[i] ?? "", x + 4, y + 4, { width: width * c.w - 8, align: c.align, lineBreak: false, ellipsis: true });
        x += width * c.w;
      });
      y += 16;
    };
    row(cols.map((c) => c.label), true);
    let total = 0;
    po.items.forEach((it, n) => {
      const amount = Math.round((it.rate * it.qtyMilli) / 1000);
      total += amount;
      row([String(n + 1), `${it.name} (${it.unit})`, qty(it.qtyMilli), it.rate ? rs(it.rate) : "-", it.rate ? rs(amount) : "-"]);
    });
    if (total > 0) {
      doc.font("Helvetica-Bold").fontSize(10).text(`Estimated total: ${rs(total)}`, left, y + 8, { width, align: "right" });
    }
    if (po.notes) doc.font("Helvetica").fontSize(9).text(`Notes: ${po.notes}`, left, doc.y + 10);
    doc.end();
  });
}
