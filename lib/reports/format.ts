import type { ColumnType } from "./types";

/** Indian digit grouping: 1,23,456. Works on a non-negative integer string. */
function groupIndian(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** Paise -> "1,23,456.00" (no symbol). Pure string maths, no Intl dependence. */
export function formatRupees(paise: number, opts: { decimals?: boolean } = {}): string {
  const decimals = opts.decimals ?? true;
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const body = groupIndian(String(rupees)) + (decimals ? `.${String(p).padStart(2, "0")}` : "");
  return neg ? `-${body}` : body;
}

/** Paise -> "₹1,23,456.00". */
export function formatMoneyINR(paise: number, opts: { decimals?: boolean } = {}): string {
  const s = formatRupees(paise, opts);
  return s.startsWith("-") ? `-₹${s.slice(1)}` : `₹${s}`;
}

/**
 * Quantity in milli-units. With a weight/volume uom -> "1.250 kg"; with a count
 * uom (or none) and a whole number -> "3 pcs".
 */
export function formatQtyMilli(milli: number, uom?: string | null): string {
  const u = (uom ?? "").trim().toLowerCase();
  const measured = ["kg", "g", "l", "ltr", "ml", "m"].includes(u);
  if (measured) {
    const neg = milli < 0;
    const abs = Math.abs(Math.round(milli));
    const whole = Math.floor(abs / 1000);
    const frac = String(abs % 1000).padStart(3, "0");
    return `${neg ? "-" : ""}${groupIndian(String(whole))}.${frac} ${u === "ltr" ? "l" : u}`;
  }
  const n = milli / 1000;
  const label = u && u !== "pcs" && u !== "pc" ? u : "pcs";
  const txt = Number.isInteger(n)
    ? groupIndian(String(Math.abs(n)))
    : Math.abs(n).toFixed(3).replace(/0+$/, "");
  return `${n < 0 ? "-" : ""}${txt} ${label}`;
}

export function formatInt(n: number): string {
  const neg = n < 0;
  const s = groupIndian(String(Math.abs(Math.round(n))));
  return neg ? `-${s}` : s;
}

export function formatPct(n: number): string {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

/** Display string for a cell, given the column type. null/undefined -> "". */
export function formatCell(value: unknown, type: ColumnType, uom?: string | null): string {
  if (value === null || value === undefined || value === "") return "";
  switch (type) {
    case "money":
      return formatMoneyINR(Number(value));
    case "qty":
      return formatQtyMilli(Number(value), uom);
    case "int":
      return formatInt(Number(value));
    case "pct":
      return formatPct(Number(value));
    default:
      return String(value);
  }
}
