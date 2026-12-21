const assert = require("node:assert/strict");
const { buildReceiptModel } = require("../receipt/receiptModel");
const { encodeReceipt, encodeDrawerKick, CMD } = require("./encoder");
const { sanitizeSettings, resolvePrintMode } = require("../validation");

// 1. Encoder byte sequences
const cashModel = buildReceiptModel({
  orderNumber: "DESK-01",
  paperWidth: "80mm",
  storeName: "Semart",
  items: [{ name: "Rice", qtyMilli: 500, uom: "kg", rate: 6000, amount: 3000 }],
  subtotal: 3000,
  total: 3000,
  payments: [{ method: "CASH", amount: 3000, tendered: 5000, changeDue: 2000 }],
  upiQrPayload: "upi://pay?pa=semart@upi",
});

const cashBuf = encodeReceipt(cashModel);
assert.ok(cashBuf.includes(CMD.CUT_PARTIAL), "Should include partial cut GS V 66 0");
assert.ok(cashBuf.includes(encodeDrawerKick()), "Should include drawer kick ESC p 0 25 250 on cash");
assert.ok(cashBuf.toString("ascii").includes("0.5 kg"), "Should render loose milli-qty");
assert.ok(cashBuf.toString("ascii").includes("Rs.30.00"), "Should transliterate ₹ to Rs.");

// 2. Non-cash omits drawer kick
const upiModel = buildReceiptModel({
  orderNumber: "DESK-02",
  paperWidth: "58mm",
  storeName: "Semart",
  items: [{ name: "Milk", qtyMilli: 1000, uom: "pcs", rate: 3000, amount: 3000 }],
  subtotal: 3000,
  total: 3000,
  payments: [{ method: "UPI", amount: 3000 }],
});
const upiBuf = encodeReceipt(upiModel);
assert.ok(!upiBuf.includes(encodeDrawerKick()), "Should NOT kick drawer on UPI-only payment");

// 3. Settings & printMode resolution
assert.equal(resolvePrintMode({}, "RETSOL RTP-81"), "escpos");
assert.equal(resolvePrintMode({ printMode: "gdi" }, "RETSOL RTP-81"), "gdi");
assert.equal(sanitizeSettings({ printMode: "escpos" }).valid, true);
assert.equal(sanitizeSettings({ printMode: "invalid" }).valid, false);

console.log("Desktop ESC/POS & validation tests passed.");
