/**
 * Pure, framework-free receipt block model builder.
 * Single source of truth consumed by:
 * - Electron main process (ESC/POS, GDI, HTML) via CommonJS require
 * - Next.js web / browser fallback via lib/pos/receiptModel.ts re-export
 */

const PAPER_COLS = {
  "58mm": 32,
  "80mm": 48,
};

/**
 * Formats an integer amount in paise to a rupee string (e.g. 12050 -> "120.50").
 * @param {number|null|undefined} paise
 * @param {number} [decimals=2]
 * @returns {string}
 */
function formatPaise(paise, decimals = 2) {
  const num = Number(paise);
  if (!Number.isFinite(num)) return (0).toFixed(decimals);
  return (num / 100).toFixed(decimals);
}

/**
 * Formats a milli-unit quantity integer (e.g. 375 -> "0.375", 2000 -> "2", 1500 -> "1.5").
 * @param {number|null|undefined} qtyMilli
 * @returns {string}
 */
function formatMilliQty(qtyMilli) {
  const num = Number(qtyMilli);
  if (!Number.isFinite(num) || num < 0) return "0";
  const rounded = Math.round(num);
  if (rounded % 1000 === 0) {
    return String(rounded / 1000);
  }
  return (rounded / 1000).toFixed(3).replace(/\.?0+$/, "");
}

/**
 * Formats a quantity + UOM label for receipt display.
 * Supports both milli-unit (`qtyMilli` + `uom`) and legacy (`quantity` + `unit`).
 * @param {object} item
 * @returns {string}
 */
function formatItemQtyLabel(item) {
  const uom = item?.uom ? String(item.uom).trim() : "";
  const unit = item?.unit ? String(item.unit).trim() : "";

  if (item?.qtyMilli !== undefined && item?.qtyMilli !== null && Number.isFinite(Number(item.qtyMilli))) {
    const qtyStr = formatMilliQty(Number(item.qtyMilli));
    const label = uom || unit;
    return label ? `${qtyStr} ${label}` : qtyStr;
  }

  const rawQty = Number(item?.quantity);
  const qty = Number.isFinite(rawQty) && rawQty >= 0 ? rawQty : 1;
  const qtyStr = Number.isInteger(qty) ? String(qty) : qty.toFixed(3).replace(/\.?0+$/, "");
  return uom ? `${qtyStr} ${uom}` : qtyStr;
}

/**
 * Formats an ISO date string or Date in Asia/Kolkata timezone.
 * @param {string|Date|undefined|null} createdAt
 * @returns {string}
 */
function formatReceiptDate(createdAt) {
  const d = createdAt ? new Date(createdAt) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  }
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Builds a neutral, renderer-agnostic receipt block model.
 * @param {object} input
 * @returns {{
 *   orderNumber: string,
 *   paperWidth: "58mm" | "80mm",
 *   columns: number,
 *   meta: { hasCashPayment: boolean },
 *   blocks: Array<object>
 * }}
 */
function buildReceiptModel(input) {
  const raw = input && typeof input === "object" ? input : {};
  const paperWidth = raw.paperWidth === "58mm" ? "58mm" : "80mm";
  const columns = PAPER_COLS[paperWidth];

  const orderNumber = String(raw.orderNumber || raw.billNo || "POS");
  const channel = raw.channel ? String(raw.channel) : "POS";
  const storeName = String(raw.storeName || "Semart Supermarket").trim();
  const storeAddress = raw.storeAddress ? String(raw.storeAddress).trim() : "";
  const storePhone = raw.storePhone ? String(raw.storePhone).trim() : "";
  const fssai = raw.fssai || raw.fssaiNo ? String(raw.fssai || raw.fssaiNo).trim() : "";

  /** @type {Array<object>} */
  const blocks = [];

  if (raw.report && Array.isArray(raw.report.rows)) {
    blocks.push({ type: "text", text: String(raw.report.title), align: "center", bold: true, size: "double" });
    blocks.push({ type: "text", text: storeName, align: "center" }, { type: "divider" });
    for (const row of raw.report.rows.slice(0, 100)) {
      if (!Array.isArray(row) || row.length !== 2) continue;
      blocks.push({ type: "row", cols: row.map(String), widths: [0.58, 0.42], align: ["left", "right"] });
    }
    blocks.push({ type: "feed", lines: 3 }, { type: "cut", mode: "partial" });
    return { orderNumber, columns, paperWidth, meta: { hasCashPayment: false }, blocks };
  }

  // 1. Store Header
  blocks.push({
    type: "text",
    text: storeName,
    align: "center",
    bold: true,
    size: "double",
  });
  if (storeAddress) {
    blocks.push({
      type: "text",
      text: storeAddress,
      align: "center",
      bold: false,
      size: "normal",
    });
  }
  if (storePhone) {
    blocks.push({
      type: "text",
      text: `Ph: ${storePhone}`,
      align: "center",
      bold: false,
      size: "normal",
    });
  }
  if (fssai) {
    blocks.push({
      type: "text",
      text: `FSSAI: ${fssai}`,
      align: "center",
      bold: false,
      size: "normal",
    });
  }

  blocks.push({ type: "divider" });

  // 2. Bill / Cashier / Customer Metadata
  blocks.push({
    type: "row",
    cols: [`BILL: ${orderNumber}`, `[${channel}]`],
    align: ["left", "right"],
    bold: true,
  });
  blocks.push({
    type: "text",
    text: formatReceiptDate(raw.createdAt),
    align: "left",
    bold: false,
    size: "normal",
  });
  if (raw.cashierName) {
    blocks.push({
      type: "text",
      text: `Cashier: ${String(raw.cashierName)}`,
      align: "left",
      bold: false,
      size: "normal",
    });
  }
  if (raw.customerName && String(raw.customerName).trim() !== "Walk-in Customer") {
    const phoneSuffix = raw.customerPhone ? ` (${String(raw.customerPhone)})` : "";
    blocks.push({
      type: "text",
      text: `Customer: ${String(raw.customerName).trim()}${phoneSuffix}`,
      align: "left",
      bold: false,
      size: "normal",
    });
  } else if (raw.customerPhone) {
    blocks.push({
      type: "text",
      text: `Phone: ${String(raw.customerPhone)}`,
      align: "left",
      bold: false,
      size: "normal",
    });
  }

  blocks.push({ type: "divider" });

  // 3. Items Table
  blocks.push({
    type: "row",
    cols: ["ITEM / QTY", "RATE", "AMT"],
    widths: [0.44, 0.26, 0.3],
    align: ["left", "right", "right"],
    bold: true,
  });
  blocks.push({ type: "divider" });

  const items = Array.isArray(raw.items) ? raw.items : [];
  for (const item of items) {
    const itemName = String(item?.name || "Item");
    const qtyLabel = formatItemQtyLabel(item);
    const ratePaise = item?.rate !== undefined ? item.rate : item?.price;
    const amtPaise = item?.amount !== undefined ? item.amount : item?.total;

    blocks.push({
      type: "text",
      text: itemName,
      align: "left",
      bold: false,
      size: "normal",
    });
    blocks.push({
      type: "row",
      cols: [qtyLabel, `₹${formatPaise(ratePaise, 2)}`, `₹${formatPaise(amtPaise, 2)}`],
      widths: [0.44, 0.26, 0.3],
      align: ["left", "right", "right"],
      bold: false,
    });
  }

  blocks.push({ type: "divider" });

  // 4. Totals, Savings, Discounts, Round-off
  blocks.push({
    type: "row",
    cols: ["Subtotal:", `₹${formatPaise(raw.subtotal, 2)}`],
    align: ["left", "right"],
    bold: false,
  });

  const mrpSavings = Number(raw.mrpSavings || 0);
  if (Number.isFinite(mrpSavings) && mrpSavings > 0) {
    blocks.push({
      type: "row",
      cols: ["MRP Savings:", `-₹${formatPaise(mrpSavings, 2)}`],
      align: ["left", "right"],
      bold: false,
    });
  }

  const discount = Number(raw.discount || 0);
  if (Number.isFinite(discount) && discount > 0) {
    blocks.push({
      type: "row",
      cols: ["Discount:", `-₹${formatPaise(discount, 2)}`],
      align: ["left", "right"],
      bold: false,
    });
  }

  const roundOff = Number(raw.roundOff || 0);
  if (Number.isFinite(roundOff) && roundOff !== 0) {
    const sign = roundOff > 0 ? "+" : "-";
    blocks.push({
      type: "row",
      cols: ["Round Off:", `${sign}₹${formatPaise(Math.abs(roundOff), 2)}`],
      align: ["left", "right"],
      bold: false,
    });
  }

  blocks.push({
    type: "row",
    cols: ["NET TOTAL:", `₹${formatPaise(raw.total, 2)}`],
    align: ["left", "right"],
    bold: true,
    size: "tall",
  });

  blocks.push({ type: "divider" });

  // 5. Payment Breakup
  let hasCashPayment = false;
  const payments = Array.isArray(raw.payments) ? raw.payments : [];

  if (payments.length > 0) {
    for (const p of payments) {
      const method = String(p?.method || "CASH").toUpperCase();
      const amount = Number(p?.amount || 0);
      if (method === "CASH") {
        hasCashPayment = true;
        blocks.push({
          type: "row",
          cols: ["Cash:", `₹${formatPaise(amount, 2)}`],
          align: ["left", "right"],
          bold: true,
        });
        if (p?.tendered !== undefined && p?.tendered !== null) {
          blocks.push({
            type: "row",
            cols: ["Cash Received:", `₹${formatPaise(p.tendered, 2)}`],
            align: ["left", "right"],
            bold: false,
          });
        }
        if (p?.changeDue !== undefined && p?.changeDue !== null && Number(p.changeDue) > 0) {
          blocks.push({
            type: "row",
            cols: ["Change Due:", `₹${formatPaise(p.changeDue, 2)}`],
            align: ["left", "right"],
            bold: true,
          });
        }
      } else if (method === "UPI") {
        blocks.push({
          type: "row",
          cols: ["UPI:", `₹${formatPaise(amount, 2)}`],
          align: ["left", "right"],
          bold: true,
        });
        if (p?.reference) {
          blocks.push({
            type: "text",
            text: `UPI Ref: ${String(p.reference)}`,
            align: "left",
            bold: false,
            size: "normal",
          });
        }
      } else if (method === "CREDIT" || method === "KHATA") {
        blocks.push({
          type: "row",
          cols: ["Credit (Khata):", `₹${formatPaise(amount, 2)}`],
          align: ["left", "right"],
          bold: true,
        });
      } else {
        blocks.push({
          type: "row",
          cols: [`${method}:`, `₹${formatPaise(amount, 2)}`],
          align: ["left", "right"],
          bold: true,
        });
        if (p?.reference) {
          blocks.push({
            type: "text",
            text: `Ref: ${String(p.reference)}`,
            align: "left",
            bold: false,
            size: "normal",
          });
        }
      }
    }
  } else {
    const method = String(raw.paymentMethod || "CASH").toUpperCase();
    if (method === "CASH") {
      hasCashPayment = true;
    }
    blocks.push({
      type: "row",
      cols: ["Payment Method:", method],
      align: ["left", "right"],
      bold: true,
    });
    if (method === "CASH" && raw.tendered !== undefined && raw.tendered !== null) {
      blocks.push({
        type: "row",
        cols: ["Cash Received:", `₹${formatPaise(raw.tendered, 2)}`],
        align: ["left", "right"],
        bold: false,
      });
      blocks.push({
        type: "row",
        cols: ["Change Due:", `₹${formatPaise(raw.changeDue || 0, 2)}`],
        align: ["left", "right"],
        bold: true,
      });
    }
    if (raw.reference) {
      blocks.push({
        type: "text",
        text: `Ref: ${String(raw.reference)}`,
        align: "left",
        bold: false,
        size: "normal",
      });
    }
  }

  // 6. Khata Balance & Loyalty Tokens
  if (raw.khataBalance !== undefined && raw.khataBalance !== null && Number.isFinite(Number(raw.khataBalance))) {
    blocks.push({
      type: "row",
      cols: ["Khata Balance:", `₹${formatPaise(raw.khataBalance, 2)}`],
      align: ["left", "right"],
      bold: true,
    });
  }

  const loyaltyTokens = Number(raw.loyaltyTokensEarned || 0);
  if (Number.isFinite(loyaltyTokens) && loyaltyTokens > 0) {
    blocks.push({
      type: "row",
      cols: ["Loyalty Tokens Earned:", `+${Math.floor(loyaltyTokens)}`],
      align: ["left", "right"],
      bold: false,
    });
  }

  // 7. Optional UPI QR & Barcode
  if (raw.upiQrPayload) {
    blocks.push({ type: "divider" });
    blocks.push({
      type: "text",
      text: "Scan to Pay via UPI",
      align: "center",
      bold: true,
      size: "normal",
    });
    blocks.push({
      type: "qr",
      payload: String(raw.upiQrPayload),
      size: 6,
    });
  }

  if (raw.barcode) {
    blocks.push({
      type: "barcode",
      payload: String(raw.barcode),
      symbology: "CODE128",
    });
  }

  // 8. Footer
  blocks.push({ type: "divider" });
  const footerLines =
    Array.isArray(raw.footerLines) && raw.footerLines.length > 0
      ? raw.footerLines.map((l) => String(l))
      : ["*** THANK YOU ***", "Please Visit Again!"];

  footerLines.forEach((line, idx) => {
    blocks.push({
      type: "text",
      text: line,
      align: "center",
      bold: idx === 0,
      size: "normal",
    });
  });

  blocks.push({ type: "feed", lines: 3 });
  blocks.push({ type: "cut", mode: "partial" });

  return {
    orderNumber,
    paperWidth,
    columns,
    meta: {
      hasCashPayment,
    },
    blocks,
  };
}

module.exports = {
  PAPER_COLS,
  formatPaise,
  formatMilliQty,
  formatItemQtyLabel,
  formatReceiptDate,
  buildReceiptModel,
};
