/**
 * Pure validation and sanitization helpers for Desktop POS client.
 * Extracted into a standalone module for robust unit testability and safety.
 */

const ALLOWED_PAPER_WIDTHS = ["58mm", "80mm"];
const ALLOWED_PRINT_MODES = ["escpos", "gdi", "html"];
const ALLOWED_LABEL_LANGS = ["tspl", "zpl"];
const THERMAL_PRINTER_RE = /retsol|rtp|pos|thermal|epson|tvs|bixolon|star|xprinter/i;
const WHITELISTED_SETTING_KEYS = ["printerName", "paperWidth", "terminalId", "printMode", "labelPrinterName", "labelPrinterLang"];
const CUSTOMER_DISPLAY_ROUTE = "/pos/display";

/**
 * Resolves the customer-facing display URL on the same origin as the POS target URL.
 */
function getCustomerDisplayUrl(targetUrl) {
  const parsed = new URL(targetUrl);
  return `${parsed.origin}${CUSTOMER_DISPLAY_ROUTE}`;
}

/**
 * Navigation lock helper: enforces same-origin navigation and optionally restricts to /pos/display.
 */
function isAllowedNavigationUrl(navigationUrl, targetUrl, options = {}) {
  try {
    const parsedNav = new URL(navigationUrl);
    const parsedTarget = new URL(targetUrl);
    if (parsedNav.origin !== parsedTarget.origin) {
      return false;
    }
    if (options.allowDisplayOnly) {
      return parsedNav.pathname === CUSTOMER_DISPLAY_ROUTE;
    }
    return true;
  } catch {
    return false;
  }
}

const DEFAULT_SETTINGS = {
  printerName: "",
  paperWidth: "80mm",
  terminalId: "TERMINAL_01",
};

/**
 * Resolves the effective printMode ('escpos' | 'gdi' | 'html').
 * Defaults to 'escpos' when the printer name matches known thermal printer patterns.
 */
function resolvePrintMode(settings, resolvedPrinterName = "") {
  if (settings && ALLOWED_PRINT_MODES.includes(settings.printMode)) {
    return settings.printMode;
  }
  const targetName = resolvedPrinterName || settings?.printerName || "";
  if (THERMAL_PRINTER_RE.test(targetName)) {
    return "escpos";
  }
  return "gdi";
}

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
  if (existing && ALLOWED_PRINT_MODES.includes(existing.printMode)) {
    base.printMode = existing.printMode;
  }
  if (existing && typeof existing.labelPrinterName === "string") {
    base.labelPrinterName = existing.labelPrinterName;
  }
  if (existing && ALLOWED_LABEL_LANGS.includes(existing.labelPrinterLang)) {
    base.labelPrinterLang = existing.labelPrinterLang;
  }
  if (existing && ALLOWED_PRINT_MODES.includes(existing.printMode)) {
    base.printMode = existing.printMode;
  }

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

  // 4. printMode check (optional)
  if ("printMode" in input) {
    const mode = String(input.printMode || "").trim().toLowerCase();
    if (!ALLOWED_PRINT_MODES.includes(mode)) {
      return {
        valid: false,
        error: `Invalid printMode "${input.printMode}". Allowed values: ${ALLOWED_PRINT_MODES.join(", ")}`,
        sanitized: base,
      };
    }
    sanitized.printMode = mode;
  }

  // 5. labelPrinterName check (optional)
  if ("labelPrinterName" in input) {
    if (typeof input.labelPrinterName !== "string") {
      return {
        valid: false,
        error: "labelPrinterName must be a string",
        sanitized: base,
      };
    }
    const cleanLabelPrinter = input.labelPrinterName.trim();
    if (cleanLabelPrinter.length > 100) {
      return {
        valid: false,
        error: "labelPrinterName exceeds maximum length of 100 characters",
        sanitized: base,
      };
    }
    if (/[\x00-\x1F\x7F]/.test(cleanLabelPrinter)) {
      return {
        valid: false,
        error: "labelPrinterName contains invalid control characters",
        sanitized: base,
      };
    }
    sanitized.labelPrinterName = cleanLabelPrinter;
  }

  // 6. labelPrinterLang check (optional)
  if ("labelPrinterLang" in input) {
    const lang = String(input.labelPrinterLang || "").trim().toLowerCase();
    if (!ALLOWED_LABEL_LANGS.includes(lang)) {
      return {
        valid: false,
        error: `Invalid labelPrinterLang "${input.labelPrinterLang}". Allowed values: ${ALLOWED_LABEL_LANGS.join(", ")}`,
        sanitized: base,
      };
    }
    sanitized.labelPrinterLang = lang;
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
        uom: item?.uom !== undefined ? String(item.uom) : undefined,
        qtyMilli:
          item?.qtyMilli !== undefined && Number.isFinite(Number(item.qtyMilli))
            ? Number(item.qtyMilli)
            : undefined,
        quantity:
          Number.isFinite(Number(item?.quantity)) && Number(item.quantity) > 0
            ? Number(item.quantity)
            : 1,
        price: Number.isFinite(Number(item?.price)) ? Number(item.price) : 0,
        rate:
          item?.rate !== undefined && Number.isFinite(Number(item.rate))
            ? Number(item.rate)
            : undefined,
        total: Number.isFinite(Number(item?.total)) ? Number(item.total) : 0,
        amount:
          item?.amount !== undefined && Number.isFinite(Number(item.amount))
            ? Number(item.amount)
            : undefined,
      }))
    : [];

  return {
    ...receipt,
    items,
    subtotal: Number.isFinite(Number(receipt.subtotal)) ? Number(receipt.subtotal) : 0,
    mrpSavings: Number.isFinite(Number(receipt.mrpSavings)) ? Number(receipt.mrpSavings) : 0,
    discount: Number.isFinite(Number(receipt.discount)) ? Number(receipt.discount) : 0,
    roundOff: Number.isFinite(Number(receipt.roundOff)) ? Number(receipt.roundOff) : 0,
    total: Number.isFinite(Number(receipt.total)) ? Number(receipt.total) : 0,
    tendered:
      receipt.tendered !== undefined && Number.isFinite(Number(receipt.tendered))
        ? Number(receipt.tendered)
        : undefined,
    changeDue: Number.isFinite(Number(receipt.changeDue)) ? Number(receipt.changeDue) : 0,
    khataBalance:
      receipt.khataBalance !== undefined &&
      receipt.khataBalance !== null &&
      Number.isFinite(Number(receipt.khataBalance))
        ? Number(receipt.khataBalance)
        : undefined,
    loyaltyTokensEarned: Number.isFinite(Number(receipt.loyaltyTokensEarned))
      ? Number(receipt.loyaltyTokensEarned)
      : 0,
  };
}

function sanitizeSearchQuery(q) {
  if (typeof q !== "string") return "";
  return q.replace(/[\x00-\x1F\x7F]/g, "").trim().slice(0, 120);
}

function sanitizeBarcode(code) {
  if (typeof code !== "string") return "";
  const clean = code.replace(/[\x00-\x1F\x7F]/g, "").trim();
  if (!clean || clean.length > 64) return "";
  return clean;
}

function validateQueueSalePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, error: "Sale payload must be a non-null object" };
  }
  if (typeof payload.terminalId !== "string" || !payload.terminalId.trim()) {
    return { valid: false, error: "terminalId is required" };
  }
  if (typeof payload.shiftId !== "string" || !payload.shiftId.trim()) {
    return { valid: false, error: "shiftId is required" };
  }
  if (!Array.isArray(payload.lines) || payload.lines.length === 0 || payload.lines.length > 100) {
    return { valid: false, error: "lines must contain 1 to 100 items" };
  }
  for (const line of payload.lines) {
    if (!line || typeof line.productId !== "string" || !line.productId.trim()) {
      return { valid: false, error: "Each line requires a valid productId" };
    }
    if (!Number.isInteger(line.qtyMilli) || line.qtyMilli <= 0) {
      return { valid: false, error: "Each line requires a positive integer qtyMilli" };
    }
  }
  if (!Array.isArray(payload.payments) || payload.payments.length > 20) {
    return { valid: false, error: "payments must be an array of at most 20 entries" };
  }
  return { valid: true };
}

const CASH_MOVEMENT_TYPES = new Set([
  "PETTY_PAYOUT",
  "CASH_IN",
  "EXPENSE",
  "BANK_DEPOSIT",
  "OWNER_WITHDRAWAL",
]);

function validateQueueCashMovementPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, error: "Cash movement payload must be a non-null object" };
  }
  if (typeof payload.terminalId !== "string" || !payload.terminalId.trim()) {
    return { valid: false, error: "terminalId is required" };
  }
  if (typeof payload.shiftId !== "string" || !payload.shiftId.trim()) {
    return { valid: false, error: "shiftId is required" };
  }
  if (!CASH_MOVEMENT_TYPES.has(payload.type)) {
    return { valid: false, error: "Invalid cash movement type" };
  }
  if (!Number.isInteger(payload.amount) || payload.amount <= 0 || payload.amount > 2147483647) {
    return { valid: false, error: "amount must be a positive integer in paise" };
  }
  return { valid: true };
}

function validateOutboxId(id) {
  return typeof id === "string" && id.trim().length >= 1 && id.trim().length <= 64;
}

function validateHeldBillId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id.trim());
}

function validateHeldBillInput(bill) {
  if (!bill || typeof bill !== "object" || Array.isArray(bill)) {
    return { valid: false, error: "Held bill must be an object" };
  }
  if (!validateHeldBillId(bill.id)) {
    return { valid: false, error: "Invalid held bill id" };
  }
  if (bill.label !== undefined && bill.label !== null) {
    if (typeof bill.label !== "string" || bill.label.length > 80) {
      return { valid: false, error: "Held bill label must be a string up to 80 chars" };
    }
  }
  if (!bill.payload || typeof bill.payload !== "object" || Array.isArray(bill.payload)) {
    return { valid: false, error: "Held bill payload must be an object" };
  }
  return {
    valid: true,
    sanitized: {
      id: bill.id.trim(),
      label: bill.label ? bill.label.replace(/[\x00-\x1F\x7F]/g, "").trim() : null,
      payload: bill.payload,
    },
  };
}

module.exports = {
  ALLOWED_PAPER_WIDTHS,
  ALLOWED_PRINT_MODES,
  THERMAL_PRINTER_RE,
  WHITELISTED_SETTING_KEYS,
  CUSTOMER_DISPLAY_ROUTE,
  DEFAULT_SETTINGS,
  getCustomerDisplayUrl,
  isAllowedNavigationUrl,
  resolvePrintMode,
  sanitizeSettings,
  safeFormatCurrency,
  safeFormatQuantity,
  sanitizeReceiptData,
  sanitizeSearchQuery,
  sanitizeBarcode,
  validateQueueSalePayload,
  validateQueueCashMovementPayload,
  validateOutboxId,
  validateHeldBillId,
  validateHeldBillInput,
};
