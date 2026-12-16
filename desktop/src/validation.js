/**
 * Pure validation and sanitization helpers for Desktop POS client.
 * Extracted into a standalone module for robust unit testability and safety.
 */

const ALLOWED_PAPER_WIDTHS = ["58mm", "80mm"];
const WHITELISTED_SETTING_KEYS = ["printerName", "paperWidth", "terminalId"];

const DEFAULT_SETTINGS = {
  printerName: "",
  paperWidth: "80mm",
  terminalId: "TERMINAL_01",
};

/**
 * Validates and sanitizes settings for POS desktop client.
 * Strictly whitelists keys and enforces bounds/formats:
 * - paperWidth: only "58mm" | "80mm"
 * - printerName: string, max 100 chars, no control characters
 * - terminalId: string matching /^[A-Za-z0-9_-]{1,32}$/
 * All unknown keys are dropped.
 */
function sanitizeSettings(input, existing = DEFAULT_SETTINGS) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {
      valid: false,
      error: "Settings payload must be a non-null object",
      sanitized: { ...existing },
    };
  }

  const base = {
    printerName: typeof existing?.printerName === "string" ? existing.printerName : DEFAULT_SETTINGS.printerName,
    paperWidth: ALLOWED_PAPER_WIDTHS.includes(existing?.paperWidth) ? existing.paperWidth : DEFAULT_SETTINGS.paperWidth,
    terminalId: typeof existing?.terminalId === "string" ? existing.terminalId : DEFAULT_SETTINGS.terminalId,
  };

  const sanitized = { ...base };

  // 1. paperWidth check
  if ("paperWidth" in input) {
    const pw = String(input.paperWidth || "").trim();
    if (!ALLOWED_PAPER_WIDTHS.includes(pw)) {
      return {
        valid: false,
        error: `Invalid paperWidth "${input.paperWidth}". Allowed values: ${ALLOWED_PAPER_WIDTHS.join(", ")}`,
        sanitized: base,
      };
    }
    sanitized.paperWidth = pw;
  }

  // 2. printerName check
  if ("printerName" in input) {
    if (typeof input.printerName !== "string") {
      return {
        valid: false,
        error: "printerName must be a string",
        sanitized: base,
      };
    }
    const cleanName = input.printerName.trim();
    if (cleanName.length > 100) {
      return {
        valid: false,
        error: "printerName exceeds maximum length of 100 characters",
        sanitized: base,
      };
    }
    // Disallow dangerous control characters / newlines
    if (/[\x00-\x1F\x7F]/.test(cleanName)) {
      return {
        valid: false,
        error: "printerName contains invalid control characters",
        sanitized: base,
      };
    }
    sanitized.printerName = cleanName;
  }

  // 3. terminalId check
  if ("terminalId" in input) {
    if (typeof input.terminalId !== "string") {
      return {
        valid: false,
        error: "terminalId must be a string",
        sanitized: base,
      };
    }
    const cleanTerminal = input.terminalId.trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(cleanTerminal)) {
      return {
        valid: false,
        error: "terminalId must be 1-32 alphanumeric characters, dashes, or underscores",
        sanitized: base,
      };
    }
    sanitized.terminalId = cleanTerminal;
  }

  // Any other keys in input are intentionally excluded (dropped)
  return {
    valid: true,
    sanitized,
  };
}

/**
 * Safely converts an amount in paise to formatted currency string (e.g. "120.00").
 * Returns "0.00" if input is non-numeric, null, undefined, or NaN, preventing `.toFixed` runtime crashes.
 */
function safeFormatCurrency(amountInPaise, decimals = 2) {
  const num = Number(amountInPaise);
  if (!Number.isFinite(num)) {
    return (0).toFixed(decimals);
  }
  return (num / 100).toFixed(decimals);
}

/**
 * Safely converts a quantity to a clean string representation.
 */
function safeFormatQuantity(qty) {
  const num = Number(qty);
  if (!Number.isFinite(num) || num < 0) {
    return "0";
  }
  return String(Math.floor(num));
}

/**
 * Validates and normalizes receipt numeric fields so rendering never encounters undefined/NaN.toFixed.
 */
function sanitizeReceiptData(receipt) {
  if (!receipt || typeof receipt !== "object") {
    return null;
  }

  const items = Array.isArray(receipt.items)
    ? receipt.items.map((item) => ({
        name: String(item?.name || "Item"),
        unit: String(item?.unit || ""),
        quantity:
          Number.isFinite(Number(item?.quantity)) && Number(item.quantity) > 0
            ? Number(item.quantity)
            : 1,
        price: Number.isFinite(Number(item?.price)) ? Number(item.price) : 0,
        total: Number.isFinite(Number(item?.total)) ? Number(item.total) : 0,
      }))
    : [];

  return {
    ...receipt,
    items,
    subtotal: Number.isFinite(Number(receipt.subtotal)) ? Number(receipt.subtotal) : 0,
    discount: Number.isFinite(Number(receipt.discount)) ? Number(receipt.discount) : 0,
    total: Number.isFinite(Number(receipt.total)) ? Number(receipt.total) : 0,
    tendered:
      receipt.tendered !== undefined && Number.isFinite(Number(receipt.tendered))
        ? Number(receipt.tendered)
        : undefined,
    changeDue: Number.isFinite(Number(receipt.changeDue)) ? Number(receipt.changeDue) : 0,
  };
}

module.exports = {
  ALLOWED_PAPER_WIDTHS,
  WHITELISTED_SETTING_KEYS,
  DEFAULT_SETTINGS,
  sanitizeSettings,
  safeFormatCurrency,
  safeFormatQuantity,
  sanitizeReceiptData,
};
