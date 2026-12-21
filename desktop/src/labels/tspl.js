/**
 * TSPL (TSC / TVS) raw label command encoder.
 * Supports 38x25mm and 50x25mm thermal barcode labels.
 */

function transliterateRupee(text) {
  return String(text || "")
    .replace(/₹/g, "Rs.")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/"/g, "'")
    .trim();
}

function formatPaiseRs(paise) {
  const n = Number(paise);
  if (!Number.isFinite(n)) return "Rs.0.00";
  const rupees = n / 100;
  return Number.isInteger(rupees) ? `Rs.${rupees}` : `Rs.${rupees.toFixed(2)}`;
}

function isEan13Numeric(code) {
  return /^\d{13}$/.test(String(code || "").trim());
}

/**
 * Encodes one or more label items into TSPL commands.
 * @param {Array<{name:string, mrpPaise:number, pricePaise:number, barcode:string, qty?:number, packDate?:string}>} items
 * @param {{ template?: "38x25" | "50x25", gapMm?: number }} [options]
 * @returns {string}
 */
function encodeTsplLabels(items, options = {}) {
  const template = options.template === "50x25" ? "50x25" : "38x25";
  const widthMm = template === "50x25" ? 50 : 38;
  const heightMm = 25;
  const gapMm = Number.isFinite(Number(options.gapMm)) ? Number(options.gapMm) : 2;
  const maxNameLen = template === "50x25" ? 28 : 22;

  const chunks = [];

  for (const item of items || []) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(item.qty) || 1)));
    const name = transliterateRupee(item.name).slice(0, maxNameLen);
    const barcode = transliterateRupee(item.barcode);
    const mrpStr = `MRP ${formatPaiseRs(item.mrpPaise)}`;
    const priceStr = `Our ${formatPaiseRs(item.pricePaise)}`;
    const packDate = item.packDate ? transliterateRupee(item.packDate) : "";
    const sym = isEan13Numeric(barcode) ? "EAN13" : "128";

    const lines = [
      `SIZE ${widthMm} mm,${heightMm} mm`,
      `GAP ${gapMm} mm,0 mm`,
      `DIRECTION 1`,
      `CLS`,
      `TEXT 16,12,"2",0,1,1,"${name}"`,
      `TEXT 16,42,"1",0,1,1,"${mrpStr}  ${priceStr}"`,
    ];

    if (packDate) {
      lines.push(`TEXT 16,64,"1",0,1,1,"Pk: ${packDate}"`);
    }

    const barcodeY = packDate ? 88 : 74;
    lines.push(`BARCODE 16,${barcodeY},"${sym}",64,1,0,2,2,"${barcode}"`);
    lines.push(`PRINT ${qty},1`);
    chunks.push(lines.join("\r\n"));
  }

  return chunks.join("\r\n") + (chunks.length ? "\r\n" : "");
}

module.exports = {
  transliterateRupee,
  formatPaiseRs,
  encodeTsplLabels,
};
