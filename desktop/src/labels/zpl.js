/**
 * ZPL (Zebra) raw label command encoder (203 dpi = 8 dots/mm).
 * Supports 38x25mm (304x200 dots) and 50x25mm (400x200 dots).
 */

const { transliterateRupee, formatPaiseRs } = require("./tspl");

function isEan13Numeric(code) {
  return /^\d{13}$/.test(String(code || "").trim());
}

/**
 * Encodes label items into ZPL II commands.
 * @param {Array<{name:string, mrpPaise:number, pricePaise:number, barcode:string, qty?:number, packDate?:string}>} items
 * @param {{ template?: "38x25" | "50x25" }} [options]
 * @returns {string}
 */
function encodeZplLabels(items, options = {}) {
  const template = options.template === "50x25" ? "50x25" : "38x25";
  const widthDots = template === "50x25" ? 400 : 304;
  const heightDots = 200;
  const maxNameLen = template === "50x25" ? 28 : 22;

  const chunks = [];

  for (const item of items || []) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(item.qty) || 1)));
    const name = transliterateRupee(item.name).slice(0, maxNameLen);
    const barcode = transliterateRupee(item.barcode);
    const mrpStr = `MRP ${formatPaiseRs(item.mrpPaise)}`;
    const priceStr = `Our ${formatPaiseRs(item.pricePaise)}`;
    const packDate = item.packDate ? transliterateRupee(item.packDate) : "";

    const lines = [
      "^XA",
      `^PW${widthDots}`,
      `^LL${heightDots}`,
      `^FO16,12^A0N,22,22^FD${name}^FS`,
      `^FO16,40^A0N,18,18^FD${mrpStr}  ${priceStr}^FS`,
    ];

    if (packDate) {
      lines.push(`^FO16,62^A0N,16,16^FDPk: ${packDate}^FS`);
    }

    const barcodeY = packDate ? 84 : 70;
    if (isEan13Numeric(barcode)) {
      lines.push(`^FO16,${barcodeY}^BY2^BEN,60,Y,N^FD${barcode}^FS`);
    } else {
      lines.push(`^FO16,${barcodeY}^BY2^BCN,60,Y,N,N^FD${barcode}^FS`);
    }

    lines.push(`^PQ${qty}`);
    lines.push("^XZ");
    chunks.push(lines.join("\n"));
  }

  return chunks.join("\n") + (chunks.length ? "\n" : "");
}

module.exports = {
  encodeZplLabels,
};
