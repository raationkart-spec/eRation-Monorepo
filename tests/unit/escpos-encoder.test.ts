import { describe, it, expect } from "vitest";
import { buildReceiptModel } from "@/lib/pos/receiptModel";

const {
  CMD,
  encodeReceipt,
  encodeDrawerKick,
  transliterateText,
} = require("../../desktop/src/escpos/encoder");

describe("ESC/POS Binary Encoder (P2-C1)", () => {
  it("transliterates INR rupee symbol ₹ to Rs. for CP437/PC858 thermal fonts", () => {
    expect(transliterateText("Total ₹500.00 — Paid")).toBe("Total Rs.500.00 - Paid");
  });

  it("emits init, bold, QR header (Model 2, size, level M), partial cut, and drawer kick on cash", () => {
    const model = buildReceiptModel({
      orderNumber: "POS-101",
      storeName: "Semart",
      items: [{ name: "Sugar", qtyMilli: 1000, uom: "kg", rate: 4500, amount: 4500 }],
      subtotal: 4500,
      total: 4500,
      payments: [{ method: "CASH", amount: 4500, tendered: 5000, changeDue: 500 }],
      upiQrPayload: "upi://pay?pa=semart@upi",
      barcode: "POS-101",
    });

    const buf = encodeReceipt(model);

    // Init ESC @
    expect(buf.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    // Bold ON sequence ESC E 1
    expect(buf.includes(CMD.BOLD_ON)).toBe(true);
    // QR Model 2 header: GS ( k 4 0 1 A 2 0
    expect(buf.includes(Buffer.from([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]))).toBe(true);
    // QR Error Level M: GS ( k 3 0 1 E 1
    expect(buf.includes(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]))).toBe(true);
    // CODE128 header: GS k 73
    expect(buf.includes(Buffer.from([0x1d, 0x6b, 0x49]))).toBe(true);
    // Partial cut: GS V 66 0
    expect(buf.includes(Buffer.from([0x1d, 0x56, 66, 0]))).toBe(true);
    // Drawer kick: ESC p 0 25 250
    expect(buf.includes(Buffer.from([0x1b, 0x70, 0x00, 25, 250]))).toBe(true);
    // Transliterated Rs. present, raw UTF-8 ₹ absent
    expect(buf.toString("ascii")).toContain("Rs.45.00");
  });

  it("omits drawer kick when payment is UPI-only", () => {
    const model = buildReceiptModel({
      orderNumber: "POS-102",
      storeName: "Semart",
      items: [{ name: "Milk", qtyMilli: 1000, uom: "pcs", rate: 3000, amount: 3000 }],
      subtotal: 3000,
      total: 3000,
      payments: [{ method: "UPI", amount: 3000 }],
    });

    const buf = encodeReceipt(model);
    expect(buf.includes(encodeDrawerKick())).toBe(false);
    expect(buf.includes(CMD.CUT_PARTIAL)).toBe(true);
  });
});
