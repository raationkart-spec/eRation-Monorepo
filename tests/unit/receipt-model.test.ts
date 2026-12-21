import { describe, it, expect } from "vitest";
import { buildReceiptModel, renderHtml, formatMilliQty } from "@/lib/pos/receiptModel";

describe("Receipt Block Model (P2-C2)", () => {
  const sampleInput = {
    orderNumber: "BILL-2026-0042",
    channel: "POS",
    storeName: "Semart Supermarket",
    storeAddress: "Station Feeder Road, Siliguri",
    storePhone: "+91 98765 43210",
    fssai: "12824019000123",
    createdAt: "2026-12-21T05:30:00.000Z",
    cashierName: "Ramesh",
    customerName: "Anil Verma",
    customerPhone: "9876543210",
    items: [
      {
        name: "Toor Dal Loose",
        qtyMilli: 375,
        uom: "kg",
        rate: 16000,
        amount: 6000,
      },
      {
        name: "Amul Gold Milk 1L",
        qtyMilli: 2000,
        uom: "pcs",
        rate: 6800,
        amount: 13600,
      },
      {
        name: "Fortune Mustard Oil 1L",
        qtyMilli: 1000,
        uom: "btl",
        rate: 16500,
        amount: 16500,
      },
    ],
    subtotal: 36100,
    mrpSavings: 2400,
    discount: 1400,
    roundOff: 0,
    total: 34700,
    payments: [
      {
        method: "CASH",
        amount: 34700,
        tendered: 50000,
        changeDue: 15300,
      },
    ],
    khataBalance: 125000,
    loyaltyTokensEarned: 17,
    upiQrPayload: "upi://pay?pa=semart@upi&pn=Semart&am=347.00&cu=INR",
    footerLines: ["No returns on loose items", "Thank you for shopping!"],
  };

  it("formats milli-unit quantities cleanly", () => {
    expect(formatMilliQty(375)).toBe("0.375");
    expect(formatMilliQty(2000)).toBe("2");
    expect(formatMilliQty(1500)).toBe("1.5");
    expect(formatMilliQty(0)).toBe("0");
  });

  it("produces 80mm (48 col) golden block structure with loose qty, discount, cash ₹500/change ₹153, and khata", () => {
    const model = buildReceiptModel({ ...sampleInput, paperWidth: "80mm" });

    expect(model.paperWidth).toBe("80mm");
    expect(model.columns).toBe(48);
    expect(model.meta.hasCashPayment).toBe(true);

    const rows = model.blocks.filter((b) => b.type === "row");
    const texts = model.blocks.filter((b) => b.type === "text");

    expect(texts.some((t) => t.type === "text" && t.text === "Semart Supermarket" && t.size === "double")).toBe(true);
    expect(texts.some((t) => t.type === "text" && t.text === "FSSAI: 12824019000123")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "0.375 kg" && r.cols[1] === "₹160.00" && r.cols[2] === "₹60.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "2 pcs" && r.cols[1] === "₹68.00" && r.cols[2] === "₹136.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "MRP Savings:" && r.cols[1] === "-₹24.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Discount:" && r.cols[1] === "-₹14.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "NET TOTAL:" && r.cols[1] === "₹347.00" && r.bold)).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Cash Received:" && r.cols[1] === "₹500.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Change Due:" && r.cols[1] === "₹153.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Khata Balance:" && r.cols[1] === "₹1250.00")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Loyalty Tokens Earned:" && r.cols[1] === "+17")).toBe(true);

    const qrBlock = model.blocks.find((b) => b.type === "qr");
    expect(qrBlock).toEqual({
      type: "qr",
      payload: "upi://pay?pa=semart@upi&pn=Semart&am=347.00&cu=INR",
      size: 6,
    });
    expect(model.blocks[model.blocks.length - 2]).toEqual({ type: "feed", lines: 3 });
    expect(model.blocks[model.blocks.length - 1]).toEqual({ type: "cut", mode: "partial" });
  });

  it("produces 58mm (32 col) model and supports UPI + Credit split without cash drawer flag", () => {
    const model = buildReceiptModel({
      ...sampleInput,
      paperWidth: "58mm",
      payments: [
        { method: "UPI", amount: 20000, reference: "UPI-998877" },
        { method: "CREDIT", amount: 14700 },
      ],
    });

    expect(model.paperWidth).toBe("58mm");
    expect(model.columns).toBe(32);
    expect(model.meta.hasCashPayment).toBe(false);

    const rows = model.blocks.filter((b) => b.type === "row");
    const texts = model.blocks.filter((b) => b.type === "text");
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "UPI:" && r.cols[1] === "₹200.00")).toBe(true);
    expect(texts.some((t) => t.type === "text" && t.text === "UPI Ref: UPI-998877")).toBe(true);
    expect(rows.some((r) => r.type === "row" && r.cols[0] === "Credit (Khata):" && r.cols[1] === "₹147.00")).toBe(true);

    const html = renderHtml(model);
    expect(html).toContain("size: 58mm auto");
    expect(html).toContain("0.375 kg");
    expect(html).toContain("Khata Balance:");
  });
});
