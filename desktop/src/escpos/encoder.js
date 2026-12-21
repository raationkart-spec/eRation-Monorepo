/**
 * Dependency-free ESC/POS binary encoder for 58mm (32 col) and 80mm (48 col)
 * thermal receipt printers (tested for RETSOL RTP-81).
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD = {
  INIT: Buffer.from([ESC, 0x40]),
  CODEPAGE_CP437: Buffer.from([ESC, 0x74, 0x00]),
  CODEPAGE_PC858: Buffer.from([ESC, 0x74, 0x13]),
  ALIGN_LEFT: Buffer.from([ESC, 0x61, 0x00]),
  ALIGN_CENTER: Buffer.from([ESC, 0x61, 0x01]),
  ALIGN_RIGHT: Buffer.from([ESC, 0x61, 0x02]),
  BOLD_OFF: Buffer.from([ESC, 0x45, 0x00]),
  BOLD_ON: Buffer.from([ESC, 0x45, 0x01]),
  SIZE_NORMAL: Buffer.from([GS, 0x21, 0x00]),
  SIZE_TALL: Buffer.from([GS, 0x21, 0x01]),
  SIZE_WIDE: Buffer.from([GS, 0x21, 0x10]),
  SIZE_DOUBLE: Buffer.from([GS, 0x21, 0x11]),
  CUT_PARTIAL: Buffer.from([GS, 0x56, 66, 0]),
  CUT_FULL: Buffer.from([GS, 0x56, 65, 0]),
  DRAWER_KICK: Buffer.from([ESC, 0x70, 0x00, 25, 250]),
};

/**
 * Transliterates Unicode text (including INR symbol ₹) to CP437/PC858-safe ASCII.
 * @param {string|null|undefined} text
 * @returns {string}
 */
function transliterateText(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/\u20B9/g, "Rs.")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/[^\x20-\x7E]/g, "?");
}

/**
 * Encodes transliterated text as a Buffer.
 * @param {string} text
 * @returns {Buffer}
 */
function encodeText(text) {
  return Buffer.from(transliterateText(text), "ascii");
}

/**
 * Wraps a string into lines of at most `maxCols` characters.
 * @param {string} text
 * @param {number} maxCols
 * @returns {string[]}
 */
function wrapText(text, maxCols) {
  const clean = transliterateText(text);
  const width = Math.max(8, maxCols);
  if (clean.length <= width) return [clean];

  const lines = [];
  let remaining = clean;
  while (remaining.length > width) {
    let breakIdx = remaining.lastIndexOf(" ", width);
    if (breakIdx <= 0) breakIdx = width;
    lines.push(remaining.slice(0, breakIdx).trimEnd());
    remaining = remaining.slice(breakIdx).trimStart();
  }
  if (remaining.length > 0) {
    lines.push(remaining);
  }
  return lines;
}

/**
 * Pads or truncates a string to an exact column width.
 * @param {string} text
 * @param {number} width
 * @param {"left"|"center"|"right"} [align="left"]
 * @returns {string}
 */
function fitCol(text, width, align = "left") {
  const clean = transliterateText(text);
  if (width <= 0) return "";
  if (clean.length > width) {
    return width > 2 ? clean.slice(0, width - 1) + "." : clean.slice(0, width);
  }
  const pad = width - clean.length;
  if (align === "right") return " ".repeat(pad) + clean;
  if (align === "center") {
    const left = Math.floor(pad / 2);
    return " ".repeat(left) + clean + " ".repeat(pad - left);
  }
  return clean + " ".repeat(pad);
}

/**
 * Formats a 2-col or 3-col row into one or more fixed-width lines.
 * @param {object} block
 * @param {number} totalCols
 * @returns {string[]}
 */
function formatRowLines(block, totalCols) {
  const cols = Array.isArray(block.cols) ? block.cols : [];
  if (cols.length === 2) {
    const left = transliterateText(cols[0]);
    const right = transliterateText(cols[1]);
    if (left.length + 1 + right.length <= totalCols) {
      const gap = totalCols - left.length - right.length;
      return [left + " ".repeat(gap) + right];
    }
    const maxLeft = Math.max(4, totalCols - right.length - 1);
    const wrapped = wrapText(left, maxLeft);
    const out = [];
    for (let i = 0; i < wrapped.length - 1; i += 1) {
      out.push(wrapped[i]);
    }
    const lastLeft = wrapped[wrapped.length - 1] || "";
    const gap = Math.max(1, totalCols - lastLeft.length - right.length);
    out.push(lastLeft + " ".repeat(gap) + right);
    return out;
  }

  if (cols.length === 3) {
    const ratios = Array.isArray(block.widths) && block.widths.length === 3 ? block.widths : [0.44, 0.26, 0.3];
    const aligns = Array.isArray(block.align) && block.align.length === 3 ? block.align : ["left", "right", "right"];
    const w0 = Math.max(4, Math.floor(totalCols * ratios[0]));
    const w1 = Math.max(4, Math.floor(totalCols * ratios[1]));
    const w2 = Math.max(4, totalCols - w0 - w1);
    return [
      fitCol(cols[0], w0, aligns[0]) +
        fitCol(cols[1], w1, aligns[1]) +
        fitCol(cols[2], w2, aligns[2]),
    ];
  }

  return [cols.map((c) => transliterateText(c)).join(" ")];
}

/**
 * Encodes an ESC/POS QR code block using GS ( k (Model 2, error level M).
 * @param {string} payload
 * @param {number} [moduleSize=6]
 * @returns {Buffer}
 */
function encodeQrCode(payload, moduleSize = 6) {
  const data = Buffer.from(String(payload || ""), "utf8");
  const size = Math.max(1, Math.min(16, Math.round(Number(moduleSize) || 6)));
  const storeLen = data.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;

  return Buffer.concat([
    CMD.ALIGN_CENTER,
    // Select QR model 2 (49, 65, 50, 0)
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    // Set module size
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, size]),
    // Set error correction level M (49, 69, 49)
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    // Store QR symbol data
    Buffer.from([GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]),
    data,
    // Print QR symbol
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
    Buffer.from([LF]),
    CMD.ALIGN_LEFT,
  ]);
}

/**
 * Encodes a CODE128 barcode using GS k 73.
 * @param {string} payload
 * @returns {Buffer}
 */
function encodeBarcodeCode128(payload) {
  const clean = transliterateText(payload).slice(0, 48);
  if (!clean) return Buffer.alloc(0);
  const data = Buffer.from(clean, "ascii");
  return Buffer.concat([
    CMD.ALIGN_CENTER,
    // HRI below barcode
    Buffer.from([GS, 0x48, 0x02]),
    // Height = 64 dots
    Buffer.from([GS, 0x68, 64]),
    // Module width = 2
    Buffer.from([GS, 0x77, 2]),
    // GS k 73 len { B <data>
    Buffer.from([GS, 0x6b, 0x49, data.length + 2, 0x7b, 0x42]),
    data,
    Buffer.from([LF]),
    CMD.ALIGN_LEFT,
  ]);
}

/**
 * Returns the RJ11 cash drawer kick command (ESC p 0 25 250).
 * @returns {Buffer}
 */
function encodeDrawerKick() {
  return Buffer.from(CMD.DRAWER_KICK);
}

/**
 * Encodes a receipt block model into an ESC/POS Buffer.
 * @param {{ paperWidth?: "58mm"|"80mm", columns?: number, meta?: { hasCashPayment?: boolean }, blocks?: Array<object> }} model
 * @param {{ openDrawer?: boolean, codepage?: "cp437"|"pc858" }} [options]
 * @returns {Buffer}
 */
function encodeReceipt(model, options = {}) {
  const columns = Number(model?.columns) || (model?.paperWidth === "58mm" ? 32 : 48);
  const blocks = Array.isArray(model?.blocks) ? model.blocks : [];
  const openDrawer =
    options.openDrawer !== undefined ? Boolean(options.openDrawer) : Boolean(model?.meta?.hasCashPayment);

  const chunks = [
    CMD.INIT,
    options.codepage === "pc858" ? CMD.CODEPAGE_PC858 : CMD.CODEPAGE_CP437,
  ];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    switch (block.type) {
      case "text": {
        const alignCmd =
          block.align === "center"
            ? CMD.ALIGN_CENTER
            : block.align === "right"
            ? CMD.ALIGN_RIGHT
            : CMD.ALIGN_LEFT;
        const sizeCmd =
          block.size === "double"
            ? CMD.SIZE_DOUBLE
            : block.size === "wide"
            ? CMD.SIZE_WIDE
            : block.size === "tall"
            ? CMD.SIZE_TALL
            : CMD.SIZE_NORMAL;
        const effectiveCols =
          block.size === "double" || block.size === "wide" ? Math.floor(columns / 2) : columns;

        chunks.push(alignCmd);
        chunks.push(block.bold ? CMD.BOLD_ON : CMD.BOLD_OFF);
        chunks.push(sizeCmd);

        for (const line of wrapText(block.text || "", effectiveCols)) {
          chunks.push(encodeText(line));
          chunks.push(Buffer.from([LF]));
        }

        chunks.push(CMD.SIZE_NORMAL, CMD.BOLD_OFF, CMD.ALIGN_LEFT);
        break;
      }

      case "row": {
        chunks.push(CMD.ALIGN_LEFT);
        chunks.push(block.bold ? CMD.BOLD_ON : CMD.BOLD_OFF);
        chunks.push(block.size === "tall" ? CMD.SIZE_TALL : CMD.SIZE_NORMAL);

        for (const line of formatRowLines(block, columns)) {
          chunks.push(encodeText(line));
          chunks.push(Buffer.from([LF]));
        }

        chunks.push(CMD.SIZE_NORMAL, CMD.BOLD_OFF);
        break;
      }

      case "divider": {
        const ch = transliterateText(block.char || "-").slice(0, 1) || "-";
        chunks.push(CMD.ALIGN_LEFT, CMD.BOLD_OFF, CMD.SIZE_NORMAL);
        chunks.push(encodeText(ch.repeat(columns)));
        chunks.push(Buffer.from([LF]));
        break;
      }

      case "qr": {
        if (block.payload) {
          chunks.push(encodeQrCode(block.payload, block.size));
        }
        break;
      }

      case "barcode": {
        if (block.payload) {
          chunks.push(encodeBarcodeCode128(block.payload));
        }
        break;
      }

      case "feed": {
        const lines = Math.max(1, Math.min(20, Math.round(Number(block.lines) || 3)));
        chunks.push(Buffer.from([ESC, 0x64, lines]));
        break;
      }

      case "cut": {
        chunks.push(block.mode === "full" ? CMD.CUT_FULL : CMD.CUT_PARTIAL);
        break;
      }

      default:
        break;
    }
  }

  if (openDrawer) {
    chunks.push(encodeDrawerKick());
  }

  return Buffer.concat(chunks);
}

module.exports = {
  CMD,
  transliterateText,
  encodeQrCode,
  encodeBarcodeCode128,
  encodeDrawerKick,
  encodeReceipt,
};
