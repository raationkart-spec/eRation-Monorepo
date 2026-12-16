import type { ReceiptData, ReceiptItem } from "@/lib/types";

export interface FormatReceiptOptions {
  order: any;
  payment?: any;
  cashierName?: string | null;
  tendered?: number;
  changeDue?: number;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
}

/**
 * Escapes characters with special meaning in HTML to prevent XSS / markup injection.
 */
export function escapeHtml(str: string | null | undefined): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function formatReceipt(options: FormatReceiptOptions): ReceiptData {
  const {
    order,
    payment,
    cashierName,
    tendered,
    changeDue,
    storeName = "QuickCart Supermarket",
    storeAddress = "Station Feeder Road, Siliguri, West Bengal - 734001",
    storePhone = "+91 98765 43210",
  } = options;

  const items: ReceiptItem[] = (order.items || []).map((item: any) => ({
    name: item.name,
    unit: item.unit,
    quantity: item.quantity,
    price: item.price,
    total: item.subtotal || item.price * item.quantity,
  }));

  const activePayment = payment || (order.payments && order.payments[0]);
  const activeMethod = activePayment?.method || order.paymentMethod || "CASH";
  const amountPaid = activePayment?.amount ?? order.total;

  const resolvedCashier =
    cashierName ||
    activePayment?.recordedBy?.name ||
    order.user?.name ||
    "Cashier Counter 1";

  const resolvedTendered =
    tendered !== undefined
      ? tendered
      : activePayment?.tenderedAmount !== undefined && activePayment?.tenderedAmount !== null
      ? activePayment.tenderedAmount
      : amountPaid;

  const resolvedChange =
    changeDue !== undefined
      ? changeDue
      : activePayment?.changeAmount !== undefined && activePayment?.changeAmount !== null
      ? activePayment.changeAmount
      : Math.max(0, resolvedTendered - amountPaid);

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    channel: order.channel || "POS",
    storeName,
    storeAddress,
    storePhone,
    cashierName: resolvedCashier,
    customerName: order.customerName || "Walk-in Customer",
    customerPhone: order.customerPhone || undefined,
    createdAt:
      order.createdAt instanceof Date
        ? order.createdAt.toISOString()
        : String(order.createdAt || new Date().toISOString()),
    items,
    subtotal: order.subtotal,
    discount: order.discount || 0,
    total: order.total,
    paymentMethod: activeMethod,
    amountPaid,
    tendered: resolvedTendered,
    changeDue: resolvedChange,
    reference: activePayment?.reference || null,
  };
}

function formatPaise(paise: number | undefined | null, decimals = 2): string {
  const num = Number(paise);
  if (!Number.isFinite(num)) return (0).toFixed(decimals);
  return (num / 100).toFixed(decimals);
}

/**
 * Generates secure, injection-safe HTML representation for 80mm or 58mm thermal receipts.
 * Strictly escapes all dynamic strings and sanitizes numbers before interpolating.
 */
export function generateThermalReceiptHtml(
  receipt: ReceiptData,
  paperWidth: "58mm" | "80mm" = "80mm"
): string {
  const safePaperWidth = paperWidth === "58mm" ? "58mm" : "80mm";
  const is58 = safePaperWidth === "58mm";
  const bodyWidth = is58 ? "54mm" : "76mm";
  const fontSize = is58 ? "10px" : "11px";

  const itemsHtml = (receipt.items || [])
    .map(
      (item) => `
    <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:${fontSize};">
      <span style="width:48%; text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${escapeHtml(
        item.name
      )}</span>
      <span style="width:16%; text-align:center;">${escapeHtml(String(item.quantity ?? 1))}</span>
      <span style="width:16%; text-align:right;">₹${formatPaise(item.price, 0)}</span>
      <span style="width:20%; text-align:right; font-weight:bold;">₹${formatPaise(item.total, 0)}</span>
    </div>`
    )
    .join("");

  const dateStr = new Date(receipt.createdAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Receipt - ${escapeHtml(receipt.orderNumber)}</title>
  <style>
    @page {
      size: ${safePaperWidth} auto;
      margin: 0;
    }
    body {
      margin: 0;
      padding: 6px;
      font-family: 'Courier New', Courier, monospace;
      font-size: ${fontSize};
      color: #000;
      background: #fff;
      width: ${bodyWidth};
    }
    .text-center { text-align: center; }
    .divider { border-top: 1px dashed #000; margin: 6px 0; }
    .bold { font-weight: bold; }
    .flex-between { display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="text-center">
    <h2 style="margin:0; font-size:14px; text-transform:uppercase;">${escapeHtml(receipt.storeName)}</h2>
    <div style="font-size:10px;">${escapeHtml(receipt.storeAddress)}</div>
    ${receipt.storePhone ? `<div style="font-size:10px;">Ph: ${escapeHtml(receipt.storePhone)}</div>` : ""}
  </div>

  <div class="divider"></div>

  <div class="flex-between">
    <span class="bold">ORDER: ${escapeHtml(receipt.orderNumber)}</span>
    <span>[${escapeHtml(receipt.channel)}]</span>
  </div>
  <div style="font-size:10px; color:#333;">${escapeHtml(dateStr)}</div>
  ${receipt.cashierName ? `<div style="font-size:10px;">Cashier: ${escapeHtml(receipt.cashierName)}</div>` : ""}
  ${
    receipt.customerName && receipt.customerName !== "Walk-in Customer"
      ? `<div style="font-size:10px;">Customer: ${escapeHtml(receipt.customerName)}</div>`
      : ""
  }

  <div class="divider"></div>

  <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:10px; margin-bottom:4px;">
    <span style="width:48%;">ITEM</span>
    <span style="width:16%; text-align:center;">QTY</span>
    <span style="width:16%; text-align:right;">RATE</span>
    <span style="width:20%; text-align:right;">AMT</span>
  </div>
  <div class="divider"></div>

  ${itemsHtml}

  <div class="divider"></div>

  <div class="flex-between"><span>Subtotal:</span><span>₹${formatPaise(receipt.subtotal, 2)}</span></div>
  ${
    (receipt.discount || 0) > 0
      ? `<div class="flex-between"><span>Discount:</span><span>-₹${formatPaise(receipt.discount, 2)}</span></div>`
      : ""
  }
  <div class="flex-between bold" style="font-size:13px; border-top:1px solid #000; border-bottom:1px solid #000; padding:3px 0; margin:4px 0;">
    <span>NET TOTAL:</span><span>₹${formatPaise(receipt.total, 2)}</span>
  </div>

  <div class="flex-between"><span>Payment Method:</span><span class="bold">${escapeHtml(
    receipt.paymentMethod
  )}</span></div>
  ${
    receipt.paymentMethod === "CASH" && receipt.tendered !== undefined
      ? `<div class="flex-between"><span>Tendered:</span><span>₹${formatPaise(receipt.tendered, 2)}</span></div>
         <div class="flex-between bold"><span>Change Due:</span><span>₹${formatPaise(
           receipt.changeDue || 0,
           2
         )}</span></div>`
      : ""
  }
  ${receipt.reference ? `<div style="font-size:10px;">Ref: ${escapeHtml(receipt.reference)}</div>` : ""}

  <div class="divider"></div>
  <div class="text-center" style="font-size:10px; margin-top:8px;">
    <div class="bold">*** THANK YOU ***</div>
    <div>Please Visit Again!</div>
  </div>
  <div style="height: 25px;"></div>
</body>
</html>`;
}

export interface OnlineOrderSlipData {
  orderNumber: string;
  channel: string;
  customerName: string;
  customerPhone: string;
  addressLine: string;
  paymentMethod: string;
  total: number;
  subtotal: number;
  deliveryFee?: number;
  platformFee?: number;
  discount?: number;
  tokenDiscount?: number;
  notes?: string | null;
  createdAt: string;
  items: Array<{
    name: string;
    unit: string;
    quantity: number;
    price: number;
    subtotal: number;
    itemCode?: string | null;
  }>;
}

/**
 * Generates an XSS-safe 80mm / 58mm thermal packing & order slip tuned for RETSOL RTP-81 (80mm).
 * Printed only after an Admin/Manager verifies item availability and clicks Accept & Print.
 */
export function generateOnlineOrderSlipHtml(
  order: OnlineOrderSlipData,
  paperWidth: "58mm" | "80mm" = "80mm",
  storeName = "QuickCart Supermarket"
): string {
  const safePaperWidth = paperWidth === "58mm" ? "58mm" : "80mm";
  const bodyWidth = safePaperWidth === "58mm" ? "52mm" : "72mm";
  const fontSize = safePaperWidth === "58mm" ? "11px" : "12px";

  const itemsHtml = (order.items || [])
    .map(
      (item) => `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px; font-size:${fontSize};">
        <div style="width:68%; padding-right:4px;">
          <div>[ ] <strong>${escapeHtml(item.name)}</strong></div>
          <div style="font-size:10px; color:#222;">${escapeHtml(item.unit)}${item.itemCode ? ` • #${escapeHtml(item.itemCode)}` : ""}</div>
        </div>
        <div style="width:12%; text-align:center; font-weight:bold;">x${Number(item.quantity) || 0}</div>
        <div style="width:20%; text-align:right;">₹${formatPaise(item.subtotal)}</div>
      </div>`
    )
    .join("");

  const dateStr = new Date(order.createdAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Order Slip ${escapeHtml(order.orderNumber)}</title>
    <style>
      @page { margin: 0; size: ${safePaperWidth} auto; }
      body {
        font-family: 'Courier New', Courier, monospace;
        width: ${bodyWidth};
        margin: 0 auto;
        padding: 4px 2px 24px 2px;
        color: #000;
        background: #fff;
        font-size: ${fontSize};
        line-height: 1.3;
      }
      .hr { border-top: 1px dashed #000; margin: 6px 0; }
      .box { border: 1.5px solid #000; padding: 5px; margin: 6px 0; text-align: center; }
    </style>
  </head>
  <body>
    <div style="text-align:center;">
      <div style="font-size:15px; font-weight:bold;">${escapeHtml(storeName)}</div>
      <div style="font-size:12px; font-weight:bold; letter-spacing:0.5px;">ONLINE ORDER PACKING SLIP</div>
      <div style="font-size:11px;">Order: <strong>${escapeHtml(order.orderNumber)}</strong></div>
      <div style="font-size:10px;">${escapeHtml(dateStr)} IST</div>
    </div>
    <div class="hr"></div>
    <div style="font-size:11px;">
      <div><strong>Customer:</strong> ${escapeHtml(order.customerName)}</div>
      <div><strong>Phone:</strong> ${escapeHtml(order.customerPhone)}</div>
      <div><strong>Address:</strong> ${escapeHtml(order.addressLine)}</div>
      ${order.notes ? `<div><strong>Notes:</strong> ${escapeHtml(order.notes)}</div>` : ""}
    </div>
    <div class="hr"></div>
    <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:11px; margin-bottom:4px;">
      <span style="width:68%;">Item</span>
      <span style="width:12%; text-align:center;">Qty</span>
      <span style="width:20%; text-align:right;">Amt</span>
    </div>
    ${itemsHtml}
    <div class="hr"></div>
    <div style="display:flex; justify-content:space-between; font-size:11px;">
      <span>Subtotal:</span><span>₹${formatPaise(order.subtotal)}</span>
    </div>
    ${
      order.deliveryFee
        ? `<div style="display:flex; justify-content:space-between; font-size:11px;"><span>Delivery:</span><span>₹${formatPaise(order.deliveryFee)}</span></div>`
        : ""
    }
    ${
      order.platformFee
        ? `<div style="display:flex; justify-content:space-between; font-size:11px;"><span>Platform Fee:</span><span>₹${formatPaise(order.platformFee)}</span></div>`
        : ""
    }
    ${
      (order.discount || 0) + (order.tokenDiscount || 0) > 0
        ? `<div style="display:flex; justify-content:space-between; font-size:11px;"><span>Discount:</span><span>-₹${formatPaise((order.discount || 0) + (order.tokenDiscount || 0))}</span></div>`
        : ""
    }
    <div class="box">
      <div style="font-size:11px; font-weight:bold;">COLLECT ON DELIVERY (${escapeHtml(order.paymentMethod)})</div>
      <div style="font-size:16px; font-weight:bold;">₹${formatPaise(order.total)}</div>
    </div>
    <div style="text-align:center; font-size:10px; margin-top:8px;">
      Packed &amp; Verified — Thank you!
    </div>
  </body>
</html>`;
}
