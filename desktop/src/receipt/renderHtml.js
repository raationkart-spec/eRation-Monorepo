/**
 * Renders a neutral receipt block model into XSS-safe 58mm or 80mm thermal HTML.
 * Shared by Electron HTML fallback and Next.js browser fallback.
 */

/**
 * Escapes characters with special meaning in HTML to prevent XSS / markup injection.
 * @param {string|null|undefined} str
 * @returns {string}
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Renders a receipt model produced by `buildReceiptModel` into a complete HTML document.
 * @param {{ orderNumber?: string, paperWidth?: "58mm" | "80mm", blocks?: Array<object> }} model
 * @returns {string}
 */
function renderHtml(model, symbols = {}) {
  const safePaperWidth = model?.paperWidth === "58mm" ? "58mm" : "80mm";
  const is58 = safePaperWidth === "58mm";
  const bodyWidth = is58 ? "54mm" : "76mm";
  const fontSize = is58 ? "10px" : "11px";
  const blocks = Array.isArray(model?.blocks) ? model.blocks : [];

  const bodyParts = blocks.map((block) => {
    if (!block || typeof block !== "object") return "";
    switch (block.type) {
      case "text": {
        const align = block.align === "center" ? "center" : block.align === "right" ? "right" : "left";
        const weight = block.bold ? "bold" : "normal";
        const sizeStyle =
          block.size === "double"
            ? "font-size:14px; text-transform:uppercase;"
            : block.size === "tall"
            ? "font-size:13px;"
            : "";
        return `<div style="text-align:${align}; font-weight:${weight}; ${sizeStyle} margin-bottom:2px; word-break:break-word;">${escapeHtml(
          block.text
        )}</div>`;
      }
      case "row": {
        const cols = Array.isArray(block.cols) ? block.cols : [];
        const widths = Array.isArray(block.widths) ? block.widths : [];
        const aligns = Array.isArray(block.align) ? block.align : [];
        const weight = block.bold ? "bold" : "normal";
        const extra =
          block.size === "tall" || block.bold
            ? block.size === "tall"
              ? "font-size:13px; border-top:1px solid #000; border-bottom:1px solid #000; padding:3px 0; margin:4px 0;"
              : ""
            : "";
        if (cols.length === 2) {
          return `<div style="display:flex; justify-content:space-between; font-weight:${weight}; ${extra} margin-bottom:2px;">
            <span>${escapeHtml(cols[0])}</span>
            <span>${escapeHtml(cols[1])}</span>
          </div>`;
        }
        const spans = cols
          .map((col, idx) => {
            const pct = widths[idx] ? `${Math.round(widths[idx] * 100)}%` : `${Math.floor(100 / cols.length)}%`;
            const al = aligns[idx] || (idx === 0 ? "left" : "right");
            return `<span style="width:${pct}; text-align:${al}; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(
              col
            )}</span>`;
          })
          .join("");
        return `<div style="display:flex; justify-content:space-between; font-weight:${weight}; ${extra} margin-bottom:3px;">${spans}</div>`;
      }
      case "divider":
        return `<div class="divider"></div>`;
      case "qr":
        if (/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(symbols[block.payload] || "")) {
          return `<img class="receipt-symbol" width="168" height="168" alt="UPI QR" src="${symbols[block.payload]}">`;
        }
        return `<div style="text-align:center; font-size:10px; border:1px dashed #000; padding:4px; margin:4px 0; word-break:break-all;">[UPI QR] ${escapeHtml(
          block.payload
        )}</div>`;
      case "barcode":
        if (/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(symbols[block.payload] || "")) {
          return `<img class="receipt-symbol" alt="Receipt barcode" src="${symbols[block.payload]}">`;
        }
        return `<div style="text-align:center; font-size:10px; letter-spacing:1px; margin:4px 0;">*${escapeHtml(
          block.payload
        )}*</div>`;
      case "feed": {
        const px = Math.max(8, Number(block.lines || 2) * 8);
        return `<div style="height:${px}px;"></div>`;
      }
      case "cut":
        return "";
      default:
        return "";
    }
  });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Receipt - ${escapeHtml(model?.orderNumber || "POS")}</title>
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
    .receipt-symbol { display: block; max-width: 100%; object-fit: contain; margin: 5px auto; }
  .divider { border-top: 1px dashed #000; margin: 6px 0; }
  </style>
</head>
<body>
${bodyParts.join("\n")}
</body>
</html>`;
}

module.exports = {
  escapeHtml,
  renderHtml,
};
